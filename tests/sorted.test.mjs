// A table's rows in the order its reader chose (src/lib/sorted.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { held, orderOf, pressed } from "../src/lib/sorted.js";

const rows = [{ n: "b 10", x: 2 }, { n: "A", x: null }, { n: "b 9", x: 5 }, { n: "c", x: 2 }];
const name = (r) => r.n, x = (r) => r.x;

test("words and figures sort either way, what has no value is last, and equal rows stay as they were", () => {
  assert.deepEqual(orderOf(rows, name, "asc"), [1, 2, 0, 3]);
  assert.deepEqual(orderOf(rows, name, "desc"), [3, 0, 2, 1]);
  assert.deepEqual(orderOf(rows, x, "asc"), [0, 3, 2, 1]);
  assert.deepEqual(orderOf(rows, x, "desc"), [2, 0, 3, 1]);
  assert.deepEqual(orderOf([{ x: 3 }, { x: Infinity }, { x: Infinity }], x, "desc"), [1, 2, 0]);
});

test("a heading pressed: words from A, figures from the largest, and the other way when pressed again", () => {
  assert.deepEqual(pressed(null, "n", rows, name), { key: "n", dir: "asc" });
  assert.deepEqual(pressed({ key: "n", dir: "asc" }, "x", rows, x), { key: "x", dir: "desc" });
  assert.deepEqual(pressed({ key: "x", dir: "desc" }, "x", rows, x), { key: "x", dir: "asc" });
});

test("a row being typed in stays where it is, one added is last, and any other change sorts again", () => {
  const order = [1, 2, 0, 3], typed = rows.map((r, i) => (i === 2 ? { ...r, x: 1 } : r));
  assert.deepEqual(held(rows, order, typed), order);
  assert.deepEqual(held(rows, order, [...rows, { n: "0" }]), [1, 2, 0, 3, 4]);
  assert.equal(held(rows, order, rows.slice(1)), null);
  assert.equal(held(rows, order, rows.map((r) => ({ ...r }))), null);
});
