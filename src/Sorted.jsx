// A table whose reader chooses the column it is sorted by: a press of a heading sorts by it, another turns it round. Every
// table of the app is one of these but the strategies' own list, which is sorted before it is cut into pages (Strategies.jsx).
//
// cols: {key, label, tip, of: a row's value to sort by, n: a figure}; a column with no `of` is not sorted by (its buttons).
// children(row, i) draws a row; i is its place in `rows`, whatever the order shown.
import { useRef, useState } from "react";
import { held, orderOf, pressed } from "./lib/sorted.js";

export function Sorted({ rows, cols, testid, children }) {
  const [by, setBy] = useState(null), last = useRef(null);
  const shown = cols.filter(Boolean), of = shown.find((c) => c.key === by?.key)?.of;
  let order = rows.map((_, i) => i);
  if (of) order = (last.current?.by === by && held(last.current.rows, last.current.order, rows)) || orderOf(rows, of, by.dir);
  last.current = { by, rows, order };
  return (
    <table data-testid={testid}>
      <thead><tr>{shown.map((c) => {
        const on = !!of && by.key === c.key;
        return <th key={c.key} className={c.n ? "n" : undefined} data-tip={c.tip} aria-sort={on ? (by.dir === "asc" ? "ascending" : "descending") : undefined}>
          {c.of ? <button className="sort" data-tip={c.tip} onClick={() => setBy(pressed(by, c.key, rows, c.of))} data-testid={`${testid}-sort-${c.key}`}>{c.label}{on ? (by.dir === "asc" ? " ▲" : " ▼") : ""}</button> : c.label}</th>;
      })}</tr></thead>
      <tbody>{order.map((i) => children(rows[i], i))}</tbody>
    </table>
  );
}
