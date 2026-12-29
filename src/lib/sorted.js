// The order of a table's rows by a column its reader chose (src/Sorted.jsx draws it). No screen here.

const words = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
const none = (x) => x == null || Number.isNaN(x);

// the rows' places in the order asked for; a row with no value is last either way, and equal ones stay as they were
export function orderOf(rows, of, dir) {
  const up = dir === "asc" ? 1 : -1, at = rows.map(of);
  return rows.map((_, i) => i).sort((i, j) => {
    const x = at[i], y = at[j];
    if (none(x) || none(y)) return none(x) - none(y) || i - j;
    return up * (typeof x === "string" ? words(x, y) : x - y) || i - j;
  });
}

// the direction a press of a column's heading asks for: words from A, figures from the largest, then the other way
export function pressed(by, key, rows, of) {
  if (by?.key === key) return { key, dir: by.dir === "asc" ? "desc" : "asc" };
  return { key, dir: typeof rows.map(of).find((x) => !none(x)) === "string" ? "asc" : "desc" };
}

// The order while a table is being typed in: changing one row's value does not move it from under the person's hands, and a
// row added stands last. Anything else that changes the rows (one removed, a new result) sorts them again: null.
export function held(was, order, rows) {
  if (was.length !== rows.length && was.length + 1 !== rows.length) return null;
  const changed = was.filter((r, i) => r !== rows[i]).length;
  if (was.length === rows.length) return changed <= 1 ? order : null;
  return changed ? null : [...order, was.length];
}
