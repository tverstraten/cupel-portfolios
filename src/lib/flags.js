// What a build of the app has switched on (OPPORTUNITY-PLAN-APPS.md B5, B6).
//
// The optimizer ("Choose strategies for me" and "Set the amounts for me", on the Portfolio screen) is on in every build (Todd, 2026-12-28: "it needs a button to
// do the auto calculation/portfolio selection"); VITE_CUPEL_OPTIMIZER=off leaves it out. "Work with an adviser" is
// switched OFF in a release build until counsel has answered for it (OPPORTUNITY.md, "The advice question"). A release
// build is `vite build` with no flag set: a constant that is the literal `false` there has the bundler drop the screens
// behind it, which app/tests/policy.test.mjs checks.
export const OPTIMIZER = import.meta.env.VITE_CUPEL_OPTIMIZER !== "off";
export const REFERRAL = import.meta.env.VITE_CUPEL_REFERRAL === "on";

// cupel's API: the only place the app ever asks anything of (src/lib/api.js). Fixed when the app is built.
// Production is https://www.cupelratings.com (the bare domain redirects there); override with VITE_CUPEL_API to build against a local instance.
export const API = import.meta.env.VITE_CUPEL_API || "https://www.cupelratings.com";

// cupel's site as a person's browser reaches it: where the sign-in page is, and where Google signs them in (a
// browser's session is the host's, so this is the address the site itself gives its links). The app opens the
// sign-in page there and nowhere else (src/lib/api.js; the program's permissions).
export const SITE = import.meta.env.VITE_CUPEL_SITE || "https://www.cupelratings.com";

// Whether the sign-in page is opened in the person's browser by the app itself (src/lib/browser.js). On in every
// build but the test variant of the program, whose tests must not open a browser on the machine they run on: there
// the link is shown and the test opens nothing.
export const BROWSER = import.meta.env.VITE_CUPEL_BROWSER !== "off";

// cupel's Stripe donation Payment Link (cupel moved billing from Polar to Stripe, 2026-11-29) — shown on the Account
// screen. Not a build-time override: it is a fixed product URL.
export const DONATION_URL = "https://donate.stripe.com/8x2cMYdp69LX8cr5Zh2Nq00";
