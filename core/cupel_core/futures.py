"""Futures in the withdrawal's paths (cupel's plans/DATA-AND-FUTURES-PLAN.md, sections 3 and 5): which of a few
judged futures happen on each 30-year path, when and for how long, drawn together from one yearly table, and what a
path's years inside a future are made of.

Three kinds, never mixed: the months are measured (the portfolio's own), the table and the effects are judged, and
every answer here is simulated. Nothing here is a grade's or a backtest's input.

It takes arrays and a Settings bundle, queries nothing and holds no state, as book.py. The paths without futures
are book.Paths' own, index for index, so a table of zeros gives book.withdrawal exactly.

  uniforms          mulberry32's stream as an array (book.mulberry32, value for value)
  table             the yearly table from each future's own chance a year and what each running other does to it
  Drawn, draw       each path's futures: the year each starts and the year it is over
  started_by        the share of paths on which each future has started within N years
  calibrate         each future's chance a year, found so that paths drawn from the table give its stated chance back
  episode_months    the history's months that fall in a past episode
  FuturePaths       book.Paths with the futures' years put in: an episode's own months where the history has them,
                    a judged effect where it has not, and neither counted as an answer where none is stated
  what_if           the withdrawal and the worst fall: without futures, with all of them mixed, each alone at its
                    worst timing, and the chances halved and doubled
"""
import numpy as np

from . import book as B
from .settings import MC_SEED, CoreError

SEED_STARTS, SEED_LENGTHS, SEED_EPISODES = 1, 2, 3     # added to s.mc_seed: three streams apart from the months' own
BY = 15                                                # a stated chance is of starting within this many years
MOST = 12                                              # futures in one table (its last axis is 2 ** n)


def uniforms(seed, n):
    """The first n values of book.mulberry32(seed), as an array. The generator's state after i draws is
    seed + i * 0x6D2B79F5, so the stream is worked out at once."""
    a = (np.uint64(seed & 0xFFFFFFFF) + np.arange(1, n + 1, dtype=np.uint64) * np.uint64(0x6D2B79F5)) & np.uint64(0xFFFFFFFF)
    m = np.uint64(0xFFFFFFFF)
    t = ((a ^ (a >> np.uint64(15))) * (np.uint64(1) | a)) & m
    t = ((t + (((t ^ (t >> np.uint64(7))) * (np.uint64(61) | t)) & m)) & m) ^ t
    return ((t ^ (t >> np.uint64(14))) & m).astype(np.float64) / 4294967296


def table(base, factor):
    """The yearly table. base[f, y]: future f's chance of starting in year y (0: the first) when no other is
    running. factor[f, g]: what g's running does to it (1: nothing, 0: shut out, above 1: more likely).
    Returns T[f, y, running]: the chance given the set of others running, as a bit mask (bit g: future g)."""
    base, factor = np.asarray(base, float), np.asarray(factor, float)
    n, years = base.shape
    if n > MOST or factor.shape != (n, n):
        raise CoreError(f"a yearly table is of at most {MOST} futures, with a square table of what each does to each")
    if (base < 0).any() or (base > 1).any() or (factor < 0).any():
        raise CoreError("a chance is between 0 and 1, and what one future does to another is not negative")
    T = np.empty((n, years, 1 << n))
    for mask in range(1 << n):
        on = [g for g in range(n) if mask >> g & 1]
        for f in range(n):
            T[f, :, mask] = np.clip(base[f] * np.prod([factor[f, g] for g in on if g != f]), 0, 1)
    return T


class Drawn:
    """Each path's futures: start[p, f] the year it starts (-1: never within the years drawn), end[p, f] the first
    year it is over."""

    def __init__(self, start, end, years):
        self.start, self.end, self.years = start, end, years

    def running(self, f):
        """paths x years: future f runs in that year."""
        y = np.arange(self.years)
        return (self.start[:, [f]] >= 0) & (y >= self.start[:, [f]]) & (y < self.end[:, [f]])


def draw(T, length, paths, seed):
    """Paths drawn from the yearly table, a year at a time: in each year every future that has not yet started
    starts with the table's chance for that year and the set running as the year opens; it then runs for a whole
    number of years drawn evenly from length[f] = (fewest, most), and does not start a second time."""
    n, years, _ = T.shape
    u = uniforms(seed + SEED_STARTS, paths * years * n).reshape(paths, years, n)
    v = uniforms(seed + SEED_LENGTHS, paths * n).reshape(paths, n)
    lo = np.array([a for a, _ in length])
    hi = np.array([b for _, b in length])
    if (lo < 1).any() or (hi < lo).any():
        raise CoreError("a future lasts a whole number of years, one or more, the fewest no more than the most")
    lasts = lo + np.floor(v * (hi - lo + 1)).astype(np.int64)
    start = np.full((paths, n), -1, dtype=np.int64)
    end = np.zeros((paths, n), dtype=np.int64)
    for y in range(years):
        mask = (((start >= 0) & (end > y)) * (1 << np.arange(n))).sum(axis=1)
        for f in range(n):
            begins = (start[:, f] < 0) & (u[:, y, f] < T[f, y, mask])
            start[begins, f] = y
            end[begins, f] = y + lasts[begins, f]
    return Drawn(start, end, years)


def started_by(drawn, years):
    """The share of paths on which each future has started within the first `years` years."""
    return ((drawn.start >= 0) & (drawn.start < years)).mean(axis=0)


def calibrate(chance, window, factor, length, years, by=BY, paths=20000, seed=MC_SEED,
              rounds=60, within=0.002):
    """Each future's chance a year, the same in every year of its window = (first, last) (years from now, 1: the
    year that begins today) and zero outside it, found so that paths drawn from the table give its stated chance
    of starting within `by` years back. Returns (base[f, y], the chances the paths gave, whether each is within
    `within`). A chance that cannot be met (its window opens after `by`, or the others shut it out) is said so,
    never forced."""
    chance = np.asarray(chance, float)
    n = len(chance)
    open_years = np.array([max(0, min(b, by) - a + 1) for a, b in window])
    if ((open_years == 0) & (chance > 0)).any():
        raise CoreError(f"a future whose window opens after year {by} cannot have a chance of starting within {by} years")
    h = np.where(chance > 0, 1 - (1 - chance) ** (1 / np.maximum(open_years, 1)), 0.0)      # alone, this is exact
    got = np.zeros(n)
    for _ in range(rounds):
        base = np.zeros((n, years))
        for f, (a, b) in enumerate(window):
            base[f, a - 1:b] = h[f]
        got = started_by(draw(table(base, factor), length, paths, seed), by)
        if (np.abs(got - chance) <= within).all():
            break
        # the chance a year that would have given the stated chance had the paths' own rate held, a step at a time
        rate_got = -np.log(np.clip(1 - got, 1e-9, 1))
        rate_want = -np.log(np.clip(1 - chance, 1e-9, 1))
        h = np.clip(np.where(rate_got > 0, h * (rate_want / np.maximum(rate_got, 1e-9)) ** 0.7, h), 0, 1)
    return base, got, np.abs(got - chance) <= within


def episode_months(month_days, ranges):
    """The indices of the monthly returns that fall in any of `ranges` = [(first month, last month), ...] ('2007-10').
    month_days[i]: the month's end that return i is measured to."""
    mon = np.asarray(month_days).astype("datetime64[M]")
    keep = np.zeros(len(mon), bool)
    for a, b in ranges:
        keep |= (mon >= np.datetime64(a, "M")) & (mon <= np.datetime64(b, "M"))
    return np.flatnonzero(keep)


class FuturePaths(B.Paths):
    """book.Paths with the futures' years put in. For a path's year in which a future runs (the first in `order`
    when several do):
      episode  the history has `least` or more months of an episode like it (episodes[f]: their indices): the
               year's months are a run of the episode's own, taken from a place drawn in it. Measured, and it
               includes what the strategies did about it.
      judged   it has not, and effects[f] states one: the year's own months, each with the effect added
               (effects[f]: the change of the year's return, a fraction). Never both.
      unstated neither: the year is left as drawn, and `used` counts it, so the answer can say it holds no effect
               for that future (not that the future does nothing).
    used[f] = {'episode', 'judged', 'unstated'}: path-years of each. With no future running anywhere, the indices
    are book.Paths' and no effect is added: the withdrawal is book.withdrawal's exactly."""

    def __init__(self, s, n_returns, drawn, episodes=None, effects=None, order=None, least=12, inflation=None):
        super().__init__(s, n_returns, inflation)
        if s.mc_block != 12:
            raise CoreError("futures are drawn a year at a time, so the paths' months must be drawn a year at a time too")
        years = self.idx.shape[1] // 12
        if drawn.years < years or len(drawn.start) != s.mc_paths:
            raise CoreError("the futures were drawn for fewer years or other paths than the withdrawal's")
        n = drawn.start.shape[1]
        episodes, effects = episodes or {}, effects or {}
        order = list(range(n)) if order is None else list(order)
        self.shift = None
        self.used = {f: dict(episode=0, judged=0, unstated=0) for f in range(n)}
        taken = np.zeros((s.mc_paths, years), bool)
        place = uniforms(s.mc_seed + SEED_EPISODES, s.mc_paths * years).reshape(s.mc_paths, years)
        for f in order:
            mine = drawn.running(f)[:, :years] & ~taken
            taken |= mine
            ps, ys = np.nonzero(mine)
            if not len(ps):
                continue
            months = np.asarray(episodes.get(f, ()), dtype=np.int64)
            if len(months) >= least:
                at = np.floor(place[ps, ys] * len(months)).astype(np.int64)
                for k in range(12):
                    self.idx[ps, ys * 12 + k] = months[(at + k) % len(months)]
                self.used[f]["episode"] = len(ps)
            elif effects.get(f) is not None:
                if self.shift is None:
                    self.shift = np.zeros(self.idx.shape)
                monthly = (1 + effects[f]) ** (1 / 12) - 1
                for k in range(12):
                    self.shift[ps, ys * 12 + k] = monthly
                self.used[f]["judged"] = len(ps)
            else:
                self.used[f]["unstated"] = len(ps)

    def growth(self, r):
        """paths x months: 1 + each month's return."""
        g = 1 + r[self.idx]
        return g if self.shift is None else g + self.shift

    def per_path(self, r):
        """book.Paths.per_path, over the months these paths hold."""
        g = self.growth(r)
        disc = np.cumprod(np.c_[np.ones(len(g)), g[:, :-1]], axis=1)
        terms = self.wf / disc
        return 12 / terms.sum(axis=1), terms


def worst_fall(g):
    """The middle path's deepest fall from a high, with nothing withdrawn (a negative fraction)."""
    wealth = np.cumprod(np.c_[np.ones(len(g)), g], axis=1)
    return float(np.median((wealth / np.maximum.accumulate(wealth, axis=1) - 1).min(axis=1)))


def _answer(s, r, paths):
    w, _ = paths.per_path(r)
    g = paths.growth(r) if isinstance(paths, FuturePaths) else 1 + r[paths.idx]
    return dict(withdrawal=float(np.sort(w)[int(s.mc_ruin * s.mc_paths)]), worst_fall=worst_fall(g))


def what_if(s, r, T, length, episodes=None, effects=None, order=None):
    """The what-if results of a portfolio's monthly returns r (simulated, every one):
      none      no future: book.withdrawal's own figure
      mixed     the futures drawn together from the yearly table T
      halved, doubled   the table's chances at half and at twice (no chance above 1)
      alone     for each future: that one only, started in the year that leaves the smallest withdrawal
                (`year`: which, 1 the first), and nothing else
    Each is {withdrawal (a year, a share of the start), worst_fall, used: {future: path-years by what they were
    made of}}."""
    n, years = T.shape[0], s.mc_years

    def run(drawn):
        p = FuturePaths(s, len(r), drawn, episodes, effects, order)
        return dict(_answer(s, r, p), used=p.used)

    out = dict(none=dict(_answer(s, r, B.Paths(s, len(r))), used={}))
    for name, k in (("mixed", 1.0), ("halved", 0.5), ("doubled", 2.0)):
        out[name] = run(draw(np.clip(T * k, 0, 1), length, s.mc_paths, s.mc_seed))
    out["alone"] = {}
    for f in range(n):
        worst = None
        for y in range(years):
            start = np.full((s.mc_paths, n), -1, dtype=np.int64)
            start[:, f] = y
            end = np.zeros((s.mc_paths, n), dtype=np.int64)
            end[:, f] = y + length[f][1]
            got = run(Drawn(start, end, years))
            if worst is None or got["withdrawal"] < worst["withdrawal"]:
                worst = dict(got, year=y + 1)
        out["alone"][f] = worst
    return out
