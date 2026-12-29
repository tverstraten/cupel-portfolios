"""A portfolio built for a person's accounts: the strategies chosen and their weights fitted, as cupel builds its own
sample portfolios (4_book.py, the "quick" build; cupel's design/books.md, "The public examples"). The steps, the limits
and the order things are taken in are that build's, so the same accounts and the same data give the same portfolio.

  1. The candidates: every backtest cupel would consider, a strategy's variations included: graded B or better, no
     crypto (a release's candidates/<currency>.parquet, in the build's order).
  2. Less those these accounts may not hold, those with too short a history, and near-copies (the better one stays).
  3. A fit over all that are left finds which are held; then the weights of those are fitted again from three starts.

The fitting itself is book.optimize's.
"""
from itertools import combinations

import numpy as np

from . import book as B
from .accounts import pool_label
from .convert import settle
from .settings import CoreError
from .stats import corr_of, cov_of, groups_of

WINDOW_START = np.datetime64("2003-01-02")   # the samples' first day
DUP_CORR = 0.99             # daily returns correlated at this or more: the same strategy twice
STRATEGY_MOST = 0.20        # one strategy's most, of what the portfolio holds, in every account together
RISK_MOST = 0.25            # the most of the portfolio's risk from one strategy, or from those that move together
RISK_GROUP_CORR = 0.7       # daily returns correlated at this or more move together
MAX_DD = 0.25               # the worst fall allowed when growth is the aim
STARTS = 3
HELD = 1e-6                 # held: a weight above this share of the capital
FLOOR = 1e-3                # the least of a strategy the first fit chose, in the fits after it


def first_value(v):
    return v[int(np.argmax(~np.isnan(v)))]


def admit(s, extra, rel, say, eligible=None):
    """(the candidates kept, the days, each one's values on them in the book's currency): steps 1 and 2. Those of every
    currency are read, whatever the accounts hold, as the samples' build does: the days are every candidate's, and
    which move together is asked of them all. Only one its accounts may hold gets a column (build)."""
    sleeves = rel.candidate_sleeves()
    cand, seen = [], set()
    for r in (r for sleeve in sleeves for r in rel.candidates(sleeve)):
        if eligible is not None and r["run"] not in eligible:
            continue
        d, v, margin = rel.curve(r["run"])
        key = (r["sleeve"], d.tobytes(), np.round(v / v[0], 9).tobytes())
        if key in seen:                     # the same curve under another name
            continue
        if r["shorts"] and not any(p["may_short"] for k, p in extra["pools"].items() if k[0] == r["sleeve"]):
            continue
        late = d[0] > WINDOW_START + 7
        if late and B.young_most(d[0], d[-1]) == 0.0:
            continue
        seen.add(key)
        sim = rel.simulated.get(r["run"]) if late else None
        cand.append(dict(r, days=d, vals=v, margin=margin, late=d[0] if late else None, sim=sim))
    if not cand:
        raise CoreError("no eligible strategy matches these accounts and filters")
    n = len(cand)
    lo = max(WINDOW_START, max(r["days"][0] for r in ([r for r in cand if r["late"] is None] or cand)))
    hi = min(r["days"][-1] for r in cand)
    if not lo < hi:
        raise CoreError("the candidates share no days")
    days = np.unique(np.concatenate([r["days"][(r["days"] >= lo) & (r["days"] <= hi)] for r in cand]))
    fx = B.asof(days, rel.fx_days, rel.fx_vals) if s.ccy == "CAD" else None
    v = np.array([B.asof(days, *rel.with_simulated(r["run"], r["sim"] is not None)) * (fx if r["sleeve"] == "USD" and fx is not None else 1)
                  for r in cand])
    # near-copies: by growth a year, best first, each kept unless it moves with one already kept in its currency
    begins = [days[0] if r["late"] is None else max(days[0], r["sim"][0][0] if r["sim"] is not None else r["late"]) for r in cand]
    years = np.array([(days[-1] - b).astype("timedelta64[D]").astype(float) / 365.25 for b in begins])
    grew = np.array([x[-1] / first_value(x) for x in v]) ** (1 / years) - 1
    corr = corr_of(np.diff(np.log(v), axis=1))
    kept = []
    for i in sorted(range(n), key=lambda i: -grew[i]):
        if grew[i] > 0 and not any(cand[k]["sleeve"] == cand[i]["sleeve"] and corr[i, k] >= DUP_CORR for k in kept):
            kept.append(i)
    kept.sort()
    say(f"{n} candidates, {len(kept)} after near-copies")
    return [cand[i] for i in kept], days, v[kept]


def pbo(returns, blocks=16):
    """Probability of backtest overfitting (Bailey, Borwein, Lopez de Prado & Zhu), as cupel's 4_book.py pbo: the months
    split into `blocks`, and for every half of them the strategy with the best Sharpe picked; the share of the splits where
    that one ranks in the bottom half on the other half. `returns`: strategies x months."""
    n = returns.shape[1] // blocks * blocks
    if len(returns) < 2 or n < 2 * blocks:
        return None
    size = n // blocks
    part = returns[:, :n].reshape(len(returns), blocks, size)
    one, two = part.sum(2), (part ** 2).sum(2)
    halves = np.array([[k in half for k in range(blocks)] for half in combinations(range(blocks), blocks // 2)], float).T
    m = size * blocks // 2

    def sharpe(pick):
        mean = one @ pick / m
        return mean / (np.sqrt(np.maximum(two @ pick / m - mean ** 2, 0)) + 1e-12)
    inside, outside = sharpe(halves), sharpe(1 - halves)
    best = outside[inside.argmax(0), np.arange(halves.shape[1])]
    return float((((outside < best).sum(0) / (len(returns) - 1)) < 0.5).mean())


def spec_of(s, extra, builder, cand, col_run, days, v, cap, drawdown):
    """The limits the fit keeps: the samples' own, and those on strategies with a short history."""
    spec = B.Spec(builder, col_run, [0] * len(col_run), len(cand), extra["margin_share"], drawdown)
    spec.run_mfac = np.array([np.maximum(1.0, np.nan_to_num(B.asof(days, r["days"], r["margin"]), nan=1.0)) for r in cand])
    spec.mfac_days = days
    young = []
    for i, r in enumerate(cand):
        most = None if r["late"] is None else B.young_most(r["late"], days[-1])
        if most is not None:
            # admitted by its own history's last day; the book's may be a few days sooner
            young.append(i)
            spec.hi[i] = most or B.YOUNG_YEARS[0][1]
    if young:
        spec.caps = [(young, B.YOUNG_TOGETHER)]
    ret = v[:, 1:] / v[:, :-1] - 1
    by = {}
    for i, r in enumerate(cand):
        by.setdefault(r["strategy"], []).append(i)
    grown = np.array([x[-1] / first_value(x) for x in v])
    together = groups_of(corr_of(ret), list(np.argsort(grown)[::-1]), RISK_GROUP_CORR)
    spec.strategies, spec.strategy_max = list(by.values()), cap
    spec.risk_groups, spec.risk_max, spec.run_cov = spec.strategies + together, RISK_MOST, cov_of(ret)
    return spec


def counted(say, step, name, total):
    """`say`, that also tells `step` how many of the fit's starts are done: it speaks once at each one's end."""
    done = 0

    def told(text, **k):
        nonlocal done
        done = min(done + 1, total)
        say(text, **k)
        step(name, done, total)
    step(name, 0, total)
    return told


def starts_of(conv, s, pools, n, rng):
    """`n` starts; with currency that may be converted, each from another part of it: half, almost none, almost all."""
    if s.flex is None:
        return B.seeded_starts(s, pools, n, rng)
    out = []
    for i in range(n):
        near = conv.at(s, (0.5, 0.05, 0.95)[i % 3])
        out.append(B.seeded_starts(near, pools, 1 if i == 0 else 2, rng)[-1])
    return out


def converted(conv, s, units, days, pools, w, spec, say):
    """How much is converted once a fit has found it, and the mix fitted again from there under the ordinary settings:
    (the settings, the rest, the columns left, their weights, whether they meet every limit)."""
    x = conv.chosen(s, pools, w)
    s2, extra2 = conv.fixed(x)
    say(f"{x:,.0f} {s.ccy} converted to USD")
    # of the strategies the fit holds, every account it may be held in
    held = np.isin(spec.run, np.flatnonzero(np.bincount(spec.run, weights=w) > HELD))
    keep, pools2, w2 = settle(s, pools, w, s2)
    left = [n for n, i in enumerate(keep) if held[i]]
    keep, pools2, w2 = ([x[n] for n in left] for x in (keep, pools2, w2))
    mask = np.zeros(len(pools), bool)
    mask[keep] = True
    part = spec.subset(mask)
    part.margin = extra2["margin_share"]
    w, ok = B.optimize(s2, units[mask], days, np.array(pools2), [np.array(w2)], part, say=say)
    return s2, extra2, keep, w, ok


def fit(conv, s, units, days, pools, spec, rng, say, step):
    """Step 3: (the weights of every column, whether they meet every limit)."""
    n = len(spec.lo)
    starts = [B.meet_tiers(s, x, pools, spec) for x in starts_of(conv, s, pools, STARTS, rng)]
    keep, w0, floors = np.ones(len(pools), bool), starts[0], False
    step("choose")
    while True:
        wk, ok = B.optimize(s, units[keep], days, pools[keep], [w0], spec.subset(keep), say=say)
        w = np.zeros(len(pools))
        w[keep] = wk
        if floors:
            break
        # those the first fit holds are the strategies: each keeps at least a trace, the others leave
        held = np.flatnonzero(np.bincount(spec.run, weights=w, minlength=n) > HELD)
        spec.lo[held] = np.maximum(spec.lo[held], FLOOR)
        keep, floors = np.isin(spec.run, held), True
        w0 = w[keep].copy()
        for j in set(pools[keep].tolist()):
            m = pools[keep] == j
            # a pool without a fixed share keeps what the first fit gave it
            moves = s.flex is not None and s.pool_keys[j] in (s.flex.cad, s.flex.usd)
            base = w[pools == j].sum() if moves else s.pool_share[s.pool_keys[j]]
            w0[m] = w0[m] * base / w0[m].sum() if w0[m].sum() > 0 else base / m.sum()
        say(f"{len(held)} strategies chosen: fitting their weights")
    say = counted(say, step, "weights", STARTS)
    pk = pools[keep]
    more = [B.meet_tiers(s, x, pk, spec.subset(keep)) for x in
            (B.seeded_starts(s, pk, STARTS - 1, rng) if s.flex is None else starts_of(conv, s, pk, STARTS, rng)[1:])]
    wk, ok = B.optimize(s, units[keep], days, pk, [w[keep]] + more, spec.subset(keep), say=say)
    w = np.zeros(len(pools))
    w[keep] = wk
    return w, ok


def build(conv, rel, builder, seed, say, step=lambda *a: None, limits=None):
    """(the holdings, whether they meet every limit, what they were chosen from, the settings' rest they are held under)
    for the accounts of `conv`, by `builder`: withdrawal or cagr_dd. What may be converted to US dollars is, where that is better.
    `step(name[, done, total])` is told what it is at: compare, choose, weights."""
    step("compare")
    s, extra = conv.open()
    limits = limits or {}
    cap = float(limits.get("cap", STRATEGY_MOST))
    drawdown = float(limits.get("drawdown", MAX_DD))
    if not (0 < cap <= 1 and 0 < drawdown < 1):
        raise CoreError("invalid allocation or drawdown limit")
    eligible = set(limits["runs"]) if "runs" in limits else None
    cand, days, v = admit(s, extra, rel, say, eligible)
    ends = v[:, B.month_ends(days)]
    considered = {"candidates": len(cand), "overfitting": pbo(np.nan_to_num(ends[:, 1:] / ends[:, :-1] - 1))}
    if s.flex is not None:
        has = {r["sleeve"] for r in cand}
        if "USD" not in has:
            s, extra = conv.fixed(0)
        elif "CAD" not in has and s.flex.most >= s.flex.cad_share - 1e-9:
            s, extra = conv.fixed(conv.most)
    cols, col_run = [], []
    for i, r in enumerate(cand):
        for j, k in enumerate(s.pool_keys):
            if k[0] == r["sleeve"] and (not r["shorts"] or extra["pools"][k]["may_short"]) and not (k[1] and r["margin_unknown"]):
                cols.append((r["run"], j))
                col_run.append(i)
    for j, k in enumerate(s.pool_keys):
        if not any(c[1] == j for c in cols):
            raise CoreError(f"no eligible strategy may be held in the {pool_label(k, s.ccy)} accounts")
    pools = np.array([j for _, j in cols])
    spec = spec_of(s, extra, builder, cand, col_run, days, v, cap, drawdown)
    units = B.rebased(v[col_run])
    w, ok = fit(conv, s, units, days, pools, spec, np.random.default_rng(seed), say, step)
    held = [(rid, s.pool_keys[j]) for rid, j in cols]
    if s.flex is not None:
        _, extra, keep, w, ok = converted(conv, s, units, days, pools, w, spec, say)
        held = [held[i] for i in keep]
    return [{"run": rid, "sleeve": k[0], "lever": k[1], "weight": float(x)}
            for (rid, k), x in zip(held, w) if x > HELD], bool(ok), considered, extra
