"""The core as the user's application calls it: plain values in, plain values out (what crosses from the app's
screens to the Python running beside them). A `Session` holds the release in hand and nothing about any user:
every call is given the book it is about.

A book, as entered:
    {"country": "CA", "accounts": [{"name", "type", "balance", "usd", "fx_fee"}], "buying_power": 0,
     "collateral": [account names], "margin": "on" | "off" | amount, "rebalance": "M", "years": 30, "ruin": 0.05,
     "inflation": 0.02, "tax": {the rates changed from tax.DEFAULTS}, "holdings": [{"run", "sleeve", "lever", "weight"}]}
"""
import numpy as np

from . import book as B, pick
from .accounts import ACCOUNT_TYPES, CURRENCY, account, book_settings, pool_label
from .evaluate import book_arrays, evaluate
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
    accounts = [account(a["name"], a["type"], a["balance"], a.get("usd", 0), a.get("fx_fee", 0), country)
                for a in book.get("accounts", [])]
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

    def pools(self, book):
        """The pools the book's accounts form: what a screen shows before anything is held."""
        rel = self._release()
        s, extra = settings_of(book, rel.rates)
        return {"currency": s.ccy, "capital": s.book_cad, "margin_most": extra["margin_cad"],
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
        s, extra = settings_of(book, rel.rates)
        runs = list(dict.fromkeys(int(r) for r in runs))
        if not runs:
            raise CoreError("no strategies were given to choose among")
        for rid in runs:
            if rid not in rel.runs:
                raise CoreError(f"run {rid} is not in this release (as of {rel.as_of})")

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
            w0 = [B.meet_tiers(s, x, pools, spec) for x in B.seeded_starts(s, pools, max(1, int(starts)), rng)]
            w, feasible = B.optimize(s, units, days, pools, w0, spec,
                                     say=pick.counted(say or (lambda *a, **k: None), step or (lambda *a: None), "weights", len(w0)))
        held = [dict(c, weight=float(x)) for c, x in zip(cols, w) if x > HELD]
        return {"builder": builder, "feasible": bool(feasible), "holdings": held, "left_out": left_out,
                "evaluation": evaluate(s, extra, rel, held, detail=False),
                "note": "fitted to these accounts and this list as given; cupel's own examples add screens and limits"}

    def build(self, book, builder, say=None, step=None):
        """A portfolio for the book's accounts, its strategies chosen and weighted as cupel builds its sample portfolios
        (pick.py): `withdrawal`, or `cagr_dd` with a worst fall of pick.MAX_DD. Returns {holdings, feasible}."""
        if builder not in ("withdrawal", "cagr_dd"):
            raise CoreError(f"a portfolio is built for withdrawal or cagr_dd, not {builder!r}")
        rel = self._release()
        s, extra = settings_of(book, rel.rates)
        held, ok, considered = pick.build(s, extra, rel, builder, SEED, say or (lambda *a, **k: None), step or (lambda *a: None))
        return {"builder": builder, "holdings": held, "feasible": ok, "considered": considered}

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
