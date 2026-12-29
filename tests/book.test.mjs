// The book model and the API client (src/lib/book.js, src/lib/api.js): weights as a share of a pool's money and
// back, a book saved to a file and opened again, a file that is not one refused in words, and the API's answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { exportBook, fitCollateral, fitToPools, fromPool, importBook, newBook, poolTotals, renameAccount, setHolding, strategies, toPool } from "../src/lib/book.js";
import { fileName } from "../src/lib/savefile.js";
import { STRINGS } from "../src/lib/strings.js";
import { EXPECTED } from "./helpers.mjs";

const BOOK = EXPECTED.self_check[0].book, POOLS = EXPECTED.pools;

test("a weight is shown as a share of its pool's money, and entered the same way", () => {
  const h = BOOK.holdings[0];                                  // 0.25 of the capital, in the CAD registered pool (35/58)
  assert.ok(Math.abs(toPool(h, POOLS) - 0.25 / (35 / 58)) < 1e-12);
  assert.ok(Math.abs(fromPool(toPool(h, POOLS), h.sleeve, h.lever, POOLS) - h.weight) < 1e-15);
  const totals = poolTotals(BOOK, POOLS);
  assert.ok(Math.abs(totals["CAD|0"] - 1) < 1e-12 && Math.abs(totals["USD|0"] - 1) < 1e-12);
  assert.ok(totals["CAD|1"] > 1);                              // the margin accounts borrow
});

test("a holding is set, replaced and removed; holdings of money that is gone are dropped and counted", () => {
  let b = setHolding(newBook(), 101, "CAD", false, 0.2);
  b = setHolding(b, 101, "CAD", false, 0.3);
  assert.deepEqual(b.holdings, [{ run: 101, sleeve: "CAD", lever: false, weight: 0.3 }]);
  assert.deepEqual(setHolding(b, 101, "CAD", false, 0).holdings, []);
  // one already held keeps its place, and the others are the same objects
  const two = setHolding(b, 102, "CAD", false, 0.1), again = setHolding(two, 101, "CAD", false, 0.4);
  assert.deepEqual(again.holdings.map((h) => [h.run, h.weight]), [[101, 0.4], [102, 0.1]]);
  assert.equal(again.holdings[1], two.holdings[1]);
  const noMargin = { ...POOLS, pools: POOLS.pools.filter((p) => !p.lever) };
  const fit = fitToPools(BOOK, noMargin);
  assert.equal(fit.gone.length, 2);
  assert.ok(fit.book.holdings.every((h) => !h.lever));
});

test("a book saved to a file opens again as the same book", () => {
  const text = exportBook(BOOK, { release_id: 1, manifest: { as_of: "2025-12-31" } });
  const file = JSON.parse(text);
  assert.equal(file.kind, "cupel-book");
  assert.deepEqual(file.release, { release_id: 1, as_of: "2025-12-31" });
  assert.deepEqual(importBook(text), { ...newBook("CA"), ...BOOK });
});

test("a file that is not a book is refused, with a message the app has in both languages", () => {
  const cases = [["not json at all", "import.notJson"], ['{"kind":"other"}', "import.notBook"],
                 ['{"kind":"cupel-book","version":2,"book":{}}', "import.version"],
                 ['{"kind":"cupel-book","version":1,"book":{"country":"CA","accounts":[{"name":"a"}],"holdings":[]}}', "import.shape"],
                 ['{"kind":"cupel-book","version":1,"book":{"country":"FR","accounts":[],"holdings":[]}}', "import.shape"]];
  for (const [text, key] of cases) {
    assert.throws(() => importBook(text), (e) => e.message === key, text);
    assert.ok(STRINGS.en[key] && STRINGS.fr[key]);
  }
});

test("a portfolio starts in the system's own country: the United States for en-US, else Canada", async () => {
  const { systemCountry } = await import("../src/lib/book.js");
  assert.deepEqual(["en-US", "en-CA", "fr-CA", undefined].map((language) => systemCountry({ language })), ["US", "CA", "CA", "CA"]);
});

test("the catalogue has one row a strategy: its own rule's backtest in each currency, and no variation of it", () => {
  const run = (run_id, strategy_id, sleeve, variation_id, is_anchor) => ({ run_id, strategy_id, sleeve, variation_id, is_anchor, name: `S${strategy_id}` });
  const got = strategies([run(1, 10, "USD", 5, true), run(2, 10, "CAD", 5, true), run(3, 10, "USD", 6, false), run(4, 10, "CAD", 7, false),
                          run(5, 11, "USD", 9, false), run(6, 11, "USD", 8, false)]);
  assert.deepEqual(got.map((s) => [s.id, s.name, s.runs.map((r) => r.run_id)]), [[10, "S10", [2, 1]], [11, "S11", [6]]]);
});

test("a file's name is one Windows and macOS accept", () => {
  assert.equal(fileName('My: "plan" / 2027?.'), "My plan 2027.cupel-book.json");
  assert.equal(fileName(""), "cupel.cupel-book.json");
});

test("an account that backs the margin still does under a new name; a name no account has is dropped", () => {
  const b = { ...newBook("CA"), accounts: [{ name: "tfsa1" }, { name: "margin" }], collateral: ["tfsa1", "margin"] };
  assert.deepEqual(renameAccount(b, 0, "tfsa todd").collateral, ["margin", "tfsa todd"]);
  assert.deepEqual(renameAccount({ ...b, collateral: ["margin"] }, 0, "x").collateral, ["margin"]);
  const old = { ...b, accounts: [{ name: "tfsa todd" }, { name: "margin" }] };
  assert.deepEqual([fitCollateral(old).gone, fitCollateral(old).book.collateral], [["tfsa1"], ["margin"]]);
  assert.equal(fitCollateral(b).book, b);
});
