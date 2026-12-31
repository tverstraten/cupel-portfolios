"""The core's tests, run under CPython (pytest) and under Pyodide (core/tests/run_pyodide.mjs, which calls every
test_ function here): the same figures in both, from the same release files (OPPORTUNITY-PLAN-APPS.md A1, A2, A3).

Plain functions with plain asserts and no fixtures, so both runners can call them. A figure is compared with
expected.json (what CPython computed, make_fixture.py) to REL, and a difference is reported with its size.
"""
import copy
import json
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
REL = 1e-9          # two runtimes, the same code and data: rounding only


def load():
    from cupel_core.api import Session
    manifest = json.loads((HERE / "release" / "manifest.json").read_text(encoding="utf-8"))
    s = Session()
    s.open(manifest, lambda part: (HERE / "release" / part).read_bytes())
    return s, manifest, json.loads((HERE / "expected.json").read_text(encoding="utf-8"))


def differences(got, want, path="", out=None):
    """Every place two results differ by more than REL: [(where, got, want, by)]."""
    out = [] if out is None else out
    if isinstance(want, dict):
        for k in want:
            if not isinstance(got, dict) or k not in got:
                out.append((f"{path}.{k}", "missing", want[k], None))
            else:
                differences(got[k], want[k], f"{path}.{k}", out)
        for k in (got if isinstance(got, dict) else {}):
            if k not in want:
                out.append((f"{path}.{k}", got[k], "not expected", None))
    elif isinstance(want, list):
        if not isinstance(got, list) or len(got) != len(want):
            out.append((path, f"{len(got) if isinstance(got, list) else got} items", f"{len(want)} items", None))
        else:
            for i, (g, w) in enumerate(zip(got, want)):
                differences(g, w, f"{path}[{i}]", out)
    elif isinstance(want, float) and isinstance(got, (int, float)) and not isinstance(got, bool):
        if abs(got - want) > REL * max(1.0, abs(want)):
            out.append((path, got, want, got - want))
    elif got != want:
        out.append((path, got, want, None))
    return out


def checked(result):
    r = dict(result)
    c = r.pop("curve")
    r["curve_check"] = {"n": len(c["days"]), "first": c["equity"][0], "last": c["equity"][-1], "sum": sum(c["equity"])}
    return r


def book():
    from make_fixture import BOOK
    return copy.deepcopy(BOOK)


def raises(fn, *words):
    from cupel_core.settings import CoreError
    try:
        fn()
    except CoreError as e:
        assert all(w in str(e) for w in words), f"said {e!s}, not {words}"
        return str(e)
    raise AssertionError(f"nothing was refused; expected {words}")


def test_the_release_is_read_and_every_part_checked():
    s, manifest, _ = load()
    assert len(s.rel.runs) == manifest["runs"] == 14
    cat = s.catalogue()
    assert [r["run_id"] for r in cat] == sorted(s.rel.runs) and all(isinstance(r["name"], str) for r in cat)
    days, eq, margin = s.rel.curve(104)
    assert len(days) == len(eq) == len(margin) and str(days[0]) == "2010-01-04" and float(margin[0]) == 1.6
    assert set(s.rel.rates) == {"CAD", "USD"}


def test_a_changed_part_is_refused_and_the_release_in_hand_is_kept():
    from cupel_core.api import Session
    s, manifest, _ = load()
    part = "equity/0000101-0000207.parquet"
    good = (HERE / "release" / part).read_bytes()
    flipped = good[:1000] + bytes([good[1000] ^ 1]) + good[1001:]
    other = Session()
    raises(lambda: other.open(manifest, lambda p: flipped if p == part else (HERE / "release" / p).read_bytes()), "checksum")
    assert other.rel is None
    raises(lambda: other.open(manifest, lambda p: good[:-1] if p == part else (HERE / "release" / p).read_bytes()), "bytes")
    raises(lambda: s.open(manifest, lambda p: flipped if p == part else (HERE / "release" / p).read_bytes()), "checksum")
    assert s.rel is not None and len(s.rel.runs) == 14                      # the one it had is still the one in hand
    raises(lambda: Session().open(dict(manifest, format=99), lambda p: b""), "format")
    raises(lambda: Session().catalogue(), "no release")


def test_a_us_pool_is_not_called_registered():
    from cupel_core.accounts import pool_label
    assert pool_label(("USD", False), "USD") == "USD"
    assert pool_label(("USD", False)) == "USD registered" and pool_label(("CAD", True)) == "CAD margin"


def test_account_types_are_the_countrys():
    from cupel_core import api
    from cupel_core.accounts import account
    assert sorted(t["type"] for t in api.account_types("CA")) == ["LIF", "MARGIN", "RRSP", "TFSA"]
    assert sorted(t["type"] for t in api.account_types("US")) == ["BROKERAGE", "IRA", "ROTH_IRA"]
    assert [t["type"] for t in api.account_types("CA") if t["may_lever"]] == ["MARGIN"]
    assert account("a", "MARGIN", 10)[3:5] == (True, True) and account("a", "TFSA", 10)[3:5] == (False, False)
    raises(lambda: account("a", "IRA", 10, country="CA"), "not an account type of CA")
    raises(lambda: account("a", "RRSP", 10, country="US"), "not an account type of US")
    raises(lambda: account("a", "RRSP", 0), "more than zero")
    raises(lambda: account("a", "RRSP", 10, usd=11), "US dollars")
    assert account("a", "IRA", 10, country="US")[5] == 10.0                # a US account is all US dollars


def test_the_pools_are_the_accounts_money():
    s, _, exp = load()
    got = s.pools(book())
    assert not differences(got, exp["pools"]), differences(got, exp["pools"])
    assert abs(sum(p["share"] for p in got["pools"]) - 1) < 1e-12 and got["capital"] == 580000.0
    assert got["margin_most"] == 300000 - 80000


def test_the_book_as_entered_gives_the_expected_figures():
    s, _, exp = load()
    for name, b in (("book", book()), ("us_book", exp["self_check"][1]["book"])):
        got = checked(s.evaluate(b))
        d = differences(got, exp[name])
        assert not d, f"{name}: {len(d)} figures differ, the first {d[:3]}"
    e = exp["book"]
    assert e["breaks"] == [] and e["cash"] == {} and 0 < e["withdrawal"] < 0.2 and e["currency"] == "CAD"
    assert exp["us_book"]["currency"] == "USD"


def test_the_range_of_futures_is_the_withdrawals():
    s, _, _ = load()
    r = s.evaluate(book())
    mc = r["monte_carlo"]
    assert len(mc["fan"]) == mc["years"] + 1 and mc["fan"][0]["q"] == [580000.0] * 5
    # the withdrawal is the most that leaves at most `ruin` of the paths ruined: the fan, paying it, shows that share
    assert abs(mc["fan"][-1]["ruined"] - mc["ruin"]) <= 1.5 / mc["paths"]
    assert all(a["q"] == sorted(a["q"]) for a in mc["fan"])
    assert 0 <= r["withdrawal_amount"] - mc["fan"][1]["withdrawal"] < 2       # in whole dollars, as the website draws it
    assert r["withdrawal_flat"] > r["withdrawal"]                          # no yearly rise pays more at the start


def test_a_broken_rule_is_said_and_the_book_is_not_changed():
    s, _, _ = load()
    b = book()
    b["holdings"][0]["weight"] += 0.05                                     # the registered accounts above their money
    r = s.evaluate(b)
    assert [x["rule"] for x in r["breaks"]] == ["borrow"] and "cannot borrow" in r["breaks"][0]["what"]
    assert r["holdings"][0]["weight"] == b["holdings"][0]["weight"]         # as entered
    b = book()
    b["holdings"][1] = {"run": 104, "sleeve": "CAD", "lever": False, "weight": 0.20}     # a short seller, registered
    assert "short" in [x["rule"] for x in s.evaluate(b)["breaks"]]
    b = book()
    b["margin"] = "off"                                                    # the margin accounts still hold 18% on 13.8%
    assert "margin" in [x["rule"] for x in s.evaluate(b)["breaks"]]
    b = book()
    b["buying_power"] = 90000                                              # barely above the margin account itself
    assert {"margin", "buying_power"} & {x["rule"] for x in s.evaluate(b)["breaks"]}


def test_money_not_invested_is_cash_and_earns_nothing():
    s, _, _ = load()
    b = book()
    full = s.evaluate(b, detail=False)
    b["holdings"] = [h for h in b["holdings"] if h["sleeve"] == "CAD"] + [
        {"run": 201, "sleeve": "USD", "lever": False, "weight": 0.10}]      # of the 25.9% in US dollars
    part = s.evaluate(b, detail=False)
    assert list(part["cash"]) == ["USD registered"] and abs(part["cash"]["USD registered"] - (15 / 58 - 0.10)) < 1e-12
    assert part["breaks"] == [] and part["cagr"] < full["cagr"]


def test_what_cannot_be_computed_is_refused_in_words():
    s, _, _ = load()
    b = book()
    b["holdings"][0]["run"] = 999
    raises(lambda: s.evaluate(b), "999", "not in this release")
    b = book()
    b["holdings"][0]["sleeve"] = "USD"
    raises(lambda: s.evaluate(b), "CAD run")
    b = book()
    b["accounts"] = [a for a in b["accounts"] if a["type"] != "MARGIN"]
    b["collateral"] = ["TFSA"]
    raises(lambda: s.evaluate(b), "CAD margin")
    b = book()
    b["holdings"] = []
    raises(lambda: s.evaluate(b), "holds nothing")
    b = book()
    b["country"] = "FR"
    raises(lambda: s.evaluate(b), "Canada and the United States")
    b = book()
    b["accounts"][1]["name"] = "RRSP"
    raises(lambda: s.evaluate(b), "same name")


def test_the_optimizer_gives_the_expected_weights():
    s, _, exp = load()
    runs = [101, 102, 103, 104, 201, 202, 203]
    for builder in ("withdrawal", "sortino", "cagr_dd", "equal"):
        said = []
        got = s.optimize(book(), builder, runs, starts=2, max_dd=0.35, say=lambda *a, **k: said.append(a[0]))
        want = exp["optimize"][builder]
        have = {"feasible": got["feasible"], "holdings": got["holdings"], "convert": got["convert"],
                "withdrawal": got["evaluation"]["withdrawal"], "cagr": got["evaluation"]["cagr"]}
        # weights come out of an iterative fit: the two runtimes' arithmetic libraries may round a step apart
        d = [x for x in differences(have, want) if x[3] is None or abs(x[3]) > 1e-6]
        assert not d, f"{builder}: {d[:3]}"
        assert got["feasible"] and got["evaluation"]["breaks"] == [], (builder, got["evaluation"]["breaks"])
        assert builder == "equal" or sum("/2:" in x for x in said) == 2     # its progress, a line a start
    best = exp["optimize"]
    assert best["withdrawal"]["withdrawal"] >= max(best[b]["withdrawal"] for b in best) - 1e-9
    assert best["withdrawal"]["withdrawal"] > exp["book"]["withdrawal"]


def test_a_holding_joins_on_its_tradable_from_date_and_what_could_be_traded_holds_everything_before():
    import numpy as np
    from cupel_core import book as B
    s, _, _ = load()
    # run 103 could not be traded on the book's first day: the book is not cut short for it, and it is said
    got = s.evaluate(book(), detail=False)
    assert got["first_day"] == "2010-01-04", got["first_day"]
    assert [(j["run"], j["tradable_from"]) for j in got["joins"]] == [(103, "2010-02-15")], got["joins"]
    # until the first rebalance after that date the book is the one without it, its weight held by the rest of its
    # pool in proportion to their weights
    b = book()
    w103 = b["holdings"][2]["weight"]
    rest = b["holdings"][0]["weight"] + b["holdings"][1]["weight"]
    for h in b["holdings"][:2]:
        h["weight"] *= (rest + w103) / rest
    del b["holdings"][2]
    alone = s.evaluate(b, detail=False)
    assert alone["joins"] == []
    n = sum(d < "2010-03-01" for d in got["curve"]["days"])
    assert n > 30 and got["curve"]["days"][:n] == alone["curve"]["days"][:n]
    assert np.allclose(got["curve"]["equity"][:n], alone["curve"]["equity"][:n], rtol=1e-12)
    assert not np.allclose(got["curve"]["equity"][n:n + 40], alone["curve"]["equity"][n:n + 40], rtol=1e-9)
    # a pool whose only holding has a later date starts there: nothing could be held in it before
    from make_fixture import US_BOOK
    u = copy.deepcopy(US_BOOK)
    u["holdings"] = [{"run": 203, "sleeve": "USD", "lever": False, "weight": 1.0}]
    only = s.evaluate(u, detail=False)
    assert only["first_day"] == "2010-03-29" and only["joins"] == [], (only["first_day"], only["joins"])
    # the optimizer's limits by years of a strategy's own history: under 3 not a candidate, then 5%, 10%, none
    day = np.datetime64
    assert B.young_most(day("2020-01-01"), day("2022-06-01")) == 0.0
    assert B.young_most(day("2020-01-01"), day("2024-06-01")) == 0.05
    assert B.young_most(day("2020-01-01"), day("2027-06-01")) == 0.10
    assert B.young_most(day("2010-01-01"), day("2025-12-31")) is None
    found = s.optimize(book(), "withdrawal", [101, 102, 103, 104, 201, 202, 203], starts=1)
    assert found["left_out"] == [] and found["evaluation"]["first_day"] == "2010-01-04"


def test_the_optimizer_keeps_the_accounts_rules():
    s, _, _ = load()
    got = s.optimize(book(), "withdrawal", [101, 104, 201], starts=1)
    assert all(h["lever"] for h in got["holdings"] if h["run"] == 104)     # a short seller only where shorting is allowed
    raises(lambda: s.optimize(book(), "withdrawal", [101, 102]), "USD registered", "nothing to hold")
    raises(lambda: s.optimize(book(), "cagr_dd", [101, 201]), "max_dd")
    raises(lambda: s.optimize(book(), "best", [101, 201]), "not a builder")
    raises(lambda: s.optimize(book(), "equal", []), "no strategies")


def test_the_self_check_passes_and_fails_on_one_altered_value():
    s, _, exp = load()
    ok = s.self_check(exp["self_check"])
    assert [c["ok"] for c in ok] == [True, True], ok
    cases = copy.deepcopy(exp["self_check"])
    cases[1]["expect"]["withdrawal"] *= 1 + 1e-6
    bad = s.self_check(cases)
    assert [c["ok"] for c in bad] == [True, False]
    assert bad[1]["differences"][0]["figure"] == "withdrawal" and abs(bad[1]["differences"][0]["by"]) > 0
    cases[0]["book"]["holdings"][0]["run"] = 999
    assert s.self_check(cases)[0]["differences"][0]["figure"] == "error"


def test_two_books_computed_side_by_side_share_nothing():
    s, _, exp = load()
    from cupel_core import book as B
    from cupel_core.api import settings_of
    us = exp["self_check"][1]["book"]
    s1, _ = settings_of(book(), s.rel.rates)
    s2, _ = settings_of(us, s.rel.rates)
    assert (s1.rebalance, s1.mc_years, s1.ccy) == ("M", 30, "CAD") and (s2.rebalance, s2.mc_years, s2.ccy) == ("Q", 25, "USD")
    a1 = s.evaluate(book(), detail=False)
    a2 = s.evaluate(us, detail=False)
    again = s.evaluate(book(), detail=False)
    assert a1 == again and a1["withdrawal"] != a2["withdrawal"]
    assert not hasattr(B, "REBALANCE") and not hasattr(B, "POOL_KEYS")       # the core has no settings of its own


def test_the_fixture_files_are_what_the_script_makes():
    """Under CPython only (Pyodide has the files, not the means to remake them bit for bit): the release and the
    expected figures in the repository are what make_fixture.py makes today."""
    import sys
    if sys.platform == "emscripten":
        return
    import make_fixture
    manifest, parts = make_fixture.build()
    assert make_fixture.same_release(manifest, parts, HERE / "release")
    d = differences(make_fixture.expected(manifest, parts), json.loads((HERE / "expected.json").read_text(encoding="utf-8")))
    assert not d, d[:3]


def taxed(run, accounts=None, country="US", rebalance="none", tax=None, holding="USD", lever=False, **trades):
    """(the evaluation of one run held whole, what it was) with how the run trades changed."""
    s, _, _ = load()
    s.rel.runs[run].update(trades)
    b = {"country": country, "rebalance": rebalance, "accounts": accounts or [{"name": "a", "type": "BROKERAGE", "balance": 1000}],
         "tax": {"yield_usd": 0, **(tax or {})}, "holdings": [{"run": run, "sleeve": holding, "lever": lever, "weight": 1.0}]}
    return s, s.evaluate(b, detail=False)


def year_values(r):
    """The curve's value at the start and on the last day of each calendar year."""
    d, v = r["curve"]["days"], r["curve"]["equity"]
    return [v[0]] + [v[i] for i in range(len(d)) if i == len(d) - 1 or d[i + 1][:4] != d[i][:4]]


def test_tax_a_strategy_that_never_sells_owes_only_when_it_is_cashed():
    _, r = taxed(201)
    a = r["after_tax"]
    assert abs(a["drag"]) < 1e-12 and a["paid"]["gains"] == 0 and abs(a["final"] - r["final"]) < 1e-6
    assert abs(a["final_cashed"] - (r["final"] - 0.15 * (r["final"] - 1000))) < 1e-6


def test_tax_a_strategy_that_sells_all_the_time_is_taxed_on_each_years_gain_less_past_losses():
    for days, rate in ((10.0, 0.22), (400.0, 0.15)):
        _, r = taxed(204 if days < 100 else 202, turnover=1e7, holding_days=days, shorts=False)
        v, money, carried, paid = year_values(r), 1000.0, 0.0, 0.0
        for x, y in zip(v, v[1:]):
            gain = money * (y / x - 1)
            money += gain
            carried += gain
            if carried > 0:
                money -= carried * rate
                paid += carried * rate
                carried = 0.0
        a = r["after_tax"]
        assert abs(a["final"] - money) < 0.01 and abs(a["paid"]["gains"] - paid) < 0.01, (a["final"], money, a["paid"], paid)
        assert a["drag"] > 0


def test_tax_dividends_are_taxed_at_the_accounts_countrys_rate():
    # no gain is realized: only the dividends' tax is paid. In Canada a US dividend is income, a Canadian one is not
    margin = [{"name": "m", "type": "MARGIN", "balance": 1000}]
    out = {}
    for run, sleeve, usd in ((101, "CAD", 0), (201, "USD", 1000)):
        _, r = taxed(run, [dict(margin[0], usd=usd)], "CA", holding=sleeve, lever=True, tax={"yield_cad": 0.02, "yield_usd": 0.02})
        a = r["after_tax"]
        out[sleeve] = a["drag"] / (1 + r["cagr"])
    # to 5%: a dividend is a share of the money at the month's start, and its tax is paid at the year's end
    assert abs(out["CAD"] / (0.02 * 0.0639) - 1) < 0.05 and abs(out["USD"] / (0.02 * 0.2965) - 1) < 0.05, out


def test_tax_by_account():
    both = lambda kind, country, **k: taxed(201, [dict({"name": "a", "type": kind, "balance": 1000}, **k)], country,  # noqa: E731
                                            tax={"yield_usd": 0.02}, turnover=5.0, holding_days=20.0)[1]
    for kind, country, k, out in (("IRA", "US", {}, 0.22), ("ROTH_IRA", "US", {}, 0.0), ("RRSP", "CA", {"usd": 1000}, 0.2965)):
        r = both(kind, country, **k)
        a = r["after_tax"]
        assert abs(a["drag"]) < 1e-12 and abs(a["final_cashed"] / a["final"] - (1 - out)) < 1e-12, kind
        assert abs(a["withdrawal"] - r["withdrawal"] * (1 - out)) < 1e-12, kind
    r = both("TFSA", "CA", usd=1000)
    a = r["after_tax"]
    assert abs(a["drag"] / (1 + r["cagr"]) / (0.02 * 0.15) - 1) < 0.05 and a["final_cashed"] == a["final"] and a["paid"]["withheld"] > 0


def test_tax_rates_are_checked_and_data_that_cannot_say_is_said():
    s, _, _ = load()
    raises(lambda: s.evaluate(dict(book(), tax={"income": 1.2})), "tax rate")
    assert s.evaluate(dict(book(), tax={"gains": 0.1}))["after_tax"]["rates"].get("gains") is None    # the US's rate, in a Canadian book
    del s.rel.runs[101]["turnover"]
    assert s.evaluate(book())["after_tax"] == {"missing": ["Canadian index fund, held"]}


def test_a_release_opened_lazily_gives_the_same_figures_and_says_what_is_not_here():
    from cupel_core.api import Session
    s, manifest, _ = load()
    asked, here = [], set()

    def part(p):
        asked.append(p)
        if p.startswith("equity/") and p not in here:
            raise FileNotFoundError(p)
        return (HERE / "release" / p).read_bytes()
    lazy = Session()
    lazy.open(manifest, part, lazy=True)
    assert not any(p.startswith("equity/") for p in asked) and "rules" not in lazy.catalogue()[0]
    raises(lambda: lazy.evaluate(book()), "have not been downloaded")
    here.add("equity/0000101-0000207.parquet")
    d = differences(lazy.evaluate(book()), s.evaluate(book()))
    assert not d, d[:3]


def test_a_portfolio_is_built_for_the_accounts_within_every_limit():
    s, _, _ = load()
    want = json.loads((HERE / "expected.json").read_text(encoding="utf-8"))
    for key, builder in (("book", "withdrawal"), ("us_book", "cagr_dd")):
        b = json.loads(json.dumps(want["self_check"][0 if key == "book" else 1]["book"]))
        got = s.build(b, builder)
        assert got["feasible"]
        # another runtime's last digits may end the fit at a slightly different mix: what it is worth is the same
        a, e = (s.evaluate(after(b, x), detail=False) for x in (got, want["build"][key]))
        k = "withdrawal" if builder == "withdrawal" else "cagr"
        assert abs(a[k] - e[k]) < 5e-4, (a[k], e[k])
        assert not a["breaks"], a["breaks"]
        held, by = sum(h["weight"] for h in got["holdings"]), {}
        for h in got["holdings"]:
            assert h["run"] != 204                                             # graded below B: never chosen
            sid = s.rel.runs[h["run"]]["strategy_id"]
            by[sid] = by.get(sid, 0) + h["weight"]
        assert max(by.values()) <= 0.2 * held + 1e-6, by                       # a strategy and its variations together
        if builder == "cagr_dd":
            assert a["max_drawdown"] <= 0.25 + 1e-6
    assert want["build"]["book"]["convert"] and not want["build"]["us_book"]["convert"]
    raises(lambda: s.build(b, "sortino"), "withdrawal or cagr_dd")


def test_data_without_candidates_or_whose_candidates_are_not_here_says_so():
    from cupel_core.api import Session
    s, manifest, _ = load()
    b = json.loads((HERE / "expected.json").read_text(encoding="utf-8"))["self_check"][1]["book"]
    old, gone = Session(), Session()
    read = lambda p: (HERE / "release" / p).read_bytes()  # noqa: E731
    old.open(dict(manifest, parts=[p for p in manifest["parts"] if "candidates/" not in p["part"]]), read, lazy=True)
    raises(lambda: old.build(b, "withdrawal"), "needs newer data")

    def part(p):
        if p.startswith("candidates/"):
            raise FileNotFoundError(p)
        return read(p)
    gone.open(manifest, part, lazy=True)
    raises(lambda: gone.build(b, "withdrawal"), "have not been downloaded")


def test_a_run_with_simulated_years_has_them_in_the_results_and_it_is_said():
    s, _, _ = load()
    b = json.loads((HERE / "expected.json").read_text(encoding="utf-8"))["self_check"][1]["book"]
    b["holdings"] = [{"run": 201, "sleeve": "USD", "lever": False, "weight": 0.5}, {"run": 207, "sleeve": "USD", "lever": False, "weight": 0.5}]
    r = s.evaluate(b, detail=False)
    j = r["joins"]
    assert r["first_day"] == "2010-01-04" and [(x["run"], x["simulated_from"]) for x in j] == [(207, "2010-01-04")]
    assert j[0]["tradable_from"] == str(s.rel.curve(207)[0][0]) > j[0]["simulated_from"]
    with_sim = s.rel.with_simulated(207)[1]
    real = s.rel.curve(207)[1]
    assert abs(with_sim[len(with_sim) - len(real) - 1] / real[0] - 1) < 1e-9    # they join the run's first day


def test_the_core_says_which_step_it_is_at_and_never_goes_back():
    s, _, _ = load()
    b = json.loads((HERE / "expected.json").read_text(encoding="utf-8"))["self_check"][1]["book"]
    got = []
    built = s.build(b, "withdrawal", step=lambda *a: got.append(a))
    s.evaluate(dict(b, holdings=built["holdings"]), step=lambda *a: got.append(a))
    order = ["compare", "choose", "weights", "figures", "each"]
    at = [(order.index(a[0]), a[1] if len(a) > 1 else 0) for a in got]
    assert at == sorted(at) and [k for k in order if any(a[0] == k for a in got)] == order, got
    assert ("weights", 3, 3) in got and ("each", len(built["holdings"]) - 1, len(built["holdings"])) in got
    got.clear()
    s.optimize(b, "withdrawal", [201, 202, 203], step=lambda *a: got.append(a))
    assert got == [("weights", k, 3) for k in range(4)], got


def test_the_figures_of_a_curve_are_the_websites():
    import numpy as np
    from cupel_core.stats import measures
    days = np.array(["2020-12-30", "2020-12-31", "2021-01-29", "2021-02-26", "2021-12-31", "2022-01-31"], "datetime64[D]")
    m = measures(np.array([100.0, 110, 99, 88, 121, 108.9]), days)
    near = lambda a, b: abs(a - b) < 1e-12  # noqa: E731
    assert near(m["total_return"], 0.089) and near(m["max_dd"], 0.2) and near(m["calmar"], m["cagr"] / 0.2)
    assert (m["max_dd_peak"], m["max_dd_trough"], m["max_dd_recovered"]) == ("2020-12-31", "2021-02-26", "2021-12-31")
    assert (m["best_year"], m["worst_year"]) == ("2020", "2022") and near(m["best_year_return"], 0.1) and near(m["worst_year_return"], -0.1)
    assert m["months"] == 5 and near(m["positive_months"], 2 / 5)
    assert (m["under_days"], m["under_from"], m["under_to"], m["still_under"]) == (365, "2020-12-31", "2021-12-31", False)
    r = np.array([0.1, -0.1, 88 / 99 - 1, 121 / 88 - 1, -0.1])
    a = np.sqrt(5 / (397 / 365.25))
    assert near(m["volatility"], r.std() * a) and near(m["sharpe"], r.mean() / r.std() * a)
    assert measures(np.array([0.0, 1.0]), days[:2]) is None
    gone = measures(np.array([100.0, 50, 0, 0, 0, 0]), days)
    assert gone["total_return"] == -1 and gone["cagr"] == -1 and gone["last"] == "2021-01-29"


def test_the_results_say_what_could_be_traded_and_what_each_strategy_adds():
    s, _, _ = load()
    b = book()
    e = s.evaluate(b)
    assert abs(sum(x["weight"] for x in e["strategies"]) - sum(h["weight"] for h in b["holdings"])) < 1e-12
    assert len(e["strategies"]) == len({h["run"] for h in b["holdings"]})
    for x in e["strategies"]:
        assert x["adds_lo"] <= x["adds_hi"] and x["moves_with"] >= 1
        assert x["moves_with"] > 1 or x["together_adds"] == x["adds"]
    t = e["tradable"]
    assert t["steps"][0]["from"] == e["first_day"] and abs(sum(t["average"].values()) - 1) < 1e-12
    assert all(abs(q["traded"] + q["simulated"] + q["filled"] - 1) < 1e-9 for q in t["steps"])
    assert {x["run"] for x in t["late"]} <= {j["run"] for j in e["joins"]}
    assert abs(e["invested"] - sum(h["weight"] for h in b["holdings"]) * e["curve"]["equity"][0]) < 1e-6
    f = e["figures"]
    assert (f["cagr"], f["max_dd"], f["under_days"]) == (e["cagr"], e["max_drawdown"], e["under_water_days"])


def all_cad(**more):
    return dict({"country": "CA", "margin": "off", "buying_power": 0, "collateral": [], "rebalance": "M", "years": 30, "ruin": 0.05,
                 "inflation": 0.02, "accounts": [{"name": "TFSA", "type": "TFSA", "balance": 100000},
                                                 {"name": "RRSP", "type": "RRSP", "balance": 400000}]}, **more)


def after(b, got):
    return dict(b, holdings=got["holdings"], accounts=[dict(a, convert=got["convert"].get(a["name"], 0)) for a in b["accounts"]])


def test_dollars_are_converted_where_that_is_better():
    s, _, _ = load()
    b = all_cad()
    never = dict(b, accounts=[dict(a, may_convert=False) for a in b["accounts"]])
    for builder, k in (("withdrawal", "withdrawal_amount"), ("cagr_dd", "final")):
        free, held = s.build(b, builder), s.build(never, builder)
        assert free["feasible"] and free["convert"] and not held["convert"]
        a, e = s.evaluate(after(b, free), detail=False), s.evaluate(dict(never, holdings=held["holdings"]), detail=False)
        assert not a["breaks"] and a[k] > e[k] * 1.01, (builder, a[k], e[k])
        assert any(h["sleeve"] == "USD" for h in free["holdings"])
    # the RRSP first: it has no US tax on dividends
    assert set(free["convert"]) == {"RRSP"} or free["convert"]["RRSP"] == 400000


def test_what_converting_costs_is_paid_and_lessens_it():
    s, _, _ = load()
    b = all_cad()
    free, dear = s.build(b, "withdrawal"), s.build(dict(b, convert_fee=0.6), "withdrawal")
    assert sum(dear["convert"].values()) < sum(free["convert"].values())
    one = dict(b, convert_fee=0.02, accounts=[dict(b["accounts"][1], convert=100000, usd=50000)])
    p = s.pools(one)
    assert abs(p["capital"] - 398000) < 1e-6 and abs(next(x["amount"] for x in p["pools"] if x["sleeve"] == "USD") - 148000) < 1e-6
    raises(lambda: s.pools(dict(one, accounts=[dict(one["accounts"][0], convert=360000)])), "what is converted")


def test_which_accounts_may_convert():
    s, _, _ = load()
    b = book()                                        # its TFSA backs the borrowing; its margin account is never converted
    assert s.pools(b)["may_convert"] == {"RRSP": 250000.0}
    assert set(s.pools(dict(b, margin="off"))["may_convert"]) == {"RRSP", "TFSA"}
    assert s.pools(all_cad(accounts=[{"name": "RRSP", "type": "RRSP", "balance": 1000, "may_convert": False}]))["may_convert"] == {}


def test_the_amounts_for_strategies_held_convert_too():
    s, _, _ = load()
    b = all_cad()
    got = s.optimize(b, "withdrawal", [101, 103, 205, 206], starts=2)
    assert got["feasible"] and sum(got["convert"].values()) > 0
    assert abs(got["evaluation"]["withdrawal"] - s.evaluate(after(b, got), detail=False)["withdrawal"]) < 1e-12
    assert {p["sleeve"] for p in got["pools"]} >= {h["sleeve"] for h in got["holdings"]}
    # the same amount in each, in either currency; and all of it converted when every strategy is a US one
    equal = s.optimize(b, "equal", [101, 205, 206, 201])
    assert sum(equal["convert"].values()) == 375000 and all(abs(h["weight"] - 0.25) < 1e-9 for h in equal["holdings"])
    assert sum(s.optimize(b, "equal", [205, 206])["convert"].values()) == 500000
    assert s.optimize(b, "equal", [101, 102])["convert"] == {}


def test_the_fits_gradients_when_the_split_is_open():
    import numpy as np
    from cupel_core import book as B
    from cupel_core.api import settings_of
    from cupel_core.convert import Convert
    from cupel_core.evaluate import book_arrays
    s, _, _ = load()
    st, _ = Convert(dict(book(), convert_fee=0.01), lambda b: settings_of(b, s.rel.rates)).open()
    cols = [{"run": r, "sleeve": k[0], "lever": k[1], "weight": 0.0} for r in (101, 102, 201, 207) for k in st.pool_keys if (r < 200) == (k[0] == "CAD")]
    days, units, pools, mfac = book_arrays(st, s.rel, cols)
    fit, paths = B.Rebalanced(st, units, days, pools, mfac), B.Paths(st, len(B.month_ends(days)) - 1)
    w, h = np.random.default_rng(1).dirichlet(np.ones(len(cols))), 1e-6
    for f in (lambda w: fit.withdrawal(w, paths)[:2], fit.sortino, lambda w: fit.growth_and_drawdown(w)[:2],
              lambda w: fit.growth_and_drawdown(w)[2:], fit.margin_room):
        near = np.array([(f(w + h * e)[0] - f(w - h * e)[0]) / (2 * h) for e in np.eye(len(w))])
        assert np.abs(near - f(w)[1]).max() < 1e-6


def test_room_for_a_us_strategy():
    s, _, _ = load()
    b = all_cad(holdings=[{"run": 101, "sleeve": "CAD", "lever": False, "weight": 0.5}])
    got = s.open_usd(b)
    assert got["accounts"] == {"RRSP": 50000.0} and abs(got["holdings"][0]["weight"] - 0.45) < 1e-12
    raises(lambda: s.open_usd(dict(b, accounts=[{"name": "M", "type": "MARGIN", "balance": 1000}])), "may convert")


def test_how_each_strategy_works_and_its_rule():
    s, _, _ = load()
    m = s.mechanisms()
    assert [x["name"] for x in m["list"]] == ["market_risk", "momentum", "time_series_momentum"]
    assert [202, "USD", "built", 2] in m["of"] and [101, "CAD", "built", 0] in m["of"]
    assert s.rule(101) == "# synthetic"
    raises(lambda: s.rule(9), "not in this release")
    s.rel.manifest = dict(s.rel.manifest, parts=[p for p in s.rel.manifest["parts"] if not p["part"].startswith("mechanism/")])
    assert s.mechanisms() == {"list": [], "of": []}


def test_the_probability_of_overfitting():
    import numpy as np
    from cupel_core.pick import pbo
    rng = np.random.default_rng(4)
    r = rng.normal(0, 0.04, (12, 64))
    r[3] += 0.05                                  # one that is best in every half: never overfitted
    assert pbo(r) == 0.0
    assert pbo(r[:1]) is None and pbo(r[:, :20]) is None
    got = load()[0].build(book(), "withdrawal")
    assert got["considered"]["candidates"] >= len({h["run"] for h in got["holdings"]})


def test_the_sizer_off_gives_the_weights_back_and_on_moves_weight_inside_each_pool_only():
    """Off (the setting), the weights are the book's. On, each pool holds what it held, the deeper predicted fall
    gives weight to the shallower, nobody moves by more than the cap, a column without a signal or without weight is
    left alone, and no column is raised above its room."""
    import numpy as np
    from cupel_core import book, settings
    w = np.array([0.30, 0.20, 0.10, 0.0, 0.25, 0.15])
    pools = np.array([0, 0, 0, 0, 1, 1])
    depth = np.array([0.40, 0.10, np.nan, 0.05, 0.20, 0.30])
    assert settings.SIZER_STEP == 0
    assert np.array_equal(book.sized(w, pools, depth), w)
    got = book.sized(w, pools, depth, step=0.2, cap=0.3)
    for j in (0, 1):
        assert abs(got[pools == j].sum() - w[pools == j].sum()) < 1e-12
    assert got[0] < w[0] and got[1] > w[1] and got[4] > w[4] and got[5] < w[5]
    assert got[2] == w[2] and got[3] == 0
    assert np.all(np.abs(got - w) <= 0.3 * w + 1e-12)
    # a large step is held to the cap: nobody gives up more than 30% of its own weight
    far = book.sized(w, pools, depth, step=5.0, cap=0.3)
    assert abs(far[0] - 0.7 * w[0]) < 1e-12 or abs(far[1] - 1.3 * w[1]) < 1e-12
    assert np.all(np.abs(far - w) <= 0.3 * w + 1e-12)
    # room: the column that would be raised may hold no more than it does, so nothing moves in its pool
    held = book.sized(w, pools, depth, step=0.2, cap=0.3, room=np.array([1, 0.20, 1, 1, 1, 1.0]))
    assert np.array_equal(held[:4], w[:4]) and held[4] > w[4]
    # the same signal everywhere says nothing
    assert np.array_equal(book.sized(w, pools, np.full(6, 0.2), step=0.2), w)
