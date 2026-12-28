"""Taxes, roughly: what a portfolio keeps after the tax each account owes on it.

A strategy's fills are not in a release, so no sale is known one by one. What is known of each run is how much it
sells in a year (`turnover`: the lesser of all it bought and all it sold, a year, over its average equity) and how
long it holds (`holding_days`, the median). From those, month by month, for the money in a taxable account:

- Realized gains. A strategy that sells at a rate of `turnover` a year realizes, in a month of length h, the part of
  its gain that selling at that steady rate would: with U the gain not yet taxed and G the month's own gain, what is
  left untaxed is U e^(-kh) + G (1 - e^(-kh)) / kh (k the turnover). Never selling leaves all of it untaxed; selling
  everything many times a year leaves almost none. Putting the portfolio back to its weights, and selling to pay the
  tax, realize their share as well (average cost, as Canada's rules have it).
- Losses are set against the year's gains, and what is left is carried to later years.
- Dividends are taxed as they are paid, at a yield the person gives (the curves hold them, reinvested, but not apart).
- A margin loan's interest is deducted.
- In Canada half of a gain is taxed; a Canadian company's dividends have their own rate and a US company's are
  income. In the US a gain, and a dividend, of a strategy that holds for a year or less (60 days or less, for a
  dividend) is income; the rest have the lower rate.
- A TFSA loses the US tax withheld (15%) on US dividends. An RRSP, a LIF, an IRA and a Roth lose nothing on the way.
- What is taken out is taxed too: all of it from an RRSP, a LIF or a traditional IRA, the gain in it from a taxable
  account, nothing from a TFSA or a Roth.

The year's tax is paid from the account on its last day. The rates are one flat set the person can change: no
brackets, no minimum tax, no benefits clawed back, no rule on losses bought back, no contribution limits or required
withdrawals. It is an estimate to compare portfolios by, and not a tax return.
"""
import numpy as np

from . import book as B
from .settings import CoreError
from .stats import stats

# account type -> how it is taxed. "deferred": when taken out. "free": never. "taxable": as it is earned.
TREATMENT = {"RRSP": "deferred", "LIF": "deferred", "TFSA": "free", "MARGIN": "taxable",
             "IRA": "deferred", "ROTH_IRA": "free", "BROKERAGE": "taxable"}
# The rates a book starts with; each is a share. CA: Ontario, 2026, taxable income of $58,523 to $94,907
# (taxtips.ca/taxrates/on.htm: 29.65% income, 6.39% eligible dividends). US: federal, 2026, a single person's taxable
# income of $50,401 to $105,700 (taxfoundation.org, 2026 tax brackets: 22%, and 15% on long-term gains). The yields are
# guesses at a broad fund's. `income`: on interest, foreign or short-held dividends and gains taxed as income;
# `dividends`: on Canadian companies' dividends; `gains`: on US long-term gains and dividends; `withdrawals`: on
# money taken out of an RRSP, a LIF or a traditional IRA.
DEFAULTS = {"CA": {"income": 0.2965, "dividends": 0.0639, "withdrawals": 0.2965, "yield_cad": 0.03, "yield_usd": 0.013},
            "US": {"income": 0.22, "gains": 0.15, "withdrawals": 0.22, "yield_usd": 0.013}}
CA_INCLUDED = 0.5         # the part of a capital gain Canada taxes
US_WITHHELD = 0.15        # of a US dividend paid to a Canadian (the tax treaty's rate)
LONG_DAYS, DIVIDEND_DAYS = 365, 60
NEEDS = ("turnover", "holding_days", "time_in_market")


def rates_of(country, given=None):
    """The country's rates with what the person changed: each a share from 0 up to (not including) 1; a Canadian's rate on
    dividends may be below zero, as the dividend credit makes it at a low income."""
    out = dict(DEFAULTS[country])
    for k, v in (given or {}).items():
        if k not in out:
            continue                                   # another country's rate, kept in a book that changed country
        try:
            v = float(v)
        except (TypeError, ValueError):
            raise CoreError(f"the tax rate {k!r} is not a number") from None
        if not (-0.5 if k == "dividends" else 0.0) <= v < 1:
            raise CoreError(f"the tax rate {k!r} is a share from 0 to less than 1, not {v:g}")
        out[k] = v
    return out


def _known(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and np.isfinite(x)


def _shares(s, accounts):
    """{(pool index, treatment, withheld): share of the capital}: the accounts of a pool that are taxed alike."""
    out = {}
    for _, kind, balance, lever, _, usd, fee in accounts:
        for sleeve, amount in (("CAD", balance - usd), ("USD", usd * (1 - fee))):
            if amount > 0:
                key = (s.pool_keys.index((sleeve, lever)), TREATMENT[kind], kind == "TFSA" and sleeve == "USD")
                out[key] = out.get(key, 0.0) + amount / s.book_cad
    return out


class _Owed:
    """The year's gains and income of one kind of account, and the losses carried into the next."""

    def __init__(self, country, rates):
        self.ca, self.r = country == "CA", rates
        self.carried = [0.0, 0.0]                      # short, long: at or below zero
        self.gain, self.income, self.sums = [0.0, 0.0], 0.0, {"gains": 0.0, "dividends": 0.0, "interest": 0.0}

    def gain_rate(self, long):
        return self.r["income"] * CA_INCLUDED if self.ca else self.r["gains" if long else "income"]

    def close(self):
        """The tax owed for the year; the year begins again. Below zero when interest saved more than was owed."""
        a = self.gain[0] + self.carried[0]
        b = self.gain[1] + self.carried[1]
        if a < 0 < b:
            a, b = min(0.0, a + b), max(0.0, a + b)
        elif b < 0 < a:
            a, b = max(0.0, a + b), min(0.0, a + b)
        self.carried = [min(a, 0.0), min(b, 0.0)]
        owed = max(a, 0.0) * self.gain_rate(False) + max(b, 0.0) * self.gain_rate(True)
        self.sums["gains"] += owed
        owed, self.income, self.gain = owed + self.income, 0.0, [0.0, 0.0]
        return owed


def after_tax(s, extra, rel, country, rates, holdings, book, w, pools, paths, before):
    """The portfolio after tax: {rates, cagr, drag, withdrawal, ...}, or {missing: [names]} when the release does not
    say how much a holding trades. `book`: the B.Rebalanced the figures before tax came from, with its weights `w`
    and `pools` (the holdings first, then any cash); `before`: those figures (cagr)."""
    n = len(holdings)
    runs = [rel.runs[h["run"]] for h in holdings]
    missing = sorted({r["name"] for r in runs if not _known(r.get("turnover"))})
    if missing:
        return {"missing": missing}
    ca, days = country == "CA", book.days
    N = len(w)                                          # the holdings, then the cash columns: no gain, no dividend
    turnover = np.r_[[max(0.0, r["turnover"]) for r in runs], np.zeros(N - n)]
    held = [r.get("holding_days") if _known(r.get("holding_days")) else None for r in runs]
    # never having closed a position is holding for longer than a year
    long = np.array([h is None or h > LONG_DAYS for h in held] + [True] * (N - n))
    yields, div_rate = np.zeros(N), np.zeros(N)
    for i, r in enumerate(runs):
        if not (r.get("shorts") or r.get("crypto")):   # neither is paid a dividend to speak of
            time_in = r.get("time_in_market")
            yields[i] = rates["yield_cad" if r["sleeve"] == "CAD" else "yield_usd"] * (time_in if _known(time_in) else 1.0)
        if ca:                                          # tax withheld in the US counts towards what Canada asks
            div_rate[i] = rates["dividends"] if r["sleeve"] == "CAD" else max(rates["income"], US_WITHHELD)
        else:
            div_rate[i] = rates["gains"] if held[i] is None or held[i] > DIVIDEND_DAYS else rates["income"]

    # the steps: every month's end, and with them every day the pools are put back to their weights
    ends = B.month_ends(days)
    ends = ends[ends > 0]
    year = days.astype("datetime64[Y]")
    put_back = set(book.ends.tolist())
    _, parts = book._parts(w)
    total = np.zeros(len(days))
    owed_all, taken, untaxed = {"gains": 0.0, "dividends": 0.0, "interest": 0.0, "withheld": 0.0}, 0.0, []
    at_end = 0.0

    for (j, how, withheld), share in sorted(_shares(s, extra["accounts"]).items()):
        rate_out = rates["withdrawals"] if how == "deferred" else 0.0
        if j not in parts:                              # money that holds nothing: it stays as it is
            total += share
            taken += share * rate_out
            at_end += share * (1 - rate_out)
            continue
        m, g, ge, carried, _ = parts[j]
        path = carried[book.pidx] * g                   # the pool's growth since the first day, before tax
        if how == "deferred" or (how == "free" and not withheld):
            total += share * path
            taken += share * rate_out
            at_end += share * path[-1] * (1 - rate_out)
            continue
        if path.min() <= 0:
            return {"ruined": True}
        cols = np.flatnonzero(m)
        base = w[cols] / s.pool_share[s.pool_keys[j]]   # of the pool's own money
        grow = book.growth[cols]
        carry = book.carry[s.pool_keys[j][0]]
        k, y, dr, lg = turnover[cols], yields[cols], div_rate[cols], long[cols]

        def weights(p):
            # what each column is of the pool's money as period p begins (book.Rebalanced._held, in one period)
            if book.avail is None:
                return base
            a = base * book.avail[m][:, p]
            return a * (base.sum() / a.sum()) if a.sum() > 0 else a

        money, a = share, 0                             # what the account holds after tax, and the day it is as of
        U = np.zeros(len(cols))                         # each column's gain not yet taxed, in money
        owed, line, now = _Owed(country, rates), np.empty(len(days)), weights(0)
        line[0] = money
        part, weight = [], []
        for b in ends:
            p = book.pidx[b]
            fresh = a == 0 or a in put_back
            if fresh:
                now = weights(p)
            v0 = now if fresh else now * grow[:, a]
            g0 = 1.0 if fresh else g[a]
            unit = money / g0                           # the money one of the period's units is
            V0, V1 = unit * v0, unit * now * grow[:, b]
            h = float((days[b] - days[a]).astype(int)) / 365.25
            line[a + 1:b + 1] = unit * g[a + 1:b + 1]
            money = line[b]
            D = np.minimum(y * h, 0.5) * V0
            if withheld:
                lost = US_WITHHELD * D.sum()
                owed_all["withheld"] += lost
                money -= lost
            else:
                kh = k * h
                keep = np.exp(-kh)
                spread = np.where(kh > 1e-9, -np.expm1(-kh) / np.where(kh > 1e-9, kh, 1.0), 1.0)
                G = V1 - V0 - D
                left = U * keep + G * spread
                sold = U + G - left
                U = left
                if b in put_back and b != len(days) - 1:            # put back to its weights: the excess is sold
                    want = money * weights(min(p + 1, len(book.ends) - 1))
                    cut = np.where(V1 > want, 1 - want / np.where(V1 > 0, V1, 1.0), 0.0)
                    sold, U = sold + cut * U, U * (1 - cut)
                owed.gain[0] += sold[~lg].sum()
                owed.gain[1] += sold[lg].sum()
                loan = unit * max(0.0, now.sum() - 1) * (carry[b] - (1.0 if fresh else carry[a]))
                owed.sums["dividends"] += (D * dr).sum()
                owed.sums["interest"] -= loan * rates["income"]
                owed.income += (D * dr).sum() - loan * rates["income"]
                if b == len(days) - 1 or year[b + 1] != year[b]:
                    due = owed.close()
                    if due >= money:
                        return {"ruined": True}
                    held_now = V1.sum()
                    if due > 0 and held_now > 0:        # sold to pay it: that gain is next year's
                        f = min(1.0, due / held_now)
                        owed.gain[0] += f * U[~lg].sum()
                        owed.gain[1] += f * U[lg].sum()
                        U = U * (1 - f)
                    # what is held shrinks with the money that paid the tax, in proportion
                    money -= due
                part.append(sum(max(0.0, U[x].sum()) * owed.gain_rate(z) for x, z in ((~lg, False), (lg, True))) / money)
                weight.append(h)
            line[b] = money
            a = b
        total += line
        if how == "taxable":
            for key, v in owed.sums.items():
                owed_all[key] += v
            taken += share * float(np.average(part, weights=weight))
            at_end += line[-1] * (1 - part[-1])
        else:
            at_end += line[-1]

    if total.min() <= 0:
        return {"ruined": True}
    _, cagr, dd = stats(total, days)
    years = float((days[-1] - days[0]).astype(int)) / 365.25
    out = {"rates": dict(rates), "cagr": cagr, "drag": before - cagr, "max_drawdown": dd,
           "final": float(total[-1] * s.book_cad), "final_cashed": float(at_end * s.book_cad),
           "paid": {k: float(v * s.book_cad) for k, v in owed_all.items()}, "years": years,
           "taken_out": float(taken),                   # of a dollar taken out, from every account in proportion
           "holdings": [{"run": h["run"], "sleeve": h["sleeve"], "lever": bool(h["lever"]), "name": r["name"],
                         "turnover": float(turnover[i]), "holding_days": None if held[i] is None else float(held[i]),
                         "long": bool(long[i])} for i, (h, r) in enumerate(zip(holdings, runs))],
           "withdrawal": None}
    me = B.month_ends(days)
    if paths is not None:
        r = total[me][1:] / total[me][:-1] - 1
        wd = B.withdrawal(s, r, paths)
        out.update(withdrawal=wd * (1 - taken), withdrawal_amount=wd * (1 - taken) * s.book_cad)
    return out
