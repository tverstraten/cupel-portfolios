"""The core as the user's application calls it: plain values in, plain values out (what crosses from the app's
screens to the Python running beside them). A `Session` holds the release in hand and nothing about any user:
every call is given the book it is about.

A book, as entered:
    {"country": "CA", "accounts": [{"name", "type", "balance", "usd", "fx_fee"}], "buying_power": 0,
     "collateral": [account names], "margin": "on" | "off" | amount, "rebalance": "M", "years": 30, "ruin": 0.05,
     "inflation": 0.02, "tax": {the rates changed from tax.DEFAULTS}, "holdings": [{"run", "sleeve", "lever", "weight"}]}
"""
import numpy as np

from . import book as B, futures as F, pick
from .accounts import ACCOUNT_TYPES, CURRENCY, account, book_settings, pool_label
from .convert import CAD, Convert, may, settle
from .evaluate import book_arrays, evaluate, measure, with_cash
from .release import Release
from .settings import CoreError
from .tax import DEFAULTS, rates_of

SEED = 20260922            # cupel's builder's (4_book.py SEED): the same starts for the same book
HELD = 1e-6                # a strategy counts as held at a weight above this share of the capital
BUILDERS = {"withdrawal": "the largest withdrawal at the stated risk of running out",
            "sortino": "the largest Sortino",
            "cagr_dd": "the largest growth with the worst fall at most max_dd",
            "equal": "each pool spread equally over the strategies it may hold"}
# what a self-check compares, and how closely the two must agree (the same code and data: rounding only)
CHECKED = ("withdrawal", "withdrawal_flat", "cagr", "sortino", "max_drawdown", "final")
TOLERANCE = 1e-9


def account_types(country):
    """The country's account types, as a screen lists them."""
    return [{"type": k, "may_lever": v[1], "may_short": v[2], "sleeves": list(v[3]), "note": v[4]}
            for k, v in ACCOUNT_TYPES.items() if v[0] == country]


def tax_defaults(country):
    """The tax rates a book of the country starts with, as a screen shows them."""
    return dict(DEFAULTS[country])


def settings_of(book, rates):
    country = book.get("country", "CA")
    if country not in CURRENCY:
        raise CoreError(f"cupel covers Canada and the United States, not {country!r}")
    fee = float(book.get("convert_fee") or 0)
    if not 0 <= fee < 1:
        raise CoreError("the cost of converting is a share between 0 and 1")

    def entered(a):
        # what is to be converted joins what is held in US dollars already, and alone pays the conversion's cost
        usd, more, cost = float(a.get("usd") or 0), float(a.get("convert") or 0), float(a.get("fx_fee") or 0)
        if country == "US" or not more:
            return account(a["name"], a["type"], a["balance"], usd, cost, country)
        if more < 0 or usd + more > float(a["balance"]) + 0.005:
            raise CoreError(f"{a['name']}: what is converted is between nothing and its Canadian dollars")
        return account(a["name"], a["type"], a["balance"], min(usd + more, float(a["balance"])), (usd * cost + more * fee) / (usd + more), country)
    accounts = [entered(a) for a in book.get("accounts", [])]
    names = [a[0] for a in accounts]
    if len(set(names)) != len(names):
        raise CoreError("two accounts have the same name")
    collateral = [c for c in book.get("collateral", [])]
    for c in collateral:
        if c not in names:
            raise CoreError(f"the collateral names an account that is not there: {c}")
    return book_settings(accounts, rates, margin=book.get("margin", "off"), buying_power=float(book.get("buying_power") or 0),
                         collateral=collateral, rebalance=book.get("rebalance", "M"), years=int(book.get("years", 30)),
                         ruin=float(book.get("ruin", 0.05)), inflation=float(book.get("inflation", 0.02)),
                         ccy=CURRENCY[country])


def converted_of(extra, conv):
    """{account: the Canadian dollars of it to convert}, from the settings a fit ended under."""
    was = {a[0]: a[5] for a in conv.extra["accounts"]}
    return {a[0]: round(a[5] - was[a[0]], 2) for a in extra["accounts"] if a[5] - was[a[0]] > 0.005}


class Session:
    def __init__(self):
        self.rel = None

    def _release(self):
        if self.rel is None:
            raise CoreError("no release is open: the data has not been downloaded yet")
        return self.rel

    def open(self, manifest, get_part, lazy=False):
        """Read and check a release; it becomes the one in hand only if every part verifies (`lazy`: a run's days are
        read, and checked, when a book first holds it)."""
        rel = Release(manifest, get_part, lazy)
        self.rel = rel
        return {"as_of": rel.as_of, "rating_method": rel.rating_method, "runs": len(rel.runs),
                "parts": len(manifest["parts"])}

    def catalogue(self):
        return self._release().catalogue()

    def mechanisms(self):
        return self._release().mechanisms()

    def rule(self, run):
        return self._release().rule(run)

    def futures(self):
        return self._release().futures()

    def what_if(self, book, beliefs, step=None):
        """The book's withdrawal and worst fall under the person's own chances of the futures (simulated, every
        figure; plans/DATA-AND-FUTURES-PLAN.md section 5). `beliefs`: [{name, chance, first, last, years}]: the chance
        (0 to 1) that the future starts within F.BY years, the years from now its start may fall in (1: the year
        that begins today) and how many years it lasts. The futures are taken as not affecting one another. A
        future's years are the book's own months in the past episodes like it (the release's), where it has a year
        of them; otherwise nothing is stated for it and it is not simulated, which `made_of` says.
        Returns {none, mixed: {withdrawal, withdrawal_amount, worst_fall}, futures: [{name, chance, gave, made_of,
        alone: {withdrawal, withdrawal_amount, worst_fall, year}}], months, years, by, currency}."""
        step = step or (lambda *a: None)
        rel = self._release()
        s, extra = settings_of(book, rel.rates)
        known = {f["name"] for f in rel.futures()["futures"]}
        beliefs = [b for b in beliefs or [] if float(b.get("chance") or 0) > 0]
        if not beliefs:
            raise CoreError("no future has a chance above zero: there is nothing to work out")
        if len(beliefs) > F.MOST:
            raise CoreError(f"at most {F.MOST} futures at once")
        chance, window, length = [], [], []
        for b in beliefs:
            if b.get("name") not in known:
                raise CoreError(f"{b.get('name')!r} is not a future in this data (as of {rel.as_of})")
            def whole(key, default):          # what was left out takes its default; a zero that was entered is refused below
                return default if b.get(key) is None else int(b[key])
            c, first, last, years = float(b["chance"]), whole("first", 1), whole("last", F.BY), whole("years", 1)
            if not 0 < c <= 0.99:
                raise CoreError("a chance is above 0% and at most 99%")
            if not 1 <= first <= last <= s.mc_years or first > F.BY:
                raise CoreError(f"a future starts between year 1 and year {F.BY}, its first year no later than its last")
            if not 1 <= years <= s.mc_years:
                raise CoreError(f"a future lasts between 1 and {s.mc_years} years")
            chance.append(c), window.append((first, last)), length.append((years, years))
        holdings = [dict(h, weight=float(h["weight"])) for h in book.get("holdings", [])]
        if not holdings:
            raise CoreError("the portfolio holds nothing yet")
        step("figures")
        days, units, pools, mfac = book_arrays(s, rel, holdings)
        u2, p2, w2, m2, _ = with_cash(s, units, pools, np.clip(np.array([h["weight"] for h in holdings]), 0, None), mfac)
        _, _, r, _ = measure(s, u2, days, p2, w2, m2)
        if r is None:
            raise CoreError("the portfolio's value reaches zero or it has under three months: nothing to draw from")
        months = days[B.month_ends(days)][1:]
        names = [b["name"] for b in beliefs]
        episodes = {}
        for e in rel.futures()["episodes"]:
            if e["future"] in names:
                i = names.index(e["future"])
                episodes[i] = np.r_[episodes.get(i, np.array([], dtype=np.int64)), F.episode_months(months, [(e["first_month"], e["last_month"])])]
        step("futures")
        factor = np.ones((len(names), len(names)))
        base, gave, _ = F.calibrate(chance, window, factor, length, s.mc_years)
        got = F.what_if(s, r, F.table(base, factor), length, episodes=episodes)

        def figures(x):
            return {"withdrawal": x["withdrawal"], "withdrawal_amount": x["withdrawal"] * s.book_cad, "worst_fall": x["worst_fall"]}

        def made_of(used):
            return "episode" if used.get("episode") else "judged" if used.get("judged") else "unstated"
        return {"currency": s.ccy, "months": int(len(r)), "years": s.mc_years, "by": F.BY,
                "none": figures(got["none"]), "mixed": figures(got["mixed"]),
                "futures": [{"name": n, "chance": chance[i], "gave": float(gave[i]), "made_of": made_of(got["alone"][i]["used"][i]),
                             "alone": dict(figures(got["alone"][i]), year=got["alone"][i]["year"])} for i, n in enumerate(names)]}

    def open_usd(self, book, part=0.10):
        """US dollars for a book that holds none, so that a US strategy can be added to it: {accounts: {name: the
        Canadian dollars to convert}, holdings: those it has, each still the same part of its own pool}."""
        rates = self._release().rates
        conv = Convert(book, lambda b: settings_of(b, rates))
        x = min(conv.most, round(part * conv.extra["pools"].get(CAD, {"cad": 0})["cad"], -2) or conv.most)
        if not x > 0:
            raise CoreError("none of these accounts may convert Canadian dollars to US dollars")
        s, _ = settings_of(book, rates)
        s2, extra2 = conv.fixed(x)
        key = lambda h: (h["sleeve"], bool(h["lever"]))  # noqa: E731
        return {"accounts": converted_of(extra2, conv),
                "holdings": [dict(h, weight=h["weight"] / s.pool_share[key(h)] * s2.pool_share[key(h)])
                             for h in book.get("holdings", []) if key(h) in s.pool_share and key(h) in s2.pool_share]}

    def pools(self, book):
        """The pools the book's accounts form: what a screen shows before anything is held."""
        rel = self._release()
        s, extra = settings_of(book, rel.rates)
        return {"currency": s.ccy, "capital": s.book_cad, "margin_most": extra["margin_cad"],
                "may_convert": {a["name"]: float(a["balance"]) - float(a.get("usd") or 0) for a in book.get("accounts", []) if may(book, a)},
                "pools": [{"sleeve": k[0], "lever": k[1], "label": pool_label(k, s.ccy), "share": s.pool_share[k],
                           "amount": extra["pools"][k]["cad"], "may_short": extra["pools"][k]["may_short"],
                           "accounts": extra["pools"][k]["accounts"]} for k in s.pool_keys]}

    def evaluate(self, book, detail=True, step=None):
        rel = self._release()
        s, extra = settings_of(book, rel.rates)
        country = book.get("country", "CA")
        return evaluate(s, extra, rel, book.get("holdings", []), detail=detail, step=step or (lambda *a: None),
                        tax=(country, rates_of(country, book.get("tax"))))

    def optimize(self, book, builder, runs, starts=3, max_dd=None, say=None, step=None):
        """The weights of the given strategies that best meet the builder, for the book's accounts: cupel's own
        optimizer (book.optimize) over the list as given. It applies the accounts' rules (what may borrow, what may
        sell short, the buying power); it does not apply a cupel book's screens, tiers or family limits, which are
        cupel's choices for its own examples. A strategy that could not be traded on the book's first day is held
        from its tradable-from date, within cupel's limits by years of its own history (book.young_most); one with
        too little is left out, and said. Returns {holdings, feasible, evaluation, left_out}."""
        if builder not in BUILDERS:
            raise CoreError(f"{builder!r} is not a builder: {', '.join(BUILDERS)}")
        if builder == "cagr_dd" and not (max_dd and 0 < float(max_dd) < 1):
            raise CoreError("the cagr_dd builder needs max_dd, the worst fall allowed, as a share (0.25)")
        rel = self._release()
        conv = Convert(book, lambda b: settings_of(b, rel.rates))
        s, extra = conv.open()
        runs = list(dict.fromkeys(int(r) for r in runs))
        if not runs:
            raise CoreError("no strategies were given to choose among")
        for rid in runs:
            if rid not in rel.runs:
                raise CoreError(f"run {rid} is not in this release (as of {rel.as_of})")

        if s.flex is not None:
            # with no strategy of one of the currencies there is nothing to choose: as they are, or all of it
            has = {rel.runs[rid]["sleeve"] for rid in runs}
            if "USD" not in has:
                s, extra = conv.fixed(0)
            elif "CAD" not in has and s.flex.most >= s.flex.cad_share - 1e-9:
                s, extra = conv.fixed(conv.most)

        def columns(of):
            cols, col_run = [], []
            for i, rid in enumerate(of):
                run = rel.runs[rid]
                margin = rel.curve(rid)[2]
                margin_unknown = bool(run.get("shorts")) and bool(np.isnan(margin).all())
                for k in s.pool_keys:
                    if k[0] == run["sleeve"] and (not run.get("shorts") or extra["pools"][k]["may_short"]) \
                            and not (k[1] and margin_unknown):
                        cols.append({"run": rid, "sleeve": k[0], "lever": k[1], "weight": 0.0})
                        col_run.append(i)
            return cols, col_run

        def late(of, cols):
            # {run: the most of the book it may be} for the runs that could not be traded on the book's first day
            first = {}
            for c in cols:
                d = rel.curve(c["run"])[0][0]
                key = (c["sleeve"], c["lever"])
                first[key] = min(first.get(key, d), d)
            if not first:
                return {}
            lo = max(first.values())
            return {rid: B.young_most(rel.curve(rid)[0][0], rel.curve(rid)[0][-1]) for rid in of
                    if rel.curve(rid)[0][0] > lo + B.LATE_DAYS}

        young = late(runs, columns(runs)[0])
        left_out = [{"run": rid, "name": rel.runs[rid]["name"], "tradable_from": str(rel.curve(rid)[0][0])}
                    for rid in runs if young.get(rid) == 0.0]
        runs = [rid for rid in runs if young.get(rid) != 0.0]
        cols, col_run = columns(runs)
        young = late(runs, cols)
        if not runs:
            raise CoreError("none of the strategies given has %d years of its own history" % B.YOUNG_MIN_YEARS)
        for k in s.pool_keys:
            if not any((c["sleeve"], c["lever"]) == k for c in cols):
                raise CoreError(f"none of the strategies given may be held in the {pool_label(k, s.ccy)} accounts: their "
                                f"{extra['pools'][k]['cad']:,.2f} {s.ccy} has nothing to hold")
        days, units, pools, mfac = book_arrays(s, rel, cols)
        if builder == "equal":
            if s.flex is not None:
                # as many dollars for each strategy in either currency as the conversion allows
                n = {k: sum((c["sleeve"], c["lever"]) == k for c in cols) for k in (s.flex.cad, s.flex.usd)}
                all_of = s.flex.cad_share + s.flex.usd_share
                part = (all_of * n[s.flex.usd] / sum(n.values()) - s.flex.usd_share) / s.flex.most
                near = conv.at(s, min(1.0, max(0.0, part)))
                s2, extra = conv.fixed(conv.chosen(s, pools, B.equal_weights(near, pools)))
                keep, pools, _ = settle(s, pools, np.ones(len(cols)), s2)
                s, cols, pools = s2, [cols[i] for i in keep], np.array(pools)
            w, feasible = B.equal_weights(s, pools), True
        else:
            spec = B.Spec(builder, col_run, [0] * len(cols), len(runs), extra["margin_share"],
                          float(max_dd) if max_dd else None)
            spec.run_mfac = np.array([mfac[col_run.index(i)] for i in range(len(runs))])
            spec.mfac_days = days
            limited = [i for i, rid in enumerate(runs) if young.get(rid) is not None]
            for i in limited:
                spec.hi[i] = young[runs[i]]
            if limited:
                spec.caps = [(limited, B.YOUNG_TOGETHER)]
            rng = np.random.default_rng(SEED)
            w0 = [B.meet_tiers(s, x, pools, spec) for x in pick.starts_of(conv, s, pools, max(1, int(starts)), rng)]
            w, feasible = B.optimize(s, units, days, pools, w0, spec,
                                     say=pick.counted(say or (lambda *a, **k: None), step or (lambda *a: None), "weights", len(w0)))
            if s.flex is not None:
                s, extra, keep, w, feasible = pick.converted(conv, s, units, days, pools, w, spec, say or (lambda *a, **k: None))
                cols = [cols[i] for i in keep]
        held = [dict(c, weight=float(x)) for c, x in zip(cols, w) if x > HELD]
        convert = converted_of(extra, conv)
        after = dict(conv.book, accounts=[dict(a, convert=convert.get(a["name"], 0)) for a in conv.book["accounts"]])
        return {"convert": convert, "pools": self.pools(after)["pools"], "builder": builder, "feasible": bool(feasible), "holdings": held, "left_out": left_out,
                "evaluation": evaluate(s, extra, rel, held, detail=False),
                "note": "fitted to these accounts and this list as given; cupel's own examples add screens and limits"}

    def build(self, book, builder, say=None, step=None, limits=None):
        """A portfolio for the book's accounts, its strategies chosen and weighted as cupel builds its sample portfolios
        (pick.py): `withdrawal`, or `cagr_dd` with a default worst fall of pick.MAX_DD. Returns {holdings, feasible}."""
        if builder not in ("withdrawal", "cagr_dd"):
            raise CoreError(f"a portfolio is built for withdrawal or cagr_dd, not {builder!r}")
        rel = self._release()
        conv = Convert(book, lambda b: settings_of(b, rel.rates))
        held, ok, considered, extra = pick.build(conv, rel, builder, SEED, say or (lambda *a, **k: None), step or (lambda *a: None), limits)
        return {"convert": converted_of(extra, conv), "builder": builder, "holdings": held, "feasible": ok, "considered": considered}

    def self_check(self, cases):
        """Each reference case computed here and compared with the figures stored for it: [{name, ok, differences}].
        A case: {"name", "book", "expect": {figure: value}}. A figure that differs by more than TOLERANCE (relative)
        fails its case."""
        out = []
        for case in cases:
            try:
                got = self.evaluate(case["book"], detail=False)
            except CoreError as e:
                out.append({"name": case["name"], "ok": False, "differences": [{"figure": "error", "said": str(e)}]})
                continue
            diffs = []
            for k in CHECKED:
                if k not in case["expect"]:
                    continue
                want, have = case["expect"][k], got.get(k)
                if have is None or abs(have - want) > TOLERANCE * max(1.0, abs(want)):
                    diffs.append({"figure": k, "expected": want, "computed": have,
                                  "by": None if have is None else have - want})
            out.append({"name": case["name"], "ok": not diffs, "differences": diffs})
        return out
