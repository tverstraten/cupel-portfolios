# cupel-portfolios

A desktop portfolio tool for DIY investors in Canada and the United States. You enter your accounts, pick strategies from the catalogue, set weights, and the app works out the numbers — withdrawal rate, growth, drawdowns, Monte Carlo fan — on your own machine. Your balances and holdings are never sent anywhere. It runs locally because the analysis it does would be regulated as investment advice if delivered over a web service — see [Why desktop, not a web app?](#why-desktop-not-a-web-app) below.

Built on [Tauri 2](https://tauri.app) + React, with the calculations running in Python ([Pyodide](https://pyodide.org)) inside a Web Worker. English and French. Windows (NSIS installer) and macOS (DMG).

---

## Quickstart

1. **Download it.** [Windows](https://github.com/tverstraten/cupel-portfolios/releases/latest/download/cupel-windows.exe) or [Mac](https://github.com/tverstraten/cupel-portfolios/releases/latest/download/cupel-macos.dmg) (a Mac with Apple silicon).
2. **Open it.** On Windows, run the file. On a Mac, open it and drag Cupel to Applications. The app is not signed yet, so your computer may warn you the first time:
   - **Windows:** choose **More info**, then **Run anyway**.
   - **Mac:** try to open it once, then go to System Settings, **Privacy & Security**, and choose **Open Anyway**.
3. **Sign in.** Press **Sign in**. Your browser opens on Cupel's site: sign in or create a free account there, check that the page shows the same code as the app, and press **Sign the app in**. The app then downloads the list of strategies.
4. **Add your accounts.** On **Portfolio**, press **Add an account** for each one, then choose its type (an IRA or 401(k), a Roth, a brokerage account; an RRSP, a TFSA, a margin account) and enter its balance. In Canada, also enter how much of it is in US dollars. The app may plan to convert more in an RRSP, a LIF or a TFSA, so US strategies can be held there; untick **May convert to US dollars** for an account that cannot.
5. **Check the tax rates.** They start at common ones. Put in your own.
6. **Build it.** Choose income or growth and press **Build my portfolio**. The app picks the strategies and how much goes in each, the way Cupel builds the sample portfolios on its site. If it says to convert Canadian dollars, that is for you to do with your broker. Or pick them yourself: search the list at the bottom (**More filters** has the same ones as Cupel's site) and press **Add**. Each starts at 10% of that money. Change the percentages under **What it holds**; whatever you leave over stays in cash.
7. **See the results.** Go to **Results** and press **Work it out**. You get the yearly withdrawal, the growth and the worst fall, before and after tax. The first time you use a strategy, the app downloads its price history.

While the app starts, one screen says what it is doing. After that, while it works, a panel at the bottom shows the step it is at, with a **Stop** button.

Rest the pointer on any button, heading, column or figure and the app explains it in plain words.

Your portfolio is kept on your computer. **Save to a file** makes a copy, where you choose, that you can open again.

**Just looking?** You can try it without an account. [Download this repository](https://github.com/tverstraten/cupel-portfolios/archive/refs/heads/master.zip), unzip it, press **Open data folder** in the app and choose the `sample` folder. Its strategies are made up.

---

## Why desktop, not a web app?

The specific capabilities this app delivers — growth analysis showing what your combined allocation has actually compounded to, personalised withdrawal-rate modelling against your actual holdings, Monte Carlo simulation of long-term outcomes, and portfolio-weight optimisation toward a financial objective you set — cross a line that financial regulators draw carefully.

If those same calculations were run server-side on data you submitted, and the results were returned to you over the web, the operator of that service would likely need to be a **registered investment adviser or portfolio manager** in any jurisdiction where you live:

- **Canada** — delivering personalised portfolio analysis and retirement modelling to retail clients triggers registration requirements under provincial securities legislation (OSC, AMF, BCSC, and equivalents). The threshold is low: providing analysis or recommendations about the composition of a client's portfolio is regulated activity whether it comes from a person or an algorithm.
- **United States** — the Investment Advisers Act of 1940 requires SEC registration for anyone who provides investment advice for compensation; state-level laws cover smaller operators. An application that models your retirement portfolio and finds optimal weights for your holdings is doing the work of a registered investment adviser.
- **European Union** — MiFID II imposes authorisation requirements on firms providing "investment advice" — defined as a recommendation tailored to a specific client's circumstances. Personalised withdrawal-rate analysis and portfolio optimisation fit that definition.

A web service that takes your balances, shows you how your combined portfolio has grown, models your long-term horizon, finds the allocation that maximises your compound growth or sustainable withdrawal rate, and identifies which holdings are contributing or dragging is doing the work of a licensed financial planner. The fact that the output is produced by mathematics rather than a human adviser does not remove it from regulation.

**As a local desktop tool, the picture is different.** The app is a calculator you run yourself, on your own data, for your own use. No advice is being provided from one party to another. The operator of this software is not your financial adviser; this app does not constitute financial advice; and nothing the app produces should be taken as a recommendation to buy, sell, or hold any security. Where your circumstances warrant it, consult a licensed professional.

This is the primary reason this is a desktop application and not a web service.

---

## Why would I use this?

A DIY investor managing their own accounts faces two problems that spreadsheets handle badly and that wealth-management software either doesn't expose or locks behind a fee.

The first is a growth question: **is my combined portfolio actually compounding as efficiently as it should, given how my holdings interact across accounts?** Individual strategy performance is easy to look up; the combined result — accounting for correlations, weights and account-type constraints — is not.

The second is a sustainability question, most relevant to anyone drawing or approaching income: **will it last?**

This app answers both.

### Portfolio growth

The combined CAGR of your portfolio is the primary number for an investor in the accumulation phase. Each strategy has its own historical CAGR; the combined portfolio has a different one that depends on weights, how strategies correlate, and how they compound together over time. The app computes this at the portfolio level — not as a weighted average of individual CAGRs, which ignores correlation, but as the actual compounded return of the combined allocation over the data history.

- **Combined CAGR** — the true compound annual growth rate of your full portfolio, across all pools and strategies, over the data history
- **Sortino ratio** — a measure of growth quality: how much of the return came from upside rather than compensating for downside volatility. A high Sortino means the portfolio grew efficiently; a low one means a lot of the return was earned by recovering from losses
- **Equity curve** — what $1 invested in this exact allocation at the start of the data history would be worth today. The shape matters: a curve that rises steadily to a given endpoint differs from one that hits the same endpoint after a deep trough
- **Per-strategy contribution** — how much of the yearly withdrawal each strategy adds, beside its own backtest's figures, so you can see which holdings are doing the work

The optimizer can search for the weights that maximise CAGR within a drawdown limit you set — useful when you have a specific loss tolerance and want to know whether the allocation you've chosen is the most efficient way to achieve it.

### Withdrawal sustainability

For an investor drawing income, the central number is **sustainable withdrawal rate**: what annual percentage of your portfolio can you take out, starting now, and still expect the portfolio to outlast you? The simulation draws from the portfolio's own historical monthly returns — not a generic capital-market assumption — and shows a fan of outcomes at the 5th, 25th, 50th, 75th, and 95th percentiles over a 30-year horizon. The 5th-percentile line is the pessimistic case; the 50th is the median. If your actual withdrawal rate is above the 5th-percentile fan at year 30, you're taking on meaningful sequence-of-returns risk.

### Historical performance

For each strategy in your portfolio the app shows the full history available in the data release:

- **CAGR** — compound annual growth rate over the strategy's run
- **Sortino ratio** — risk-adjusted return that penalises downside volatility only
- **Maximum drawdown** — the deepest peak-to-trough fall on record, as a percentage
- **Underwater days** — how long the longest recovery took
- **Equity curve** — a chart of the cumulative return over time

These are not simulated projections. They are the actual historical returns of the strategies in the data release.

### Account-type rules

What an account may hold depends on its type and its country. The app covers Canada and the United States:

| Country | Account type in the app | Use it for | Currency | Borrow | Sell short |
|---------|-------------------------|------------|----------|--------|------------|
| United States | Traditional IRA, 401(k) or HSA | Traditional, rollover, SEP and SIMPLE IRAs; a 401(k), 403(b) or HSA that lets you choose your own funds and stocks | USD | No | No |
| United States | Roth IRA or Roth 401(k) | Roth IRAs and Roth workplace plans, on the same condition | USD | No | No |
| United States | Taxable brokerage (cash) | An individual or joint brokerage account | USD | No | No |
| Canada | RRSP or RRIF | RRSPs, spousal RRSPs and RRIFs | CAD, USD | No | No |
| Canada | TFSA | TFSAs | CAD, USD | No | No |
| Canada | LIF or LIRA | Locked-in accounts | CAD, USD | No | No |
| Canada | Margin (non-registered) | Taxable accounts; leave borrowing at None for a cash account | CAD, USD | Yes | Yes |

A US portfolio is built and reported in US dollars from the US-dollar strategies; a Canadian one is reported in Canadian dollars and may hold both. US margin accounts are not modelled yet: a US brokerage account is treated as a cash account.

The type sets these rules and nothing else. Contribution limits, required minimum distributions (US), RRIF and LIF minimums (Canada) and early-withdrawal penalties are not modelled. A workplace plan with a fixed menu of funds cannot hold most of the strategies.

If any holding in your book violates the rules for its account type, the Results screen lists the broken rules by account.

### Several accounts, one portfolio

Your accounts are grouped into pools: money in the same currency under the same rules. Accounts in one pool hold the same mix, each in proportion to its balance. You can hold a strategy in more than one pool and set its weight in each, and the result is worked out for all your accounts together.

### Taxes, roughly

The Results screen shows your portfolio before tax and, below that, a rough estimate of what is left after it. The rates start at common ones for your country (Ontario's or the US federal ones for 2026, at a middle income). They are yours to change on the Portfolio screen.

| | Canada | United States |
|---|---|---|
| Realized gains, taxable account | Half the gain is taxed as income | Strategies that usually hold for a year or less: as income. Longer: the long-term rate |
| Dividends, taxable account | Canadian strategies: the dividend rate. US strategies: as income | The long-term rate, or as income when the strategy usually holds for 60 days or less |
| Margin interest | Deducted from income | Not applicable (cash accounts only) |
| Losses | Set against gains, then carried forward | The same |
| Tax-free accounts | TFSA: nothing, except the 15% the US withholds from US dividends | Roth: nothing |
| Money taken out | RRSP, RRIF, LIF, LIRA: all of it is income | Traditional IRA, 401(k), HSA: all of it is income |

A strategy's individual sales are not in the data. The estimate uses how much each strategy sells in a year and how long it usually holds, both measured from its backtest, and counts the sales that putting your portfolio back to its weights causes. Checked against the actual sales of 59 US strategies, the yearly cost of tax on gains averaged 1.9 points estimated and 1.8 actual, and nine in ten were within 0.2 points. Dividends are not recorded per strategy, so they are a yield you can set.

It leaves out tax brackets, state tax and the 3.8% net investment income tax (add them to your rates), alternative minimum tax, benefit clawbacks, wash-sale and superficial-loss rules, and an HSA's tax-free medical withdrawals. Canada may tax very frequent trading as business income, which would be all of the gain and not half. It is a way to compare portfolios. It is not a tax return or tax advice.

The optimizer searches on figures before tax.

### Having it built

**Build my portfolio** chooses the strategies as well as the weights, with the method that makes the sample portfolios on Cupel's site (`core/cupel_core/pick.py`). It starts from every backtest graded B or better, variations included, leaves out crypto, near-copies and what your accounts may not hold, and fits the mix with the largest yearly withdrawal, or the most growth with a worst fall of 25%. No strategy gets more than 20% of what the portfolio holds, and none, nor any group that moves together, carries more than 25% of its risk. It works on data chosen with hindsight, so expect less than it shows.

### Canadian dollars converted to US dollars

In Canada, how much to hold in each currency is part of what the app works out, with the weights, whether it chooses the strategies or only sets the amounts (`core/cupel_core/convert.py`). It may convert the Canadian dollars of an RRSP, a LIF or a TFSA, where no tax is due on the exchange, and takes them from as few accounts as it can, the RRSP first. It leaves alone a margin account, an account that backs your borrowing, and any you untick. **Cost of converting** starts at 0; with your broker's in it, the app converts only what is worth that cost, and the cost comes out of your capital. The amount for each account is shown beside it, and you can change it. The app exchanges nothing itself.

### Finding the right weights

If you pick your strategies yourself, the allocation problem remains: what percentage of each pool should go in each strategy? Tweaking weights by hand and re-evaluating is tedious and biased toward what looks good historically in isolation. **Set the amounts for me**, under your strategies on the Portfolio screen, solves this systematically — it searches the weight space to find the allocation that actually maximises whichever outcome you care about (withdrawal rate, Sortino, CAGR within a drawdown cap, or equal weights as a neutral baseline). The search runs locally in the Python core; results come back as a revised book you can review and save.

### Privacy

The app runs entirely on your machine. Python runs in a WebAssembly sandbox (Pyodide). The only outbound calls are to the cupel API to fetch data (if you sign in with a cupel account) and to cupel's sign-in page. **Your balances, account types, weights, tax rates and results are never sent anywhere.** The app downloads the price history of the strategies you hold when you first calculate with them, in files of about 100 strategies each, so cupel can see which files were asked for, but not which strategies in them you hold. The first time you have a portfolio built, it downloads the same files whoever you are.

You can run the app with no network connection at all by supplying a local data folder instead of signing in.

---

## What it needs to run: data from cupel

The app does not include market data. To show strategies and evaluate portfolios it needs a **data release** — a set of parquet files containing strategy runs, equity curves, exchange rates and margin rates, bundled with a manifest.

Two ways to get one:

### 1. Sign in with a cupel account

[Cupel](https://www.cupelratings.com) is the companion service that produces the strategy data. A cupel account is what gives you API access to that data. Sign in inside the app: your browser opens [www.cupelratings.com/app/signin](https://www.cupelratings.com/app/signin), you approve the app there, and the app can then retrieve the current release from the API. It checks for newer data each time it starts. No account credentials are typed into the app; nothing about your money reaches cupel.

### 2. Open a local data folder

If you have a data release as a folder of files (a `manifest.json` and the parts it names), click **Open data folder** on the sign-in screen. No cupel account is needed. The app loads the files, opens them in the Python core, and works exactly as it does on the API path.

A small sample release is included at `sample/` for testing and to show the expected layout.

---

## What the app does

### Portfolio screen

<!-- Screenshot: docs/screenshots/portfolio.png — the book tab showing two accounts, the strategy catalogue on the right, and holdings with weights set. Run `npm run dev` and open a sample book to capture this. -->

The Portfolio screen is your book editor. Everything you enter here is stored in a `.cupel-book.json` file on your machine; nothing is sent to a server.

**Accounts and pools.** Add one entry per account (e.g. "Roth IRA at Fidelity" and "401(k)", or "RRSP at TD" and "TFSA at Questrade"). Choose your country first if you are not signed in (a signed-in account uses its own), then give each account a type from the table under [Account-type rules](#account-type-rules); the type determines which rules apply.

**The strategy catalogue.** The list at the bottom of the screen has the strategies in the data release, one row each, a page at a time. It is searched as on Cupel's site: by name; by currency, grade and evidence; by how a strategy works; by a smallest or largest value of any figure; and by the shortcuts under **Explore by goal**. Any column sorts it, and **Show** under Rule gives the exact rule. A filter whose values the data release does not have is not shown. Each strategy is a set of holdings (equities, ETFs, or synthetics) with a defined rebalancing rule and a full historical run. Pick any strategy and assign it to an account pool at a weight (e.g., 30% of the money in your IRAs in this strategy).

**Weights.** Within each account you assign percentage weights to strategies. Weights that come to less than 100% of a pool leave the rest in cash; more than 100% is borrowing, which only a margin account may do. The pool balance is set on the account; the Python core allocates the balance across strategies by weight before evaluating the combined result.

**Save and load.** The buttons at the top are **Save to a file**, which asks where, and **Open a file**. Books are plain JSON files (`*.cupel-book.json`) you can version-control or share.

---

### Results screen

<!-- Screenshot: docs/screenshots/results.png — results tab showing withdrawal rate, Monte Carlo fan, equity curve, and a holdings table with per-strategy contributions. Run `npm run dev`, open a book with a few strategies, click Evaluate. -->

Press **Work it out** to send your portfolio configuration to the Python core. The core runs entirely on your machine; results appear in seconds.

A portfolio made for the largest withdrawal, by **Choose strategies for me** or **Set the amounts for me**, leads with its **Annual withdrawal** in money, before and after tax.

Press a column's heading to sort a table by it, and again to turn it round. Every table in the app does this.

**Summary tiles**

| Metric | What it tells you |
|--------|------------------|
| Withdrawal | The annual percentage of your starting balance you can take out, rising each year, with no more than the chance of running out you set (5% to start) over the years you set (30 to start) — the primary number for an investor drawing income. |
| With no yearly rise | The same, if the amount never rises. |
| CAGR | Compound annual growth rate of the combined portfolio over the data history — the primary number for an investor in the accumulation phase. |
| Sortino | Return for the losing days. Higher is better. |
| Max drawdown | The worst peak-to-trough loss on record, its dates, and when it was recovered. |
| Total return | How much the money grew from the first day to the last. |
| Sharpe | Return for all the ups and downs. Higher is better. |
| Volatility | How much the value swings from day to day, scaled to a year. |
| Calmar | CAGR divided by the max drawdown. |
| Longest under water | The longest wait, in days, to get back to a previous high. |
| Best year, worst year | The best and worst calendar years. |
| Positive months | The share of months that ended higher than they began. |
| Final value | What your money would have become by the last day, with nothing taken out. |
| After tax | The growth, withdrawal and final value left after a rough estimate of tax, what the tax was on, and how much each strategy sells in a year. See [Taxes, roughly](#taxes-roughly). |

These are the figures Cupel's site shows for its sample portfolios, worked out the same way.

**Monte Carlo fan.** A chart showing the distribution of 30-year outcomes. The five lines are the 5th, 25th, 50th, 75th, and 95th percentiles. The simulation resamples the portfolio's own historical monthly returns. For an investor in the accumulation phase, the fan shows the range of compounding trajectories: the 50th-percentile line is the median growth path; the 95th is the optimistic case; the 5th is the worst historical sequence of returns. For an investor drawing income, a fan where the 5th-percentile line stays above zero at year 30 means the portfolio has never, historically, produced a sequence of returns that would exhaust the balance at your withdrawal rate; a fan where the 5th-percentile line crosses zero before year 30 means some historical sequences would.

Beside it: the median and the 5th percentile at the last year, how often the money runs out with nothing taken out, and how many months were sampled.

**Value over time and drawdown.** The portfolio's value each day, and how far it was below its highest value so far.

**How much could really be traded.** Some strategies buy funds that did not exist in the early years. This shows how much of the mix could really be held on each day, how much is simulated, and how much the other strategies held meanwhile.

**Strategies.** Each strategy's weight, amount and grade, and its own backtest's figures, trades and fees.

**Contribution.** What the yearly withdrawal loses without each strategy, its money given to the others in the same accounts, with the range chance alone leaves in that figure. The site chooses the other weights again instead, so its contributions differ. A second table shows what holding 5% more or less of a strategy would do.

**Which strategies it was chosen from.** After **Build my portfolio**: how many strategies passed the screens, and the probability that picking the best of them was overfitting.

**Rules broken.** If any account holds a strategy that violates that account type's rules (e.g., a short position in an IRA or a TFSA), the broken rules are listed here by account name.

---

### Set the amounts for me

To have the strategies chosen too, use **Choose strategies for me**, higher on the Portfolio screen. Once you have picked your own strategies, the question becomes: how much of each pool should go in each one? Adjusting weights by hand and re-evaluating is slow and tends to converge on what looked good in isolation rather than what actually works in combination. **Set the amounts for me** automates this search. It is on the Portfolio screen, under the strategies held, once there are two or more. It never adds a strategy.

It finds the holding weights that best achieve one goal, subject to the constraint that all weights remain non-negative and sum to 100% within each pool. In Canada, how much each currency gets is found with them (see [Canadian dollars converted to US dollars](#canadian-dollars-converted-to-us-dollars)).

**Four objectives:**

| Mode | What it maximises |
|------|------------------|
| Max CAGR, capped drawdown | Compound annual growth, subject to a maximum-drawdown constraint you set — the primary objective for an investor in the accumulation phase |
| Max withdrawal | The largest annual withdrawal within the chance of running out you set — the primary objective for an investor drawing income |
| Max Sortino | Risk-adjusted return, penalising downside volatility — useful when growth quality and capital preservation matter as much as raw return |
| Equal weights | Sets all weights to 1/N within each pool — a neutral sanity baseline to compare the optimised result against |

The search runs entirely on your machine in the Python core. For a book with many strategies across multiple pools it can take a few minutes. When it finishes, it shows the amounts it found; **Use these amounts** puts them in your portfolio, where you can adjust and save them.

A build made with `VITE_CUPEL_OPTIMIZER=off` has neither this nor **Choose strategies for me**.

---

### Data screen

**Current release.** Shows the release in hand: the data end date, the number of strategy runs, and the release ID. Confirms each part's SHA-256 checksum was verified on load.

**Self-check.** The data release optionally includes a `reference.json` — a set of reference portfolios with pre-computed results. When present, the self-check re-evaluates those portfolios and compares the results to the reference values. A pass means the Python core on your machine, running against the parquet data, produces the same numbers as the server that produced the release. This is a data integrity guarantee, not a performance benchmark. The sample release includes two reference portfolios.

**Re-open folder.** If you loaded a local data folder, you can load a new folder from here to switch releases without restarting.

---

### Account screen

Shows the signed-in profile (email and region) and a **Sign out** button. In offline mode (local folder, no sign-in) it shows an "Offline" indicator. Sign-out clears the stored profile and install token; it does not clear the cached release or saved books.

---

## Getting started

### Download and run (no build required)

The latest builds live in the [`bin/`](bin/) folder of this repository. No Node, Python, or Rust required.

- **Windows** — download [`bin/cupel-windows.exe`](bin/cupel-windows.exe) and run it
- **macOS** — download [`bin/cupel-macos.dmg`](bin/cupel-macos.dmg), open it, and drag Cupel to Applications. On first launch, right-click the app and choose **Open** to bypass Gatekeeper (the builds are unsigned)

To try it without a cupel account, click **Open data folder** on the sign-in screen and select the `sample/` folder from this repository.

The rest of this section is for contributors and anyone who wants to run from source or modify the code.

---

### Run from source

#### Prerequisites

| Tool | Version |
|------|---------|
| Node | 22 or later |
| Python | 3.12 or later (for core tests and the `bundle-core` build step) |
| Rust / Cargo | stable (for Tauri — only needed if building the `.exe`) |

#### Install dependencies

```
npm install
```

#### Fetch the Pyodide runtime (once)

The Python runtime ships as a set of `.whl` and `.zip` files that the app serves from `public/pyodide/`. Download them once:

```
npm run runtime
```

This runs `scripts/fetch-pyodide.mjs` (downloads from the PyPI CDN) and `scripts/bundle-core.mjs` (copies the Python core into the bundle). Re-run when `package.json`'s `pyodide` version changes or when `core/` changes.

#### Run in development (browser)

```
npm run dev
```

Opens the app in your default browser. Tauri is not involved: the store uses the browser's IndexedDB instead of the filesystem, and the browser's `fetch` instead of Tauri's. Sign in works the same way; **Open data folder** also works the same way.

#### Build the Windows executable

```
npm run build:exe       # src-tauri/target/release/cupel.exe
```

The exe runs as a Tauri window (WebView2) and keeps its data at `%APPDATA%\ca.cupel.app`.

#### Build the macOS DMG (run this on a Mac)

```
npm run build:dmg       # src-tauri/target/release/bundle/dmg/Cupel_x.y.z_aarch64.dmg
```

Tauri automatically picks up `src-tauri/tauri.macos.conf.json` on macOS, which sets the `dmg` bundle target and a minimum OS version of 10.15. The build is unsigned; users right-click → Open on first launch to bypass Gatekeeper. The app keeps its data at `~/Library/Application Support/ca.cupel.app`.

---

## Using a local data folder (no cupel account needed)

1. Obtain or produce a release folder. The expected layout is:

   ```
   my-release/
     manifest.json
     runs.parquet
     equity/
       <id-range>.parquet   (one or more equity curve files)
     fx.parquet
     margin_rate.parquet
     reference.json          (optional; enables self-check)
   ```

   The `sample/` folder in this repository is a minimal example (14 strategy runs, data as of 2025-12-31).

2. Start the app. On the sign-in screen, click **Open data folder** and select the folder.

3. The app loads the release, switches to the Portfolio tab, and runs the self-check in the background.

The release folder can be re-opened at any time from the **Data** screen. Each load re-verifies every part against the SHA-256 checksums in `manifest.json`.

### Data release format

`manifest.json` fields:

| Field | Type | Meaning |
|-------|------|---------|
| `format` | integer | Schema version (currently `1`) |
| `release_id` | integer | Unique release identifier |
| `as_of` | string | Data end date (`YYYY-MM-DD`) |
| `runs` | integer | Number of strategy runs |
| `parts` | array | Each part: `{ part, sha256, bytes }` |

The daily values are in parts named `equity/<first run>-<last run>.parquet`. Signed in, the app fetches one only when a strategy in it is held. For the after-tax figures, `runs.parquet` gives each run's `turnover` (sold in a year over its average equity), `holding_days` (the median) and `time_in_market` (a share of days); without them those figures are left out.

`candidates/<currency>.parquet` holds the runs a portfolio may be built from, with their daily values, and `simulated.parquet` the years before a leveraged or inverse fund existed, rebuilt from its index. Both are optional: without the first, **Build my portfolio** says the data is too old.

The schema is validated by `release-schema.json` (JSON Schema 2020-12).

---

## Tests

```sh
# Python core under CPython
py -m pytest core/tests

# Python core under Pyodide (needs public/pyodide/)
node core/tests/run_pyodide.mjs

# App unit and policy tests (release.js, book.js, strings, …)
npm test

# Flat-file and folder-open integration (real Pyodide, no browser)
node --test tests/flatfile.test.mjs

# End-to-end in headless Edge (builds app, spins up fake API, runs all screens)
npm run test:e2e

# Smoke test against the real cupel (network; starts one unapproved sign-in that expires)
npm run test:smoke
```

The E2E suite covers: sign-in, data fetch, portfolio entry, results, building a portfolio, the optimizer, the flyovers, persistence across restarts, damaged-release recovery, and opening a local data folder without signing in.

---

## Architecture

```
src/
  App.jsx                  React component tree (screens, state)
  lib/
    api.js                 HTTP calls to cupel's API
    core.js                Worker client (browser) — async postMessage
    corehost.js            Worker host (Node) — synchronous, used by tests
    foldersource.js        storeFromFolder + openFolderSource (no React)
    flatfile.js            releaseFromFolder: FileList → {manifest, parts}
    search.js              Finding strategies: filters, sorting, pages
    release.js             SHA-256 verification, update() download
    store.js               One interface, three backends: Tauri FS / IndexedDB / memory
    flags.js               Build-time feature flags (VITE_CUPEL_*)
    strings.js             All UI text (en / fr)
  worker/
    core.worker.js         Web Worker entry: Pyodide + cupel_core
core/
  cupel_core/              Python package: evaluate, optimize, self_check
  tests/                   pytest tests; Pyodide smoke test
sample/                    Minimal data release for testing
tests/
  e2e/                     Playwright E2E tests
  helpers.mjs              Shared test helpers
  flatfile.test.mjs        Folder-open parity tests (API path vs folder path)
  *.test.mjs               Unit tests
```

The Python core (`cupel_core`) runs unchanged under CPython (server-side) and under Pyodide (browser/desktop). It takes arrays and settings; it never queries a database or reads the filesystem directly.

---

## Building against a self-hosted cupel instance

The two addresses the app encodes at build time (`src/lib/flags.js`):

| Variable | Default | Meaning |
|----------|---------|---------|
| `VITE_CUPEL_API` | `https://www.cupelratings.com` | API base URL |
| `VITE_CUPEL_SITE` | `https://www.cupelratings.com` | Site address the sign-in page is on |

Production builds use the defaults above. Use the `www` host: the bare domain redirects to it, and the app accepts a sign-in link only on the exact `VITE_CUPEL_SITE` origin. To build against a local instance, override them, and also point the `http:default` and `opener:allow-open-url` URLs in `src-tauri/capabilities/default.json` and `connect-src` in `src-tauri/tauri.conf.json` at the same addresses (the release permits only the production host):

```sh
VITE_CUPEL_API=http://127.0.0.1:8814 VITE_CUPEL_SITE=http://localhost:8814 npm run build:exe
```

The API routes the app calls are documented in [`openapi.yaml`](openapi.yaml). The spec is the authoritative copy from `tverstraten/cupel` and can be refreshed with `npm run fetch-spec` when cupel's server is running.

---

## Optional build flags

| Variable | Value | Effect |
|----------|-------|--------|
| `VITE_CUPEL_OPTIMIZER` | `off` | Leaves out **Choose strategies for me** and **Set the amounts for me** |
| `VITE_CUPEL_REFERRAL` | `on` | Enables the referral/adviser screen (not yet in use) |
| `VITE_CUPEL_BROWSER` | `off` | Disables auto-opening the sign-in URL (used by the test exe) |

---

## Supporting the project

Cupel is a small independent service. The financial data it runs on is expensive. If you use the free side and find it useful, pitching in helps cover the costs:

**[Support the data on Stripe ↗](https://donate.stripe.com/8x2cMYdp69LX8cr5Zh2Nq00)**

---

## Licence

The source is open. The commercial licence covers use for others' money, in a business, or to republish the output. See `TODO.md` in the cupel repository for the licence text (not yet drafted by counsel).
