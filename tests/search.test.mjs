// Finding a strategy (src/lib/search.js): what the website's /strategies page filters, sorts and pages by.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asked, find, goalLook, GOALS, newLook, offered, pageOf, withForms, wordOf } from "../src/lib/search.js";

const run = (id, sleeve, more) => ({ run_id: id * 10 + (sleeve === "USD" ? 1 : 0), sleeve, first_day: "2010-01-01", last_day: "2020-01-01", fills: 100, ...more });
const ROWS = [
  { id: 1, name: "Trend one", runs: [run(1, "CAD", { cagr: 0.05, max_dd: 0.2, grade: "A", evidence: "A+", evidence_status: "supported" }), run(1, "USD", { cagr: 0.2, max_dd: 0.5, grade: "C", evidence: "C", evidence_status: "inconclusive" })] },
  { id: 2, name: "Value two", runs: [run(2, "USD", { cagr: 0.1, max_dd: 0.25, fills: 1000, grade: "B", evidence: "B-", evidence_status: "inconclusive" })] },
  { id: 3, name: "Unrated trend", runs: [run(3, "CAD", { cagr: null, max_dd: 0.1, first_day: "2018-01-01" })] },
];
const MECH = { list: [{ name: "momentum", parent: null }, { name: "trend", parent: "momentum" }, { name: "value", parent: null }],
               of: [[1, "CAD", "built", 1], [1, "USD", "claimed", 2], [2, "USD", "built", 2]] };
const ids = (look, mech = MECH) => find(ROWS, { ...newLook(), ...look }, mech).map((s) => s.id);

test("a filter keeps the backtests that pass, and a strategy with none left goes", () => {
  assert.deepEqual(ids({}), [1, 2, 3]);
  assert.deepEqual(ids({ q: " TREND " }), [1, 3]);
  const got = find(ROWS, { ...newLook(), checks: { sleeve: ["USD"] } }, MECH);
  assert.deepEqual(got.map((s) => [s.id, s.runs.length]), [[1, 1], [2, 1]]);
  assert.equal(ROWS[0].runs.length, 2);                                       // the catalogue itself is left as it was
  assert.deepEqual(ids({ checks: { grade: ["A", "none"] } }), [1, 3]);
  assert.deepEqual(ids({ checks: { evidence: ["inconclusive"], sleeve: ["CAD"] } }), []);
});

test("a figure's limits are typed as shown, both ends count, and one without the figure is left out", () => {
  assert.deepEqual(ids({ ranges: { mdd_max: "25" } }), [1, 2, 3]);
  assert.deepEqual(ids({ ranges: { mdd_max: "25", cagr_min: "10" } }), [2]);
  assert.deepEqual(ids({ ranges: { cagr_min: "0" } }), [1, 2]);
  assert.deepEqual(ids({ ranges: { cagr_min: "", years_min: "-" } }), [1, 2, 3]);
  assert.deepEqual(ids({ ranges: { fills_max: "24" } }), [1]);                // a year, not in all: 100 over 10 years, 1000, and 100 over 2
  assert.deepEqual(ids({ ranges: { years_min: "5" } }), [1, 2]);
});

test("a mechanism finds its forms, in the view asked for", () => {
  assert.deepEqual(withForms(["momentum"], MECH.list), ["momentum", "trend"]);
  assert.deepEqual(ids({ checks: { style: ["momentum"] } }), [1]);
  assert.deepEqual(ids({ checks: { style: ["value"] } }), [2]);
  assert.deepEqual(ids({ checks: { style: ["value"] }, view: "claimed" }), [1]);
});

test("sorting, with what has no value last either way", () => {
  assert.deepEqual(ids({ sort: "cagr", dir: "desc" }), [1, 2, 3]);
  assert.deepEqual(ids({ sort: "cagr", dir: "asc" }), [1, 2, 3]);             // 1's Canadian test is the smallest
  assert.deepEqual(ids({ sort: "mdd", dir: "asc" }), [3, 1, 2]);
  assert.deepEqual(ids({ sort: "grade", dir: "desc" }), [1, 2, 3]);
  assert.deepEqual(ids({ sort: "grade", dir: "asc" }), [1, 2, 3]);            // C comes before B-
  assert.deepEqual(ids({ sort: "name", dir: "desc" }), [2, 3, 1]);
  assert.deepEqual(ids({ sort: "sleeve", dir: "asc" }), [1, 3, 2]);
  assert.deepEqual(ids({ sort: "id", dir: "desc" }), [3, 2, 1]);
});

test("the shortcuts replace the filters and keep the currency", () => {
  const look = goalLook({ ...newLook(), size: 50, checks: { sleeve: ["USD"], grade: ["A"] } }, GOALS[0]);
  assert.deepEqual([look.checks, look.ranges, look.size], [{ sleeve: ["USD"] }, { years_min: "5", mdd_max: "25" }, 50]);
  assert.deepEqual(goalLook(look, GOALS.at(-1)).checks, { sleeve: ["CAD"] });
  assert.ok(asked(look) && !asked(newLook()));
});

test("pages, and only the filters this data has", () => {
  const p = pageOf(find(ROWS, newLook(), MECH), { ...newLook(), size: 2, page: 9 });
  assert.deepEqual([p.rows.map((s) => s.id), p.page, p.pages, p.from, p.to, p.total], [[3], 2, 2, 3, 3, 3]);
  assert.deepEqual(pageOf([], newLook()), { rows: [], page: 1, pages: 1, from: 0, to: 0, total: 0 });
  const o = offered(ROWS);
  assert.ok(o.figures.includes("cagr") && !o.figures.includes("after") && o.choices.includes("grade") && !o.choices.includes("trades"));
  assert.equal(wordOf("every listed name"), "everyListedName");
  assert.equal(wordOf("long/short"), "longShort");
});
