// Smoke test against the real cupel: the app, as built, can reach cupel's API and start a sign-in. Run on demand,
// not in `npm test` (it needs the network and talks to production):
//
//   npm run test:smoke
//   VITE_CUPEL_API=http://127.0.0.1:8814 VITE_CUPEL_SITE=http://localhost:8814 npm run test:smoke   (a local cupel)
//
// The addresses are the ones a build uses: VITE_CUPEL_API / VITE_CUPEL_SITE when set, else src/lib/flags.js's
// defaults (read as text, as tests/policy.test.mjs does: flags.js reads import.meta.env, which Node does not have).
//
// Side effect: each run asks for one sign-in (POST /api/v1/app/login), as the app does when a person clicks Sign in.
// It is never approved and expires on cupel's side (expires_in, 600 s). No account, token or user data is used.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { PATHS, makeApi } from "../../src/lib/api.js";
import { APP } from "../helpers.mjs";

const flags = fs.readFileSync(path.join(APP, "src", "lib", "flags.js"), "utf8");
const fromFlags = (name) => {
  const m = new RegExp(`${name} \\|\\| "([^"]+)"`).exec(flags);
  assert.ok(m, `src/lib/flags.js has no default for ${name}`);
  return m[1];
};
const API = (process.env.VITE_CUPEL_API || fromFlags("VITE_CUPEL_API")).replace(/\/+$/, "");
const SITE = (process.env.VITE_CUPEL_SITE || fromFlags("VITE_CUPEL_SITE")).replace(/\/+$/, "");
const DONATION_URL = /DONATION_URL = "([^"]+)"/.exec(flags)?.[1];

const TIMEOUT = 20_000;
const timed = (init = {}) => ({ ...init, signal: AbortSignal.timeout(TIMEOUT) });

test(`cupel's API answers at ${API} itself, not by a redirect, and refuses the release without a token`, async () => {
  // the app accepts nothing from another origin, so a redirect (e.g. the bare domain to www) is a broken build
  const r = await fetch(API + PATHS.current(), timed({ redirect: "manual" }));
  assert.ok(!(r.status >= 300 && r.status < 400), `answered ${r.status} -> ${r.headers.get("location")}: the app's API address is not the one cupel serves on`);
  assert.equal(r.status, 401, `expected 401 for a request with no token, got ${r.status}`);
  assert.match(r.headers.get("content-type") ?? "", /application\/json/);
  const body = await r.json();
  assert.equal(typeof body.error, "string");
});

test("a sign-in can be started: the link is on the app's own site, and it is pending until approved", async () => {
  const fetchFn = (url, init) => fetch(url, timed({ ...init, redirect: "manual" }));
  const api = makeApi(API, fetchFn, () => null, SITE);
  // login() is the app's own check: the link must be this sign-in's page on SITE, or it throws
  const s = await api.login();
  assert.equal(new URL(s.url).origin, new URL(SITE).origin);
  assert.ok(Number(s.expires_in) > 0);
  // the app's next step: asking whether it was approved. It was not, so cupel says pending (202), which take() gives as null
  assert.equal(await api.take(s.secret), null);

  // the page the app opens in the person's browser loads on that site (signed out, it sends them to sign in first)
  const page = await fetch(s.url, timed());
  assert.equal(page.status, 200, `the sign-in page answered ${page.status}`);
  assert.equal(new URL(page.url).origin, new URL(SITE).origin, `the sign-in page ended up on ${page.url}`);
});

test("the donation link on the Account screen loads", { skip: !DONATION_URL && "no DONATION_URL in flags.js" }, async () => {
  const r = await fetch(DONATION_URL, timed());
  assert.equal(r.status, 200, `${DONATION_URL} answered ${r.status}`);
});
