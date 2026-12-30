"""A data release, read and checked (OPPORTUNITY-PLAN-APPS.md A3). cupel writes one with `py 4_book.py release`:
a manifest (its id, what it is as of, the rating method, and each part's name, size and SHA-256) and the parts,
Parquet files: `runs.parquet` (one row a run: what it is and its ratings), `equity/<from>-<to>.parquet` (each
run's days: its `change`, the percentage change since its first day, with its gross exposure and margin where the
engine gave them; a release never holds a run's value in an amount of money), `fx.parquet` and
`margin_rate.parquet`; since release 5 also `candidates/<currency>.parquet` (the runs a portfolio is built from, in
the builder's order, with their days) and `simulated.parquet` (the years before a fund a run trades existed, rebuilt).

The reader takes the manifest and a function that returns a part's bytes. It checks every part against the
manifest before reading it and refuses a release that fails: a book is never computed from data that is not the
data cupel published.
"""
import hashlib
import io
import re

import numpy as np

from .settings import CoreError

# 2: a run's days are its `change`, each day's percentage change since its first day. 1 (before 2026-12-30) gave its
# value as `equity`; both are read, and both become levels here: only a curve's ratios are ever used
FORMATS = (1, 2)
FORMAT = FORMATS[-1]
# a part of the runs' days, named by the first and the last run in it
EQUITY = re.compile(r"^equity/(\d+)-(\d+)\.parquet$")


def check_part(manifest, part, data):
    """`data` if it is the part the manifest names (size and SHA-256); raises CoreError otherwise."""
    want = next((p for p in manifest.get("parts", []) if p["part"] == part), None)
    if want is None:
        raise CoreError(f"the release has no part {part!r}")
    data = bytes(data)
    if len(data) != want["bytes"]:
        raise CoreError(f"{part} is {len(data):,} bytes and the release says {want['bytes']:,}: not read")
    got = hashlib.sha256(data).hexdigest()
    if got != want["sha256"]:
        raise CoreError(f"{part} does not match the release's checksum ({got[:12]}... for {want['sha256'][:12]}...): not read")
    return data


def _table(data):
    import pyarrow.parquet as pq
    return pq.read_table(io.BytesIO(data))


def _days(col):
    return np.asarray(col.to_numpy(zero_copy_only=False), dtype="datetime64[D]")


def _levels(t):
    """A part's curves as levels: 1 + change / 100 (1 on a run's first day), or a format 1 part's values as they are."""
    if "change" in t.column_names:
        return 1 + np.asarray(t.column("change").to_numpy(zero_copy_only=False), dtype=float) / 100
    return np.asarray(t.column("equity").to_numpy(zero_copy_only=False), dtype=float)


class Release:
    """One release, held in memory: `runs` ({run_id: what it is}), each run's curve (`curve(run_id)`), `fx` and
    `rates` (the margin loan's rate by sleeve and month).

    `lazy`: a run's days are read when they are first asked for, and only that run's are kept (cupel's release is
    over 5 GB: more than the app's Python can hold). `get_part` then raises FileNotFoundError for a part that is not
    here yet. Otherwise every part is read and checked at once."""

    def __init__(self, manifest, get_part, lazy=False):
        if manifest.get("format") not in FORMATS:
            raise CoreError(f"this release is format {manifest.get('format')!r}; this version reads format {FORMAT}: "
                            f"a newer version of the application is needed")
        self.manifest, self._get_part = manifest, get_part
        self.as_of = manifest.get("as_of")
        self.rating_method = manifest.get("rating_method")
        names = [p["part"] for p in manifest["parts"]]
        for need in ("runs.parquet", "fx.parquet", "margin_rate.parquet"):
            if need not in names:
                raise CoreError(f"the release has no part {need!r}")
        read = lambda part: _table(check_part(manifest, part, get_part(part)))  # noqa: E731
        t = read("runs.parquet")
        if lazy:                  # the long texts: read again when one is asked for (rule)
            t = t.select([c for c in t.column_names if c != "rules"])
        rows = t.to_pylist()
        self.runs = {int(r["run_id"]): r for r in rows}
        self._curves, self._later = {}, []
        for part in names:
            if not part.startswith("equity/"):
                continue
            span = EQUITY.match(part) if lazy else None
            if span:
                self._later.append((int(span[1]), int(span[2]), part))
                continue
            t = read(part)
            ids = np.asarray(t.column("run_id").to_numpy(zero_copy_only=False))
            days = _days(t.column("day"))
            eq = _levels(t)
            margin = np.asarray(t.column("margin").to_numpy(zero_copy_only=False), dtype=float)
            # each run's rows are together, in day order (as written)
            cut = np.flatnonzero(np.r_[True, ids[1:] != ids[:-1], True])
            for a, b in zip(cut[:-1], cut[1:]):
                self._curves[int(ids[a])] = (days[a:b], eq[a:b], margin[a:b])
        missing = sorted(set(self.runs) - set(self._curves))
        if missing and not self._later:
            raise CoreError(f"the release lists {len(missing)} runs with no equity (the first: {missing[:5]})")
        # {run: (days, values)}, joining the run's first day; a run's own figures never include them
        self.simulated = {}
        if "simulated.parquet" in names:
            t = read("simulated.parquet")
            sim = _levels(t)
            for rid, a, b in self._cut(t):
                self.simulated[rid] = (_days(t.column("day"))[a:b], sim[a:b])
        self._candidates = {}
        t = read("fx.parquet")
        self.fx_days = _days(t.column("day"))
        self.fx_vals = np.asarray(t.column("cad_per_usd").to_numpy(zero_copy_only=False), dtype=float)
        t = read("margin_rate.parquet")
        self.rates = {}
        for month, sleeve, rate in zip(_days(t.column("month")), t.column("sleeve").to_pylist(),
                                       t.column("rate").to_pylist()):
            self.rates.setdefault(sleeve, {})[month] = float(rate) / 100

    def curve(self, run_id):
        """(days, levels, margin) of a run, the levels in no unit (only their ratios count); raises CoreError for a run the release does not hold."""
        if run_id not in self._curves:
            self._read_run(run_id)
        if run_id not in self._curves:
            raise CoreError(f"run {run_id} is not in this release (as of {self.as_of})")
        return self._curves[run_id]

    @staticmethod
    def _cut(t):
        """[(run, its first row, the row after its last)]: each run's rows are together, in day order (as written)."""
        ids = np.asarray(t.column("run_id").to_numpy(zero_copy_only=False))
        cut = np.flatnonzero(np.r_[True, ids[1:] != ids[:-1], True]) if len(ids) else np.zeros(1, int)
        return [(int(ids[a]), int(a), int(b)) for a, b in zip(cut[:-1], cut[1:])]

    def with_simulated(self, run_id, use=True):
        """(days, values) of a run, its simulated years before its own where it has them."""
        d, v, _ = self.curve(run_id)
        if not use or run_id not in self.simulated:
            return d, v
        sd, sv = self.simulated[run_id]
        return np.concatenate([sd, d]), np.concatenate([sv, v])

    def candidate_sleeves(self):
        """The currencies this release has candidates in, in the builder's order."""
        got = sorted(p["part"][11:-8] for p in self.manifest["parts"] if p["part"].startswith("candidates/"))
        if not got:
            raise CoreError("this data was made before the app could build a portfolio: it needs newer data")
        return got

    def candidates(self, sleeve):
        """The runs a portfolio is built from in a currency, in the builder's order: [{run, strategy, sleeve, shorts,
        margin_unknown}]. Their days are read with them (`curve`)."""
        part = f"candidates/{sleeve}.parquet"
        if sleeve not in self._candidates:
            try:
                data = self._get_part(part)
            except FileNotFoundError:
                raise CoreError("the strategies to choose from have not been downloaded yet: connect to the internet "
                                "and build again") from None
            t = _table(check_part(self.manifest, part, data))
            days = _days(t.column("day"))
            eq, margin = _levels(t), np.asarray(t.column("margin").to_numpy(zero_copy_only=False), dtype=float)
            unknown = t.column("margin_unknown").to_pylist()
            out = []
            for rid, a, b in self._cut(t):
                run = self.runs[rid]
                self._curves.setdefault(rid, (days[a:b], eq[a:b], margin[a:b]))
                out.append({"run": rid, "strategy": run["strategy_id"], "sleeve": sleeve, "shorts": bool(run.get("shorts")),
                            "margin_unknown": bool(unknown[a])})
            self._candidates[sleeve] = out
        return self._candidates[sleeve]

    def _read_run(self, run_id):
        import pyarrow.compute as pc
        if run_id not in self.runs:
            return
        for lo, hi, part in self._later:
            if not lo <= run_id <= hi:
                continue
            try:
                data = self._get_part(part)
            except FileNotFoundError:
                raise CoreError(f"the days of {self.runs[run_id]['name']} have not been downloaded yet: connect to the "
                                f"internet and calculate again") from None
            t = _table(check_part(self.manifest, part, data))
            t = t.filter(pc.equal(t.column("run_id"), run_id))
            if t.num_rows:
                self._curves[run_id] = (_days(t.column("day")), _levels(t),
                                        np.asarray(t.column("margin").to_numpy(zero_copy_only=False), dtype=float))
                return

    def rule(self, run_id):
        """The rule a run was made by, as cupel ran it."""
        import pyarrow.compute as pc
        import pyarrow.parquet as pq
        data = check_part(self.manifest, "runs.parquet", self._get_part("runs.parquet"))
        t = pq.read_table(io.BytesIO(data), columns=["run_id", "rules"])
        got = t.filter(pc.equal(t.column("run_id"), int(run_id))).column("rules").to_pylist()
        if not got:
            raise CoreError(f"run {run_id} is not in this release (as of {self.as_of})")
        return got[0] or ""

    def mechanisms(self):
        """How each strategy works, as cupel sorts them: {list: [{name, kind, parent, title, description}] in cupel's
        order, of: [[strategy, currency, view, the mechanism's place in the list]]}. Both empty in data without them."""
        names = {p["part"] for p in self.manifest["parts"]}
        parts = ("mechanism/mechanisms.parquet", "mechanism/strategy_mechanisms.parquet")
        if not names.issuperset(parts):
            return {"list": [], "of": []}
        try:
            words, rows = (_table(check_part(self.manifest, p, self._get_part(p))) for p in parts)
        except FileNotFoundError:
            return {"list": [], "of": []}
        words = sorted(words.to_pylist(), key=lambda m: m["ord"])
        at = {m["name"]: i for i, m in enumerate(words)}
        cols = [rows.column(c).to_pylist() for c in ("strategy_id", "sleeve", "view", "mechanism")]
        return {"list": [{k: m[k] for k in ("name", "kind", "parent", "title", "description")} for m in words],
                "of": [[s, sleeve, view, at[m]] for s, sleeve, view, m in zip(*cols) if m in at]}

    def futures(self):
        """The futures cupel keeps in view and the past episodes like each, as the release carries them (no chance
        of any is in a release): {futures: [{name, kind, title, about}] in cupel's order, episodes: [{future, name,
        first_month, last_month}]}. Both empty in data without them."""
        names = {p["part"] for p in self.manifest["parts"]}
        parts = ("future/futures.parquet", "future/episodes.parquet")
        if not names.issuperset(parts):
            return {"futures": [], "episodes": []}
        try:
            futures, episodes = (_table(check_part(self.manifest, p, self._get_part(p))).to_pylist() for p in parts)
        except FileNotFoundError:
            return {"futures": [], "episodes": []}
        return {"futures": [{k: f[k] for k in ("name", "kind", "title", "about")} for f in sorted(futures, key=lambda f: f["ord"])],
                "episodes": [{"future": e["future"], "name": e["name"], "first_month": str(e["first_month"])[:7],
                              "last_month": str(e["last_month"])[:7]} for e in episodes]}

    def catalogue(self):
        """The runs as rows a screen can list: every field of runs.parquet that is a plain value."""
        out = []
        for rid in sorted(self.runs):
            r = self.runs[rid]
            out.append({k: (v if isinstance(v, (int, float, str, bool)) or v is None else str(v)) for k, v in r.items()})
        return out
