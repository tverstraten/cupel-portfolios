// The app from end to end, as a person uses it (OPPORTUNITY-PLAN-APPS.md B1-B5, B7, B8; sign-in and the data fetched
// by the app itself, Todd 2026-10-05): the built screens loaded
// in the system's own browser engine (Edge, which is the WebView2 the Windows app draws with), the core running in
// its worker on the shipped Python runtime, and cupel's API stood in for by a server that serves the small test
// release and records every request made to it.
//
// The screens are built twice here, pointed at that server: as a release makes them, and with the optimizer left out. Where Tauri is not there the app keeps its files in the browser's own storage (src/lib/store.js).
//
//   npm run test:e2e
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { APP, EXPECTED, apiServer, fixture } from "../helpers.mjs";

const BOOK = EXPECTED.self_check[0].book;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
               ".wasm": "application/wasm", ".zip": "application/zip", ".whl": "application/octet-stream", ".py": "text/plain", ".png": "image/png" };

function serveDir(dir) {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = path.join(dir, rel === "/" ? "index.html" : rel);
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((x) => { server.closeAllConnections?.(); server.close(x); }) })));
}

function build(outDir, api, extra = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("VITE_")));
  execFileSync(process.execPath, [path.join(APP, "node_modules", "vite", "bin", "vite.js"), "build", "--outDir", outDir, "--logLevel", "error"],
               { cwd: APP, env: { ...clean, VITE_CUPEL_API: api, VITE_CUPEL_SITE: api, ...extra }, stdio: "pipe" });
  return path.join(APP, outDir);
}

let api, site, siteOpt, browser, context, page;
const asked = [];                 // every request the page made, anywhere
const errors = [];

before(async () => {
  execFileSync(process.execPath, [path.join(APP, "scripts", "bundle-core.mjs")], { cwd: APP, stdio: "pipe" });
  api = await apiServer(fixture());
  site = await serveDir(build(`dist-e2e-${process.pid}`, api.url));
  siteOpt = await serveDir(build(`dist-e2e-opt-${process.pid}`, api.url, { VITE_CUPEL_OPTIMIZER: "off" }));
  browser = await chromium.launch({ channel: "msedge", headless: true });
  context = await browser.newContext({ locale: "en-CA", acceptDownloads: true });
  page = await context.newPage();
  page.on("request", (r) => asked.push(r.url()));
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
});

after(async () => {
  await browser?.close();
  await Promise.all([api?.close(), site?.close(), siteOpt?.close()]);
  for (const d of [`dist-e2e-${process.pid}`, `dist-e2e-opt-${process.pid}`]) fs.rmSync(path.join(APP, d), { recursive: true, force: true });
});

const id = (x) => `[data-testid="${x}"]`;
const ready = (p = page) => p.waitForSelector(`${id("core-status")}[data-status="ready"]`, { timeout: 120000, state: "attached" });
const raw = async (testid, p = page) => Number(await p.getAttribute(id(testid), "data-raw"));
// the app's own fetch of its data has ended this way (the line itself is empty when there is no data to name)
const fetched = (p = page, status = "current") => p.waitForSelector(`${id("data-line")}[data-status="${status}"]`, { timeout: 120000, state: "attached" });
const apiPaths = (server, from = 0) => server.requests.slice(from).filter((r) => r.path.startsWith("/api/")).map((r) => `${r.method} ${r.path}`);

// A person signs in: Sign in pressed in the app, the browser opening on cupel's page, and (signed in to cupel there)
// the sign-in approved. Returns the page the app opened and the sign-in as cupel holds it.
async function signIn(p = page, server = api, who) {
  const [opened] = await Promise.all([p.context().waitForEvent("page"), p.click(id("signin-start"))]);
  await p.waitForSelector(id("signin-check"));
  const login = server.logins.at(-1);
  const address = opened.url();
  await opened.close();
  server.approve(who);
  await p.waitForSelector(id("tab-book"), { timeout: 30000 });
  return { address, login };
}

test("the app opens, its calculator starts from the app's own files, and until someone signs in there is only Sign in", async () => {
  await page.goto(site.url);
  await ready();
  assert.equal(await page.locator(id("splash")).count(), 0);
  // the Python runtime and the core came from the app itself, never from the internet
  const runtime = asked.filter((u) => /pyodide|cupel_core|\.whl/.test(u));
  assert.ok(runtime.length > 8 && runtime.every((u) => u.startsWith(site.url)), "a runtime file was asked of another address");
  assert.equal(await page.locator(id("signin")).count(), 1);
  for (const tab of ["book", "strategies", "results", "compare", "data", "account"]) assert.equal(await page.locator(id(`tab-${tab}`)).count(), 0, tab);
  assert.equal(await page.locator(id("data-line")).count(), 0);
  assert.equal(api.requests.length, 0, "cupel was asked for something before anyone signed in");
});

test("signing in: the browser opens on cupel's page, the app shows the same code, and nothing is typed into the app", async () => {
  // started and given up: the app stops asking, and that sign-in is never used
  const [first] = await Promise.all([context.waitForEvent("page"), page.click(id("signin-start"))]);
  await page.waitForSelector(id("signin-check"));
  await first.close();
  await page.click(id("signin-cancel"));
  await page.waitForSelector(id("signin-start"));
  const given = api.requests.length;
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal(api.requests.length, given, "the app went on asking after Cancel");
  api.approve({ email: "someone-else@example.com", country: "US", region: "Vermont" });     // approved too late: nobody is asking
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(await page.locator(id("tab-book")).count(), 0);

  // started again: pending until the person approves in their browser
  const [opened] = await Promise.all([context.waitForEvent("page"), page.click(id("signin-start"))]);
  await page.waitForSelector(id("signin-check"));
  const login = api.logins.at(-1);
  assert.equal(api.logins.length, 2);
  assert.equal(opened.url(), `${api.url}/app/signin?login=${login.login_id}`);              // cupel's own page, and this sign-in
  assert.ok(!opened.url().includes(login.secret));
  assert.equal(await page.textContent(id("signin-check")), login.check);
  assert.equal(await page.textContent(id("signin-url")), opened.url());                    // and the address, should the browser not open
  await opened.close();
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal(await page.locator(id("tab-book")).count(), 0);                             // asked, and told: not yet
  assert.ok(apiPaths(api, given).filter((x) => x === "POST /api/v1/app/login/take").length >= 2);
  api.approve();
  await page.waitForSelector(id("tab-book"), { timeout: 30000 });
  assert.equal(await page.locator(id("signin")).count(), 0);
  // what the app sent to sign in: a request with nothing in it, and the secret it was given. Nothing of the person's.
  const sent = api.requests.filter((r) => r.path.startsWith("/api/v1/app/login"));
  assert.ok(sent.filter((r) => r.path === "/api/v1/app/login").every((r) => r.body === ""));
  assert.ok(sent.filter((r) => r.path.endsWith("/take")).every((r) => /^\{"secret":"secret-[12]-s+"\}$/.test(r.body)));
  assert.deepEqual(api.logins.map((l) => l.taken), [false, true]);
  await visit(page,"account");
  assert.match(await page.textContent(id("signed-in")), /Signed in as someone@example\.com, Ontario/);
});

test("the data arrives by itself: nothing is pressed, every part is checked, and the self-check passes", async () => {
  await fetched();
  await visit(page,"data");
  assert.match(await page.textContent(id("data-state")), /Data as of 2025-12-31 \(release 1, 14 strategy runs\)/);
  assert.match(await page.textContent(id("data-ok")), /Newer data was fetched and checked/);
  await page.waitForSelector(id("check-pass"), { timeout: 120000 });
  assert.match(await page.textContent(id("check-pass")), /2 reference portfolios match/);
  assert.match(await page.textContent(id("data-line")), /Data as of 2025-12-31/);
  // every request for the release carried the app's token, and none before it had one
  const rel = api.requests.filter((r) => r.path.startsWith("/api/v1/releases/"));
  // the days too, for the self-check holds their strategies; not what a portfolio is built from, until one is
  assert.equal(rel.length, 1 + fixture().manifest.parts.filter((p) => !p.part.startsWith("candidates/")).length);
  assert.ok(rel.every((r) => r.token));
  // asked again (nobody has to): nothing new to fetch
  const before = api.requests.length;
  await page.click(id("data-again"));
  await page.waitForFunction((sel) => /newest data/.test(document.querySelector(sel)?.textContent ?? ""), id("data-ok"));
  assert.deepEqual(apiPaths(api, before), ["GET /api/v1/releases/current"]);
});

test("a portfolio is entered by hand: accounts, their money, strategies and weights", async () => {
  await visit(page,"book");
  await page.click(id("portfolio-menu")); await page.click(id("book-rename")); await page.fill(id("book-name"), "Mine"); await page.press(id("book-name"),"Enter");
  await page.selectOption(id("acct-type-0"), "RRSP");
  await page.fill(id("acct-name-0"), "RRSP");
  await page.fill(id("acct-balance-0"), "400000");
  await page.click(id("fold-settings")+" > summary");
  await page.click(id("fold-fx")+" summary");
  await page.fill(id("acct-usd-0"), "150000");
  await visit(page,"results");
  await page.selectOption(id("holdings-layout"),"classic");
  await page.click(id("fold-groups")+" summary");
  await page.waitForSelector(id("pools"));
  assert.match(await page.textContent(id("capital")), /400,000 CAD in all/);
  const pools = await page.locator(`${id("pools")} li`).allTextContents();
  assert.equal(pools.length, 2);
  assert.match(pools[0], /CAD registered: 250,000 CAD \(62\.5% of the total\)/);
  // a strategy is added to the money it may be held in, and only there
  await visit(page,"strategies");
  await page.fill(id("cat-search"), "index fund");
  assert.equal(await page.locator(`${id("catalogue")} tbody tr`).count(), 2);
  await page.click(id("add-101-CAD-0"));
  await page.click(id("add-201-USD-0"));
  assert.equal(await page.locator(id("add-101-USD-0")).count(), 0);           // a CAD run is never offered US dollars
  await visit(page,"results");
  await page.fill(id("weight-101-CAD-0"), "100");
  await page.fill(id("weight-201-USD-0"), "60");
  const totals = await page.locator(`${id("pool-totals")} li`).allTextContents();
  assert.match(totals[0], /100\.0% of its money is invested$/);
  assert.match(totals[1], /60\.0% of its money is invested \(the rest is cash\)/);
  await visit(page,"results");
  await page.click(id("evaluate"));
  await page.waitForSelector(id("result"), { timeout: 120000 });
  assert.match(await page.textContent(id("cash")), /USD registered: 15\.0% of the total is cash/);
  assert.equal(await page.locator(id("no-breaks")).count(), 1);
  assert.ok((await raw("fig-withdrawal")) > 0.01);
});

test("a portfolio opened from a file works out to the expected figures, to the last digit kept", async () => {
  await visit(page,"book");
  await page.setInputFiles(id("book-file"), { name: "book.cupel-book.json", mimeType: "application/json",
                                              buffer: Buffer.from(JSON.stringify({ kind: "cupel-book", version: 1, book: BOOK })) });
  await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 7, `${id("holdings")} tbody tr`);
  await page.waitForFunction((sel) => /580,000 CAD in all/.test(document.querySelector(sel)?.textContent ?? ""), id("capital"));
  await visit(page,"results");
  await page.click(id("evaluate"));
  await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 7, `${id("result-holdings")} tbody tr`, { timeout: 180000 });
  for (const [testid, key] of [["fig-withdrawal", "withdrawal"], ["fig-cagr", "cagr"]]) {
    const got = await raw(testid), want = EXPECTED.book[key];
    assert.ok(Math.abs(got - want) <= 1e-9 * Math.max(1, Math.abs(want)), `${key}: ${got} on the screen, ${want} expected, by ${got - want}`);
  }
  assert.equal(await page.locator(id("no-breaks")).count(), 1);
  assert.equal(await page.locator(`${id("curve")} path.line`).count(), 1);
  assert.equal(await page.locator(`${id("fan")} path`).count(), 5);
  // every figure the website's portfolio page shows
  const F = EXPECTED.book.figures, M = EXPECTED.book.monte_carlo;
  for (const [testid, want] of [["fig-sortino", F.sortino], ["fig-drawdown", F.max_dd], ["fig-total", F.total_return], ["fig-sharpe", F.sharpe],
    ["fig-volatility", F.volatility], ["fig-calmar", F.calmar], ["fig-under", F.under_days], ["fig-best", F.best_year_return], ["fig-worst", F.worst_year_return],
    ["fig-months", F.positive_months], ["fig-mc-median", M.fan.at(-1).q[2]], ["fig-mc-p5", M.fan.at(-1).q[0]], ["fig-mc-ruin", M.ruin_none], ["fig-mc-months", M.months]]) {
    const got = await raw(testid);
    assert.ok(Math.abs(got - want) <= 1e-7 * Math.max(1, Math.abs(want)), `${testid}: ${got} on the screen, ${want} expected`);
  }
  assert.equal(await page.locator(`${id("falls")} path.line`).count(), 1);
  assert.equal(await page.locator(`${id("strategy-figures")} tbody tr`).count(), EXPECTED.book.strategies.length);
  assert.equal(await page.locator(`${id("strategy-figures")} thead th`).count(), 18);
  assert.equal(await page.locator(`${id("contribution")} tbody tr`).count(), EXPECTED.book.strategies.length);
  assert.equal(await page.locator(`${id("tradable-late")} tbody tr`).count(), EXPECTED.book.tradable.late.length);
  assert.ok(await page.locator(`${id("tradable-chart")} rect`).count() >= 2);
  assert.equal(await page.locator(id("passed")).count(), 0);                    // only for a portfolio the app chose
  assert.match(await page.textContent(id("result")), /hindsight experiment/);
  assert.match(await page.textContent(id("result")), /not orders/);
});

test("what if: a person's own chances of the futures give this portfolio's withdrawal with none, with all mixed and with each alone", async () => {
  await visit(page,"results");
  await page.click(id("fold-whatif")+" > summary");
  assert.equal(await page.isDisabled(id("whatif-run")), true);                 // no chance given: nothing to work out
  assert.equal(await page.inputValue(id("whatif-chance-bust")), "");           // the release gives no chance of any future
  await page.fill(id("whatif-chance-bust"), "50");
  await page.fill(id("whatif-last-bust"), "4");
  await page.fill(id("whatif-chance-price_war"), "60");
  await page.click(id("whatif-run"));
  await page.waitForSelector(id("whatif-result"), { timeout: 180000 });
  assert.equal(await page.locator(id("whatif-error")).count(), 0);
  const cells = page.locator(`${id("whatif-result")} tbody tr td[data-raw]`);
  const none = Number(await cells.nth(0).getAttribute("data-raw")), mixed = Number(await cells.nth(1).getAttribute("data-raw"));
  const want = EXPECTED.book.withdrawal;
  assert.ok(Math.abs(none - want) <= 1e-9 * Math.max(1, Math.abs(want)), `no future: ${none} on the screen, ${want} is the portfolio's own`);
  assert.notEqual(mixed, none);
  assert.equal(await page.getAttribute(id("whatif-alone-bust"), "data-made"), "episode");
  assert.equal(await page.getAttribute(id("whatif-alone-price_war"), "data-made"), "unstated");    // said, never simulated
  assert.match(await page.textContent(id("whatif-alone-bust")), /year \d+/);
  // the chances are the person's own and change nothing else: the portfolio's figures are not asked for again
  assert.doesNotMatch(await page.textContent(id("result")), /Recalculate to update/);
});

test("a rule the portfolio breaks is said, and the portfolio is left as entered", async () => {
  await visit(page,"results");
  await page.fill(id("weight-101-CAD-0"), "60");                              // the registered accounts now hold more than they have
  assert.match((await page.locator(`${id("pool-totals")} li`).allTextContents())[0], /CAD registered: 118\.6% of its money is invested \(more than it has\)/);
  await page.click(id("portfolio-menu")); await page.click(id("book-rename")); await page.fill(id("book-name"), "Mine"); await page.press(id("book-name"),"Enter");
  await visit(page,"results");
  assert.match(await page.textContent("main"), /Recalculate to update/);
  await page.click(id("evaluate"));
  await page.waitForSelector(id("breaks"), { timeout: 180000 });
  assert.match(await page.textContent(id("breaks")), /cannot borrow/);
  await visit(page,"book");
  assert.equal(await page.inputValue(id("weight-101-CAD-0")), "60");
});

test("the portfolio is saved to a file that opens again as the same portfolio", async () => {
  const [download] = await Promise.all([page.waitForEvent("download"), page.click(id("book-export"))]);
  const file = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  assert.equal(file.kind, "cupel-book");
  assert.deepEqual(file.release, { release_id: 1, as_of: "2025-12-31" });
  assert.equal(file.book.accounts.length, 3);
  assert.equal(file.book.holdings.length, 7);
  await page.setInputFiles(id("book-file"), { name: "x.json", mimeType: "application/json", buffer: Buffer.from("this is not a book") });
  assert.match(await page.textContent(id("notice")), /not a Cupel portfolio/);
  assert.equal(await page.locator(`${id("holdings")} tbody tr`).count(), 7);    // the one in hand is untouched
});

test("French: every screen, chosen once and kept", async () => {
  await page.click(id("more-menu")); await page.selectOption(id("lang"), "fr");
  assert.equal(await page.textContent(id("tab-book")), "Configuration");
  assert.match(await page.textContent("footer"), /pas des conseils/);
  await visit(page,"data");
  assert.match(await page.textContent(id("data-state")), /Données en date du 2025-12-31/);
  await visit(page,"account");
  assert.match(await page.textContent(id("signed-in")), /Connecté : someone@example\.com, Ontario/);
  await page.reload();
  await ready();
  assert.equal(await page.textContent(id("tab-book")), "Configuration");        // remembered
  await fetched();
  assert.match(await page.textContent(id("core-status")), /Données en date du 2025-12-31/);
  await page.click(id("more-menu")); await page.selectOption(id("lang"), "en");
  await fetched();
});

test("started again, the app is still signed in and asks for newer data by itself; with cupel unreachable it all still works", async () => {
  let before = api.requests.length;
  await page.reload();
  await ready();
  await fetched();                                                           // nobody pressed anything
  assert.deepEqual(apiPaths(api, before), ["GET /api/v1/releases/current"]);
  assert.ok(api.requests.at(-1).token);
  api.state.down = true;
  try {
    before = api.requests.length;
    await page.reload();
    await ready();
    await fetched(page, "offline");
    assert.match(await page.textContent(id("data-line")), /Data as of 2025-12-31 · cupel could not be reached/);
    assert.equal(await page.locator(id("signin")).count(), 0);                 // unreachable is not signed out
    await visit(page,"account");
    assert.match(await page.textContent(id("signed-in")), /Signed in as someone@example\.com, Ontario/);
    await visit(page,"results");
    await page.waitForSelector(id("holdings"));
    assert.equal(await page.textContent(id("portfolio-menu")+" span"), "Mine");
    assert.equal(await page.locator(`${id("holdings")} tbody tr`).count(), 7);
    await page.fill(id("weight-101-CAD-0"), "41.42857");
    await visit(page,"results");
    await page.click(id("evaluate"));
    await page.waitForSelector(id("fig-withdrawal"), { timeout: 180000 });
    assert.ok((await raw("fig-withdrawal")) > 0.05);
    await visit(page,"data");
    assert.match(await page.textContent(id("data-state")), /release 1/);
    assert.match(await page.textContent(id("data-bad")), /could not be reached\. The app works from the data it has/);
  } finally { api.state.down = false; }
});

test("signed out, or its sign-in ended by cupel, the app asks to sign in again; the portfolio and the data stay", async () => {
  // signing out tells cupel, whose token it then no longer is
  await visit(page,"account");
  let before = api.requests.length;
  await page.click(id("signout"));
  await page.waitForSelector(id("signin-start"));
  assert.deepEqual(apiPaths(api, before), ["POST /api/v1/app/logout"]);
  assert.ok(api.requests.at(-1).token);
  assert.equal(api.tokens.size, 0);
  assert.equal(await page.locator(id("tab-book")).count(), 0);
  await page.reload();
  await ready();
  assert.equal(await page.locator(id("signin-start")).count(), 1);             // still signed out after a restart
  before = api.requests.length;
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(api.requests.length, before, "signed out, the app still asked cupel for something");
  await signIn();
  await fetched();
  await visit(page,"results");
  await page.waitForSelector(id("holdings"));
  assert.equal(await page.textContent(id("portfolio-menu")+" span"), "Mine");               // the same portfolio, on this machine all along
  // cupel ends the sign-in (the token revoked): the next start finds out and asks to sign in; nothing is lost
  api.revoke();
  await page.reload();
  await ready();
  await page.waitForSelector(id("signin-start"), { timeout: 30000 });
  assert.equal(await page.locator(id("tab-book")).count(), 0);
  const again = await signIn();
  assert.match(again.address, /\/app\/signin\?login=0+4$/);
  await fetched();
  assert.equal(await page.locator(`${id("holdings")} tbody tr`).count(), 7);
});

test("a newer release that arrives damaged is refused, and the data in hand is kept", async () => {
  const f = fixture();
  f.manifest.release_id = 2;
  const other = await apiServer(f);
  let bad;
  try {
    other.state.corrupt = "fx.parquet";
    // the same app, built against the second server
    const dir = build("dist-e2e-bad", other.url);
    bad = await serveDir(dir);
    const p = await context.newPage();
    await p.goto(bad.url);
    await ready(p);
    await signIn(p, other);
    // fx.parquet of release 2 has the same checksum as release 1's in the manifest, and a first fetch here has
    // nothing in hand to copy from: the damaged bytes are fetched, do not match, and are refused
    await fetched(p, "refused");
    await visit(p,"data");
    assert.match(await p.textContent(id("data-bad")), /refused and the data in hand was kept.*checksum/);
    assert.match(await p.textContent(id("data-state")), /The app has no data yet/);
    await p.close();
  } finally {
    await bad?.close();
    await other.close();
    fs.rmSync(path.join(APP, "dist-e2e-bad"), { recursive: true, force: true });
  }
});

test("opening a data folder without signing in loads the release, shows data and passes self-check", async () => {
  const p = await context.newPage();
  try {
    await p.goto(site.url);
    await ready(p);

    // Playwright's setInputFiles supports webkitdirectory inputs: passing a directory path makes
    // it read every file recursively and set webkitRelativePath to "<dir>/<rel>" on each File,
    // which is exactly what releaseFromFolder expects (it strips the leading folder segment).
    // This fires the real onChange={openFromFolder} handler on App.jsx's hidden folder input.
    await p.setInputFiles(id("folder-input"), path.join(APP, "sample"));

    // storeFromFolder (the fast part) writes files and returns immediately; App.jsx then sets
    // profile and switches to the book tab.  openRelease + catalogue run as background tasks on
    // the core worker (can take minutes on a cold Pyodide).  If openFromFolder caught a store
    // error it calls setNotice instead.
    const afterLoad = await p.waitForSelector(`${id("tab-book")}, ${id("notice")}`, { timeout: 30000 });
    const afterTestid = await afterLoad.getAttribute("data-testid");
    if (afterTestid === "notice") {
      throw new Error(`openFromFolder caught an error: ${await afterLoad.textContent()}`);
    }

    // Background: openRelease + catalogue complete → setRelease is called → data-state updates.
    // Wait for the release date to appear rather than asserting immediately.
    await visit(p,"data");
    await p.waitForSelector(`${id("data-state")}:has-text("2025-12-31")`, { timeout: 300000 });
    assert.match(await p.textContent(id("data-state")), /Data as of 2025-12-31/);

    // Background: self_check completes after catalogue (very slow on cold Pyodide)
    await p.waitForSelector(id("check-pass"), { timeout: 300000 });
    assert.match(await p.textContent(id("check-pass")), /2 reference portfolios match/);
  } finally {
    await p.close();
  }
});

test("nothing left the machine but the sign-in and the release", async () => {
  const outside = asked.filter((u) => !u.startsWith(site.url) && !u.startsWith("blob:") && !u.startsWith("data:"));
  assert.ok(outside.length > 0 && outside.every((u) => u.startsWith(api.url + "/api/v1/")), `asked of another address: ${outside.filter((u) => !u.startsWith(api.url))}`);
  const paths = [...new Set(apiPaths(api).map((x) => x.replace(/parts\/.*/, "parts/…")))].sort();
  assert.deepEqual(paths, ["GET /api/v1/releases/1/parts/…", "GET /api/v1/releases/current", "POST /api/v1/app/login",
                           "POST /api/v1/app/login/take", "POST /api/v1/app/logout"]);
  // the only other thing asked of cupel was by the person's browser: the sign-in page the app opened
  const pages = [...new Set(api.requests.filter((r) => !r.path.startsWith("/api/")).map((r) => r.path.replace(/\d{32}$/, "…")))].sort();
  assert.deepEqual(pages.filter((x) => x !== "/favicon.ico"), ["/app/signin?login=…"]);
  // nothing of the user's money in anything that was sent: no balance, no account, no holding
  const sent = api.requests.map((r) => r.path + r.body).join("\n");
  for (const secret of ["400000", "150000", "580000", "RRSP", "TFSA", "Margin", "holdings", "balance", "Mine", "example.com", "Ontario"]) {
    assert.ok(!sent.includes(secret), `${secret} was sent to cupel`);
  }
  assert.deepEqual(errors.filter((e) => !/Failed to load resource|ERR_|net::/.test(e)), []);
});

test("starting up is one splash that says what is being done, and it never keeps a person from the data they have", async () => {
  const own = await browser.newContext({ locale: "en-CA" });
  const p = await own.newPage();
  await p.addInitScript(() => {
    window.steps = [];
    const look = () => {
      const w = document.querySelector("[data-testid=splash]"); if (!w) return;
      const others = document.querySelectorAll("header, main, footer, [data-testid=working], [data-testid=core-status]").length;
      const now = { step: w.dataset.step, says: w.querySelector("[data-testid=splash-step]").textContent, others,
                    full: Number(w.querySelector("[data-testid=splash-bar]").getAttribute("aria-valuenow")) };
      if (JSON.stringify(window.steps.at(-1)) !== JSON.stringify(now)) window.steps.push(now);
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const steps = async () => {
    const got = await p.evaluate(() => window.steps.splice(0));
    assert.ok(got.length && got.every((x) => x.others === 0 && x.says), JSON.stringify(got));                 // nothing else on the screen
    assert.ok(got.every((x, i) => !i || x.full >= got[i - 1].full), JSON.stringify(got));                     // the bar never goes back
    return [...new Set(got.map((x) => x.step))];
  };
  await p.goto(site.url);
  await p.waitForSelector(id("signin-start"), { timeout: 120000 });
  assert.deepEqual(await steps(), ["open", "calculator"]);
  // the first data, right after a sign-in
  const [opened] = await Promise.all([own.waitForEvent("page"), p.click(id("signin-start"))]);
  await opened.close();
  await p.waitForSelector(id("signin-check"));
  api.approve();
  await p.waitForSelector(id("tab-book"), { timeout: 60000 });
  assert.deepEqual(await steps(), ["newest", "read", "check"]);
  // the next start
  await p.reload();
  await p.waitForSelector(id("tab-book"), { timeout: 120000 });
  assert.deepEqual(await steps(), ["open", "calculator", "kept", "newest", "check"]);
  assert.equal(await p.locator(id("working")).count(), 0);
  // cupel never answers: the app can be opened on the data in hand
  await p.route("**/api/v1/releases/current", () => {});
  await p.reload();
  await p.waitForSelector(`${id("splash")}[data-step="newest"]`, { timeout: 120000 });
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-splash.png") });
  assert.equal(await p.locator(id("splash-skip")).count(), 0);
  await p.click(id("splash-skip"), { timeout: 30000 });
  await p.waitForSelector(id("tab-book"));
  assert.equal(await p.locator(id("splash")).count(), 0);
  await p.waitForSelector(`${id("working")}[data-task="sync"]`);
  await p.fill(id("acct-balance-0"),"100000");
  await visit(p,"strategies");
  await p.waitForSelector(id("catalogue"));
  await own.close();
});

test("the amounts for the strategies held are found as expected, and the search can be stopped", async () => {
  // a build may leave it out, and what builds a portfolio with it
  const off = await context.newPage();
  await off.goto(siteOpt.url);
  await ready(off);
  await signIn(off);
  await off.fill(id("acct-balance-0"),"100000");
  await visit(off,"strategies");
  await off.waitForSelector(id("catalogue"));
  assert.equal(await off.locator(id("optimizer")).count(), 0);
  assert.equal(await off.locator(id("auto")).count(), 0);
  await off.close();

  const own = await browser.newContext({ locale: "en-CA" });
  const p = await own.newPage();
  const sentBefore = api.requests.length;
  await p.goto(site.url);
  await ready(p);
  const [opened] = await Promise.all([own.waitForEvent("page"), p.click(id("signin-start"))]);
  await opened.close();
  await p.waitForSelector(id("signin-check"));
  api.approve();
  await p.waitForSelector(id("tab-book"), { timeout: 30000 });
  await visit(p,"data");
  await p.waitForSelector(id("check-pass"), { timeout: 120000 });
  await visit(p,"book");
  await p.setInputFiles(id("book-file"), { name: "b.json", mimeType: "application/json",
                                           buffer: Buffer.from(JSON.stringify({ kind: "cupel-book", version: 1, book: BOOK })) });
  await visit(p,"results");
  await p.selectOption(id("holdings-layout"),"classic");
  await p.waitForFunction((sel) => document.querySelectorAll(sel).length === 7, `${id("holdings")} tbody tr`);
  assert.equal(await p.locator("nav button").count(), 3);
  await visit(p,"results");
  const during = api.requests.length;
  await p.click(id("optimize-held"));
  assert.equal(await p.locator(id("universe")).count(), 0);
  await p.click(id("opt-run"));
  await p.waitForSelector(id("stop"));
  await p.click(id("stop"));                                                  // stopped in the middle
  // (stopping starts the calculator afresh, which takes as long as its first start: tens of seconds on a busy machine)
  await p.waitForFunction((sel) => /Stopped/.test(document.querySelector(sel)?.textContent ?? ""), id("notice"), { timeout: 120000 });
  await ready(p);
  await p.click(id("opt-run"));                                               // and it works again after
  await p.waitForSelector(id("opt-found"), { timeout: 300000 });
  const got = Number(await p.getAttribute(id("opt-found"), "data-withdrawal"));
  assert.ok(got > EXPECTED.book.withdrawal, `the optimized withdrawal ${got} is not above the book's ${EXPECTED.book.withdrawal}`);
  assert.ok((await p.textContent(id("opt-said"))).includes("start 3/3"));
  assert.equal(api.requests.length, during, "something was sent to cupel during the optimization");
  assert.ok(api.requests.length > sentBefore);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-amounts.png"), fullPage: true });
  await p.click(id("opt-use"));
  await p.waitForFunction((sel) => !document.querySelector(sel), id("opt-found"));   // used: the answer is now the portfolio
  await visit(p,"book");
  assert.ok((await p.locator(`${id("holdings")} tbody tr`).count()) >= 4);
  await own.close();
});

test("all in Canadian dollars: a portfolio built converts some to US dollars, says so, and it can be changed or put back", async () => {
  const own = await browser.newContext({ locale: "en-CA" }), p = await own.newPage();
  await p.goto(site.url);
  await ready(p);
  await signIn(p);
  await visit(p,"book");
  await p.selectOption(id("acct-type-0"), "RRSP");
  await p.fill(id("acct-name-0"), "RRSP");
  await p.fill(id("acct-balance-0"), "400000");
  await p.click(id("fold-settings")+" > summary");
  await p.click(id("fold-fx")+" summary");
  await p.waitForSelector(id("acct-convert-0"));
  assert.equal(await p.locator(id("convert-todo")).count(), 0);
  // a US strategy can be added though no US dollars are held: a tenth is converted for it
  await visit(p,"strategies");
  await p.click(id("add-101-CAD-0"));
  await visit(p,"results");
  await p.selectOption(id("holdings-layout"),"classic");
  await p.fill(id("weight-101-CAD-0"), "100");
  await visit(p,"strategies");
  await p.click(id("add-usd-201"));
  await visit(p,"results");
  await p.waitForSelector(id("weight-201-USD-0"));
  assert.equal(await p.inputValue(id("acct-convert-0")), "40000");
  await p.waitForFunction((sel) => document.querySelector(sel).value === "100", id("weight-101-CAD-0"));
  // built: the amount is the fit's, and said
  await visit(p,"book");
  await p.click(id("quick-build"));
  await p.waitForSelector(id("auto-built"), { timeout: 300000 });
  await p.waitForFunction((sel) => !document.querySelector(sel), id("stop"), { timeout: 120000 });
  assert.equal(await p.inputValue(id("acct-convert-0")), "40000");
  await p.click(id("opt-use"));
  const got = Number(await p.inputValue(id("acct-convert-0")));
  assert.ok(got > 40000 && got <= 400000, `${got} converted`);
  assert.match(await p.textContent(id("convert-todo")), /CAD in RRSP/);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-convert.png"), fullPage: true });
  for (const x of await p.locator(`${id("pool-totals")} li`).allTextContents()) assert.match(x, /100\.0% of its money/);
  // every heading with words sorts its table, and pressed again turns it round (the strategies' Rule is only buttons)
  const cells = (table, n) => p.locator(`${id(table)} tbody tr td:nth-child(${n})`).allTextContents();
  const sortAll = async () => {
    const seen = [];
    for (const table of await p.locator(await p.isVisible("dialog[open]") ? "dialog table[data-testid]:visible" : "main table[data-testid]:visible").all()) {
      const name = await table.getAttribute("data-testid"), rows = await table.locator("tbody tr").count();
      const plain = await table.locator("thead th").evaluateAll((ths) => ths.filter((h) => h.textContent && !h.querySelector("button.sort")).map((h) => h.textContent));
      assert.deepEqual(plain, name === "catalogue" ? ["Rule"] : [], name);
      const heads = table.locator("button.sort");
      for (let i = 0; i < await heads.count(); i++) {
        const said = [];
        for (let k = 0; k < 2; k++) { await heads.nth(i).click(); said.push(await table.locator("th[aria-sort]").getAttribute("aria-sort")); }
        assert.deepEqual(said.sort(), ["ascending", "descending"], `${name} ${i}`);
      }
      assert.equal(await table.locator("tbody tr").count(), rows, name);
      seen.push(name);
    }
    return seen;
  };
  assert.ok((await sortAll()).includes("holdings"));
  await visit(p,"book");
  assert.deepEqual(await sortAll(), ["accounts"]);
  await visit(p,"strategies");
  assert.deepEqual(await sortAll(), ["catalogue"]);
  await visit(p,"results");
  const weights = () => p.locator(`${id("holdings")} tbody input`).evaluateAll((all) => all.map((x) => Number(x.value)));
  await p.click(id("holdings-sort-name"));
  await p.click(id("holdings-sort-weight"));
  const from = await weights();
  assert.deepEqual(from, [...from].sort((a, b) => b - a));
  // a weight typed does not move its row from under the hands
  const names = await cells("holdings", 1), was = await p.locator(`${id("holdings")} tbody input`).first().inputValue();
  await p.locator(`${id("holdings")} tbody input`).first().fill("1");
  assert.deepEqual(await cells("holdings", 1), names);
  await p.locator(`${id("holdings")} tbody input`).first().fill(was);
  // made to pay the most: the results lead with what it pays a year, in money
  await visit(p,"book");
  await p.click(id("quick-build"));
  await p.waitForSelector(id("auto-built"), { timeout: 300000 });
  await p.waitForFunction((sel) => !document.querySelector(sel), id("stop"), { timeout: 120000 });
  await p.click(id("opt-use"));
  await p.waitForSelector(id("result"));
  assert.equal(await p.locator(id("no-breaks")).count(), 1);
  const main = p.locator(`${id("result")} .tiles > .tile`).first();
  assert.equal(await main.getAttribute("class"), "tile main");
  assert.match(await main.textContent(), /^Annual withdrawal[\d,]+ CAD\d+\.\d\d% of what you start with.*About [\d,]+ CAD a year after tax$/);
  const amount = Number((await main.locator(".tv").textContent()).replace(/[^\d]/g, ""));
  assert.ok(Math.abs(amount - 400000 * await raw("fig-withdrawal", p)) < 1, String(amount));
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-annual.png"), fullPage: true });
  for (const group of ["afterTax","strategies"]) await p.click(id("fold-"+group)+" summary");
  const seen = await sortAll();
  for (const x of ["tax-holdings", "strategy-figures", "contribution", "result-holdings"]) assert.ok(seen.includes(x), `${x} in ${seen}`);
  await p.click(id("contribution-sort-name"));
  await p.click(id("strategy-figures-sort-cagr"));
  const grew = (await cells("strategy-figures", 6)).map((x) => parseFloat(x));
  assert.deepEqual(grew, [...grew].sort((a, b) => b - a));
  const words = await cells("contribution", 1);
  assert.deepEqual(words, [...words].sort((a, b) => a.localeCompare(b)));
  // made for growth, it does not
  await visit(p,"results");
  await visit(p,"book");
  await p.selectOption(id("quick-aim"), "cagr_dd");
  await visit(p,"book");
  await p.click(id("quick-build"));
  await p.waitForFunction((sel) => !document.querySelector(sel), id("stop"), { timeout: 300000 });
  await p.click(id("opt-use"));
  await p.waitForSelector(id("result"));
  assert.equal(await p.locator(".tile.main").count(), 0);
  assert.ok((await raw("fig-withdrawal", p)) > 0);
  await visit(p,"book");
  await p.setInputFiles(id("book-file"), { name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ kind: "cupel-book", version: 1, book: {
    country: "CA", accounts: [{ name: "RRSP", type: "RRSP", balance: 400000, usd: 0, convert: 40000 }], holdings: [{ run: 101, sleeve: "CAD", lever: false, weight: 0.9 }] } })) });
  await p.waitForFunction((sel) => document.querySelectorAll(sel).length === 1, `${id("holdings")} tbody tr`);
  await visit(p,"results");
  await visit(p,"book");
  await p.click(id("quick-build"));
  await p.waitForSelector(id("auto-built"), { timeout: 300000 });
  await p.waitForFunction((sel) => !document.querySelector(sel), id("stop"), { timeout: 120000 });
  await p.click(id("opt-use"));
  await p.click(id("auto-undo"));
  await p.waitForFunction((sel) => document.querySelector(sel).value === "40000", id("acct-convert-0"));
  // an account that may not convert is left as it is
  await visit(p,"book");
  await p.uncheck(id("acct-may-0"));
  await p.waitForFunction((sel) => !document.querySelector(sel), id("acct-convert-0"));
  assert.equal(await p.locator(id("convert-todo")).count(), 0);
  await own.close();
});

test("the strategies are searched as on the website: filters, shortcuts, kinds, sorting, pages and the rule", async () => {
  const own = await browser.newContext({ locale: "en-CA" }), p = await own.newPage();
  await p.goto(site.url);
  await ready(p);
  await signIn(p);
  await visit(p,"book");
  await p.fill(id("acct-balance-0"),"100000");
  await visit(p,"strategies");
  await p.waitForSelector(id("catalogue"));
  const names = () => p.locator(`${id("catalogue")} tbody td.name`).allTextContents();
  assert.equal((await names()).length, 13);
  await p.click(id("cat-more"));
  await p.click(`${id("cat-style-behavioural")} summary`);
  await p.check(id("cat-style-behavioural-momentum"));
  assert.deepEqual((await names()).sort(), ["Canadian momentum rotation", "US leveraged trend", "US long/short momentum", "US trend following"]);   // and its form, trend following
  await p.keyboard.press("Escape");
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-search.png"), fullPage: true });
  await p.click(id("cat-clear"));
  await p.fill(id("cat-cagr-min"), "10");
  const some = await names();
  assert.ok(some.length > 0 && some.length < 13);
  await p.click(id("cat-goal-canada"));
  assert.ok((await names()).every((n) => n.startsWith("Canadian")));
  assert.equal(await p.inputValue(id("cat-cagr-min")), "");
  await p.click(id("cat-clear"));
  await p.click(id("cat-sort-cagr"));
  const grew = (await p.locator(`${id("catalogue")} tbody tr`).evaluateAll((rows) => rows.map((r) => Math.max(...[...r.querySelectorAll("td.n")].flatMap((c) => (/%$/.test(c.textContent) ? [parseFloat(c.textContent)] : [])).slice(0, 1)))));
  assert.deepEqual(grew, [...grew].sort((a, b) => b - a));
  await p.selectOption(id("cat-size"), "10");
  assert.equal((await names()).length, 10);
  await p.click(id("cat-page-next"));
  assert.equal((await names()).length, 3);
  assert.match(await p.textContent(id("cat-count")), /11 to 13 of 13/);
  await p.fill(id("cat-search"), "index fund");
  await p.click(id("cat-rule-101"));
  await p.waitForFunction((sel) => /synthetic/.test(document.querySelector(sel)?.textContent ?? ""), id("cat-rule-text"));
  await own.close();
});

test("an American's portfolio: US account types, US dollars, no margin settings, and results before and after tax", async () => {
  // a person who lives in the United States signs in to an app of their own
  const us = await browser.newContext({ locale: "en-US" });
  const p = await us.newPage();
  const wrong = [];
  p.on("pageerror", (e) => wrong.push(String(e)));
  await p.goto(site.url);
  await ready(p);
  const [opened] = await Promise.all([us.waitForEvent("page"), p.click(id("signin-start"))]);
  await opened.close();
  await p.waitForSelector(id("signin-check"));
  api.approve({ email: "american@example.com", country: "US", region: "Vermont" });
  await p.waitForSelector(id("tab-book"), { timeout: 30000 });
  await fetched(p);
  await visit(p,"book");
  assert.equal(await p.inputValue(id("book-country")), "US");
  assert.equal(await p.locator(`${id("book-country")} option`).count(), 1);
  const enter = async (i, type, balance) => {
    if (i) await p.click(id("acct-add"));
    await p.selectOption(id(`acct-type-${i}`), type);
    await p.fill(id(`acct-name-${i}`), type);
    await p.fill(id(`acct-balance-${i}`), String(balance));
  };
  await enter(0, "IRA", 300000);
  assert.deepEqual(await p.locator(`${id("acct-type-0")} option`).allTextContents(),
                   ["Traditional IRA, 401(k) or HSA", "Roth IRA or Roth 401(k)", "Taxable brokerage (cash)"]);
  await enter(1, "ROTH_IRA", 100000);
  await enter(2, "BROKERAGE", 200000);
  for (const x of ["acct-usd-0", "acct-collateral-0", "book-buying-power", "book-margin"]) assert.equal(await p.locator(id(x)).count(), 0, x);
  await p.waitForFunction((sel) => /600,000 USD in all/.test(document.querySelector(sel)?.textContent ?? ""), id("capital"));
  assert.deepEqual(await p.locator(`${id("pools")} li`).allTextContents(), ["USD: 600,000 USD (100.0% of the total)"]);
  // only US-dollar strategies are offered, and none that sells short
  assert.deepEqual(await p.locator(`${id("catalogue")} tbody tr td:nth-child(2)`).allTextContents(), Array(7).fill("USD"));
  assert.equal(await p.locator(id("add-204-USD-0")).count(), 0);
  // built for them: chosen by the core, put in the portfolio and worked out; what was there can be put back
  await visit(p,"strategies");
  await p.click(id("add-202-USD-0"));
  // every step it shows, and how full the bar was, from the press to the end
  await p.evaluate(() => { window.steps = []; new MutationObserver(() => {
    const w = document.querySelector("[data-testid=working]"); if (!w) return;
    const at = w.getBoundingClientRect(), now = `${w.dataset.task} ${w.dataset.step}`, full = Number(document.querySelector("[data-testid=working-bar]").getAttribute("aria-valuenow"));
    if (window.steps.at(-1)?.now !== now || window.steps.at(-1).full !== full) window.steps.push({ now, full, seen: at.top >= 0 && at.bottom <= innerHeight });
  }).observe(document.body, { subtree: true, childList: true, attributes: true }); });
  await visit(p,"results");
  await visit(p,"book");
  await p.click(id("quick-build"));
  await p.waitForSelector(id("working"));
  if (process.env.SHOT) { await p.waitForTimeout(300); await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-working.png") }); }
  await p.waitForSelector(id("auto-built"), { timeout: 300000 });
  await p.click(id("opt-use"));
  await p.selectOption(id("holdings-layout"),"classic");
  assert.ok((await p.locator(`${id("holdings")} tbody tr`).count()) >= 5);
  await p.waitForFunction((sel) => !document.querySelector(sel), id("stop"), { timeout: 120000 });
  await p.waitForFunction((sel) => !document.querySelector(sel), id("working"));
  const steps = await p.evaluate(() => window.steps);
  assert.ok(steps.every((x) => x.seen && x.now.startsWith("build ")), JSON.stringify(steps));       // in view, wherever the page is
  assert.ok(["choose", "weights", "figures"].every((k) => steps.some((x) => x.now === `build ${k}`)), JSON.stringify(steps));
  assert.ok(steps.every((x, i) => !i || x.full >= steps[i - 1].full), JSON.stringify(steps));       // the bar never goes back
  await p.waitForSelector(id("result"));
  assert.ok(Math.abs((await raw("fig-withdrawal", p)) - 0) > 0.01);
  assert.match(await p.textContent(id("passed")), /\d+ strategies passed the screens; \d+ are held/);
  assert.equal(await p.locator(id("no-breaks")).count(), 1);
  await visit(p,"results");
  await p.click(id("auto-undo"));
  assert.deepEqual(await p.locator(`${id("holdings")} tbody tr td:first-child`).allTextContents(), ["US trend following"]);
  await p.fill(id("weight-202-USD-0"), "0");
  await visit(p,"strategies");
  await p.click(id("add-201-USD-0"));
  await p.click(id("add-203-USD-0"));
  await visit(p,"results");
  await p.fill(id("weight-201-USD-0"), "50");
  await p.fill(id("weight-203-USD-0"), "40");
  await visit(p,"results");
  await p.click(id("evaluate"));
  await p.waitForSelector(id("cash"), { timeout: 120000 });
  assert.match(await p.textContent(id("cash")), /USD: 10\.0% of the total is cash/);
  assert.equal(await p.locator(id("no-breaks")).count(), 1);
  assert.ok((await raw("fig-withdrawal", p)) > 0.01);
  assert.doesNotMatch(await p.textContent("main"), /CAD|registered|RRSP|TFSA/);
  // the brokerage account pays tax along the way; the rates are the person's to change
  const kept = await raw("tax-fig-cagr", p);
  assert.ok(kept < (await raw("fig-cagr", p)) && kept > 0);
  assert.ok((await raw("tax-fig-withdrawal", p)) < (await raw("fig-withdrawal", p)));
  assert.match(await p.textContent(id("tax-paid")), /Tax on realized gains over 16 years: [\d,]+ USD.*Tax on dividends/);
  assert.match(await p.textContent(id("tax-holdings")), /US index fund, held0%never sold.*US low volatility80%400 days/);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-results.png"), fullPage: true });
  await visit(p,"book");
  assert.equal(await p.inputValue(id("tax-gains")), "15");
  assert.equal(await p.locator(id("tax-dividends")).count(), 0);                 // Canada's
  await p.click(id("fold-settings")+" > summary");
  await p.click(id("fold-tax")+" summary");
  await p.fill(id("tax-gains"), "25");
  await visit(p,"results");
  await p.click(id("evaluate"));
  await p.waitForFunction(([sel, was]) => Number(document.querySelector(sel)?.dataset.raw) < was, [id("tax-fig-cagr"), kept], { timeout: 120000 });
  if (process.env.SHOT) { await visit(p,"book"); await p.screenshot({ path: process.env.SHOT, fullPage: true }); }
  assert.deepEqual(wrong, []);
  await us.close();
});

test("everything a person can press, fill in or read a figure under has a flyover, by pointer and by keyboard, in both languages", async () => {
  const ctx = await browser.newContext({ locale: "en-CA" });
  const p = await ctx.newPage();
  await p.goto(site.url);
  await ready(p);
  // what has no flyover of its own nor sits in something that has one: the language's options and hidden inputs aside
  const bare = () => p.evaluate(() => [...document.querySelectorAll("button, th, h2, h3, label, main input, main select, .tile, svg.chart, main a")]
    .filter((e) => !e.hidden && !(e.tagName === "TH" && !e.textContent) && !e.closest("[data-tip]"))
    .filter((e) => !(e.closest("td") || e.closest("svg")))
    .map((e) => `${e.tagName} ${e.dataset.testid ?? ""} ${e.textContent.slice(0, 40)}`));
  assert.deepEqual(await bare(), []);
  const [opened] = await Promise.all([ctx.waitForEvent("page"), p.click(id("signin-start"))]);
  await opened.close();
  await p.waitForSelector(id("signin-check"));
  assert.deepEqual(await bare(), []);
  api.approve();
  await p.waitForSelector(id("tab-book"), { timeout: 30000 });
  await fetched(p);
  await p.setInputFiles(id("book-file"), { name: "b.json", mimeType: "application/json",
                                           buffer: Buffer.from(JSON.stringify({ kind: "cupel-book", version: 1, book: BOOK })) });
  await visit(p,"results");
  await p.waitForSelector(id("holdings-table"));
  await visit(p,"results");
  await p.click(id("evaluate"));
  await p.waitForSelector(id("result"), { timeout: 180000 });
  for (const lang of ["en", "fr"]) {
    await p.click(id("more-menu")); await p.selectOption(id("lang"), lang);
    await visit(p,"strategies");
    if (!(await p.locator(id("cat-filters")).count())) await p.click(id("cat-more"));       // the filters have their flyovers too
    assert.deepEqual(await bare(), [], `${lang}, the filters`);
    for (const tab of ["book", "strategies", "results", "compare", "data", "account"]) {
      await visit(p,tab);
      assert.deepEqual(await bare(), [], `${lang}, ${tab}`);
    }
  }
  await p.click(id("more-menu")); await p.selectOption(id("lang"), "en");
  await visit(p,"results");
  // the pointer rests on a figure: its words come up, whole and inside the window; leaving takes them away
  await p.hover(id("fig-cagr"));
  await p.waitForSelector(id("flyover"));
  assert.match(await p.textContent(id("flyover")), /grew in an average year/);
  const inside = () => p.evaluate((sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight; }, id("flyover"));
  assert.ok(await inside());
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-flyover.png") });
  await p.mouse.move(2, 2);
  await p.waitForFunction((sel) => !document.querySelector(sel), id("flyover"));
  // a button that is switched off still says what it is for
  await visit(p,"strategies");
  const off = p.locator("button:disabled", { hasText: "Added" }).first();
  await off.scrollIntoViewIfNeeded();
  const box = await off.boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.waitForTimeout(200);                                           // the scroll's own event may come after
  await p.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2);
  await p.waitForSelector(id("flyover"));
  assert.match(await p.textContent(id("flyover")), /already there/);
  assert.ok(await inside());
  // by the keyboard: Tab reaches it, Escape puts it away
  await p.keyboard.press("Escape");
  await p.waitForSelector("dialog[open]",{state:"hidden"});
  await p.mouse.move(0,0);
  await p.focus(id("portfolio-menu"));
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => document.activeElement.dataset.testid), "book-export");
  await p.waitForSelector(id("flyover"),{timeout:3000});
  assert.match(await p.textContent(id("flyover")), /Update the open file/);
  assert.equal(await p.getAttribute(id("book-export"), "aria-describedby"), "flyover");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(id("flyover")).count(), 0);
  await ctx.close();
});

test("an account that backs the margin is renamed and still does; a portfolio kept with the old name opens, and says so", async () => {
  const ctx = await browser.newContext({ locale: "en-CA" });
  const p = await ctx.newPage();
  await p.goto(site.url);
  await ready(p);
  const [opened] = await Promise.all([ctx.waitForEvent("page"), p.click(id("signin-start"))]);
  await opened.close();
  await p.waitForSelector(id("signin-check"));
  api.approve();
  await p.waitForSelector(id("tab-book"), { timeout: 30000 });
  await fetched(p);
  const book = { country: "CA", accounts: [{ name: "tfsa todd", type: "TFSA", balance: 100000, usd: 0 }, { name: "margin", type: "MARGIN", balance: 200000, usd: 0 }],
                 buying_power: 400000, collateral: ["tfsa1"], margin: "on", rebalance: "M", years: 30, ruin: 0.05, inflation: 0.02, holdings: [] };
  await p.setInputFiles(id("book-file"), { name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ kind: "cupel-book", version: 1, book })) });
  await p.waitForSelector(id("pools"), {state:"attached"});
  assert.match(await p.textContent(id("notice")), /"tfsa1" was ticked under "Backs the margin"/);
  assert.equal(await p.isChecked(id("acct-collateral-0")), false);
  await p.click(id("fold-settings")+" > summary");
  await p.click(id("fold-margin")+" summary");
  await p.check(id("acct-collateral-0"));
  await p.fill(id("acct-name-0"), "mine");
  await p.press(id("acct-name-0"), "Tab");
  assert.equal(await p.inputValue(id("acct-name-0")), "mine");
  assert.equal(await p.isChecked(id("acct-collateral-0")), true);
  await p.waitForFunction(() => !/collateral names/.test(document.body.textContent));
  await p.waitForSelector(id("pools"), {state:"attached"});
  await ctx.close();
});

test("the strategy list scrolls in its own box, no taller than the window leaves it, at any window size", async () => {
  const ctx = await browser.newContext({ locale: "en-US", viewport: { width: 1180, height: 860 } });
  const p = await ctx.newPage();
  await p.goto(site.url);
  await ready(p);
  const [opened] = await Promise.all([ctx.waitForEvent("page"), p.click(id("signin-start"))]);
  await opened.close();
  await p.waitForSelector(id("signin-check"));
  api.approve();
  await p.waitForSelector(id("tab-book"), { timeout: 30000 });
  await fetched(p);
  await p.fill(id("acct-balance-0"),"100000");
  await visit(p,"strategies");
  await p.waitForSelector(id("catalogue"));
  // a list as long as the real one's
  await p.evaluate((sel) => { const b = document.querySelector(`${sel} tbody`), rows = [...b.rows]; for (let i = 0; i < 25; i++) for (const r of rows) b.append(r.cloneNode(true)); }, id("catalogue"));
  const look = () => p.evaluate((sel) => {
    scrollTo(0, document.body.scrollHeight);
    const b = document.querySelector(sel), at = b.getBoundingClientRect(), head = document.getElementById("strategies").getBoundingClientRect();
    b.scrollTop = 400;
    return { scrolls: b.scrollHeight > b.clientHeight, headIn: head.top >= 0, height: at.height, end: b.closest("dialog").getBoundingClientRect().bottom <= innerHeight,
             names: Math.abs(b.querySelector("th").getBoundingClientRect().top - at.top) < 3 };
  }, id("catalogue-box"));
  const heights = [];
  for (const height of [860, 1000, 700, 2200]) {
    await p.setViewportSize({ width: 1180, height });
    await p.waitForTimeout(200);
    const { height: h, ...got } = await look();
    assert.deepEqual(got, { scrolls: true, headIn: true, end: true, names: true }, `${height}: ${h}`);
    heights.push(h);
    // it settles: nothing about it changes while nobody touches the page
    const stirs = await p.evaluate((sel) => new Promise((r) => { let n = 0; const o = new MutationObserver((m) => { n += m.length; }); o.observe(document.querySelector(sel), { attributes: true }); setTimeout(() => { o.disconnect(); r(n); }, 500); }), id("catalogue-box"));
    assert.equal(stirs, 0, `the list's box kept changing at ${height}`);
    if (height === 2200) assert.ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), "the page itself scrolls though the list has room");
    if (height === 860 && process.env.SHOT) await p.screenshot({ path: process.env.SHOT.replace(/\.png$/, "-list.png") });
  }
  assert.ok(heights[1] > heights[0] && heights[0] > heights[2], String(heights));
  await ctx.close();
});

test("the example, definitions and independent portfolios work without a guided setup", async () => {
  const ctx = await browser.newContext({ locale: "en-CA", viewport: {width: 1140, height: 760} });
  const p = await ctx.newPage();
  const click = k => p.click(id(k));
  const button = name => p.getByRole("button", {name, exact:true}).first().click();
  const errors = [];
  p.on("pageerror", e => errors.push(e.message));
  try {
    await p.goto(site.url);
    await ready(p);
    await p.setInputFiles(id("folder-input"), path.join(APP, "sample"));
    await visit(p,"strategies");
    await p.waitForSelector(id("catalogue"));
    assert.equal(await p.locator(id("add-101-CAD-0")).count(), 0);
    await visit(p,"book");
    await p.click(id("fold-settings")+" > summary");
    await p.click(id("fold-withdraw")+" summary");
    await click("example");
    await p.waitForSelector(id("holdings-table"));
    assert.equal(await p.locator(id("holdings-row")).count(), 3);
    await click("tab-results");
    await click("evaluate");
    await p.waitForSelector(id("fig-cagr"), {timeout:120000});
    await p.check(".definitions input");
    await p.click(id("fold-correlations")+" summary");
    assert.equal(await p.locator(id("fold-correlations")+" tbody tr").count(), 3);
    await click("portfolio-menu");
    await click("book-rename");
    await p.fill(id("book-name"),"Original");
    await p.press(id("book-name"),"Enter");
    await click("portfolio-menu");
    await click("book-duplicate");
    await p.waitForFunction(sel => document.querySelector(sel)?.textContent === "Original copy",id("portfolio-menu")+" span");
    await click("tab-results");
    await click("evaluate");
    await p.waitForSelector(id("fig-cagr"),{timeout:120000});
    await click("tab-compare");
    await button("Duplicate");
    await p.waitForFunction(() => document.querySelectorAll(".comparison thead th").length === 4);
    await button("Rename");
    const input = p.locator(".comparison form input");
    await input.fill("Second");
    await input.press("Enter");
    await p.getByText("Second", {exact:true}).first().waitFor();
    assert.equal(await p.locator("svg:visible polyline").count(), 3);
    await p.locator(".comparison input[type=checkbox]").first().uncheck();
    assert.equal(await p.locator("svg:visible polyline").count(), 2);
    await p.getByRole("button",{name:"Remove",exact:true}).first().click();
    await click("scenario-confirm");
    await p.waitForFunction(() => document.querySelectorAll(".comparison thead th").length === 3);
    await p.reload();
    await ready(p);
    assert.equal(await p.locator(id("fold-withdraw")).evaluate(el => el.open), true);
    await click("tab-results");
    assert.ok(await p.isChecked(".definitions input"));
    await click("tab-compare");
    await button("Open portfolio");
    await click("scenario-confirm");
    await p.waitForSelector(id("holdings-table"));
    assert.equal(await p.textContent(id("portfolio-menu")+" span"), "Second");
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test("one press from the first balance builds and displays results, then protects existing holdings", async () => {
  const ctx = await browser.newContext({locale:"en-CA",viewport:{width:1180,height:860}});
  const p = await ctx.newPage();
  const click = k => p.click(id(k));
  const shot = async name => {
    if (!process.env.QUICK_SHOTS) return;
    await p.mouse.move(0,0);
    await p.waitForTimeout(450);
    await p.screenshot({path:path.join(process.env.QUICK_SHOTS,name+".png"),fullPage:true});
  };
  const errors = [];
  p.on("pageerror", e => errors.push(e.message));
  try {
    await p.goto(site.url);
    await ready(p);
    await p.setInputFiles(id("folder-input"),path.join(APP,"sample"));
    await p.waitForSelector(id("acct-balance-0")+":enabled",{timeout:120000});
    assert.equal(await p.inputValue(id("acct-balance-0")), "");
    assert.ok(await p.isDisabled(id("quick-build")));
    await shot("start");
    await p.selectOption(id("acct-type-0"),"RRSP");
    await p.fill(id("acct-balance-0"),"400000");
    await p.waitForSelector(id("quick-build")+":enabled");
    await shot("build");
    await click("quick-build");
    await p.waitForSelector(id("holdings-table"), {timeout:180000});
    assert.ok(await p.locator(id("holdings-row")).count() >= 5);
    assert.ok(await raw("fig-withdrawal",p) > 0);
    assert.equal(await p.locator("dialog.proposal").count(),0);
    await shot("portfolio");
    const weights = () => p.locator(".holdings-weight").allTextContents();
    const before = await weights();
    await visit(p,"book");
    await p.selectOption(id("quick-aim"), "cagr_dd");
    await click("quick-build");
    await p.waitForSelector(id("quick-dismiss"),{timeout:180000});
    assert.deepEqual(await weights(),before);
    await shot("proposal");
    await click("quick-dismiss");
    await click("tab-results");
    assert.deepEqual(await weights(),before);
    assert.ok(await p.isVisible(id("holdings-table")));
    await visit(p,"book");
    await click("quick-build");
    await p.waitForSelector(id("save-new"),{timeout:180000});
    await p.fill(id("proposal-name"),"Alternative");
    await click("save-new");
    await p.waitForSelector(id("result"));
    await visit(p,"compare");
    assert.equal(await p.locator(id("comparison")+" thead th").count(),3);
    assert.match(await p.textContent(id("comparison")),/Alternative/);
    assert.deepEqual(errors,[]);
  } finally { await ctx.close(); }
});

test("header switches independent portfolio copies and restores unsaved balances", async () => {
  const ctx = await browser.newContext({locale:"en-CA"});
  const p = await ctx.newPage();
  const click = k => p.click(id(k));
  try {
    await p.goto(site.url);
    await ready(p);
    await p.setInputFiles(id("folder-input"),path.join(APP,"sample"));
    await p.selectOption(id("acct-type-0"),"RRSP");
    await p.fill(id("acct-balance-0"),"45000");
    await p.selectOption(id("quick-aim"),"cagr_dd");
    await p.click(id("fold-limits")+" summary");
    await p.fill(id("cap-limit"),"31");
    await click("portfolio-menu");
    await click("book-rename");
    await p.fill(id("book-name"),"First");
    await p.press(id("book-name"),"Enter");
    await click("portfolio-menu");
    await click("book-duplicate");
    await p.waitForFunction(sel => document.querySelector(sel)?.textContent === "First copy", id("portfolio-menu")+" span");
    await p.fill(id("acct-balance-0"),"42000");
    await p.fill(id("cap-limit"),"42");
    await p.keyboard.press("Control+n");
    await p.waitForFunction(sel => document.querySelector(sel)?.value === "", id("acct-balance-0"));
    await click("portfolio-menu");
    await p.locator(id("recent-book")).filter({hasText:/^First$/}).click();
    await p.waitForFunction(sel => document.querySelector(sel)?.value === "45000", id("acct-balance-0"));
    assert.equal(await p.inputValue(id("quick-aim")),"cagr_dd");
    assert.equal(await p.inputValue(id("cap-limit")),"31");
    await visit(p,"strategies");
    await click("add-101-CAD-0");
    await click("close-strategies");
    await click("holdings-expand");
    const input = p.locator(".allocation-line input").first();
    await input.fill("75");
    await input.press("Enter");
    const [download] = await Promise.all([p.waitForEvent("download"),p.keyboard.press("Control+s")]);
    const {book} = JSON.parse(fs.readFileSync(await download.path(),"utf8"));
    assert.equal(book.name,"First");
    assert.equal(book.holdings[0].weight,0.75);
  } finally { await ctx.close(); }
});

async function visit(p, tab) {
  if (await p.isVisible("dialog[open]")) await p.click(id("close-strategies"));
  if (tab === "strategies") {
    await p.waitForSelector(id("tab-book"));
    if (await p.locator(id("explore")).count()) {
      await p.click(id("tab-book"));
      return p.click(id("explore"));
    }
    await p.click(id("tab-results"));
    return p.click(id("add-strategy"));
  }
  if (["data","account"].includes(tab)) await p.click(id("more-menu"));
  await p.click(id("tab-"+tab));
}

test("legacy scenarios enter the portfolio menu once and remain available in Compare", async () => {
  const ctx = await browser.newContext({locale:"en-CA"});
  const p = await ctx.newPage();
  try {
    await p.goto(site.url);
    await ready(p);
    await p.setInputFiles(id("folder-input"),path.join(APP,"sample"));
    await p.waitForSelector(id("tab-book"));
    await p.evaluate(book => new Promise((resolve,reject) => {
      const request = indexedDB.open("cupel");
      request.onsuccess = () => {
        const tx = request.result.transaction("files","readwrite");
        const files = tx.objectStore("files");
        const old = [{id:"old",name:"Legacy",book,first_day:"2020-01-01",last_day:"2020-01-02",
          curve:{days:["2020-01-01","2020-01-02"],equity:[100,105]},under:1,cagr:0.05,max_drawdown:0}];
        files.put(new TextEncoder().encode(JSON.stringify(old)),"books/scenarios.json");
        files.delete("books/documents.json");
        tx.oncomplete = () => {request.result.close(); resolve();};
        tx.onerror = () => reject(tx.error);
      };
    }), BOOK);
    for (let i=0;i<2;i++) {
      await p.reload();
      await ready(p);
      await p.click(id("portfolio-menu"));
      assert.equal(await p.locator(id("recent-book")).count(),1);
      await visit(p,"compare");
      await p.waitForSelector(id("comparison"));
      assert.equal(await p.textContent(id("comparison")+" thead th:nth-child(2)"),"Legacy");
    }
  } finally {await ctx.close();}
});

test("unified holdings group strategies and performance details follow the equity chart", async () => {
  const ctx = await browser.newContext({locale:"en-CA",viewport:{width:1180,height:860}});
  const p = await ctx.newPage();
  const click = k => p.click(id(k));
  const errors = [];
  p.on("pageerror",e=>errors.push(e.message));
  try {
    await p.goto(site.url);
    await ready(p);
    await p.setInputFiles(id("folder-input"),path.join(APP,"sample"));
    await p.waitForSelector(id("acct-balance-0")+":enabled",{timeout:120000});
    await p.setInputFiles(id("book-file"),{name:"sample.json",mimeType:"application/json",
      buffer:Buffer.from(JSON.stringify({kind:"cupel-book",version:1,book:BOOK}))});
    await p.waitForFunction(sel=>document.querySelector(sel)?.value==="400000",id("acct-balance-0"));
    await visit(p,"results");
    await click("evaluate");
    await p.waitForSelector(id("result"),{timeout:120000});
    assert.equal(await p.locator(id("curve")+" + "+id("fold-performance")).count(),1);
    await p.click(id("fold-performance")+" summary");
    await p.waitForSelector(id("fig-sharpe"));
    await p.click(id("fold-performance")+" summary");
    await click("jump-holdings");
    const rows=p.locator(id("holdings-row"));
    assert.equal(await rows.count(),6);
    await rows.nth(1).locator("button").click();
    assert.equal(await p.locator(".allocation-line").count(),2);
    for(const k of ["performance","risk","impact","cost","overview"]) {
      await click("view-"+k);
      await p.locator(".holdings-scroll th button").nth(3).click();
    }
    await click("holdings-columns");
    await p.check('.holdings-picker input[value=sharpe]');
    await p.locator(".holdings-picker button").last().click();
    await p.selectOption(id("holdings-group"),"pool");
    assert.equal(await rows.count(),7);
    await click("holdings-expand");
    assert.equal(await p.locator(".allocation-line").count(),7);
    await p.selectOption(id("holdings-layout"),"classic");
    assert.equal(await p.locator(id("holdings")+" tbody tr").count(),7);
    assert.equal(await p.locator(id("strategy-figures")).count(),1);
    await p.selectOption(id("holdings-layout"),"unified");
    assert.equal(await p.locator(id("strategy-figures")).count(),0);
    assert.equal(await p.getAttribute(id("view-custom"),"aria-pressed"),"true");
    await click("holdings-expand");
    const weight=p.locator(".allocation-line input").first();
    await weight.fill("18"); await weight.press("Enter");
    await click("holdings-recalc");
    await p.waitForSelector(id("result"),{timeout:90000});
    await click("more-menu"); await p.selectOption(id("lang"),"fr");
    await click("view-risk");
    assert.equal(await rows.count(),7);
    assert.deepEqual(errors,[]);
  } finally {await ctx.close();}
});

test("teaching tips appear once at each action and replay from Account", async () => {
  const ctx = await browser.newContext({locale:"en-CA",viewport:{width:1080,height:760}});
  const p = await ctx.newPage();
  const tip = p.locator(id("teaching-tip"));
  const check = async title => {
    await tip.waitFor({timeout:120000});
    assert.ok((await tip.innerText()).includes(title));
    if (process.env.QUICK_SHOTS) await p.screenshot({path:path.join(process.env.QUICK_SHOTS,title+".png")});
  };
  try {
    await p.goto(site.url);
    await ready(p);
    await p.setInputFiles(id("folder-input"),path.join(APP,"sample"));
    await check("Start with one account");
    await p.click(id("acct-balance-0"));
    await tip.waitFor({state:"hidden"});
    await p.fill(id("acct-balance-0"),"400000");
    await check("What do you want");
    await tip.getByText("Got it").click();
    await p.click(id("quick-build"));
    await check("Explore the estimates");
    await p.keyboard.press("Escape");
    await tip.waitFor({state:"hidden"});
    await p.click(id("tab-book"));
    await p.waitForTimeout(1200);
    assert.equal(await tip.count(),0);
    await visit(p,"account");
    await p.click(id("replay-tips"));
    await check("Start with one account");
    assert.equal(await p.inputValue(id("acct-balance-0")),"400000");
    await tip.getByText("Skip all tips").click();
    await p.reload();
    await p.waitForSelector(id("acct-balance-0"),{timeout:120000});
    await p.waitForTimeout(1200);
    assert.equal(await tip.count(),0);
  } finally { await ctx.close(); }
});
