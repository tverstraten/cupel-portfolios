"""The small test release the core's and the app's tests run on, and the figures expected of it.

    py core/tests/make_fixture.py           writes core/tests/release/ (manifest.json and the parts, in the format
                                            `py 4_book.py release` writes) and core/tests/expected.json
    py core/tests/make_fixture.py --check   makes them again in memory and says whether the files are the same

Synthetic runs, made from a fixed seed: no price, strategy or rating of cupel's is in it. The files are kept in the
repository, so CPython and Pyodide read the very same bytes; expected.json is what CPython computed from them, and
the other runtime is held to it (tests/test_core.py).
"""
import hashlib
import io
import json
import pathlib
import sys

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from cupel_core.api import Session  # noqa: E402

SEED = 20261005
# (run_id, sleeve, name, daily drift, daily deviation, sells short, first day offset)
RUNS = [(101, "CAD", "Canadian index fund, held", 0.00030, 0.009, False, 0),
        (102, "CAD", "Canadian momentum rotation", 0.00042, 0.011, False, 0),
        (103, "CAD", "Canadian bonds and gold, risk parity", 0.00018, 0.004, False, 30),
        (104, "CAD", "Canadian long/short value", 0.00025, 0.006, True, 0),
        (201, "USD", "US index fund, held", 0.00036, 0.010, False, 0),
        (202, "USD", "US trend following", 0.00030, 0.007, False, 0),
        (203, "USD", "US low volatility", 0.00028, 0.006, False, 60),
        (204, "USD", "US long/short momentum", 0.00022, 0.008, True, 0),
        # added at the end, so the draws of those above stay as they were: enough to build a portfolio from (pick.py)
        (105, "CAD", "Canadian dividend growers", 0.00032, 0.007, False, 0),
        (106, "CAD", "Canadian sector rotation", 0.00035, 0.009, False, 0),
        (107, "CAD", "Canadian index fund, held", 0.00031, 0.009, False, 0),
        (205, "USD", "US quality", 0.00034, 0.007, False, 0),
        (206, "USD", "US value", 0.00031, 0.008, False, 0),
        (207, "USD", "US leveraged trend", 0.00038, 0.010, False, 90)]
VARIATION_OF = {107: 101}             # a variation: another strategy's rule with something changed, under its name
NO_CANDIDATE = {204}                  # graded below B; every other run is one a portfolio may be built from
SIMULATED = {207: 90}                 # the days before its own that were rebuilt
# how each trades: (sold in a year over its equity, the median days held, the share of days it held something)
TRADES = {101: (0.0, None, 1.0), 102: (4.0, 60.0, 0.9), 103: (1.0, 380.0, 1.0), 104: (6.0, 25.0, 1.0),
          105: (0.5, 500.0, 1.0), 106: (2.0, 120.0, 1.0), 107: (0.0, None, 1.0), 205: (0.6, 450.0, 1.0),
          206: (0.9, 380.0, 1.0), 207: (5.0, 40.0, 0.8), 201: (0.0, None, 1.0), 202: (3.0, 90.0, 0.7), 203: (0.8, 400.0, 1.0), 204: (8.0, 20.0, 1.0)}
MECHANISMS = [("market_risk", "risk-based", None, "The assets' own premium", "paid for holding shares or bonds at all"),
              ("momentum", "behavioural", None, "Momentum", "what has risen keeps rising for a while"),
              ("time_series_momentum", "behavioural", "momentum", "Trend following", "holds each while its own price rises")]
WORKS = [("index fund", "market_risk"), ("trend", "time_series_momentum"), ("momentum", "momentum")]     # by a word of the name
FUTURES = [("bust", "Bust", "prices fall for two to three years"), ("price_war", "Price war", "the price of the same work keeps falling")]
EPISODES = [("bust", "made-up", "2015-06-01", "2016-11-01")]     # 18 months inside the runs' days
FIRST, LAST = "2010-01-04", "2025-12-31"

# the books the tests evaluate; BOOK is a Canadian household with a margin account, US a household in the US
BOOK = {"country": "CA", "margin": "on", "buying_power": 300000, "collateral": ["Margin", "TFSA"], "rebalance": "M",
        "years": 30, "ruin": 0.05, "inflation": 0.02,
        "accounts": [{"name": "RRSP", "type": "RRSP", "balance": 400000, "usd": 150000},
                     {"name": "TFSA", "type": "TFSA", "balance": 100000},
                     {"name": "Margin", "type": "MARGIN", "balance": 80000}],
        "holdings": [{"run": 101, "sleeve": "CAD", "lever": False, "weight": 0.25},
                     {"run": 102, "sleeve": "CAD", "lever": False, "weight": 0.20},
                     {"run": 103, "sleeve": "CAD", "lever": False, "weight": 35 / 58 - 0.45},
                     {"run": 104, "sleeve": "CAD", "lever": True, "weight": 0.10},
                     {"run": 102, "sleeve": "CAD", "lever": True, "weight": 0.08},
                     {"run": 201, "sleeve": "USD", "lever": False, "weight": 0.15},
                     {"run": 202, "sleeve": "USD", "lever": False, "weight": 15 / 58 - 0.15}]}
US_BOOK = {"country": "US", "margin": "off", "rebalance": "Q", "years": 25, "ruin": 0.05, "inflation": 0.025,
           "accounts": [{"name": "IRA", "type": "IRA", "balance": 300000},
                        {"name": "Roth", "type": "ROTH_IRA", "balance": 100000}],
           "holdings": [{"run": 201, "sleeve": "USD", "lever": False, "weight": 0.5},
                        {"run": 202, "sleeve": "USD", "lever": False, "weight": 0.3},
                        {"run": 203, "sleeve": "USD", "lever": False, "weight": 0.2}]}


def parquet_bytes(table):
    buf = io.BytesIO()
    pq.write_table(table, buf, compression="zstd")
    return buf.getvalue()


def build():
    """(the manifest, {part name: bytes}), deterministic: the data parts, and `reference.json`, the reference
    portfolios an app's self-check computes and compares (OPPORTUNITY-PLAN-APPS.md B8): what this very core computes
    from the data parts, shipped with them."""
    manifest, parts = data_parts()
    cases = expected(manifest, parts)["self_check"]
    parts["reference.json"] = json.dumps(cases, indent=1, sort_keys=True).encode("utf-8")
    manifest["parts"].append({"part": "reference.json", "sha256": hashlib.sha256(parts["reference.json"]).hexdigest(),
                              "bytes": len(parts["reference.json"])})
    return manifest, parts


def data_parts():
    """The manifest and the Parquet parts."""
    rng = np.random.default_rng(SEED)
    days = np.arange(np.datetime64(FIRST), np.datetime64(LAST) + 1)
    days = days[np.is_busday(days)]
    market = rng.normal(0.0003, 0.008, len(days))
    # `change`: each day's percentage change since the run's first day, the only form a release gives a curve in
    rows, eq_rows = [], {"run_id": [], "day": [], "change": [], "gross": [], "margin": []}
    for rid, sleeve, name, mu, sd, shorts, skip in RUNS:
        own = rng.normal(mu, sd, len(days))
        r = (0.5 * market + own) if not shorts else (own - 0.2 * market)
        d = days[skip:]
        eq = 100000 * np.cumprod(1 + r[skip:])
        gross = np.full(len(d), 1.6 if shorts else 1.0)
        rows.append(dict(run_id=rid, strategy_id=VARIATION_OF.get(rid, rid), variation_id=rid, sleeve=sleeve, name=name,
                         source="synthetic: core/tests/make_fixture.py", rules="# synthetic", published=None,
                         evidence_from=None, is_anchor=rid not in VARIATION_OF, finished_at="2026-10-05T00:00:00+00:00",
                         grade="C" if rid in NO_CANDIDATE else "B", evidence_status="inconclusive", fidelity="B", oos_years=0.0, shorts=shorts,
                         turnover=TRADES[rid][0], holding_days=TRADES[rid][1], time_in_market=TRADES[rid][2],
                         crypto=False, first_day=str(d[0]), last_day=str(d[-1]),
                         cagr=float((eq[-1] / eq[0]) ** (365.25 / (d[-1] - d[0]).astype(int)) - 1),
                         max_dd=float((1 - eq / np.maximum.accumulate(eq)).max()), fills=int(TRADES[rid][0] * 160),
                         instruments="named list" if "index fund" in name else "index members",
                         side="long/short" if shorts else "long-only"))
        eq_rows["run_id"] += [rid] * len(d)
        eq_rows["day"] += [x.astype(object) for x in d]
        eq_rows["change"] += ((eq / eq[0] - 1) * 100).tolist()
        eq_rows["gross"] += gross.tolist()
        eq_rows["margin"] += gross.tolist()
    fx = 1.25 + 0.1 * np.sin(np.arange(len(days)) / 400.0)
    months = np.unique(days.astype("datetime64[M]")).astype("datetime64[D]")
    mr = {"month": [], "sleeve": [], "prime": [], "rate": []}
    for i, m in enumerate(months):
        for sleeve, base in (("CAD", 3.0), ("USD", 3.5)):
            prime = base + 1.5 * np.sin(i / 30.0)
            mr["month"].append(m.astype(object)); mr["sleeve"].append(sleeve)
            mr["prime"].append(float(prime)); mr["rate"].append(float(prime + 1))
    parts = {
        "runs.parquet": parquet_bytes(pa.Table.from_pylist(rows)),
        "equity/0000101-0000207.parquet": parquet_bytes(pa.table({
            "run_id": pa.array(eq_rows["run_id"], pa.int32()), "day": pa.array(eq_rows["day"], pa.date32()),
            "change": pa.array(eq_rows["change"], pa.float64()), "gross": pa.array(eq_rows["gross"], pa.float64()),
            "margin": pa.array(eq_rows["margin"], pa.float64())})),
        "fx.parquet": parquet_bytes(pa.table({"day": pa.array([x.astype(object) for x in days], pa.date32()),
                                              "cad_per_usd": fx.tolist()})),
        "margin_rate.parquet": parquet_bytes(pa.table({"month": pa.array(mr["month"], pa.date32()), "sleeve": mr["sleeve"],
                                                       "prime": mr["prime"], "rate": mr["rate"]})),
    }
    # what a portfolio is built from, by currency, in name order as the builder has it; and the simulated years
    order = [r[0] for r in sorted(RUNS, key=lambda r: (r[2], r[0])) if r[0] not in NO_CANDIDATE]
    at = {rid: [i for i, x in enumerate(eq_rows["run_id"]) if x == rid] for rid in order}
    for sleeve in ("CAD", "USD"):
        rows_of = [i for rid in order for i in at[rid] if (rid < 200) == (sleeve == "CAD")]
        take = lambda k: [eq_rows[k][i] for i in rows_of]  # noqa: E731, B023
        parts[f"candidates/{sleeve}.parquet"] = parquet_bytes(pa.table({
            "run_id": pa.array(take("run_id"), pa.int32()), "day": pa.array(take("day"), pa.date32()),
            "change": pa.array(take("change"), pa.float64()), "margin": pa.array(take("margin"), pa.float64()),
            "margin_unknown": pa.array([False] * len(rows_of))}))
    # the simulated years join the run's first value: changes since that day too, the last of them 0
    sim = {"run_id": [], "day": [], "change": []}
    for rid, n in SIMULATED.items():
        back = np.cumprod(1 + rng.normal(0.0003, 0.01, n))
        sim["run_id"] += [rid] * n; sim["day"] += [x.astype(object) for x in days[:n]]
        sim["change"] += ((back / back[-1] - 1) * 100).tolist()
    parts["simulated.parquet"] = parquet_bytes(pa.table({
        "run_id": pa.array(sim["run_id"], pa.int32()), "day": pa.array(sim["day"], pa.date32()), "change": pa.array(sim["change"], pa.float64())}))
    # how each works: two mechanisms, the second a form of the first, and what each strategy is built as
    parts["mechanism/mechanisms.parquet"] = parquet_bytes(pa.Table.from_pylist([
        {"name": n, "kind": k, "parent": p, "title": t, "description": d, "ord": i} for i, (n, k, p, t, d) in enumerate(MECHANISMS)]))
    parts["mechanism/strategy_mechanisms.parquet"] = parquet_bytes(pa.Table.from_pylist([
        {"strategy_id": r[0], "sleeve": r[1], "view": "built", "mechanism": m} for r in RUNS if r[0] not in VARIATION_OF
        for m in [next((n for w, n in WORKS if w in r[2]), None)] if m]))
    # the futures as a release carries them (cupel's futures.tables): one with a past episode inside these runs' days
    # (made up, like the runs), one with none; no chance of either
    import datetime as dt
    parts["future/futures.parquet"] = parquet_bytes(pa.Table.from_pylist([
        {"name": n, "ord": i, "kind": "ai", "title": t, "about": a} for i, (n, t, a) in enumerate(FUTURES)]))
    parts["future/episodes.parquet"] = parquet_bytes(pa.table({
        "future": [e[0] for e in EPISODES], "name": [e[1] for e in EPISODES],
        "first_month": pa.array([dt.date.fromisoformat(e[2]) for e in EPISODES], pa.date32()),
        "last_month": pa.array([dt.date.fromisoformat(e[3]) for e in EPISODES], pa.date32())}))
    manifest = {"format": 2, "release_id": 1, "as_of": LAST, "rating_method": "fixture", "made_at": "2026-10-05 00:00:00",
                "base_release": None, "runs": len(RUNS),
                "parts": [{"part": k, "sha256": hashlib.sha256(v).hexdigest(), "bytes": len(v)} for k, v in parts.items()]}
    return manifest, parts


def expected(manifest, parts):
    """What the core computes from the fixture, under the runtime this is run in."""
    s = Session()
    s.open(manifest, parts.__getitem__)
    out = {"book": s.evaluate(BOOK), "us_book": s.evaluate(US_BOOK), "pools": s.pools(BOOK), "optimize": {}}
    for k in ("book", "us_book"):
        # the curve is held to its first, last and total, not kept day by day
        c = out[k].pop("curve")
        out[k]["curve_check"] = {"n": len(c["days"]), "first": c["equity"][0], "last": c["equity"][-1], "sum": sum(c["equity"])}
    for builder in ("withdrawal", "sortino", "cagr_dd", "equal"):
        got = s.optimize(BOOK, builder, [101, 102, 103, 104, 201, 202, 203], starts=2, max_dd=0.35)
        out["optimize"][builder] = {"feasible": got["feasible"], "holdings": got["holdings"], "convert": got["convert"],
                                    "withdrawal": got["evaluation"].get("withdrawal"), "cagr": got["evaluation"].get("cagr")}
    out["build"] = {"book": s.build(BOOK, "withdrawal"), "us_book": s.build(US_BOOK, "cagr_dd")}
    keep = ("withdrawal", "withdrawal_flat", "cagr", "sortino", "max_drawdown", "final")
    out["self_check"] = [{"name": "a Canadian household with a margin account", "book": BOOK,
                          "expect": {k: out["book"][k] for k in keep}},
                         {"name": "a US household, quarterly", "book": US_BOOK,
                          "expect": {k: out["us_book"][k] for k in keep}}]
    return out


def same_table(a, b):
    """Whether two tables have the same columns and rows: floats to 1e-12 of their size (Windows' and Linux's math
    libraries differ in a sine's last digit), everything else exactly."""
    if not a.schema.equals(b.schema) or a.num_rows != b.num_rows:
        return False
    for name in a.column_names:
        x, y = a[name], b[name]
        if pa.types.is_floating(x.type):
            if x.null_count or y.null_count:
                if x.is_null().to_pylist() != y.is_null().to_pylist():
                    return False
            if not np.allclose(x.to_numpy(), y.to_numpy(), rtol=1e-12, atol=0, equal_nan=True):
                return False
        elif not x.equals(y):
            return False
    return True


def same_release(manifest, parts, folder):
    """Whether the release in `folder` holds what `build()` makes: the same parts with the same rows
    (same_table). (Not the same bytes: a Parquet file names the library version that wrote it, so another version of
    pyarrow writes other bytes for the same table. The files in the repository are the ones every test reads; this says they are this script's.)"""
    kept = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    names = lambda m: {**m, "parts": [p["part"] for p in m["parts"]]}  # noqa: E731
    if names(kept) != names(manifest):
        return False
    for k, v in parts.items():
        have = (folder / k).read_bytes()
        if k.endswith(".parquet"):
            if not same_table(pq.read_table(io.BytesIO(have)), pq.read_table(io.BytesIO(v))):
                return False
        elif json.loads(have) != json.loads(v):
            return False
    return True


def main():
    manifest, parts = build()
    exp = json.dumps(expected(manifest, parts), indent=1, sort_keys=True)
    rel = HERE / "release"
    if "--check" in sys.argv:
        same = same_release(manifest, parts, rel) \
            and json.loads((HERE / "expected.json").read_text(encoding="utf-8")) == json.loads(exp)
        print("the files are what this script makes" if same else "the files differ from what this script makes")
        sys.exit(0 if same else 1)
    for k, v in parts.items():
        (rel / k).parent.mkdir(parents=True, exist_ok=True)
        (rel / k).write_bytes(v)
    (rel / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8", newline="\n")
    (HERE / "expected.json").write_text(exp, encoding="utf-8", newline="\n")
    print(f"release: {len(parts)} parts, {sum(len(v) for v in parts.values()):,} bytes; expected.json: {len(exp):,} characters")


if __name__ == "__main__":
    main()
