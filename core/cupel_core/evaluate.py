"""Evaluate mode (OPPORTUNITY-PLAN-APPS.md A1, B4; OPPORTUNITY.md part 6): the book a person entered, computed as
entered. Its holdings and weights are given. It is never changed to fit a rule: a rule it breaks is said, with what
breaks it, and the figures are those of the book as given.

A holding is a run held in a pool: {"run": run_id, "sleeve": "CAD"|"USD", "lever": bool, "weight": share of the
capital}. The accounts of one pool hold the same mix, each in proportion to its money, as in cupel's builder.
"""
import numpy as np

from . import book as B
from .accounts import pool_label
from .settings import CoreError
from .stats import MOVES_WITH, corr_of, groups_of, measures, stats, under_water, worst_fall
from .tax import after_tax

CASH = "cash"          # the part of a pool that is not invested: held as cash, earning nothing
QS = (0.05, 0.25, 0.5, 0.75, 0.95)
RESAMPLES, RESAMPLE_SEED = 1000, 20261001       # a contribution's 90% band: paired resamples of the futures
# a run's figures as the release keeps them (measured by cupel's database), by `measures`' names
KEPT = ("cagr", "sortino", "max_dd", "total_return", "sharpe", "volatility", "calmar", "under_days", "positive_months")


def book_arrays(s, rel, holdings, window=None):
    """(days, units: holdings x days, pools: each holding's pool index, mfac) of the holdings, on every day any of
    them has a bar, to the earliest last day; a run's equity (and the rate) carried forward over a day it has none.
    A USD run's curve is in the book's currency.

    The first day is the first on which every pool that holds something has a holding that could be traded: no
    holding is left out, and the days are not cut short, for a later tradable-from date (the first day of its
    backtest). Such a holding's units are NaN before that date: it is held from then, and until then the holdings
    of its pool that could be traded hold the pool's whole exposure (book.Rebalanced). A run with simulated years
    (release.py) has them before its tradable-from date."""
    if not holdings:
        raise CoreError("the book holds nothing")
    curves = []
    for h in holdings:
        key = (h["sleeve"], bool(h["lever"]))
        if key not in s.pool_keys:
            raise CoreError(f"the book has no {pool_label(key, s.ccy)} money to hold run {h['run']} in")
        run = rel.runs.get(h["run"])
        if run is None:
            raise CoreError(f"run {h['run']} is not in this release (as of {rel.as_of})")
        if run["sleeve"] != h["sleeve"]:
            raise CoreError(f"run {h['run']} is a {run['sleeve']} run: it cannot be held in {h['sleeve']} money")
        curves.append(rel.with_simulated(h["run"]) + (rel.curve(h["run"])[0], rel.curve(h["run"])[2]))
    first = {}
    for h, (d, _, _, _) in zip(holdings, curves):
        key = (h["sleeve"], bool(h["lever"]))
        first[key] = min(first.get(key, d[0]), d[0])
    lo = max(first.values())
    hi = min(d[-1] for d, _, _, _ in curves)
    if window:
        lo = max(lo, np.datetime64(window[0])) if window[0] else lo
        hi = min(hi, np.datetime64(window[1])) if window[1] else hi
    if not lo < hi:
        raise CoreError("the holdings share no days: no window covers them all")
    days = np.unique(np.concatenate([d[(d >= lo) & (d <= hi)] for d, _, _, _ in curves]))
    if len(days) < 3:
        raise CoreError("the holdings share fewer than three days")
    fx_on = B.asof(days, rel.fx_days, rel.fx_vals) if s.ccy == "CAD" else None
    units, mfac = [], []
    for h, (d, v, own, m) in zip(holdings, curves):
        u = B.asof(days, d, v) * (fx_on if (h["sleeve"] == "USD" and fx_on is not None) else 1)
        if np.isnan(u[days >= d[0]]).any() or not (days >= d[0]).any():
            raise CoreError(f"run {h['run']} has no value on some of the book's days (a missing exchange rate?)")
        units.append(u)
        mfac.append(np.maximum(1.0, np.nan_to_num(B.asof(days, own, m), nan=1.0)))
    pools = np.array([s.pool_keys.index((h["sleeve"], bool(h["lever"]))) for h in holdings])
    return days, B.rebased(np.array(units)), pools, np.array(mfac)


def joins_of(rel, holdings, days):
    """The holdings that could not be traded on the book's first day: [{run, name, tradable_from, simulated_from}], once a
    run (simulated_from: the day its simulated years begin, or None)."""
    out = {}
    for h in holdings:
        d = rel.curve(h["run"])[0]
        if d[0] > days[0]:
            out[h["run"]] = {"run": h["run"], "name": rel.runs[h["run"]]["name"], "tradable_from": str(d[0]),
                             "simulated_from": str(max(days[0], rel.simulated[h["run"]][0][0])) if h["run"] in rel.simulated else None}
    return sorted(out.values(), key=lambda j: (j["tradable_from"], j["run"]))


def tradable_of(rel, holdings, days):
    """How much of the mix could really be traded over the window, as a sample portfolio's page says it (4_book.py
    tradable_share): {"steps": from each day it changes, the shares really tradable (traded), standing on simulated years
    (simulated) and held by the others instead (filled); "average": the same over the window by days; "late": each
    strategy that could not be traded on the first day}."""
    first, week = days[0], np.timedelta64(7, "D")
    by = {}
    for h in holdings:
        by[h["run"]] = by.get(h["run"], 0.0) + max(h["weight"], 0.0)
    total = sum(by.values())
    if total <= 0:
        return None
    share = {r: w / total for r, w in by.items() if w > 0}
    real = {r: first if rel.curve(r)[0][0] <= first + week else rel.curve(r)[0][0] for r in share}
    sim = {r: max(first, rel.simulated[r][0][0]) if r in rel.simulated and real[r] > first else real[r] for r in share}
    sim = {r: first if d <= first + week else d for r, d in sim.items()}
    steps = []
    for d in sorted({first, *real.values(), *sim.values()}):
        traded = float(sum(share[r] for r in share if real[r] <= d))
        simulated = float(sum(share[r] for r in share if sim[r] <= d < real[r]))
        steps.append({"from": str(d), "traded": traded, "simulated": simulated, "filled": max(0.0, 1 - traded - simulated)})
    ends = [np.datetime64(x["from"]) for x in steps[1:]] + [days[-1]]
    n = [float((e - np.datetime64(x["from"])).astype(int)) for x, e in zip(steps, ends)]
    return {"steps": steps,
            "average": {k: sum(x[k] * t for x, t in zip(steps, n)) / sum(n) for k in ("traded", "simulated", "filled")},
            "late": [{"run": r, "name": rel.runs[r]["name"], "sleeve": rel.runs[r]["sleeve"], "share": share[r],
                      "tradable_from": str(real[r]), "simulated_from": str(sim[r]) if sim[r] < real[r] else None}
                     for r in sorted(share, key=lambda r: (real[r], r)) if real[r] > first]}


def strategies_of(s, rel, holdings):
    """Each strategy held, once, in every account together: its share of the capital, its amount, and its own backtest's
    figures, in its own currency over its whole history (those the release keeps; the others measured here)."""
    by = {}
    for h in holdings:
        by[h["run"]] = by.get(h["run"], 0.0) + h["weight"]
    out = []
    for r in sorted(by, key=lambda r: (-by[r], r)):
        run = rel.runs[r]
        days, eq, _ = rel.curve(r)
        m = measures(eq, days) or {}
        m.update({k: run[k] for k in KEPT if run.get(k) is not None})
        out.append({"run": r, "name": run["name"], "sleeve": run["sleeve"], "weight": by[r], "amount": by[r] * s.book_cad,
                    "grade": run.get("grade"), "fills": run.get("fills"), "fees": run.get("fees"), "figures": m})
    return out


def with_cash(s, units, pools, w, mfac):
    """The arrays with one more column per pool that is not fully invested: its cash, flat, at the weight left
    over. Returns (units, pools, w, mfac, {pool index: the cash share})."""
    cash = {}
    for j in sorted(set(pools.tolist())):
        left = s.pool_share[s.pool_keys[j]] - w[pools == j].sum()
        if left > 1e-9:
            cash[j] = float(left)
    if not cash:
        return units, pools, w, mfac, cash
    n = units.shape[1]
    units = np.vstack([units] + [np.ones(n)] * len(cash))
    mfac = np.vstack([mfac] + [np.ones(n)] * len(cash))
    pools = np.r_[pools, list(cash)]
    w = np.r_[w, [cash[j] for j in cash]]
    return units, pools, w, mfac, cash


def fan(s, r, annual, start=1.0, qs=QS, paths=None):
    """Wealth percentiles at each year end while paying `annual` a year (rising by the inflation), from `start`:
    web/lib/montecarlo.js's fan, on the same draws. `r`: the book's calendar-month returns."""
    paths = paths or B.Paths(s, len(r))
    g = 1 + r[paths.idx]
    n, months = g.shape
    v = np.full(n, float(start))
    out = [dict(year=0, q=[float(start)] * len(qs), ruined=0.0, withdrawal=0.0)]
    for m in range(months):
        pay = annual / 12 * (1 + s.mc_inflation) ** (m // 12)
        v = np.where(v < pay, 0.0, (v - pay) * g[:, m])
        if (m + 1) % 12 == 0:
            year = (m + 1) // 12
            srt = np.sort(v)
            out.append(dict(year=year, q=[float(srt[min(n - 1, int(q * n))]) for q in qs],
                            ruined=float((srt <= 0).mean()),
                            withdrawal=float(annual * (1 + s.mc_inflation) ** (year - 1))))
    return out


def whole_dollars(share, start):
    """The withdrawal `share` as the website's Monte Carlo finds it (web/lib/montecarlo.js safeWithdrawal), in whole
    dollars rounded down, as a share of `start`: a future on the very edge of running out is drawn there the same way."""
    most, lo, hi = share * start, 0.0, float(start)
    while hi <= 16 * start and hi <= most:
        hi *= 2
    while hi - lo > 1:
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if mid <= most else (lo, mid)
    return np.floor(lo) / start


def breaks(s, extra, rel, holdings, w, pools, book):
    """Every rule the book as given breaks, each in words: [{rule, what}]."""
    out = []
    for h in holdings:
        run = rel.runs[h["run"]]
        key = (h["sleeve"], bool(h["lever"]))
        if run.get("shorts") and not extra["pools"][key]["may_short"]:
            out.append(dict(rule="short", what=f"{run['name']} sells short, and the {pool_label(key, s.ccy)} accounts may not"))
        if h["weight"] < 0:
            out.append(dict(rule="negative", what=f"{run['name']} has a weight below zero"))
    lever_over = 0.0
    for j, key in enumerate(s.pool_keys):
        held = float(w[pools == j].sum()) if (pools == j).any() else 0.0
        base = s.pool_share[key]
        if held > base + 1e-9:
            if not key[1]:
                out.append(dict(rule="borrow", what=f"the {pool_label(key, s.ccy)} accounts hold {held / base:.1%} of their "
                                                    f"money: they cannot borrow the {held / base - 1:.1%} above it"))
            else:
                lever_over += held - base
    if lever_over > extra["margin_share"] + 1e-9:
        out.append(dict(rule="margin", what=f"the margin accounts borrow {lever_over * s.book_cad:,.0f} {s.ccy}: the "
                                            f"most they may is {extra['margin_cad']:,.0f}"))
    room, _ = book.margin_room(np.clip(w, 0, None))
    if room < -1e-9:
        out.append(dict(rule="buying_power", what=f"on its tightest day the margin accounts hold {-room:.1%} more "
                                                  f"than their buying power allows"))
    return out


def measure(s, units, days, pools, w, mfac, paths=None):
    """(the curve, the calendar-month returns, the exact withdrawal) of weights w; the withdrawal is None for a
    curve that reaches zero or has under three month ends."""
    book = B.Rebalanced(s, units, days, pools, mfac)
    eq = book.curve(w)
    me = B.month_ends(days)
    if eq.min() <= 0 or len(me) < 3:
        return book, eq, None, None
    r = eq[me][1:] / eq[me][:-1] - 1
    return book, eq, r, B.withdrawal(s, r, paths)


def evaluate(s, extra, rel, holdings, window=None, detail=True, tax=None, step=lambda *a: None):
    """The book as given: its curve and figures, its withdrawal and its range of futures, what each holding adds,
    what moving each weight does, and every rule it breaks. `tax`: (country, rates), and `after_tax` says what is
    left once the accounts' taxes are paid (tax.py); every other figure is before tax. `step(name[, done, total])` is told
    what it is at: figures, then each holding.

    Returns a dict of plain values (lists, numbers, strings): what a screen shows, and what is compared when the
    same book is computed in two places."""
    step("figures")
    holdings = [dict(h, weight=float(h["weight"])) for h in holdings]
    days, units, pools, mfac = book_arrays(s, rel, holdings, window)
    w = np.array([h["weight"] for h in holdings])
    n = len(holdings)
    broken = []
    u2, p2, w2, m2, cash = with_cash(s, units, pools, np.clip(w, 0, None), mfac)
    # the draws depend only on how many months the book has: made once, used for every variant of it below
    paths = B.Paths(s, len(B.month_ends(days)) - 1) if len(B.month_ends(days)) >= 3 else None
    book, eq, r, wd = measure(s, u2, days, p2, w2, m2, paths)
    broken += breaks(s, extra, rel, holdings, w, pools, B.Rebalanced(s, units, days, pools, mfac))
    out = {"as_of": rel.as_of, "rating_method": rel.rating_method, "currency": s.ccy, "capital": s.book_cad,
           "first_day": str(days[0]), "last_day": str(days[-1]), "days": int(len(days)),
           "cash": {pool_label(s.pool_keys[j], s.ccy): share for j, share in cash.items()},
           "joins": joins_of(rel, holdings, days),
           "tradable": tradable_of(rel, holdings, days), "strategies": strategies_of(s, rel, holdings),
           "invested": float(np.clip(w, 0, None).sum()) * s.book_cad, "borrowed": max(0.0, float(sum(
               np.clip(w[pools == j], 0, None).sum() - s.pool_share[k] for j, k in enumerate(s.pool_keys)
               if np.clip(w[pools == j], 0, None).sum() > s.pool_share[k]))) * s.book_cad,
           "breaks": broken,
           "labels": ["hindsight experiment: fixed weights replayed over the past, chosen knowing it",
                      "strategy weights are not orders, and a curve scaled to a balance is a standardized model"]}
    if eq.min() <= 0:
        out.update(ruined=True, ruined_on=str(days[int(np.argmax(eq <= 0))]))
        return out
    so, cg, dd = stats(eq, days)
    longest, span = under_water(eq, days)
    fall, fall_from, fall_to = worst_fall(days, eq)
    out.update(ruined=False, sortino=so, cagr=cg, max_drawdown=dd,
               under_water_days=longest, under_water_from=str(span[0]), under_water_to=str(span[1]),
               worst_fall=fall, worst_fall_from=fall_from, worst_fall_to=fall_to,
               curve={"days": [str(d) for d in days], "equity": (eq * s.book_cad).tolist()},
               figures=measures(eq, days),
               final=float(eq[-1] * s.book_cad))
    if tax:
        out["after_tax"] = after_tax(s, extra, rel, *tax, holdings, book, w2, p2, paths if wd is not None else None, cg)
    if wd is None:
        out["withdrawal"] = None
        return out
    months = days[B.month_ends(days)].astype("datetime64[M]")
    out.update(withdrawal=wd, withdrawal_amount=wd * s.book_cad,
               withdrawal_flat=B.withdrawal(s, r, inflation=0.0),
               monte_carlo={"years": s.mc_years, "ruin": s.mc_ruin, "inflation": s.mc_inflation, "paths": s.mc_paths,
                            "months": int(len(r)), "from": str(months[1]), "to": str(months[-1]),
                            "ruin_none": float((np.cumprod(1 + r[paths.idx], axis=1).min(axis=1) <= 0).mean()), "fan": fan(s, r, whole_dollars(wd, s.book_cad) * s.book_cad, s.book_cad, paths=paths)})
    if not detail:
        return out

    def months_without(gone):
        # the monthly returns and the withdrawal of the book without the holdings `gone`: their weight spread over the rest
        # of their pools in proportion (cash, where nothing is left)
        keep = ~np.isin(np.arange(n), gone)
        wk = np.clip(w[keep], 0, None).copy()
        for j in {int(pools[i]) for i in gone}:
            same = pools[keep] == j
            tot = wk[same].sum()
            if tot > 0:
                wk[same] *= (tot + sum(max(w[i], 0) for i in gone if pools[i] == j)) / tot
        a = with_cash(s, units[keep], pools[keep], wk, mfac[keep])
        return measure(s, a[0], days, a[1], a[2], a[3], paths)[2:]

    def without(i):
        return months_without([i])[1]

    def moved(i, by):
        # holding i moved by `by` of the capital, the rest of its pool moved the other way in proportion
        wk = np.clip(w, 0, None).copy()
        same = (pools == pools[i]) & (np.arange(n) != i)
        tot = wk[same].sum()
        step = max(-wk[i], by)
        if tot <= 0 and step > 0:
            return None                        # nothing in its pool to take from: it would be borrowed
        if tot > 0:
            step = min(step, tot)
            wk[same] *= (tot - step) / tot
        wk[i] += step
        a = with_cash(s, units, pools, wk, mfac)
        return measure(s, a[0], days, a[1], a[2], a[3], paths)[3]

    per = []
    for i, h in enumerate(holdings):
        step("each", i, n)
        gone = without(i) if n > 1 else None
        up, down = moved(i, 0.05), moved(i, -0.05)
        per.append({"run": h["run"], "sleeve": h["sleeve"], "lever": bool(h["lever"]), "weight": h["weight"],
                    "name": rel.runs[h["run"]]["name"],
                    "adds": None if gone is None else wd - gone,          # to the withdrawal, a share of the capital
                    "plus_5": None if up is None else up - wd, "minus_5": None if down is None else down - wd})
    out["holdings"] = per

    # what each strategy adds, in every account together, with the spread the imagined futures leave in it, and what it adds
    # with those it moves with
    rows, runs = out["strategies"], [h["run"] for h in holdings]
    k_ruin = int(s.mc_ruin * s.mc_paths)
    drawn = np.random.default_rng(RESAMPLE_SEED).integers(0, s.mc_paths, (RESAMPLES, s.mc_paths))
    at_ruin = lambda W: np.partition(W[drawn], k_ruin, axis=1)[:, k_ruin]  # noqa: E731
    whole = at_ruin(paths.per_path(r)[0])
    first = {rid: runs.index(rid) for rid in runs}
    growth = np.diff(np.log(B.rebased(np.array([B.asof(days, *rel.with_simulated(x["run"])) for x in rows])
                                      * np.array([B.asof(days, rel.fx_days, rel.fx_vals) if x["sleeve"] == "USD" and s.ccy == "CAD"
                                                  else np.ones(len(days)) for x in rows]))), axis=1)
    order = sorted(range(len(rows)), key=lambda i: -units[first[rows[i]["run"]]][-1])
    correlations = corr_of(growth)
    groups = groups_of(correlations, order, MOVES_WITH)
    # Keep the clustering calculation unchanged. Display only defined coefficients.
    valid = np.diag(correlations) > 0
    out["correlations"] = [[float(value) if valid[i] and valid[j] and abs(value) <= 1.0000001 else None
                            for j, value in enumerate(row)] for i, row in enumerate(correlations)]
    done = {}

    def removed(of):
        key = frozenset(of)
        if key not in done:
            gone = [i for i, rid in enumerate(runs) if rid in key]
            done[key] = months_without(gone) if len(gone) < n else (None, None)
        return done[key]
    for i, x in enumerate(rows):
        r1, w1 = removed([x["run"]])
        if w1 is not None:
            lo, hi = np.quantile(whole - at_ruin(paths.per_path(r1)[0]), [0.05, 0.95])
            x.update(adds=wd - w1, adds_lo=float(lo), adds_hi=float(hi))
        else:
            x.update(adds=None, adds_lo=None, adds_hi=None)
        with_it = next(g for g in groups if i in g)
        w2 = removed([rows[k]["run"] for k in with_it])[1]
        x.update(moves_with=len(with_it), together_adds=None if w2 is None else wd - w2)
    return out
