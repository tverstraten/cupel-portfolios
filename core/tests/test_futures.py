"""The futures in the withdrawal's paths (core/cupel_core/futures.py), under CPython; run_pyodide.mjs calls every
test_ function of this file too when it is listed there."""
import numpy as np
import pytest

from cupel_core import book as B
from cupel_core import futures as F
from cupel_core.settings import CoreError, Settings


def returns(n=288, seed=5):
    rng = np.random.default_rng(seed)
    return rng.normal(0.006, 0.035, n)


def test_the_uniforms_are_mulberry32s_value_for_value():
    rnd = B.mulberry32(20260923)
    assert F.uniforms(20260923, 500).tolist() == [rnd() for _ in range(500)]
    rnd = B.mulberry32(0xFFFFFFF0)                       # the state wraps
    assert F.uniforms(0xFFFFFFF0, 50).tolist() == [rnd() for _ in range(50)]


def test_the_table_gives_each_futures_chance_for_every_set_of_others_running():
    base = np.array([[0.1, 0.1], [0.2, 0.0]])
    T = F.table(base, np.array([[1.0, 0.0], [1.5, 1.0]]))
    assert T.shape == (2, 2, 4)
    assert T[0, 0].tolist() == [0.1, 0.1, 0.0, 0.0]      # future 0 is shut out while future 1 runs (bit 1)
    assert T[1, 0].tolist() == pytest.approx([0.2, 0.3, 0.2, 0.3])   # future 1 is half again as likely while 0 runs
    with pytest.raises(CoreError):
        F.table(np.array([[1.2]]), np.array([[1.0]]))


def test_all_chances_at_zero_give_todays_withdrawal_exactly():
    s, r = Settings(), returns()
    T = F.table(np.zeros((3, s.mc_years)), np.ones((3, 3)))
    drawn = F.draw(T, [(2, 3)] * 3, s.mc_paths, s.mc_seed)
    assert (drawn.start == -1).all()
    paths = F.FuturePaths(s, len(r), drawn, episodes={0: np.arange(20)}, effects={1: -0.3})
    assert (paths.idx == B.Paths(s, len(r)).idx).all() and paths.shift is None
    assert B.withdrawal(s, r, paths) == B.withdrawal(s, r)            # the same number, not a near one
    got = F.what_if(s, r, T, [(2, 3)] * 3)
    assert got["mixed"]["withdrawal"] == got["none"]["withdrawal"] == B.withdrawal(s, r)
    assert got["doubled"]["withdrawal"] == got["none"]["withdrawal"]


def test_a_future_starts_once_runs_its_length_and_shuts_out_what_the_table_says():
    years = 30
    base = np.zeros((2, years))
    base[0, :5] = 0.5
    base[1, :] = 0.2
    drawn = F.draw(F.table(base, np.array([[1.0, 1.0], [0.0, 1.0]])), [(3, 4), (1, 1)], 4000, 7)
    began = drawn.start[:, 0] >= 0
    assert 0.95 < began.mean() < 0.99                                 # 1 - 0.5 ** 5
    assert set(np.unique((drawn.end - drawn.start)[began, 0])) == {3, 4}
    assert drawn.start[began, 0].max() <= 4
    # future 1 never starts in a year that future 0 is running as it opens
    # (the same year is allowed: each sees what was running as the year opened)
    s0, s1 = drawn.start[:, 0], drawn.start[:, 1]
    inside = began & (s1 > s0) & (s1 < drawn.end[:, 0])
    assert not inside.any() and (began & (s1 == s0)).any()
    assert drawn.running(0).sum(axis=1)[began].min() >= 3


def test_the_chances_a_year_are_found_so_the_paths_give_the_stated_chances_back():
    chance = [0.65, 0.55, 0.30]
    window = [(1, 4), (1, 4), (10, 20)]
    factor = np.array([[1, 1, 1], [1.5, 1, 1], [1, 0, 1]], float)     # 1 is likelier in 0; 2 is shut out in 1
    length = [(10, 20), (2, 3), (20, 30)]
    base, got, ok = F.calibrate(chance, window, factor, length, years=30)
    assert ok.all() and np.abs(got - chance).max() <= 0.002
    assert (base[0, 4:] == 0).all() and (base[2, :9] == 0).all() and (base[2, 20:] == 0).all()
    assert base[1, 0] < 1 - 0.45 ** 0.25                              # less than alone: future 0 raises it
    # and other paths, of the withdrawal's own number and seed, give them back within what 2,000 paths can
    s = Settings()
    again = F.started_by(F.draw(F.table(base, factor), length, s.mc_paths, s.mc_seed), 15)
    assert np.abs(again - chance).max() < 0.04
    with pytest.raises(CoreError):
        F.calibrate([0.3], [(16, 20)], np.ones((1, 1)), [(1, 1)], years=30)


def test_an_episodes_months_are_used_where_the_history_has_them_and_a_judged_effect_only_where_not():
    s, r = Settings(), returns()
    r[100:118] = -0.06                                                # the history's bust
    days = np.arange("2003-01", "2027-01", dtype="datetime64[M]")
    assert len(days) == len(r)
    months = F.episode_months(days, [("2011-05", "2012-10")])
    assert months.tolist() == list(range(100, 118))
    n = 3
    start = np.full((s.mc_paths, n), -1)
    end = np.zeros((s.mc_paths, n), dtype=int)
    start[:, 0], end[:, 0] = 2, 4                                     # future 0: years 3 and 4, an episode
    start[:, 1], end[:, 1] = 3, 6                                     # future 1: years 4 to 6, judged; year 4 is 0's
    start[:, 2], end[:, 2] = 10, 11                                   # future 2: nothing stated
    drawn = F.Drawn(start, end, s.mc_years)
    p = F.FuturePaths(s, len(r), drawn, episodes={0: months, 1: months[:5]}, effects={1: -0.2})
    plain = B.Paths(s, len(r))
    assert np.isin(p.idx[:, 24:48], months).all()                     # the episode's own months, and only they
    assert (p.idx[:, :24] == plain.idx[:, :24]).all() and (p.idx[:, 48:] == plain.idx[:, 48:]).all()
    assert (np.diff(p.idx[:, 24:36], axis=1) % len(r)).max() <= len(r)   # a run in the episode's order, wrapping in it
    assert all(((p.idx[i, 25] - 100) - (p.idx[i, 24] - 100)) % 18 == 1 for i in range(50))
    assert (p.shift[:, 48:72] == (0.8 ** (1 / 12) - 1)).all()         # five months are too few: judged
    assert (p.shift[:, :48] == 0).all() and (p.shift[:, 72:] == 0).all()   # never added to the episode's months
    assert p.used == {0: dict(episode=2 * s.mc_paths, judged=0, unstated=0),
                      1: dict(episode=0, judged=2 * s.mc_paths, unstated=0),
                      2: dict(episode=0, judged=0, unstated=s.mc_paths)}
    assert B.withdrawal(s, r, p) < B.withdrawal(s, r)
    # the order says whose a shared year is
    q = F.FuturePaths(s, len(r), drawn, episodes={0: months}, effects={1: -0.2}, order=[1, 0, 2])
    assert q.used[1]["judged"] == 3 * s.mc_paths and q.used[0]["episode"] == s.mc_paths


def test_the_what_if_says_each_future_alone_at_its_worst_timing_and_the_chances_halved_and_doubled():
    s, r = Settings(mc_paths=400), returns()
    base = np.zeros((2, s.mc_years))
    base[0, :4] = 0.2
    base[1, 9:20] = 0.05
    T = F.table(base, np.ones((2, 2)))
    got = F.what_if(s, r, T, [(2, 3), (20, 30)], effects={0: -0.25, 1: 0.03})
    assert got["none"]["withdrawal"] == B.withdrawal(s, r)
    assert got["alone"][0]["withdrawal"] < got["none"]["withdrawal"] < got["alone"][1]["withdrawal"] or \
        got["alone"][1]["year"] == s.mc_years                         # a rise hurts least when it comes last
    assert got["alone"][0]["year"] == 1                               # a fall hurts most in the first years
    assert got["alone"][0]["worst_fall"] < got["none"]["worst_fall"] < 0
    assert got["doubled"]["used"][0]["judged"] > got["mixed"]["used"][0]["judged"] > got["halved"]["used"][0]["judged"]
