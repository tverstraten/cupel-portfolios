// Finding a strategy among tens of thousands: what the website's /strategies page filters and sorts by
// (cupel: web/app/strategies/page.jsx), over the catalogue in hand. No screen here: Strategies.jsx draws it.
//
// `look` is what is asked for: {q: words of the name, checks: {key: [values]}, ranges: {key_min, key_max: as typed},
// view: which mechanisms are meant, sort, dir, page, size}. A strategy is a row with its backtest in each currency
// (book.js strategies); a filter keeps the backtests that pass it, and a strategy with none left is not shown.

const DAY = 86400000;
const years = (r) => (r.first_day && r.last_day ? (Date.parse(r.last_day) - Date.parse(r.first_day)) / DAY / 365.25 : null);
const over = (a, b) => (a == null || !b ? null : a / b);

// the figures: [key, how it is read from a backtest, what the typed number is divided by, how it is shown]
export const FIGURES = [
  ["years", years, 1, "num1"], ["fills", (r) => over(r.fills, years(r)), 1, "num1"], ["after", (r) => r.alpha_oos, 100, "pct"],
  ["cagr", (r) => r.cagr, 100, "pct"], ["sortino", (r) => r.sortino, 1, "num"], ["mdd", (r) => r.max_dd, 100, "pct"],
  ["calmar", (r) => r.calmar, 1, "num"], ["outlook", (r) => r.outlook_return, 100, "pct", (r) => r.outlook],
  ["fall", (r) => r.worst_fall, 100, "pct"], ["risk", (r) => r.risk_index, 1, "num"],
  ["prot", (r) => r.crisis_share, 100, "pct", (r) => r.protection], ["fit", (r) => r.fit, 100, "pct", (r) => r.fit_word],
  ["wd", (r) => r.withdrawal_alone, 100, "pct"], ["lift", (r) => r.lift_index, 100, "pct"], ["similar", (r) => r.similar_corr, 1, "num"],
];
const FIGURE = new Map(FIGURES.map((x) => [x[0], x]));

// the choices: key -> {of: a backtest's value, values: those it may be}; null counts as "none"
export const CHOICES = {
  sleeve: { of: (r) => r.sleeve, values: ["CAD", "USD"] },
  grade: { of: (r) => r.grade, values: ["A", "B", "C", "D", "none"] },
  evidence: { of: (r) => r.evidence_status, values: ["supported", "inconclusive", "contradicted", "unmeasured", "none"] },
  trades: { of: (r) => r.instruments, values: ["named list", "index members", "every listed name"] },
  side: { of: (r) => r.side, values: ["long-only", "long/short", "short-only", "by turns"] },
  origin: { of: (r) => (r.submitted == null ? null : r.submitted ? "submitted" : "published"), values: ["published", "submitted"] },
};
// a value as it stands in a string's key: "long/short" -> "longShort"
export const wordOf = (v) => v.replace(/[^a-z]+(.)/gi, (_, c) => c.toUpperCase());

export const SIZES = [10, 25, 50, 100];
export const VIEWS = ["built", "claimed", "measured"];
export const KINDS = ["risk-based", "behavioural", "structural", "none"];
export const newLook = () => ({ q: "", checks: {}, ranges: {}, view: "built", sort: "id", dir: "asc", page: 1, size: 25 });

// the shortcuts of "Explore by goal": each replaces the filters, keeps the currency unless it names one, and asks for
// five years of history
export const GOALS = [["fall", { mdd_max: "25" }], ["quiet", { fills_max: "24" }], ["after", { after_min: "0.01" }],
  ["lift", { lift_min: "0.01" }], ["canada", {}, "CAD"]];
export function goalLook(look, [, ranges, sleeve]) {
  const keep = sleeve ? [sleeve] : look.checks.sleeve ?? [];
  return { ...newLook(), size: look.size, sort: look.sort, dir: look.dir, checks: { sleeve: keep }, ranges: { years_min: "5", ...ranges } };
}

const grouped = new WeakMap();
// "strategy|currency|view" -> the places of its mechanisms in the list (mech: the core's `mechanisms` answer)
function worksOf(mech) {
  if (!grouped.has(mech)) {
    const by = new Map();
    for (const [s, sleeve, view, at] of mech.of) {
      const k = `${s}|${sleeve}|${view}`;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(at);
    }
    grouped.set(mech, by);
  }
  return grouped.get(mech);
}
// a mechanism and every one that is a form of it (momentum: among peers, trend following), as the site has it
export function withForms(names, list) {
  const out = [...names];
  for (let i = 0; i < out.length; i++) for (const m of list) if (m.parent === out[i] && !out.includes(m.name)) out.push(m.name);
  return out;
}

// what this data can be searched by: a filter none of whose values is in it is not offered
export function offered(rows) {
  const has = (get) => rows.some((s) => s.runs.some((r) => get(r) != null));
  return { figures: FIGURES.filter(([, get]) => has(get)).map(([k]) => k),
           choices: Object.keys(CHOICES).filter((k) => has(CHOICES[k].of)) };
}

export const asked = (look) => !!look.q.trim() || Object.values(look.checks).some((v) => v.length) || Object.values(look.ranges).some((v) => Number.isFinite(Number.parseFloat(v)));

// what a backtest is sorted by
const STEPS = ["A+++", "A++", "A+", "A", "B+", "B", "B-", "C+", "C", "C new", "C-", "D"];
// a grade as a number, the best the largest; null for none
export const gradeRank = (grade) => { const i = STEPS.indexOf(grade); return i < 0 ? null : STEPS.length - i; };
const SORTS = {
  id: null, name: null, sleeve: (r) => r.sleeve,
  grade: (r) => gradeRank(r.evidence ?? r.grade),
  evidence: (r) => r.evidence_status, source: (r) => r.source,
};

// the strategies that pass, sorted, each {id, name, runs: the backtests that pass}
export function find(rows, look, mech = { list: [], of: [] }) {
  const tests = [];
  for (const [k, on] of Object.entries(look.checks)) {
    if (k === "style" || !on.length) continue;
    const { of } = CHOICES[k];
    tests.push((r) => on.includes(of(r) ?? "none"));
  }
  for (const [k, , scale] of FIGURES) {
    const get = FIGURE.get(k)[1];
    for (const [end, ok] of [["min", (x, b) => x >= b], ["max", (x, b) => x <= b]]) {
      const v = Number.parseFloat(look.ranges[`${k}_${end}`]);
      if (Number.isFinite(v)) tests.push((r) => { const x = get(r); return x != null && ok(x, v / scale); });
    }
  }
  if (look.checks.style?.length) {
    const by = worksOf(mech), want = new Set(withForms(look.checks.style, mech.list).map((n) => mech.list.findIndex((m) => m.name === n)));
    tests.push((r, id) => (by.get(`${id}|${r.sleeve}|${look.view}`) ?? []).some((at) => want.has(at)));
  }
  const q = look.q.trim().toLowerCase(), up = look.dir === "asc" ? 1 : -1;
  const out = [];
  for (const s of rows) {
    if (q && !s.name.toLowerCase().includes(q)) continue;
    const runs = s.runs.filter((r) => tests.every((ok) => ok(r, s.id)));
    if (runs.length) out.push(runs.length === s.runs.length ? s : { ...s, runs });
  }
  const words = (a, b) => String(a).localeCompare(String(b));
  if (look.sort === "name") return out.sort((a, b) => up * words(a.name, b.name) || a.id - b.id);
  const get = SORTS[look.sort] ?? FIGURE.get(look.sort)?.[1];
  if (!get) return out.sort((a, b) => up * (a.id - b.id));
  const cmp = (x, y) => (typeof x === "number" ? x - y : words(x, y));
  // a strategy stands where the better placed of its backtests does; one with no value is last either way
  const at = new Map(out.map((s) => [s.id, s.runs.map(get).filter((x) => x != null).sort((x, y) => up * cmp(x, y))[0]]));
  return out.sort((a, b) => {
    const x = at.get(a.id), y = at.get(b.id);
    if (x == null || y == null) return (x == null) - (y == null) || a.id - b.id;
    return up * cmp(x, y) || a.id - b.id;
  });
}

// the page asked for, held to those there are: {rows, page, pages, from, to, total}
export function pageOf(found, look) {
  const pages = Math.max(1, Math.ceil(found.length / look.size)), page = Math.min(Math.max(1, look.page), pages);
  const from = (page - 1) * look.size;
  return { rows: found.slice(from, from + look.size), page, pages, from: found.length ? from + 1 : 0, to: Math.min(found.length, from + look.size), total: found.length };
}
