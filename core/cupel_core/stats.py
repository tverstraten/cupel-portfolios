"""The measures of a daily equity curve that 3_backtest.py and 4_book.py both use, defined once.

A run's stored metrics are not these: the database measures every DONE run (schema.sql curve_metrics; the
website's browser twin is web/lib/metrics.js, kept equal by tests/test_metrics.py). These are the scripts' own,
for curves that are no run's stored ones: a book's candidate mixes, a run against a relative on their shared days.
Sortino is the mean daily return over the root-mean-square of the negative ones (target 0), annualized by the
square root of the days a year observed, as curve_metrics measures it.
"""
import numpy as np

# Returns correlated at this or more move together: the rating's clusters (the trial count), the book's clusters
# (max_per_cluster), and a relative that "moves with" a strategy (STRATEGY-VARIATIONS.md §3.2)
MOVES_WITH = 0.9
# a curve shorter than this many days is not rated
RATING_MIN_DAYS = 250


def stats(eq, days):
    """(sortino, cagr, max drawdown) of an equity series on `days` (numpy datetime64[D])."""
    ret = eq[1:] / eq[:-1] - 1
    years = (days[-1] - days[0]).astype("timedelta64[D]").astype(float) / 365.25
    down = np.sqrt(np.mean(np.minimum(ret, 0) ** 2))
    sortino = np.mean(ret) / down * np.sqrt(len(ret) / years) if down > 0 else np.nan
    cagr = (eq[-1] / eq[0]) ** (1 / years) - 1 if eq[-1] > 0 else -1.0
    mdd = np.max(1 - eq / np.maximum.accumulate(eq))
    return float(sortino), float(cagr), float(mdd)


def under_water(eq, days):
    """The longest stretch from a high to the next equal-or-higher close, in days, and its (from, to)."""
    peak_i, longest, span = 0, 0, (days[0], days[0])
    for i in range(1, len(eq)):
        if eq[i] >= eq[peak_i]:
            gap = int((days[i] - days[peak_i]).astype("timedelta64[D]").astype(int))
            if gap > longest:
                longest, span = gap, (days[peak_i], days[i])
            peak_i = i
    gap = int((days[-1] - days[peak_i]).astype("timedelta64[D]").astype(int))
    if gap > longest:
        longest, span = gap, (days[peak_i], "still under")
    return longest, span


def worst_fall(days, vals):
    """(the deepest fall as a positive share, its peak day, its trough day) of a daily curve."""
    peak = np.maximum.accumulate(vals)
    dd = vals / peak - 1
    k = int(np.argmin(dd))
    return float(-dd[k]), str(days[int(np.argmax(vals[:k + 1]))]), str(days[k])


def periods(eq, days, unit):
    """[(the calendar period, its return)], `unit` "Y" or "M", each measured close to close: the first from the first day."""
    key = days.astype(f"datetime64[{unit}]")
    ends = eq[np.flatnonzero(np.r_[key[1:] != key[:-1], True])]
    r = np.maximum(-1.0, ends / np.r_[eq[0], ends[:-1]] - 1)
    return list(zip(np.unique(key), r))


def measures(eq, days):
    """Every figure the website shows of a curve (its web/lib/metrics.js `metrics`, the same definitions): a dict of plain
    values, or None for a curve too short or that starts at zero. One that reaches zero is measured up to that day."""
    if (eq <= 0).any():
        k = int(np.argmax(eq <= 0))
        eq, days = eq[:k + 1], days[:k + 1]
    if len(eq) < 2 or eq[0] <= 0:
        return None
    wiped = bool(eq[-1] <= 0)
    years = (days[-1] - days[0]).astype("timedelta64[D]").astype(float) / 365.25
    ret = np.maximum(-1.0, eq[1:] / eq[:-1] - 1)
    a_year = np.sqrt(len(ret) / years)
    sd, down = float(ret.std()), float(np.sqrt(np.mean(np.minimum(ret, 0) ** 2)))
    cagr = -1.0 if wiped else float((eq[-1] / eq[0]) ** (1 / years) - 1)
    # the deepest fall: from the last day of its peak to its lowest day, and the first day back at that peak
    peak = np.maximum.accumulate(eq)
    dd = np.minimum(1.0, 1 - eq / peak)
    low = int(np.argmax(dd))
    top = int(np.flatnonzero(eq[:low + 1] >= peak[low])[-1])
    back = np.flatnonzero(eq[low:] >= eq[top])
    longest, span = under_water(eq, days)
    still = isinstance(span[1], str)
    by_year, by_month = periods(eq, days, "Y"), periods(eq, days, "M")
    best, worst = max(by_year, key=lambda x: x[1]), min(by_year, key=lambda x: x[1])
    return {"first": str(days[0]), "last": str(days[-1]), "years": float(years),
            "total_return": -1.0 if wiped else float(eq[-1] / eq[0] - 1), "cagr": cagr, "volatility": float(sd * a_year),
            "sharpe": float(ret.mean() / sd * a_year) if sd > 0 else None,
            "sortino": float(ret.mean() / down * a_year) if down > 0 else None,
            "max_dd": float(dd[low]), "max_dd_peak": str(days[top]), "max_dd_trough": str(days[low]),
            "max_dd_recovered": str(days[low + int(back[0])]) if len(back) and dd[low] > 0 else None,
            "calmar": cagr / float(dd[low]) if dd[low] > 0 else None,
            "under_days": int(longest), "under_from": str(span[0]), "under_to": str(days[-1] if still else span[1]), "still_under": still,
            "best_year": str(best[0]), "best_year_return": float(best[1]),
            "worst_year": str(worst[0]), "worst_year_return": float(worst[1]),
            "positive_months": float(np.mean([r > 0 for _, r in by_month])), "months": len(by_month)}


def cov_of(x):
    """The rows' covariance; where a row is NaN (before it could be traded), over the days both rows have."""
    if not np.isnan(x).any():
        return np.atleast_2d(np.cov(x))
    there = (~np.isnan(x)).astype(float)
    y = np.nan_to_num(x - np.nanmean(x, axis=1, keepdims=True))
    n = there @ there.T - 1
    return np.where(n > 0, y @ y.T / np.where(n > 0, n, 1), 0.0)


def corr_of(x):
    c = cov_of(x)
    sd = np.sqrt(np.diag(c))
    return c / np.where(np.outer(sd, sd) > 0, np.outer(sd, sd), np.inf)


def groups_of(corr, order, least):
    """Greedy groups of rows correlated at `least` or more with their group's first, taken in `order`."""
    groups = {}
    for k in order:
        head = next((h for h in groups if corr[k, h] >= least), None)
        groups.setdefault(k if head is None else head, []).append(int(k))
    return list(groups.values())
