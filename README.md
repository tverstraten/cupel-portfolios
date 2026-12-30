# Cupel Portfolios

Cupel Portfolios is a desktop research tool for people managing their own Canadian or US investment accounts. Enter your balances, generate a portfolio for retirement income or growth, and inspect how the mix would have performed historically. You can also choose strategies and set their weights yourself. The app simulates portfolios on your computer. It places no trades and provides no investment advice.

Built with [Tauri 2](https://tauri.app), React and Python running in a [Pyodide](https://pyodide.org) Web Worker. Available in English and French as a standalone Windows executable and a macOS disk image.

---

## Quickstart

1. **Download it.** [Windows](https://github.com/tverstraten/cupel-portfolios/releases/latest/download/cupel-windows.exe) or [Mac](https://github.com/tverstraten/cupel-portfolios/releases/latest/download/cupel-macos.dmg) (a Mac with Apple silicon).
2. **Open it.** On Windows, run the file. On a Mac, open it and drag Cupel Portfolios to Applications. The app is not signed yet, so your computer may warn you the first time:
   - **Windows:** choose **More info**, then **Run anyway**.
   - **Mac:** try to open it once, then go to System Settings, **Privacy & Security**, and choose **Open Anyway**.
3. **Connect to data.** Select **Sign in** and sign in or create a free Cupel account in your browser. Check that the codes match and choose **Sign the app in**. To try fictional data offline, use **Open data folder** and select the extracted [sample](sample/) folder.
4. **Enter your balances in Setup.** Choose each account’s type and enter its current balance. Use **Add another account** for each additional account. Names are optional. Leave account numbers out.
5. **Generate a portfolio.** Choose **Retirement income** to explore yearly withdrawals or **Growth** to explore historical growth within a decline limit. Select **Generate portfolio**. The first generated mix opens in **Portfolio**.
6. **Review the portfolio.** Turn on **Show definitions** to explain the figures. Expand **Performance details** below **Value over time** or choose **Edit holdings** to see how the money is divided. Generating again with existing holdings lets you review the proposal and choose **Cancel**, **Save as new portfolio** or **Replace current holdings**.

### Optional tools

- **Account settings.** In Canada, expand **Optional settings** and open **Currency conversion** to enter the portion already in USD (expressed in CAD) and review which accounts allow simulated conversions. Expand the other settings to review borrowing, taxes, withdrawals and rebalancing. Cupel remembers which sections you leave open.
- Browse strategies on **Setup** before adding balances, or choose **Add strategy** in **Portfolio**. With accounts present, **Add** starts a strategy at 10% of its account group. On **Portfolio**, edit the group percentage and check the resulting share of the whole portfolio and dollar amount.
- **Setup** controls the generation objective, minimum strategy grade, allocation cap and growth drawdown limit. In **Portfolio**, **Optimize weights** searches only within your holdings. Both searches run locally and simulate trades and conversions.
- **Portfolio** shows the chart, figures and editable holdings. Choose **Run analysis** for manual holdings or **Recalculate** after changes. **Show definitions** explains the figures inline.
- **Compare** uses the same portfolios as the header menu. Select portfolios to overlay growth from a common start of 100, compare weights and review assumptions.
- **Data** and **Account** are under **More options** in the header.

### First-use help

Three short tips appear as you reach the account row, the objective selector and your first results. You can keep using the app. Choose **Got it**, press **Esc** or click outside to dismiss a tip. **Skip all tips** turns off the remaining prompts.

The app remembers displayed tips on this device. Existing workspaces with accounts start with tips off. To replay them, choose **⋯ (More options) → Account → Show tips again**. This returns you to **Setup** with your portfolio intact. The same option works with a local data folder.

A startup screen shows loading progress. During calculations, the progress panel shows the current step and a **Stop** button when cancellation is available.

For help at any time, hover over a control or figure, or use the keyboard to focus a control. These explanations remain available after you skip the introductory tips.

The app keeps a working copy locally. Use **Save** to write a portfolio file, **Open** to load one, or **Save as…** in the portfolio name menu to keep a separate version.

**Just looking?** You can try it without an account. [Download this repository](https://github.com/tverstraten/cupel-portfolios/archive/refs/heads/master.zip), unzip it, press **Open data folder** in the app and choose the `sample` folder. Its strategies are made up.

---

## Why desktop, not a web app?

The desktop app keeps your account details, holdings and calculations on your computer. Cupel supplies strategy data. The app combines it with your inputs locally, so you can change assumptions and compare alternatives without uploading your portfolio.

The figures describe historical backtests and simulated outcomes. They cannot establish which mix suits you or what future returns will be. See [Privacy](#privacy) for what the data service can see.
---

## Why would I use this?

The app helps you explore two questions across all your accounts.

- How would the combined portfolio have grown, and how far did it fall from its previous highs?

- How much could you have withdrawn each year under the assumptions you selected?

### Portfolio growth

The app calculates compound annual growth (CAGR) from the combined portfolio’s history. The result depends on the weights, how the strategies move together and how the portfolio is rebalanced.

- **Combined CAGR** — the true compound annual growth rate of your full portfolio, across all pools and strategies, over the data history
- **Sortino ratio** — return relative to downside variability
- **Equity curve** — how the portfolio’s value would have changed over the historical period
- **Per-strategy contribution** — how much of the yearly withdrawal each strategy adds, beside its own backtest's figures, so you can see which holdings are doing the work

The optimizer can search for the weights that maximise CAGR within a drawdown limit you set — useful when you have a specific loss tolerance and want to know whether the allocation you've chosen is the most efficient way to achieve it.

### Withdrawal sustainability

The app estimates a starting annual withdrawal using simulated sequences of the portfolio’s historical monthly returns. You control the time horizon, annual increases and acceptable chance of running out in **Setup**. The defaults are 30 years, 2% annual increases and a 5% chance of running out in the simulation. Changing these assumptions can change the estimate substantially.

### Historical performance

The strategy catalogue and holdings views show figures from each strategy’s own backtest. Available details depend on the data release.

- **CAGR** — compound annual growth rate over the strategy's run
- **Sortino ratio** — risk-adjusted return that penalises downside volatility only
- **Maximum drawdown** — the deepest peak-to-trough fall on record, as a percentage
- **Underwater days** — how long the longest recovery took
- **Equity curve** — a chart of the cumulative return over time

These figures describe backtests. Some histories include simulated periods before a fund was available to trade.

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

If any holding in your portfolio violates the rules for its account type, the Portfolio screen lists the broken rules by account.

### Several accounts, one portfolio

Your accounts are grouped into pools: money in the same currency under the same rules. Accounts in one pool hold the same mix, each in proportion to its balance. You can hold a strategy in more than one pool and set its weight in each, and the result is worked out for all your accounts together.

### Taxes, roughly

The Portfolio screen shows your portfolio before tax and, below that, a rough estimate of what is left after it. The rates start at common ones for your country (Ontario's or the US federal ones for 2026, at a middle income). They are yours to change in **Setup**, under the optional settings.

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

**Generate portfolio** searches eligible backtests and variations using the method behind Cupel’s sample portfolios (`core/cupel_core/pick.py`). The default minimum grade is B. You can narrow the search with a higher grade, change the default 20% allocation cap per strategy and set the historical decline limit for the growth objective (default 25%). The search excludes crypto and near duplicates. Each strategy or group moving together is limited to 25% of risk. These historical constraints do not bound future losses.

### Canadian dollars converted to US dollars

In Canada, how much to hold in each currency is part of what the app works out, with the weights, whether it chooses the strategies or only sets the amounts (`core/cupel_core/convert.py`). It may convert the Canadian dollars of an RRSP, a LIF or a TFSA, where no tax is due on the exchange, and takes them from as few accounts as it can, the RRSP first. It leaves alone a margin account, an account that backs your borrowing, and any you untick. **Cost of converting** starts at 0; with your broker's in it, the app converts only what is worth that cost, and the cost comes out of your capital. The amount for each account is shown beside it, and you can change it. The app exchanges nothing itself.

### Finding the right weights

On **Portfolio**, use **Optimize weights** to test different weights for the strategies you added. The search runs locally. Compare its preview against your current weights before deciding whether to save or apply it.

### Privacy

The app runs entirely on your machine. Python runs in a WebAssembly sandbox (Pyodide). The only outbound calls are to the cupel API to fetch data (if you sign in with a Cupel account) and to cupel's sign-in page. **Your balances, account types, weights, tax rates and results are never sent anywhere.** The app downloads the price history of the strategies you hold when you first calculate with them, in files of about 100 strategies each, so cupel can see which files were asked for, but not which strategies in them you hold. The first time you have a portfolio built, it downloads the same files whoever you are.

You can run the app with no network connection at all by supplying a local data folder instead of signing in.

---

## What it needs to run: data from cupel

The app does not include market data. To show strategies and evaluate portfolios it needs a **data release** — a set of parquet files containing strategy runs, equity curves, exchange rates and margin rates, bundled with a manifest.

Two ways to get one:

### 1. Sign in with a Cupel account

[Cupel](https://www.cupelratings.com) is the companion service that produces the strategy data. A cupel account is what gives you API access to that data. Sign in inside the app: your browser opens [www.cupelratings.com/app/signin](https://www.cupelratings.com/app/signin), you approve the app there, and the app can then retrieve the current release from the API. It checks for newer data each time it starts. No account credentials are typed into the app; nothing about your money reaches cupel.

### 2. Open a local data folder

If you have a data release as a folder of files (a `manifest.json` and the parts it names), click **Open data folder** on the sign-in screen. No Cupel account is needed. The app loads the files, opens them in the Python core, and works exactly as it does on the API path.

A small sample release is included at `sample/` for testing and to show the expected layout.

---

## What the app does

### Setup, Portfolio and Compare

The header has three tabs, **Setup**, **Portfolio** and **Compare**, each open at any time; **Data** and **Account** are under **More options**. The name of the portfolio you are working on is beside them. With an empty portfolio, **Try the example portfolio** creates a fictional balance of 100,000 and equally weights up to three strategies in catalogue order from eligible strategies in the portfolio currency. The example uses the current release.

Cupel stores working portfolios and comparison figures locally in the books folder. It imports previous scenarios into the portfolio menu on first use and leaves the original scenarios file intact. Signing out leaves local data in place.

**Accounts and pools.** Add one entry per account (e.g. "Roth IRA at Fidelity" and "401(k)", or "RRSP at TD" and "TFSA at Questrade"). Choose your country first if you are not signed in (a signed-in account uses its own), then give each account a type from the table under [Account-type rules](#account-type-rules); the type determines which rules apply.

**The strategy catalogue.** The list under **Add strategy** has the strategies in the data release, one row each, a page at a time. It is searched as on Cupel's site: by name; by currency, grade and evidence; by how a strategy works; by a smallest or largest value of any figure; and by the shortcuts under **Explore by goal**. Any column sorts it, and **Show** under Rule gives the exact rule. A filter whose values the data release does not have is not shown. Each strategy is a set of holdings (equities, ETFs, or synthetics) with a defined rebalancing rule and a full historical run. Pick any strategy and assign it to an account pool at a weight (e.g., 30% of the money in your IRAs in this strategy).

**Weights.** On **Portfolio**, within each account group you assign percentage weights to strategies. Weights that come to less than 100% of a pool leave the rest in cash; more than 100% is borrowing, which only a margin account may do. The pool balance is set on the account; the Python core allocates the balance across strategies by weight before evaluating the combined result.

**Save and load.** Use **Open** and **Save** in the header. The portfolio name opens a menu for New, Rename, Duplicate, Save as and other local portfolios. Recent copies include unsaved edits. Save writes a plain JSON file (`<name>.cupel-book.json`) you can version-control or share, and uses the same destination for subsequent saves during this session. If that file has changed on disk since, the app does not overwrite it and asks you to use **Save as**. After restarting, choose a destination again or open the original file. Use **Save as** to keep a separate version.

---

### Portfolio screen


Generating a portfolio runs the analysis automatically. For manually selected holdings, choose **Run analysis**. After editing weights, choose **Recalculate** to refresh the figures.

For the withdrawal objective, the overview shows the estimated **Annual withdrawal** in money before and after tax. Expand **Performance details** directly below the equity curve for performance statistics and the drawdown chart. The sections below holdings cover taxes, simulated withdrawals and correlations.

**Portfolio holdings** shows one row per strategy by default. Choose **Group by → Account group** to see the individual allocations. Expand a strategy to edit its weight in each account group and review how changes would affect the withdrawal rate. Press Enter or leave the field to apply an edit, then choose **Recalculate**.

Switch between **Overview**, **Performance**, **Risk**, **Contribution** and **Taxes & costs** to compare strategies. Choose **Columns** to set up **Custom**. The app remembers the selected view, columns and grouping on this device. Choose **Classic tables** under **Holdings layout** to use the separate tables again.

Select a sortable column heading to sort by it. Select it again to reverse the order.

**Summary and performance figures**

| Metric | What it tells you |
|--------|------------------|
| Withdrawal | The annual percentage of your starting balance you can take out, rising each year, with no more than the chance of running out you set (5% to start) over the years you set (30 to start) — the primary number for an investor drawing income. |
| With no yearly rise | The same, if the amount never rises. |
| CAGR | Compound annual growth rate of the combined portfolio over the data history — the primary number for an investor in the accumulation phase. |
| Sortino | Return relative to downside variability. |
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

**Monte Carlo fan.** The chart shows simulated year-end balances while taking withdrawals over the selected time horizon. The model draws from the portfolio’s historical monthly returns. Each line shows a percentile (5th, 25th, 50th, 75th or 95th) at each year. The middle line is the median. Outcomes can fall below the 5th percentile or exceed the 95th.

Beside it: the median and the 5th percentile at the last year, how often the money runs out with nothing taken out, and how many months were sampled.

**Value over time and drawdown.** The portfolio's value each day, and how far it was below its highest value so far.

**How much could really be traded.** Some strategies buy funds that did not exist in the early years. This shows how much of the mix could really be held on each day, how much is simulated, and how much the other strategies held meanwhile.

**Strategies.** Each strategy's weight, amount and grade, and its own backtest's figures, trades and fees. In the holdings table these are the **Overview**, **Performance**, **Risk** and **Taxes & costs** views.

**Contribution.** What the yearly withdrawal loses without each strategy, its money given to the others in the same accounts, with the range chance alone leaves in that figure. The site chooses the other weights again instead, so its contributions differ. Expanding a strategy shows what holding 5% more or less of it would do; **Classic tables** shows that as a second table.

**Which strategies it was chosen from.** After **Generate portfolio**: how many strategies passed the screens, and the probability that picking the best of them was overfitting.

**Rules broken.** If any account holds a strategy that violates that account type's rules (e.g., a short position in an IRA or a TFSA), the broken rules are listed here by account name.

---

### Optimize existing holdings

Choose **Optimize weights** on **Portfolio** once you have at least two strategies. The search may drop a strategy by assigning it zero weight. It cannot add a new one. The full search’s grade and allocation caps do not apply.

It finds the holding weights that best achieve one goal, subject to the constraint that all weights remain non-negative and sum to 100% within each pool. In Canada, how much each currency gets is found with them (see [Canadian dollars converted to US dollars](#canadian-dollars-converted-to-us-dollars)).

**Four objectives:**

| Mode | What it maximises |
|------|------------------|
| Max CAGR, capped drawdown | Compound annual growth, subject to a maximum-drawdown constraint you set |
| Max withdrawal | The largest annual withdrawal within the chance of running out you set |
| Max Sortino | Risk-adjusted return, penalising downside volatility — useful when growth quality and capital preservation matter as much as raw return |
| Equal weights | Sets all weights to 1/N within each pool — a neutral sanity baseline to compare the optimised result against |

The search runs locally and can take several minutes. **Replace current holdings** updates the working portfolio. **Restore previous allocation** is available until you edit it.

A build made with `VITE_CUPEL_OPTIMIZER=off` omits both searches.

### Compare portfolios

Select portfolios to chart their shared dates from a common starting value of 100. The table keeps their original periods and currencies. Use **Open portfolio** to edit a portfolio, or duplicate it to try a variation. A portfolio without calculated figures can be opened and recalculated using the current data release.

---

### Data screen

**Current release.** Shows the release in hand: the data end date, the number of strategy runs, and the release ID. Confirms each part's SHA-256 checksum was verified on load.

**Self-check.** The data release optionally includes a `reference.json` — a set of reference portfolios with pre-computed results. When present, the self-check re-evaluates those portfolios and compares the results to the reference values. A pass means the Python core on your machine, running against the parquet data, produces the same numbers as the server that produced the release. This is a data integrity guarantee, not a performance benchmark. The sample release includes two reference portfolios.

**Open a different data folder.** If you loaded a local data folder, you can load a new folder from here to switch releases without restarting.

---

### Account screen

**⋯ → Account** shows your email and region when signed in, or an offline label for a local folder. **Show tips again** restarts [first-use help](#first-use-help). **Sign out** clears the stored profile and install token and leaves cached data, working portfolios and files in place.

---

## Getting started

### Download and run (no build required)

[GitHub Releases](https://github.com/tverstraten/cupel-portfolios/releases/latest) and [bin/](bin/) contain the latest published builds. The [build workflow](.github/workflows/build.yml) builds and publishes both platforms after source changes reach master. Running a published build requires no Node, Python or Rust installation.

- **Windows** — download [`bin/cupel-windows.exe`](bin/cupel-windows.exe) and run it
- **macOS** — download [`bin/cupel-macos.dmg`](bin/cupel-macos.dmg), open it, and drag Cupel Portfolios to Applications. On first launch, right-click the app and choose **Open** to bypass Gatekeeper (the builds are unsigned)

To try it without a Cupel account, click **Open data folder** on the sign-in screen and select the `sample/` folder from this repository.

The rest of this section is for contributors and anyone who wants to run from source or modify the code.

---

### Run from source

#### Prerequisites

| Tool | Version |
|------|---------|
| Node | 22 or later |
| Python | 3.12 or later for tests. The desktop build bundles Python through Pyodide. |
| Rust / Cargo | Stable, for native builds. Use the Windows C++ build tools and WebView2 on Windows or Xcode command line tools on macOS. |

#### Install dependencies

```
npm ci
```

#### Fetch the Pyodide runtime (once)

The Python runtime ships as a set of `.whl` and `.zip` files that the app serves from `public/pyodide/`. Download them once:

```
npm run runtime
```

This runs `scripts/fetch-pyodide.mjs` to fetch runtime files from jsDelivr and `scripts/bundle-core.mjs` to copy the Python core. Repeat after changing Pyodide versions. For local Python edits, run `node scripts/bundle-core.mjs` and reload. Production builds copy the core automatically.

#### Run in development (browser)

```
npm run dev
```

Open http://127.0.0.1:1420 in your browser. Browser development uses IndexedDB and browser downloads. To test native file dialogs and saving back to an open file, run `npm run tauri -- dev` instead.

#### Build the Windows executable

```
npm run build:exe       # src-tauri/target/release/cupel.exe
```

The exe runs as a Tauri window (WebView2) and keeps its data at `%APPDATA%\ca.cupel.app`.

#### Build the macOS DMG (run this on a Mac)

```
npm run build:dmg       # src-tauri/target/release/bundle/dmg/Cupel Portfolios_x.y.z_aarch64.dmg
```

Tauri automatically picks up `src-tauri/tauri.macos.conf.json` on macOS, which sets the `dmg` bundle target and a minimum OS version of 10.15. The build is unsigned. See [Quickstart](#quickstart) for first launch. The app keeps its data at `~/Library/Application Support/ca.cupel.app`.

---

## Using a local data folder (no Cupel account needed)

1. Obtain or produce a release folder. The expected layout is:

   ```
   my-release/
     manifest.json
     runs.parquet
     equity/
       <id-range>.parquet   (one or more equity curve files)
      candidates/<currency>.parquet  (for portfolio generation)
      simulated.parquet     (optional)
      fx.parquet
     margin_rate.parquet
     reference.json          (optional; enables self-check)
   ```

   The `sample/` folder in this repository is a minimal example (14 strategy runs, data as of 2025-12-31).

2. Start the app. On the sign-in screen, click **Open data folder** and select the folder.

3. The app loads the release, opens on **Setup**, and runs the self-check in the background.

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

The daily values are in parts named `equity/<first run>-<last run>.parquet`, each run's as `change`: its percentage change since its first day (a release holds no value in an amount of money; format 2). Signed in, the app fetches one only when a strategy in it is held. For the after-tax figures, `runs.parquet` gives each run's `turnover` (sold in a year over its average equity), `holding_days` (the median) and `time_in_market` (a share of days); without them those figures are left out.

`candidates/<currency>.parquet` holds the runs a portfolio may be built from, with their daily values, and `simulated.parquet` the years before a leveraged or inverse fund existed, rebuilt from its index. Both are optional: without the first, **Generate portfolio** says the data is too old.

The schema is validated by `release-schema.json` (JSON Schema 2020-12).

---

## Tests

Run `npm ci` and `npm run runtime` first. The schema tests use Python with `jsonschema`. Set `PYTHON` to your interpreter path if needed. The commands below use the Windows Python launcher. On other platforms use your environment’s Python executable.

```sh
py -m pip install pytest numpy scipy pyarrow jsonschema
# Python core under CPython
py -m pytest core/tests

# Python core under Pyodide (needs public/pyodide/)
node core/tests/run_pyodide.mjs

# App unit and policy tests (release.js, book.js, strings, …)
npm test

# Flat-file and folder-open integration (real Pyodide, no browser)
node --test tests/flatfile.test.mjs

# Build the Windows test executable to include native WebView2 tests.
# Without it, the native suite skips and the headless Edge tests still run.
npm run build:test-exe
npm run test:e2e

# Smoke test against the real cupel (network; starts one unapproved sign-in that expires)
npm run test:smoke
```

The end-to-end tests cover sign-in, local data, generation, proposal review, editable holdings, comparisons, file handling, and recovery. They also check first-use tips, dismissal, replay from Account, and English and French hover explanations.

---

## Architecture

```
src/
  App.jsx                  The screens and their state: Setup, Portfolio, Data, Account
  Workspace.jsx            Generating a portfolio, reviewing a proposal, Compare
  PortfolioHeader.jsx      The header: tabs, the portfolio menu, Open and Save
  HoldingsTable.jsx        The Portfolio screen's one table of holdings and its views
  Strategies.jsx           The strategy catalogue and its search
  Charts.jsx               The charts
  Sorted.jsx               A table that sorts by the heading pressed
  Working.jsx              The startup screen and the progress panel
  Flyover.jsx              The explanation shown when the pointer rests on something
  TeachingTip.jsx          The getting-started tips
  lib/
    api.js                 HTTP calls to cupel's API
    book.js                A portfolio: accounts, holdings, weights
    savefile.js            Opening and saving a portfolio's file
    core.js                Worker client (browser) — async postMessage
    corehost.js            Worker host (Node) — synchronous, used by tests
    foldersource.js        storeFromFolder + openFolderSource (no React)
    flatfile.js            releaseFromFolder: FileList → {manifest, parts}
    search.js              Finding strategies: filters, sorting, pages
    release.js             SHA-256 verification, update() download
    store.js               One interface, three backends: Tauri FS / IndexedDB / memory
    flags.js               Build-time feature flags (VITE_CUPEL_*)
    strings.js             All UI text (en / fr)
    tips.js                The flyovers' text (en / fr)
  worker/
    core.worker.js         Web Worker entry: Pyodide + cupel_core
core/
  cupel_core/              Python package: evaluate, optimize, pick (generate), convert, tax, self_check
  tests/                   pytest tests; Pyodide smoke test
sample/                    Minimal data release for testing
tests/
  e2e/                     Playwright E2E tests
  helpers.mjs              Shared test helpers
  flatfile.test.mjs        Folder-open parity tests (API path vs folder path)
  *.test.mjs               Unit tests
```

The Python core (`cupel_core`) runs unchanged under CPython (local tests) and under Pyodide (browser/desktop). It takes arrays and settings; it never queries a database or reads the filesystem directly.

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
| `VITE_CUPEL_OPTIMIZER` | `off` | Leaves out **Generate portfolio** and **Optimize weights** |
| `VITE_CUPEL_REFERRAL` | `on` | Reserved flag. No adviser screen is currently connected. |
| `VITE_CUPEL_BROWSER` | `off` | Disables auto-opening the sign-in URL (used by the test exe) |

---

## Supporting the project

Cupel is a small independent service. The financial data it runs on is expensive. If you use the free side and find it useful, pitching in helps cover the costs:

**[Support the data on Stripe ↗](https://donate.stripe.com/8x2cMYdp69LX8cr5Zh2Nq00)**

---

## Licence

This repository does not include a licence file. Contact the maintainers for commercial terms if you plan to manage other people’s money, use the software in a business or republish its output.
