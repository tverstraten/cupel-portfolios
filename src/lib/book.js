// A book as the app holds it: the user's accounts, the settings of the calculation, and what is held at what
// weight. It is exactly what the core takes (core/cupel_core/api.py), so a book exported from the app is a file the
// core reads, and nothing is translated between the screens and the calculation.
//
// A weight is a share of the capital (all the accounts together), as in cupel's own books. The screens show and
// take it as a percentage of its pool's money, which is what a person thinks in: `toPool` and `fromPool`.

export const FILE_KIND = "cupel-book";
export const FILE_VERSION = 1;

// The country a portfolio starts in before anyone signs in (it can be changed on the screen): the system's own
export function systemCountry(nav = globalThis.navigator) {
  return /-US$/i.test(nav?.language ?? "") ? "US" : "CA";
}

export function newBook(country = "CA") {
  return { name: "", country, accounts: [], buying_power: 0, collateral: [], margin: "off", rebalance: "M",
           years: 30, ruin: 0.05, inflation: 0.02, tax: {}, holdings: [] };
}

// What a portfolio was made for is kept with it (`aim`: withdrawal, cagr_dd, sortino or equal, from the last build or the last
// amounts found and used); one entered by hand has none. The core does not read it; Results leads with the withdrawal by it.

export const poolKey = (h) => `${h.sleeve}|${h.lever ? 1 : 0}`;

// a holding's weight as a share of its pool's money (pools: the core's `pools` answer)
export function toPool(h, pools) {
  const p = pools.pools.find((x) => x.sleeve === h.sleeve && x.lever === h.lever);
  return p ? h.weight / p.share : null;
}
export function fromPool(share, sleeve, lever, pools) {
  const p = pools.pools.find((x) => x.sleeve === sleeve && x.lever === lever);
  return p ? share * p.share : 0;
}

// The catalogue as a person reads it: one row a strategy, {id, name, runs: its backtest in each currency}. The release has
// a row for every backtest: each variation of a strategy (its rule with something changed) under the strategy's name,
// in each currency. A strategy's row is its own rule's; one with no backtest of its own rule shows its first variation.
export function strategies(catalogue) {
  const by = new Map();
  for (const r of catalogue) {
    const k = r.strategy_id ?? r.run_id;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  return [...by].map(([id, all]) => {
    const own = all.filter((r) => r.is_anchor !== false);
    const first = Math.min(...all.map((r) => r.variation_id ?? 0));
    const runs = own.length ? own : all.filter((r) => (r.variation_id ?? 0) === first);
    return { id, name: runs[0].name, runs: [...new Map(runs.map((r) => [r.sleeve, r])).values()].sort((a, b) => a.sleeve.localeCompare(b.sleeve)) };
  });
}

// each pool's total, as a share of its own money (1 = fully invested; above 1 = borrowing)
export function poolTotals(book, pools) {
  const out = {};
  for (const p of pools.pools) out[poolKey(p)] = 0;
  for (const h of book.holdings) if (poolKey(h) in out) out[poolKey(h)] += toPool(h, pools);
  return out;
}

export function setHolding(book, run, sleeve, lever, weight) {
  const same = (h) => h.run === run && h.sleeve === sleeve && h.lever === lever;
  if (!(weight > 0)) return { ...book, holdings: book.holdings.filter((h) => !same(h)) };
  // one already held keeps its place: its row does not move while its weight is typed
  if (book.holdings.some(same)) return { ...book, holdings: book.holdings.map((h) => (same(h) ? { ...h, weight } : h)) };
  return { ...book, holdings: [...book.holdings, { run, sleeve, lever, weight }] };
}

export function removeRun(book, run) {
  return { ...book, holdings: book.holdings.filter((h) => h.run !== run) };
}

// an account given another name keeps its tick as one that backs the margin (`collateral` holds the names)
export function renameAccount(book, i, name) {
  const was = book.accounts[i].name;
  const accounts = book.accounts.map((a, k) => (k === i ? { ...a, name } : a));
  if (!book.collateral.includes(was)) return { ...book, accounts };
  const shared = accounts.some((a) => a.name === was);
  return { ...book, accounts, collateral: [...new Set([...book.collateral.filter((c) => shared || c !== was), name])] };
}

// names that back the margin and that no account has (kept by an app that did not follow a new name): dropped, and said
export function fitCollateral(book) {
  const gone = (book.collateral ?? []).filter((c) => !book.accounts.some((a) => a.name === c));
  return { book: gone.length ? { ...book, collateral: book.collateral.filter((c) => !gone.includes(c)) } : book, gone };
}

// the book with what each account is to convert to US dollars ({name: amount}; an account not named converts nothing)
export function convertBook(book, convert) {
  return { ...book, accounts: book.accounts.map((a) => ({ ...a, convert: convert?.[a.name] ?? 0 })) };
}

// holdings whose pool the accounts no longer form (an account was removed): dropped, and said
export function fitToPools(book, pools) {
  const keys = new Set(pools.pools.map(poolKey));
  const gone = book.holdings.filter((h) => !keys.has(poolKey(h)));
  return { book: gone.length ? { ...book, holdings: book.holdings.filter((h) => keys.has(poolKey(h))) } : book, gone };
}

// --- a book as a file: what the user exports, keeps, and may choose to give an adviser ---------------------------

export function exportBook(book, release) {
  return JSON.stringify({ kind: FILE_KIND, version: FILE_VERSION,
                          release: release ? { release_id: release.release_id, as_of: release.manifest.as_of } : null,
                          book }, null, 1);
}

// The book in a file, or an Error whose message is a key of the strings (src/lib/strings.js) saying what is wrong.
export function importBook(text) {
  let f;
  try { f = JSON.parse(text); } catch { throw new Error("import.notJson"); }
  if (!f || f.kind !== FILE_KIND) throw new Error("import.notBook");
  if (f.version !== FILE_VERSION) throw new Error("import.version");
  const b = f.book;
  const num = (x) => typeof x === "number" && Number.isFinite(x);
  const ok = b && typeof b === "object" && ["CA", "US"].includes(b.country) && Array.isArray(b.accounts) && Array.isArray(b.holdings)
    && b.accounts.every((a) => typeof a.name === "string" && typeof a.type === "string" && num(a.balance)
      && [a.usd, a.convert].every((x) => x === undefined || num(x)))
    && b.holdings.every((h) => Number.isInteger(h.run) && ["CAD", "USD"].includes(h.sleeve) && typeof h.lever === "boolean" && num(h.weight));
  const taxed = b?.tax === undefined || (b.tax && typeof b.tax === "object" && Object.values(b.tax).every(num));
  if (!ok || !taxed) throw new Error("import.shape");
  return { ...newBook(b.country), ...b };
}


// A title or a future search preference does not change the holdings being evaluated.
export function analysisKey(book) {
  return JSON.stringify({...book,name:undefined,generation:undefined,beliefs:undefined});
}
