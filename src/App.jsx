import TeachingTip from "./TeachingTip.jsx";
import { HoldingsTable } from "./HoldingsTable.jsx";
// Direct-access portfolio workspace. Calculations run in the local worker.
import { Compare, Fold, Optimizer, Proposal, Generation, preference, remember, snapshot } from "./Workspace.jsx";
import { WhatIf } from "./WhatIf.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { makeApi } from "./lib/api.js";
import { analysisKey, convertBook, fitCollateral, fitToPools, fromPool, newBook, poolKey, poolTotals, renameAccount, setHolding, systemCountry, toPool } from "./lib/book.js";
import { openInBrowser } from "./lib/browser.js";
import { startCore } from "./lib/core.js";
import { storeFromFolder } from "./lib/foldersource.js";
import { API, DONATION_URL, OPTIMIZER, SITE } from "./lib/flags.js";
import { candidatesOf, inHand, partsOf, readParts, update } from "./lib/release.js";
import { PortfolioHeader, useDocuments } from "./PortfolioHeader.jsx";
import { gradeRank } from "./lib/search.js";
import { inTauri, openStore } from "./lib/store.js";
import { LANGUAGES, formats, systemLanguage, translator } from "./lib/strings.js";
import { falls, Fan, Line, Shares } from "./Charts.jsx";
import { Btn, Flyover } from "./Flyover.jsx";
import { Sorted } from "./Sorted.jsx";
import { Strategies } from "./Strategies.jsx";
import { Splash, Working } from "./Working.jsx";

// Tauri's own fetch where there is one (held to cupel's API by the app's permissions); the browser's otherwise
async function apiFetch() {
  if (!inTauri()) return globalThis.fetch.bind(globalThis);
  return (await import("@tauri-apps/plugin-http")).fetch;
}

const TABS = ["book", "results", "compare"];
const NAV = { compare: "nav.compare", book: "nav.book", results: "nav.results" };
// the account types that may convert Canadian dollars to US ones (core/cupel_core/convert.py ORDER)
const MAY_CONVERT = ["RRSP", "LIF", "TFSA"];
const TAKE_EVERY_MS = 1500;                 // how often the app asks whether its sign-in was approved

export default function App() {
  const [lang, setLang] = useState(systemLanguage());
  const t = useMemo(() => translator(lang), [lang]);
  const f = useMemo(() => formats(lang), [lang]);

  const [definitions, setDefinitions] = useState(() => preference("definitions"));
  const [tab, setTab] = useState("book");
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);
  const [coreState, setCoreState] = useState({ status: "starting" });
  const [starting, setStarting] = useState({ step: "open" });    // what the splash says is being done: {step, done, total}
  const [settled, setSettled] = useState(false);         // the first fetch since the start or the sign-in has ended
  const [tips, setTips] = useState(null);
  const [loaded, setLoaded] = useState(false);           // what was kept from last time has been read
  const [profile, setProfile] = useState(null);          // {email, country, region}: who is signed in
  const [release, setRelease] = useState(null);          // {release_id, manifest}: the data in hand
  const [data, setData] = useState({ status: "idle" });  // the fetch: idle | fetching | current | offline | refused
  const [check, setCheck] = useState(null);              // the self-check: {none} | {results}
  const [catalogue, setCatalogue] = useState([]);
  const [futures, setFutures] = useState([]);            // the futures the data in hand names (none in data without them)
  const [whatIf, setWhatIf] = useState(null);            // {of: the book's text when worked out, value | error}
  const [book, setBookState] = useState(newBook(systemCountry()));
  const [pools, setPools] = useState(null);
  const [poolsError, setPoolsError] = useState(null);
  const [result, setResult] = useState(null);            // {of: the book's text when worked out, value}
  const [busy, setBusy] = useState(null);                // what a person started and is at work: {task, step, done, total, since}
  const job = useRef(0);                                 // counts the tasks: one that was stopped finds it is no longer the last
  // begin a task (src/Working.jsx's); returns what each of its steps is told to: {step(name, done, total), check(), end()}
  const begin = useCallback((task) => {
    const mine = ++job.current, on = () => mine === job.current;
    setSaid([]); setBusy({ task, since: Date.now() });
    return { on, step: (step, done = 0, total = 0) => { if (on()) setBusy((b) => b && { ...b, step, done, total }); },
             check: () => { if (!on()) throw new Error("stopped"); }, end: () => { if (on()) setBusy(null); } };
  }, []);
  const [notice, setNotice] = useState(null);
  const [said, setSaid] = useState([]);                  // the optimizer's progress lines
  const store = useRef(null), core = useRef(null), api = useRef(null), token = useRef(null), syncing = useRef(false);
  const folderInput = useRef(null);
  const opened = useRef(null), given = useRef(new Set());  // the release the core has, and which strategies' days

  const openRelease = useCallback(async (rel) => {
    const parts = await readParts(store.current, rel, false);
    const core_parts = new Map([...parts].filter(([k]) => k.endsWith(".parquet")));
    await core.current.openRelease(rel.manifest, core_parts);
    given.current = new Set();
    opened.current = rel.release_id;
    setCatalogue(await core.current.call("catalogue"));
    setFutures((await core.current.call("futures")).futures);
    setRelease(rel);
  }, []);

  // the days of these strategies given to the core: from this machine, or fetched the first time one is held
  const bring = useCallback(async (rel, runs, onProgress) => {
    const parts = await partsOf(store.current, token.current ? api.current : null, rel, runs, given.current, onProgress);
    if (!parts.size) return;
    await core.current.addParts(parts);
    for (const k of parts.keys()) given.current.add(k);
  }, []);

  // the reference portfolios published with the data, computed here: after each fetch, and when asked
  const selfCheck = useCallback(async (rel) => {
    const raw = await store.current.readBytes(`releases/${rel.release_id}/reference.json`);
    if (!raw) return setCheck({ none: true });
    const cases = JSON.parse(new TextDecoder().decode(raw));
    await bring(rel, cases.flatMap((c) => c.book.holdings.map((h) => h.run)));
    setCheck({ results: await core.current.call("self_check", { cases }) });
  }, [bring]);

  const signedOutHere = useCallback(async () => {
    token.current = null;
    await store.current.remove("install.json");
    await store.current.remove("profile.json");
    setProfile(null);
  }, []);

  // Load a release from a folder the user selects: same result as a successful sync(), but no
  // API or token needed.  storeFromFolder (src/lib/foldersource.js) does the fast part: parsing
  // files and writing them to the store.  The tab changes immediately after that.  openRelease
  // and catalogue run as background work on the core worker (slow on a cold Pyodide), then
  // self_check follows in its own background task.
  const openFromFolder = useCallback(async (e) => {
    const files = [...e.target.files];  // snapshot before clearing; FileList is live, value="" empties it
    e.target.value = "";
    if (!files.length) return;
    const work = begin("folder");
    try {
      const { rel, parquetParts, selfCheckCases } = await storeFromFolder(store.current, files);
      const offlineProfile = { email: t("data.offline.label"), country: null, region: null, offline: true };
      await store.current.writeText("profile.json", JSON.stringify(offlineProfile));
      setProfile(offlineProfile);
      setTab("book");
      // openRelease + catalogue run as background tasks — the UI is shown before Python starts
      core.current.openRelease(rel.manifest, parquetParts)
        .then(async () => {
          given.current = new Set();
          opened.current = rel.release_id;
          const catalogue = await core.current.call("catalogue");
          setCatalogue(catalogue);
          setFutures((await core.current.call("futures")).futures);
          setRelease(rel);
          setData({ status: "current", changed: true });
          work.end();
          if (selfCheckCases !== null) {
            await bring(rel, selfCheckCases.flatMap((c) => c.book.holdings.map((h) => h.run)));
            core.current.call("self_check", { cases: selfCheckCases }).then(
              (results) => setCheck({ results }),
              () => setCheck({ none: true })
            );
          } else {
            setCheck({ none: true });
          }
        })
        .catch((err) => { work.end(); setNotice(String(err.message)); });
    } catch (err) {
      work.end();
      setNotice(String(err.message));
    }
  }, [t, bring, begin]);

  // The data, fetched by the app itself: nobody presses anything. The newest release is asked for with the app's
  // token, each part checked, and the one in hand replaced only when all of it has verified (src/lib/release.js).
  // cupel unreachable: the app works from what it has. The token refused: the user signs in again.
  const sync = useCallback(async () => {
    if (syncing.current || !token.current) return;
    syncing.current = true;
    setData({ status: "fetching" });
    setStarting({ step: "newest" });
    try {
      const got = await update(store.current, api.current, (p) => {
        setData({ status: "fetching", progress: p });
        setStarting({ step: "newest", done: p.done, total: p.total });
      });
      if (got.changed || opened.current !== got.release_id) { setStarting({ step: "read" }); await openRelease(got); }
      setData({ status: "current", changed: got.changed });
      setStarting({ step: "check" });
      await selfCheck(got);
    } catch (e) {
      if (e.status === 401) { await signedOutHere(); setData({ status: "idle" }); }
      else setData(e.status === 0 ? { status: "offline" } : { status: "refused", why: String(e.message) });
    } finally { syncing.current = false; setSettled(true); }
  }, [openRelease, selfCheck, signedOutHere]);

  // --- start: the store, the calculator, what was kept from last time, then the data --------------------------
  useEffect(() => {
    let off = false;
    (async () => {
      const s = (store.current = await openStore());
      api.current = makeApi(API, await apiFetch(), () => token.current, SITE);
      const settings = JSON.parse((await s.readText("settings.json")) ?? "{}");
      if (settings.lang in LANGUAGES) setLang(settings.lang);
      const p = await s.readText("profile.json"), install = await s.readText("install.json");
      if (install) token.current = JSON.parse(install).install_token ?? null;
      if (p) { const prof = JSON.parse(p); if (token.current || prof.offline) setProfile(prof); }
      try {
        const documents = JSON.parse(await s.readText("books/documents.json") ?? "null");
        const files = documents?.active && Array.isArray(documents.recent) ? documents : {active:{},recent:[]};
        if (!files.unified) {
          const legacy = JSON.parse(await s.readText("books/scenarios.json") ?? "[]");
          for (const {id,name,book,...summary} of legacy) files.recent.push({id,book:{...book,name},summary});
          await s.writeText("books/documents.json",JSON.stringify({...files,unified:true}));
        }
        docs.setFiles(files);
        docs.setCached(JSON.parse(await s.readText("books/analysis.json") ?? "null"));
      } catch (e) { setNotice(String(e.message)); }
      const kept = await s.readText("books/current.json");
      if (kept) setBookState(JSON.parse(kept));
      // Existing workspaces can opt in from Account. Keep only tip flags on this device.
      setTips(preference("gettingStarted", {skip: !!(kept && JSON.parse(kept).accounts?.length)}));
      setLoaded(true);
      setStarting({ step: "calculator" });
      core.current = startCore((x) => (typeof x === "string" ? setSaid((was) => [...was, x]) : setBusy((b) => b?.step === "baseline" ? b : b && { ...b, ...x })));
      try {
        const v = await core.current.started();
        if (off) return;
        const rel = await inHand(s);
        if (rel) setStarting({ step: "kept" });
        if (rel) await openRelease(rel).catch(() => {});       // damaged on disk: the fetch below brings it again
        setCoreState({ status: "ready", ...v });
      } catch (e) {
        if (!off) setCoreState({ status: "failed", why: String(e?.message ?? e) });
      }
    })();
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // signed in and the calculator ready: fetch the data (at each start, and right after a sign-in)
  useEffect(() => {
    if (profile && coreState.status === "ready") sync();
  }, [profile, coreState.status, sync]);

  const signedIn = async (got) => {
    // the install token is the app's proof of who signed in: kept in the app's own folder, sent only to cupel's API
    await store.current.writeText("install.json", JSON.stringify({ install_token: got.install_token }));
    const p = { email: got.email, country: got.country, region: got.region };
    await store.current.writeText("profile.json", JSON.stringify(p));
    token.current = got.install_token;
    if (book.country !== p.country && !book.accounts.length) setBook(newBook(p.country));
    setStarting({ step: "newest" });
    setSettled(false);
    setProfile(p);
    setTab("book");
  };
  const signOut = async () => {
    await api.current.logout().catch(() => {});                // cupel unreachable: signed out here all the same
    await signedOutHere();
  };

  const chooseLang = async (l) => {
    setLang(l);
    await store.current?.writeText("settings.json", JSON.stringify({ lang: l }));
  };

  const setBook = useCallback((b) => {
    setBookState(b);
    store.current?.writeText("books/current.json", JSON.stringify(b));
  }, []);

  // --- the pools the accounts form: asked of the core whenever the accounts change ------------------------------
  const acctKey = JSON.stringify([book.country, book.accounts, book.buying_power, book.collateral, book.margin, book.convert_fee]);
  useEffect(() => {
    if (!release || coreState.status !== "ready" || !book.accounts.length) { setPools(null); setPoolsError(null); return; }
    const backs = fitCollateral(book);
    if (backs.gone.length) { setBook(backs.book); setNotice(t("book.collateralGone", { names: backs.gone.join(", ") })); return; }
    let off = false;
    core.current.call("pools", { book }).then((p) => {
      if (off) return;
      setPools(p); setPoolsError(null);
      const fit = fitToPools(book, p);
      if (fit.gone.length) { setBook(fit.book); setNotice(t("book.dropped", { n: fit.gone.length })); }
    }).catch((e) => { if (!off) { setPools(null); setPoolsError(String(e.message)); } });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acctKey, release, coreState.status]);

  const bookText = analysisKey(book);
  const latest = useRef(bookText);
  latest.current = bookText;
  // a strategy's variation carries its strategy's name, so it is named as one
  const names = useMemo(() => new Map(catalogue.map((r) => [r.run_id, r.is_anchor === false ? { ...r, name: t("cat.variation", { name: r.name, n: r.variation_id }) } : r])), [catalogue, t]);
  const ccy = book.country === "US" ? "USD" : "CAD";

  // what is said while the days are fetched, the first time a strategy is held
  const fetchDays = async (runs, work) => {
    await bring(release, runs, (p) => work.step("data", p.done, p.total));
    work.check();
  };
  const evaluate = async () => {
    const work = begin("evaluate");
    setNotice(null);
    try {
      await fetchDays(book.holdings.map((h) => h.run), work);
      const value = await core.current.call("evaluate", { book });
      work.check();
      setResult({ ...(result?.of === bookText ? result : {}), error: null, of: bookText, value });
    } catch (e) {
      if (e.message !== "stopped") setResult({ of: bookText, error: String(e.message) });
    } finally { work.end(); }
  };

  // a person's own chances of the futures, worked out on the portfolio as it stands (src/WhatIf.jsx)
  const workWhatIf = async (beliefs) => {
    const work = begin("whatif");
    try {
      await fetchDays(book.holdings.map((h) => h.run), work);
      const value = await core.current.call("what_if", { book, beliefs });
      work.check();
      setWhatIf({ of: bookText, value });
    } catch (e) {
      if (e.message !== "stopped") setWhatIf({ of: bookText, error: String(e.message) });
    } finally { work.end(); }
  };

  // Preview and undo both refer to an exact portfolio, including conversion settings.
  const [preview, setPreview] = useState(null);
  const [built, setBuilt] = useState(null);
  useEffect(() => { setPreview(null); setBuilt(null); setResult(null); }, [release]);
  const summary = useMemo(() => {
    if (result?.of !== bookText || !result.value?.curve || result.value.ruined) return null;
    return snapshot(result);
  },[result,bookText]);
  const [mode,setMode] = useState(null);
  const docs = useDocuments({store,book,release,summary,t,setNotice,replace:(next,where) => {
    setBook(next); setMode(null); setResult(null); setBuilt(null); setPreview(null); setNotice(null); setTab(where);
    window.scrollTo(0,0);
  }});
  const portfolios = docs.recent.map(x => ({...x,...x.summary,name:docs.label(x.book,x)}));
  const openCopy = x => {
    const item = docs.recent.find(y => y.id === x.id);
    return docs.switchTo(item.book,item,item.book.holdings.length ? "results" : "book");
  };
  const duplicate = x => docs.update([{id:crypto.randomUUID(),book:{...x.book,name:docs.unique(x.name)},summary:x.summary},...docs.recent]);
  const restore = () => {
    if (built?.of !== bookText) return;
    setBook({...built.before,name:book.name});
    setResult(built.previousResult);
    setBuilt(null);
    setPreview(null);
    setNotice(null);
  };
  const [unified,setUnified] = useState(() => preference("unifiedHoldings",true));
  const proposal = preview?.from === bookText ? preview : null;
  const accept = candidate => {
    if (candidate?.from !== bookText) return;
    setBuilt({ before:book, previousResult:result?.of === bookText ? result : null, of:candidate.result.of });
    setBook({...candidate.book,name:book.name,generation:book.generation ?? candidate.book.generation}); window.scrollTo(0,0); setResult(candidate.result); setPreview(null); setNotice(null);
  };
  const apply = () => {
    if (!busy && proposal) { accept(proposal); setMode(null); setTab("results"); }
  };
  const saveNew = async name => {
    if (!proposal || docs.taken(name)) return false;
    if (await docs.switchTo({...proposal.book,name},{summary:snapshot(proposal.result)},"results")) {
      setResult(proposal.result);
      return true;
    }
    return false;
  };
  const build = async (builder, all, limits, grade) => {
    const from = bookText, work = begin(all ? "build" : "optimize");
    setNotice(null); setPreview(null);
    try {
      let got;
      if (all) {
        const parts = await candidatesOf(store.current, token.current ? api.current : null, release, given.current, (p) => work.step("data", p.done, p.total));
        work.check();
        if (parts.size) {
          await core.current.addParts(parts);
          for (const k of parts.keys()) given.current.add(k);
        }
        got = await core.current.call("build", { book, builder, limits });
      } else {
        const runs = [...new Set(book.holdings.map(h => h.run))];
        await fetchDays(runs, work);
        got = await core.current.call("optimize", { book, builder, runs, starts:3, max_dd:limits.drawdown });
      }
      work.check();
      if (latest.current !== from) return setNotice(all ? t("auto.changed") : t("opt.changed"));
      if (!got.feasible) return setNotice(all ? t("auto.none") : t("opt.infeasible"));
      const next = { ...convertBook(book, got.convert), holdings:got.holdings, aim:builder };
      await bring(release, next.holdings.map(h => h.run), (p) => work.step("figures", p.done, p.total * 2));
      work.check();
      const value = await core.current.call("evaluate", { book: next });
      work.check();
      if (latest.current !== from) return setNotice(t("auto.changed"));
      if (value.ruined) return setNotice(t("res.ruined", {day:value.ruined_on}));
      const search = { all, aim:builder, grade, cap:limits.cap, drawdown:limits.drawdown };
      const candidate = {from,book:next,left_out:got.left_out,
        result:{of:analysisKey(next),considered:got.considered,search,value}};
      if (!book.holdings.length) {
        accept(candidate); setMode(null); setTab("results");
      } else {
        let current = summary;
        if (!current) {
          try {
            work.step("baseline");
            await bring(release,book.holdings.map(h => h.run),() => {});
            work.check();
            const prior = await core.current.call("evaluate",{book});
            if (!prior.ruined) {
              current = snapshot({value:prior});
              if (latest.current === from) setResult({of:from,value:prior});
            }
          } catch (e) { if (e.message === "stopped") throw e; }
        }
        work.check();
        if (latest.current === from) setPreview({...candidate,current});
      }
    } catch (e) {
      if (e.message !== "stopped") setNotice(String(e.message));
    } finally { work.end(); }
  };

  const stop = async () => { job.current++; setBusy(null); setNotice(t("stopped")); await core.current.stop().catch(() => {}); };
  // what the app does by itself is shown the same way, when nobody has started anything
  const fetching = data.status === "fetching", since = useRef(0);
  const own = fetching ? "sync" : null;
  const wasOwn = useRef(null);
  if (own !== wasOwn.current) { wasOwn.current = own; since.current = Date.now(); }
  const p = data.progress;
  const shownWork = busy ?? (own && { task: own, since: since.current, ...(own === "sync" && p ? { step: p.done < p.total ? "data" : "read", done: p.done < p.total ? p.done : 0, total: p.total } : {}) });

  // until the calculator runs and, for someone signed in, the first fetch has ended, the splash is all there is
  if (coreState.status === "starting" || (coreState.status === "ready" && profile && !profile.offline && !settled)) {
    return <div lang={lang}><Splash t={t} work={starting} skip={coreState.status === "ready" && release ? () => setSettled(true) : null} /><Flyover /></div>;
  }

  return (
    <div className="app" lang={lang}>
      <PortfolioHeader {...{t,book,setBook,docs,profile,lang,chooseLang,tab,setTab}} busy={!!busy} preview={!!proposal}>
          {profile && TABS.map((k) => (
            <button key={k} aria-current={tab === k ? "page" : undefined} className={tab === k ? "on" : ""} onClick={() => {setTab(k); window.scrollTo(0,0);}} data-testid={`tab-${k}`} data-tip={t(`tip.nav.${k}`)}>{t(NAV[k])}</button>
          ))}
      </PortfolioHeader>

      <p className="status" data-testid="core-status" data-status={coreState.status}>
        {coreState.status === "failed" && t("core.failed", { why: coreState.why })}
        {profile && <span data-testid="data-line" data-status={data.status}>
          {data.status === "fetching" && t("data.fetching")}
          {data.status !== "fetching" && release && t("data.asOf", { asOf: release.manifest.as_of })}
          {data.status === "offline" && <>{release ? " · " : ""}{t("data.offlineShort")}</>}
        </span>}
      </p>
      {notice && <p role="status" className="notice" data-testid="notice">{notice}</p>}

      <main>
        {loaded && !profile && <SignIn t={t} api={api} onSignedIn={signedIn}
                                       onOpenFolder={() => folderInput.current?.click()} coreReady={coreState.status === "ready"} />}
        {profile && tab === "account" && <Account t={t} profile={profile} signOut={signOut}
          replay={() => {
            remember("gettingStarted", {});
            setTips({});
            setTab("book");
            window.scrollTo(0,0);
          }} />}
        {profile && tab === "data" && <Data t={t} release={release} data={data} check={check} sync={sync}
                                            busy={!!busy} selfCheck={async () => { const work = begin("check"); try { await selfCheck(release); } catch (e) { if (e.message !== "stopped") setNotice(String(e.message)); } finally { work.end(); } }} offline={profile?.offline}
                                            onOpenFolder={() => folderInput.current?.click()} />}
        {profile && <Book unified={unified} setUnified={setUnified} figures={summary ? result.value : null} evaluate={evaluate} {...{t,f,core,book,setBook,pools,poolsError,catalogue,names,ccy,release,setNotice,build,said,tab,setTab,apply,restore}}
          building={busy?.task === "build"} viewCurrent={() => { setPreview(null); setTab("results"); window.scrollTo(0,0); if (result?.of !== bookText || !result.value) evaluate(); }}
          country={profile.country} busy={!!busy}
          built={built?.of === bookText ? built : null} {...{mode,setMode}} switchTo={docs.switchTo}
          renderResults={editor => <Results {...{unified,editor,t,f,names,evaluate,ccy,definitions,setDefinitions,setTab,pools,book,result}}
            stale={result && result.of !== bookText} busy={!!busy}
            whatIf={{ futures, setBook, run: workWhatIf, answer: whatIf, stale: whatIf?.of !== bookText, ready: !!pools && !busy }}/>}
        />}
        {OPTIMIZER && profile && proposal && <Proposal {...{t,f,book,names,proposal,apply,saveNew,docs,said,ccy}}
          cancel={() => setPreview(null)}/>}
        {profile && tab === "compare" && <Compare {...{t,f,names,duplicate}} busy={!!busy || docs.working}
          items={portfolios.filter(x => !profile.country || x.book.country === profile.country)}
          current={docs.comparison && {...docs.comparison,id:"current",name:docs.currentName,book}}
          rename={(x,name) => {
            if (!name || (name !== x.name && docs.taken(name))) return setNotice(t("work.full"));
            return docs.update(docs.recent.map(y => y.id === x.id ? {...y,book:{...y.book,name}} : y));
          }} open={openCopy} remove={x => docs.update(docs.recent.filter(y => y.id !== x.id))}/>}
      </main>
      {shownWork && <Working t={t} work={shownWork} stop={busy && !["check", "folder"].includes(busy.task) ? stop : null} />}
      {profile && release && tips && !tips.skip && !busy && !proposal && (
        <TeachingTip key={tab} t={t} tips={tips} setTips={setTips}
          stage={tab === "results" && summary ? "results" :
            tab !== "book" ? null : !tips.accounts ? "accounts" :
            OPTIMIZER && pools && !poolsError && book.accounts.some(a => a.balance > 0) ? "generate" : null} />
      )}
      <Flyover />
      <footer>{t("app.notAdvice")}</footer>
      <input ref={folderInput} type="file" webkitdirectory="" hidden onChange={openFromFolder} data-testid="folder-input" />
    </div>
  );
}

// --- Sign in (B2; Todd, 2026-10-05: "the user should have to login"). The app asks cupel for a sign-in, opens the
// page it is given in the person's own browser, and waits: they sign in to cupel there and approve, checking the
// code shown here against the one shown there. Nothing is typed into the app, and the app sends nothing of theirs. ---
function SignIn({ t, api, onSignedIn, onOpenFolder, coreReady }) {
  const [pending, setPending] = useState(null);          // {url, check}: a sign-in waiting to be approved
  const [error, setError] = useState(null);
  const run = useRef(0);
  useEffect(() => () => { run.current++; }, []);         // leaving the screen stops the asking

  const start = async () => {
    const mine = ++run.current;
    setError(null);
    try {
      const s = await api.current.login();
      if (mine !== run.current) return;
      setPending({ url: s.url, check: s.check });
      await openInBrowser(s.url);
      const until = Date.now() + (s.expires_in ?? 600) * 1000;
      while (mine === run.current) {
        await new Promise((r) => setTimeout(r, TAKE_EVERY_MS));
        if (mine !== run.current) return;
        if (Date.now() > until) throw Object.assign(new Error(t("signin.expired")), { said: true });
        let got = null;
        try {
          got = await api.current.take(s.secret);
        } catch (e) {
          if (e.status !== 0) throw e.status === 401 ? Object.assign(new Error(t("signin.expired")), { said: true }) : e;
        }                                                 // unreachable for a moment: asked again
        if (got) { if (mine === run.current) await onSignedIn(got); return; }
      }
    } catch (e) {
      if (mine !== run.current) return;
      setPending(null);
      setError(e.said ? e.message : e.status === 0 ? t("signin.offline") : t("signin.refused", { why: String(e.message) }));
    }
  };
  const cancel = () => { run.current++; setPending(null); };

  return (
    <section data-testid="signin">
      <h1>{t("app.tagline")}</h1>
      <h2 data-tip={t("tip.signin")}>{t("signin.title")}</h2>
      {!pending ? (
        <>
          <p className="mute">{t("signin.intro")}</p>
          <button data-tip={t("tip.signin.start")} onClick={start} data-testid="signin-start">{t("signin.start")}</button>
        </>
      ) : (
        <>
          <p>{t("signin.waiting")}</p>
          <p className="code" data-testid="signin-check">{pending.check}</p>
          <p className="mute">{t("signin.link")} <span data-testid="signin-url" style={{ userSelect: "all" }}>{pending.url}</span></p>
          <button data-tip={t("tip.signin.open")} onClick={() => openInBrowser(pending.url)} data-testid="signin-open">{t("signin.open")}</button>{" "}
          <button data-tip={t("tip.signin.cancel")} onClick={cancel} data-testid="signin-cancel">{t("signin.cancel")}</button>
        </>
      )}
      {error && <p className="bad" data-testid="signin-error">{error}</p>}
      <hr />
      <p className="mute">{t("signin.orFile")}</p>
      <Btn tip={t("tip.signin.folder")} onClick={onOpenFolder} disabled={!coreReady} data-testid="signin-folder">{t("signin.openFolder")}</Btn>
    </section>
  );
}

// --- Account: who is signed in, and signing out ------------------------------------------------------------------
function Account({ t, profile, signOut, replay }) {
  return (
    <section>
      <h2 data-tip={t("tip.account")}>{t("account.title")}</h2>
      <p data-testid="signed-in">{t("account.as", { email: profile.email, region: profile.region })}</p>
      <p className="mute">{t("account.kept")}</p>
      <button data-tip={t("tip.account.signout")} onClick={signOut} data-testid="signout">{t("account.signout")}</button>
      <p className="mute">{t("help.about")}</p>
      <button className="secondary" data-testid="replay-tips" data-tip={t("help.about")} onClick={replay}>{t("help.replay")}</button>
      <p className="mute" style={{ marginTop: "1.5em" }}>{t("account.support")}{" "}
        <a data-tip={t("tip.account.support")} href={DONATION_URL} target="_blank" rel="noopener noreferrer">{t("account.supportLink")}</a></p>
    </section>
  );
}

// --- Data: what the app fetched by itself, and the self-check (B3, B8). Nothing here has to be pressed. ----------
function Data({ t, release, data, check, busy, sync, selfCheck, offline, onOpenFolder }) {
  const failed = check?.results?.find((c) => !c.ok);
  const p = data.progress;
  return (
    <section>
      <h2 data-tip={t("tip.data")}>{t("data.title")}</h2>
      <p data-testid="data-state">{release ? t("data.inHand", { asOf: release.manifest.as_of, id: release.release_id, runs: release.manifest.runs })
                                           : t(data.status === "fetching" ? "data.first" : "data.none")}</p>
      {data.status === "fetching" && <p className="mute" data-testid="data-progress">
        {p ? t("data.progress", { ...p, from: t(`data.from.${p.from}`) }) : t("data.fetching")}</p>}
      {data.status === "current" && <p className="good" data-testid="data-ok">{t(data.changed ? "data.updated" : "data.upToDate")}</p>}
      {data.status === "offline" && <p className="bad" data-testid="data-bad">{t("data.offline")}</p>}
      {data.status === "refused" && <p className="bad" data-testid="data-bad">{t("data.refused", { why: data.why })}</p>}
      {offline
        ? <button data-tip={t("tip.data.folder")} onClick={onOpenFolder} data-testid="data-folder">{t("data.loadFolder")}</button>
        : <Btn tip={t("tip.data.again")} onClick={sync} disabled={data.status === "fetching"} data-testid="data-again">{t("data.again")}</Btn>
      }
      <h2 data-tip={t("tip.check")}>{t("check.title")}</h2>
      <p className="mute">{t("check.intro")}</p>
      <Btn tip={t("tip.check.run")} onClick={selfCheck} disabled={!release || busy} data-testid="check-run">{t("check.run")}</Btn>
      {check?.none && <p className="mute" data-testid="check-none">{t("check.none")}</p>}
      {check?.results && !failed && <p className="good" data-testid="check-pass">{t("check.pass", { n: check.results.length })}</p>}
      {failed && <p className="bad" data-testid="check-fail">{t("check.fail", {
        name: failed.name, figure: failed.differences[0].figure,
        computed: failed.differences[0].computed ?? failed.differences[0].said, expected: failed.differences[0].expected ?? "–" })}</p>}
    </section>
  );
}

// an account's name, taken when the person leaves the box: half a name typed may be another account's
function AccountName({ name, rename, ...rest }) {
  const [typed, setTyped] = useState(null);
  const done = () => { if (typed !== null && typed !== name) rename(typed); setTyped(null); };
  return <input value={typed ?? name} onChange={(e) => setTyped(e.target.value)} onBlur={done}
                onKeyDown={(e) => { if (e.key === "Enter") done(); }} {...rest} />;
}

// --- Portfolio: the accounts, what they may hold, the strategies, the weights (B4) -------------------------------
function Book({ unified,setUnified,figures,evaluate,t, f, core, book, setBook, pools, poolsError, catalogue, names, ccy, release, setNotice, country, build, busy, built, mode, setMode, switchTo, renderResults, said, tab, setTab, restore, building, viewCurrent }) {
  const [types, setTypes] = useState([]);
  const picker = useRef(null);
  const [emptyWeight,setEmptyWeight] = useState(null);
  const optimize = next => {
    setTab("results");
    setMode(next);
    requestAnimationFrame(() => document.getElementById("optimization")?.scrollIntoView());
  };
  useEffect(() => {
    if (release) core.current.call("account_types", { country: book.country }).then(setTypes).catch(() => setTypes([]));
  }, [book.country, release, core]);

  // what was to be converted was worked out for the account as it was: a change to its type or its money takes it away
  const firstType = types[0]?.type ?? "";
  const blank = { name: "", type:firstType, balance:0, usd:0, fx_fee:0 };
  const rows = book.accounts.length ? book.accounts : [blank];
  const acct = (i, patch) => {
    const accounts = rows.map((a,k) => {
      if (i !== k) return a;
      const next = {...a, convert:0, ...patch};
      if (!next.name || (patch.type && a.name === a.type+" "+(i+1))) {
        let n = i + 1;
        while (rows.some((other,j) => j !== i && other.name === next.type+" "+n)) n++;
        next.name = next.type+" "+n;
      }
      return next;
    });
    setBook({...book,accounts});
  };
  const convertible = pools?.may_convert ?? {};
  const converting = book.accounts.filter((a) => a.convert > 0);
  const addAcct = () => {
    let n = book.accounts.length+1;
    while (book.accounts.some(a => a.name === firstType+" "+n)) n++;
    setBook({...book, accounts:[...book.accounts, {...blank,name:firstType+" "+n}]});
  };
  const balance = book.accounts.reduce((sum,a) => sum+a.balance,0);
  const ready = !!pools && balance > 0 && !poolsError && !busy && book.accounts.every(a => a.balance >= 0);
  const dropAcct = (i) => {
    const gone = book.accounts[i].name;
    setBook({ ...book, accounts: book.accounts.filter((_, k) => k !== i), collateral: book.collateral.filter((c) => c !== gone) });
  };
  const collateral = (name, on) => setBook({ ...book, collateral: on ? [...new Set([...book.collateral, name])] : book.collateral.filter((c) => c !== name) });
  const totals = pools ? poolTotals(book, pools) : {};
  // the borrowing settings are shown only where an account type may borrow: none of the United States' may
  const mayBorrow = types.some((x) => x.may_lever), inCanada = book.country === "CA";
  const poolOf = (h) => pools?.pools.find((x) => poolKey(x) === poolKey(h));

  const exampleRuns = useMemo(() => catalogue.filter(r => r.sleeve === ccy && !r.shorts && r.is_anchor !== false).slice(0,3), [catalogue, ccy]);
  const example = () => {
    const type = inCanada ? "RRSP" : "IRA";
    const runs = exampleRuns;
    switchTo({...newBook(book.country), name:t("work.exampleName"), accounts:[{name:type, type, balance:100000, usd:0}],
      holdings:runs.map(r => ({run:r.run_id, lever:false, sleeve:ccy, weight:1/runs.length}))}, {}, "results");
  };
  const allocated = book.holdings.reduce((sum,h) => sum+h.weight,0);
  return (
    <>
      <section hidden={tab !== "book"} className="home">
        {OPTIMIZER && <>
          <h1>{t("quick.title")}</h1>
          <p className="mute">{t("quick.intro")}</p>
        </>}
        <div className="account-heading">
          <h2 data-tip={t("tip.accounts")}>{t("book.accounts")}</h2>
          <label data-tip={t("tip.book.country")}>{t("book.country")}
            <select value={book.country} onChange={(e) => switchTo({ ...newBook(e.target.value), name: book.name })} data-testid="book-country">
              {/* a registered user's portfolios are their own country's (B9); before registration either may be tried */}
              {(country ? [country] : ["CA", "US"]).map((c) => <option key={c} value={c}>{t(`country.${c}`)}</option>)}
            </select></label>
          <span>{t("quick.total")} <strong>{f.money(balance)} {ccy}</strong></span>
        </div>
        <div className="wide">
          <Sorted testid="accounts" rows={rows} cols={[
            { key: "name", label: t("quick.name"), tip: t("tip.acct.name"), of: (a) => a.name },
            { key: "type", label: t("acct.type"), tip: t("tip.acct.type"), of: (a) => (types.some((x) => x.type === a.type) ? t(`type.${a.type}`) : null) },
            { key: "balance", label: t("acct.balance", { ccy }), tip: t("tip.acct.balance"), of: (a) => a.balance },
            { key: "remove" }]}>
              {(a, i) => (
                <tr key={i}>
                  <td><AccountName disabled={!types.length} placeholder={a.type} name={a.name} rename={(n) => book.accounts.length ? setBook(renameAccount(book, i, n)) : acct(i,{name:n})} data-testid={`acct-name-${i}`} /></td>
                  <td><select data-teach={i === 0 ? "accounts" : undefined} disabled={!types.length} value={a.type} onChange={(e) => acct(i, { type: e.target.value })} data-testid={`acct-type-${i}`}>
                    {types.map((x) => <option key={x.type} value={x.type} title={x.note}>{t(`type.${x.type}`)}</option>)}</select></td>
                  <td><input type="number" min="0" disabled={!types.length} placeholder="0" value={a.balance || ""} onChange={(e) => acct(i, { balance: Number(e.target.value) })} data-testid={`acct-balance-${i}`} /></td>
                  <td>{book.accounts.length > 0 && <button data-tip={t("tip.acct.remove")} onClick={() => dropAcct(i)}>{t("acct.remove")}</button>}</td>
                </tr>
              )}
          </Sorted>
        </div>
        <div className="row account-actions">
          {book.accounts.length > 0 && <Btn className="secondary" title={t("acct.add")} tip={t("tip.acct.add")} onClick={addAcct} disabled={!types.length} data-testid="acct-add">
            + {t("quick.add")}
          </Btn>}
          {!book.accounts.length && <>
            <button className="secondary" data-testid="explore" data-tip={t("tip.nav.strategies")} onClick={() => picker.current.showModal()}>{t("work.explore")}</button>
            <button className="secondary" data-tip={t("work.exampleTip")} disabled={!exampleRuns.length} onClick={example} title={t("work.example")} data-testid="example">{t("quick.offer")}</button>
          </>}
        </div>
        {OPTIMIZER && <Generation {...{t,f,book,catalogue,setBook,ready,busy,building,viewCurrent,balance,build}}/>}
        {poolsError && balance > 0 && <p className="bad" role="alert">{poolsError}</p>}
        <Fold id="settings" title={<span data-tip={t("quick.guide")}>{inCanada ? t("quick.settings") : t("quick.usSettings")}</span>}>
        <p className="mute">{t(`book.accounts.intro.${book.country}`)}</p>
        {inCanada && <Fold id="fx" title={t("work.fx") + (converting.length ? " · "+f.money(converting.reduce((sum,a) => sum+a.convert,0))+" CAD" : "")}>
          <div className="row">
            <label data-tip={t("tip.book.convertFee")}>{t("book.convertFee")}<input type="number" min="0" max="10" step="0.1" value={Math.round((book.convert_fee ?? 0) * 10000) / 100} onChange={(e) => setBook({ ...book, convert_fee: Math.min(Math.max(0, Number(e.target.value)), 10) / 100 })} data-testid="book-convert-fee" /></label>
          </div>
          <div className="wide"><table><thead><tr>
            <th data-tip={t("tip.acct.name")}>{t("acct.name")}</th><th data-tip={t("tip.acct.usd")}>{t("acct.usd",{ccy})}</th>
            <th data-tip={t("tip.acct.may")}>{t("acct.may")}</th><th data-tip={t("tip.acct.convert")}>{t("acct.convert",{ccy})}</th>
          </tr></thead><tbody>{book.accounts.map((a,i) => <tr key={i}><td>{a.name}</td>
              <td><input type="number" min="0" value={a.usd ?? 0} onChange={(e) => acct(i, { usd: Number(e.target.value) })} data-testid={`acct-usd-${i}`} /></td>
              <td>{MAY_CONVERT.includes(a.type) && <input type="checkbox" checked={a.may_convert !== false} onChange={(e) => acct(i, { may_convert: e.target.checked })} data-testid={`acct-may-${i}`} />}</td>
              <td>{convertible[a.name] > 0 && <input type="number" min="0" max={convertible[a.name]} value={a.convert ?? 0}
                onChange={(e) => acct(i, { convert: Math.min(Math.max(0, Number(e.target.value)), convertible[a.name]) })} data-testid={`acct-convert-${i}`} />}</td>
          </tr>)}</tbody></table></div>
        </Fold>}
        {mayBorrow && <Fold id="margin" title={t("book.margin")+" · "+(book.margin === "on" ? t("margin.on") : t("margin.off"))}>
          <div className="row">
            <label data-tip={t("tip.book.buyingPower")}>{t("book.buyingPower", { ccy })}<input type="number" min="0" value={book.buying_power} onChange={(e) => setBook({ ...book, buying_power: Number(e.target.value) })} data-testid="book-buying-power" /></label>
            <label data-tip={t("tip.book.margin")}>{t("book.margin")}
          <select value={book.margin} onChange={(e) => setBook({ ...book, margin: e.target.value })} data-testid="book-margin">
            <option value="off">{t("margin.off")}</option><option value="on">{t("margin.on")}</option></select></label>
          </div>
          <table><thead><tr><th data-tip={t("tip.acct.name")}>{t("acct.name")}</th><th data-tip={t("tip.acct.collateral")}>{t("acct.collateral")}</th></tr></thead>
            <tbody>{book.accounts.map((a,i) => <tr key={i}><td>{a.name}</td>
              <td><input type="checkbox" checked={book.collateral.includes(a.name)} onChange={(e) => collateral(a.name, e.target.checked)} data-testid={`acct-collateral-${i}`} /></td>
            </tr>)}</tbody></table>
        </Fold>}
        <Fold id="tax" title={t("tax.title")+" · "+(Object.keys(book.tax ?? {}).length ? t("work.custom") : t("work.taxes"))}><Taxes t={t} core={core} book={book} setBook={setBook}/></Fold>
        <Fold id="withdraw" title={t("work.withdraw")+" · "+t("work.years",{n:book.years})}><div className="row settings">
          <label data-tip={t("tip.book.years")}>{t("book.years")}<input type="number" min="1" max="60" value={book.years} onChange={(e) => setBook({ ...book, years: Number(e.target.value) })} /></label>
          <label data-tip={t("tip.book.ruin")}>{t("book.ruin")}<input type="number" min="0" max="50" step="0.5" value={book.ruin * 100} onChange={(e) => setBook({ ...book, ruin: Number(e.target.value) / 100 })} /></label>
          <label data-tip={t("tip.book.inflation")}>{t("book.inflation")}<input type="number" min="0" max="20" step="0.5" value={book.inflation * 100} onChange={(e) => setBook({ ...book, inflation: Number(e.target.value) / 100 })} /></label>
        </div></Fold>
        <Fold id="rebalance" title={t("book.rebalance")+" · "+(["M","Q","Y","none"].includes(book.rebalance) ? t(`rebalance.${book.rebalance}`) : "—")}><div className="row">
          <label data-tip={t("tip.book.rebalance")}>{t("book.rebalance")}
            <select value={book.rebalance} onChange={(e) => setBook({ ...book, rebalance: e.target.value })}>
              {["M", "Q", "Y", "none"].map((r) => <option key={r} value={r}>{t(`rebalance.${r}`)}</option>)}</select></label>
        </div></Fold>
        </Fold>
      </section>
      {poolsError && tab === "results" && <p className="bad" data-testid="pools-error">{poolsError}</p>}
      <dialog ref={picker} className="strategy-dialog" aria-label={t("nav.strategies")}>
        <div className="row dialog-actions">
          <strong>{t("edit.selected",{n:new Set(book.holdings.map(h => h.run)).size})}</strong>
          <span>{t("edit.overlay")}</span>
          <button data-testid="close-strategies" data-tip={t("edit.return")} onClick={() => picker.current.close()}>{t("file.done")}</button>
        </div>
        {converting.length > 0 && <p className="label">{t("work.shift")}</p>}
        {!pools && <p>{t("work.need")} <button data-tip={t("tip.nav.book")} onClick={() => { picker.current.close(); setTab("book"); }}>{t("nav.book")}</button></p>}
        {release && <Strategies {...{t,f,core,book,setBook,catalogue,release,setNotice}} pools={pools ?? {pools:[]}}/>}
      </dialog>
      <div hidden={tab !== "results"}>{renderResults(pools && <div id="portfolio-holdings" className="holdings-editor">
          <div className="row">
            <h3 data-tip={t("tip.holdings")}>{t("book.holdings")}</h3>
            <button data-tip={t("tip.nav.strategies")} data-testid="add-strategy" onClick={() => picker.current.showModal()}>{t("edit.add")}</button>
            {OPTIMIZER && <>
              <button className="secondary" data-tip={t("tip.auto")} disabled={!book.holdings.length || busy} data-testid="optimize-held" onClick={() => optimize("held")}>{t("edit.optimize")}</button>
            </>}
            <label className="holdings-layout" data-tip={t("table.layoutTip")}>{t("table.layout")}
              <select data-testid="holdings-layout" value={unified ? "unified" : "classic"} onChange={e => {
                const value = e.target.value === "unified"; setUnified(value); remember("unifiedHoldings",value);
              }}>
                <option value="unified">{t("table.unified")}</option><option value="classic">{t("table.classic")}</option>
              </select>
            </label>
          </div>
          <div className="summary" data-tip={t("tip.book")}>{t("work.summary",{accounts:book.accounts.length,runs:new Set(book.holdings.map(h => h.run)).size,share:f.pct(allocated,1)})}</div>
          <Fold id="groups" title={t("book.pools")}>

          <p className="mute" data-tip={t("tip.pools")} data-testid="capital">{t("pool.capital", { amount: f.money(pools.capital), ccy })}</p>
          <ul data-testid="pools">
            {pools.pools.map((p) => <li key={poolKey(p)} data-tip={t("tip.pool.row")}>{t("pool.row", { label: p.label, amount: f.money(p.amount), ccy, share: f.pct(p.share, 1) })}</li>)}
          </ul>

          </Fold>
          {converting.length > 0 && <p className="notice" data-testid="convert-todo">{t("book.convertTodo", { list: converting.map((a) => t("book.convertOne", { amount: f.money(a.convert), ccy, name: a.name })).join(", ") })}</p>}
          {OPTIMIZER && mode && <div id="optimization"><button className="text-action" data-tip={t("edit.return")} onClick={() => setMode(null)}>{t("edit.return")}</button><Optimizer {...{t,book,busy}} run={build}/></div>}
          {built && <div className="row">
            <button data-tip={t("tip.auto.undo")} onClick={restore} disabled={busy} data-testid="auto-undo">{t("auto.undo")}</button>
          </div>}
          {!unified && !!book.holdings.length && <p className="mute">{t("edit.group")}</p>}
          {!book.holdings.length ? <p className="mute">{t("book.holdings.none")}</p> : unified ? (
            <HoldingsTable {...{t,f,book,setBook,names,pools,figures,ccy,busy,evaluate}}/>
          ) : (
            <Sorted testid="holdings" rows={book.holdings} cols={[
              { key: "name", label: t("hold.strategy"), tip: t("tip.hold.strategy"), of: (h) => String(names.get(h.run)?.name ?? h.run) },
              { key: "pool", label: t("hold.pool"), tip: t("tip.hold.pool"), of: (h) => poolOf(h)?.label },
              { key:"whole", n:true, tip:t("tip.strat.weight"), label:t("work.total"), of:h => h.weight },
              { key:"amount", n:true, tip:t("tip.strat.amount"), label:t("work.amount",{ccy}), of:h => h.weight*pools.capital },
              { key: "weight", label: t("hold.weight"), tip: t("tip.hold.weight"), of: (h) => toPool(h, pools) }, { key: "remove" }]}>
                {(h) => (
                    <tr key={`${h.run}-${poolKey(h)}`}>
                      <td>{names.get(h.run)?.name ?? h.run}</td><td>{poolOf(h)?.label}</td>
                      <td className="n">{f.pct(h.weight)}</td><td className="n">{f.money(h.weight*pools.capital)}</td>
                      <td><input type="number" min="0" step="1" onBlur={() => setEmptyWeight(null)} value={emptyWeight === h ? "" : Math.round(toPool(h, pools) * 10000) / 100}
                                 onChange={e => {
                                   if (!e.target.value) return setEmptyWeight(h);
                                   setEmptyWeight(null);
                                   setBook(setHolding(book,h.run,h.sleeve,h.lever,fromPool(Number(e.target.value)/100,h.sleeve,h.lever,pools)));
                                 }}
                                 data-testid={`weight-${h.run}-${h.sleeve}-${h.lever ? 1 : 0}`} /></td>
                      <td><button data-tip={t("tip.hold.remove")} onClick={() => setBook(setHolding(book, h.run, h.sleeve, h.lever, 0))}>{t("hold.remove")}</button></td>
                    </tr>
                )}
            </Sorted>
          )}
          <ul className="mute" data-testid="pool-totals" data-tip={t("tip.hold.totals")}>
            {pools.pools.map((p) => {
              const x = totals[poolKey(p)] ?? 0;
              return <li key={poolKey(p)} className={x > 1 + 1e-9 && !p.lever ? "bad" : ""}>{t("hold.total", { label: p.label, pct: f.pct(x, 1) })}
                {x < 1 - 1e-9 ? ` (${t("hold.cash")})` : x > 1 + 1e-9 && !p.lever ? ` (${t("hold.over")})` : ""}</li>;
            })}
          </ul>
      </div>)}</div>
    </>
  );
}

// --- The tax rates the results are worked out with: the core's for the country, until the person changes one --------
function Taxes({ t, core, book, setBook }) {
  const [rates, setRates] = useState(null);
  useEffect(() => {
    let off = false;
    core.current?.call("tax_defaults", { country: book.country }).then((r) => { if (!off) setRates(r); }, () => {});
    return () => { off = true; };
  }, [core, book.country]);
  if (!rates) return null;
  const set = (k, v) => setBook({ ...book, tax: { ...book.tax, [k]: Number(v) / 100 } });
  return (
    <>
      <h3 data-tip={t("tip.tax")}>{t("tax.title")}</h3>
      <p className="mute">{t(`tax.intro.${book.country}`)}</p>
      <div className="row settings" data-testid="taxes">
        {Object.entries(rates).map(([k, v]) => (
          <label key={k} data-tip={t(`tip.tax.${k}`)}>{t(`tax.${k}`)}<input type="number" min={k === "dividends" ? -50 : 0} max="99" step="0.1"
            value={Math.round((book.tax?.[k] ?? v) * 10000) / 100} onChange={(e) => set(k, e.target.value)} data-testid={`tax-${k}`} /></label>
        ))}
        {Object.keys(book.tax ?? {}).length > 0 && <button data-tip={t("tip.tax.reset")} onClick={() => setBook({ ...book, tax: {} })} data-testid="tax-reset">{t("tax.reset")}</button>}
      </div>
    </>
  );
}

// --- What is left after tax, roughly (core/cupel_core/tax.py) -------------------------------------------------------
function AfterTax({ unified,t, f, r, ccy }) {
  const a = r.after_tax;
  if (!a) return null;
  const paid = a.paid && Object.entries(a.paid).filter(([, v]) => Math.abs(v) >= 0.5);
  return (
    <div data-testid="after-tax">
      <h3 data-tip={t("tip.tax.after")}>{t("tax.after")}</h3>
      {a.missing && <p className="notice" data-testid="tax-missing">{t("tax.missing", { list: a.missing.join(", ") })}</p>}
      {a.ruined && <p className="bad">{t("tax.ruined")}</p>}
      {a.paid && (
        <>
          <div className="tiles">
            {a.withdrawal != null && <Tile tip={t("tip.tax.withdrawal")} label={t("tax.withdrawal")} value={f.pct(a.withdrawal)} testid="tax-fig-withdrawal" raw={a.withdrawal}
              sub={t("tax.withdrawal.sub", { amount: f.money(a.withdrawal_amount), ccy })} />}
            <Tile tip={t("tip.tax.cagr")} label={t("tax.cagr")} value={f.pct(a.cagr)} testid="tax-fig-cagr" raw={a.cagr} sub={t("tax.cagr.sub", { drag: f.pct(a.drag) })} />
            <Tile tip={t("tip.tax.final")} label={t("tax.final")} value={`${f.money(a.final)} ${ccy}`} sub={t("tax.final.sub", { amount: f.money(a.final_cashed), ccy })} />
          </div>
          {paid.length ? <ul className="mute" data-testid="tax-paid">{paid.map(([k, v]) => <li key={k}>{t(`tax.paid.${k}`, { amount: f.money(Math.abs(v)), ccy, years: f.num(a.years, 0) })}</li>)}</ul>
                       : <p className="mute">{t("tax.paid.none")}</p>}
          {!unified && <Sorted testid="tax-holdings" rows={a.holdings} cols={[
            { key: "name", label: t("hold.strategy"), tip: t("tip.hold.strategy"), of: (h) => h.name },
            { key: "sold", n: true, label: t("tax.sold"), tip: t("tip.tax.sold"), of: (h) => h.turnover },
            { key: "held", n: true, label: t("tax.held"), tip: t("tip.tax.held"), of: (h) => h.holding_days ?? Infinity }]}>
            {(h, i) => (
              <tr key={i}><td>{h.name}</td><td className="n">{f.pct(h.turnover, 0)}</td>
                <td className="n">{h.holding_days == null ? t("tax.held.never") : t("tax.held.days", { days: f.num(h.holding_days, 0) })}</td></tr>)}
          </Sorted>}
          <p className="mute">{t("tax.note")}</p>
        </>
      )}
    </div>
  );
}

// --- Results: the book as entered, worked out (B4) ---------------------------------------------------------------
function Results({ unified,editor, setTab, definitions, setDefinitions, t, f, book, pools, names, result, stale, evaluate, busy, ccy, whatIf }) {
  const considered = !stale && result?.considered;            // what the app chose this portfolio from, when it did
  const can = pools && book.holdings.length > 0;
  const r = !stale && result?.value, forIncome = result && JSON.parse(result.of).aim === "withdrawal";
  return (
    <section data-testid={r ? "result" : undefined}>
      <div className="account-heading">
        <h2 data-tip={t("tip.res")}>{t("quick.results")}</h2>
        {r && !r.ruined && <button className="secondary" data-tip={t("tip.holdings")} data-teach="results" data-testid="jump-holdings"
          onClick={() => document.getElementById("portfolio-holdings")?.scrollIntoView()}>{t("edit.jump")} ↓</button>}
        {r && !r.ruined && <strong>{t("quick.mix",{n:r.strategies.length,amount:f.money(r.invested),ccy})}</strong>}
      </div>
      {can && !r && <Btn className="" tip={t("tip.res.evaluate")} onClick={() => {evaluate(); window.scrollTo(0,0);}} disabled={busy} data-testid="evaluate">{stale ? t("edit.recalculate") : t("res.evaluate")}</Btn>}
      <label className="definitions" data-tip={t("work.definitionTip")}><input type="checkbox" checked={definitions} onChange={e => { remember("definitions",e.target.checked); setDefinitions(e.target.checked); }}/>{t("work.defs")}</label>
      {busy && !r && <p role="status">{t("quick.inProgress")}</p>}
      {!can && !r && <p className="mute">{pools ? t("edit.nocash") : t("edit.empty")}{" "}
        <button data-tip={t("tip.nav.book")} onClick={() => setTab("book")}>{OPTIMIZER ? t("quick.back") : t("nav.book")}</button>
      </p>}
      {!stale && result?.error && <p className="bad" data-testid="result-error">{result.error}</p>}
      {stale && <p className="notice">{t("edit.changed")}</p>}
      {r && (
        <div className={definitions ? "defined" : ""}>
          <p className="label">{t("quick.assumptions")}</p>
          {considered?.overfitting != null && <p className="label" data-tip={t("tip.res.passed")}>{t("quick.overfit",{pct:f.pct(considered.overfitting,0)})}</p>}
          {r.ruined ? <p className="bad" data-testid="ruined">{t("res.ruined", { day: r.ruined_on })}</p> : (
            <>
              <div className="tiles" aria-label={t("quick.estimate")}>
                {/* a portfolio made to pay the most leads with what it pays a year, in money */}
                {r.withdrawal != null && forIncome && <Tile main tip={t("tip.res.annual")} label={t("res.annual")} value={`${f.money(r.withdrawal_amount)} ${ccy}`} testid="fig-withdrawal" raw={r.withdrawal}
                  sub={<>{t("res.annual.sub", { pct: f.pct(r.withdrawal), inflation: f.pct(r.monte_carlo.inflation, 1), years: r.monte_carlo.years, ruin: f.pct(r.monte_carlo.ruin, 0) })}
                    {r.after_tax?.withdrawal_amount != null && <div data-testid="fig-annual-tax">{t("res.annual.tax", { amount: f.money(r.after_tax.withdrawal_amount), ccy })}</div>}</>} />}
                {r.withdrawal != null && !forIncome && <Tile tip={t("tip.res.withdrawal")} label={t("res.withdrawal")} value={f.pct(r.withdrawal)} testid="fig-withdrawal" raw={r.withdrawal}
                  sub={t("res.withdrawal.sub", { amount: f.money(r.withdrawal_amount), ccy, inflation: f.pct(r.monte_carlo.inflation, 1), years: r.monte_carlo.years, ruin: f.pct(r.monte_carlo.ruin, 0) })} />}
                <Tile tip={t("tip.res.cagr")} label={t("res.cagr")} value={f.pct(r.cagr)} testid="fig-cagr" raw={r.cagr}
                  sub={t("res.cagr.sub", { from: r.figures.first, to: r.figures.last, years: f.num(r.figures.years, 1) })} />
                <Tile tip={t("tip.res.drawdown")} label={t("res.drawdown")} value={f.pct(r.max_drawdown)} testid="fig-drawdown" raw={r.max_drawdown}
                  sub={`${t("res.drawdown.sub", { from: r.figures.max_dd_peak, to: r.figures.max_dd_trough })}, ${r.figures.max_dd_recovered ? t("res.recovered", { day: r.figures.max_dd_recovered }) : t("res.notRecovered")}`} />
                <Tile tip={t("tip.res.underWater")} label={t("res.underWater")} value={t("res.days", { days: f.num(r.figures.under_days, 0) })} testid="fig-under" raw={r.figures.under_days}
                  sub={`${t("res.drawdown.sub", { from: r.figures.under_from, to: r.figures.under_to })}${r.figures.still_under ? `, ${t("res.stillUnder")}` : ""}`} />
              </div>
              <p className="mute" data-testid="invested">{t("res.invested", { amount: f.money(r.invested), total: f.money(r.curve.equity[0]), ccy })}
                {r.borrowed > 0.5 ? ` ${t("res.borrowed", { amount: f.money(r.borrowed), ccy })}` : ""}</p>
              <h3 data-tip={t("tip.res.curve")}>{t("res.curve", { ccy })}</h3>
              <Line days={r.curve.days} values={r.curve.equity} format={f.money} log />
              <Fold id="performance" title={t("work.details")}>
                <div className="tiles">
                {r.withdrawal != null && <Tile tip={t("tip.res.withdrawalFlat")} label={t("res.withdrawalFlat")} value={f.pct(r.withdrawal_flat)} />}
                <Tile tip={t("tip.res.sortino")} label={t("res.sortino")} value={f.num(r.sortino, 3)} sub={t("res.sortino.sub")} testid="fig-sortino" raw={r.sortino} />
                <Tile tip={t("tip.res.total")} label={t("res.total")} value={f.pct(r.figures.total_return)} testid="fig-total" raw={r.figures.total_return}
                  sub={t("res.total.sub", { from: f.money(r.curve.equity[0]), to: f.money(r.final), ccy })} />
                <Tile tip={t("tip.res.sharpe")} label={t("res.sharpe")} value={f.num(r.figures.sharpe, 3)} sub={t("res.sharpe.sub")} testid="fig-sharpe" raw={r.figures.sharpe} />
                <Tile tip={t("tip.res.volatility")} label={t("res.volatility")} value={f.pct(r.figures.volatility)} sub={t("res.volatility.sub")} testid="fig-volatility" raw={r.figures.volatility} />
                <Tile tip={t("tip.res.calmar")} label={t("res.calmar")} value={f.num(r.figures.calmar, 3)} sub={t("res.calmar.sub")} testid="fig-calmar" raw={r.figures.calmar} />
                <Tile tip={t("tip.res.best")} label={t("res.best")} value={f.pct(r.figures.best_year_return)} sub={r.figures.best_year} testid="fig-best" raw={r.figures.best_year_return} />
                <Tile tip={t("tip.res.worst")} label={t("res.worst")} value={f.pct(r.figures.worst_year_return)} sub={r.figures.worst_year} testid="fig-worst" raw={r.figures.worst_year_return} />
                <Tile tip={t("tip.res.months")} label={t("res.months")} value={f.pct(r.figures.positive_months)} sub={t("res.months.sub", { n: r.figures.months })} testid="fig-months" raw={r.figures.positive_months} />
                <Tile tip={t("tip.res.final")} label={t("res.final")} value={`${f.money(r.final)} ${ccy}`} />
              </div>
              <h3 data-tip={t("tip.res.falls")}>{t("res.falls")}</h3>
              <Line days={r.curve.days} values={falls(r.curve.equity)} format={(v) => f.pct(v, 1)} testid="falls" />
              <Tradable t={t} f={f} r={r} />
              </Fold>
            </>
          )}
        </div>
      )}
      {editor}
      {r && !r.ruined && (
        <div className={definitions ? "defined" : ""}>
              <h3 data-tip={t("tip.res.breaks")}>{t("res.breaks")}</h3>
              {r.breaks.length ? <ul className="bad" data-testid="breaks">{r.breaks.map((b, i) => <li key={i}>{b.what}</li>)}</ul>
                               : <p className="good" data-testid="no-breaks">{t("res.breaks.none")}</p>}
              {Object.entries(r.cash).map(([label, share]) => <p key={label} className="mute" data-testid="cash">{t("res.cash", { label, pct: f.pct(share, 1) })}</p>)}
              <Fold id="research" title={t("work.research")}>
          <p className="mute">{t("res.asOf", { asOf: r.as_of, first: r.first_day, last: r.last_day, days: r.days })}</p>
          {r.joins?.some((j) => !j.simulated_from) && <p className="mute" data-testid="joins">{t("res.joins", { list: r.joins.filter((j) => !j.simulated_from).map((j) => `${j.name} ${j.tradable_from}`).join(", ") })}</p>}
          {r.joins?.some((j) => j.simulated_from) && <p className="mute" data-testid="simulated">{t("res.simulated", { list: r.joins.filter((j) => j.simulated_from).map((j) => `${j.name} ${j.simulated_from} – ${j.tradable_from}`).join(", ") })}</p>}
          <p className="label">{t("res.label.hindsight")}</p>
          <p className="label">{t("res.label.scaling")}</p>
              {considered && (
                <>
                  <h3 data-tip={t("tip.res.passed")}>{t("res.passed")}</h3>
                  <p data-testid="passed">{t("res.passed.text", { n: considered.candidates, held: r.strategies.length })}{" "}
                    {considered.overfitting != null && t("res.passed.overfitting", { pct: f.pct(considered.overfitting, 0) })}</p>
                </>
              )}
          {considered && <p className="label">{t("work.risk")}</p>}
              </Fold>
              <Fold id="afterTax" title={t("tax.after")}>
              <AfterTax unified={unified} t={t} f={f} r={r} ccy={ccy} />
              </Fold>
              {r.monte_carlo && <Fold id="simulation" title={<span data-tip={t("tip.res.fan")}>{t("res.fan",{ccy})}</span>}>
                  <FutureTiles t={t} f={f} mc={r.monte_carlo} ccy={ccy} />
                  <Fan fan={r.monte_carlo.fan} format={f.money} />
                  <p className="mute">{t("res.fan.note", { paths: f.money(r.monte_carlo.paths) })}</p>
              </Fold>}
              {whatIf.futures.length > 0 && <Fold id="whatif" title={t("whatif.title")}>
                  <WhatIf t={t} f={f} book={book} ccy={ccy} {...whatIf} />
              </Fold>}
              {r.correlations?.length > 1 && <Fold id="correlations" title={t("work.corr")}>
                <p className="mute">{t("work.corrNote")}</p>
                <div className="wide"><table data-tip={t("work.corrNote")}>
                  <thead><tr><th>{t("hold.strategy")}</th>{r.strategies.map((x,i) => <th key={x.run} className="n" data-tip={x.name}>{i+1}</th>)}</tr></thead>
                  <tbody>{r.correlations.map((row,i) => <tr key={i}>
                    <td>{i+1} · {r.strategies[i].name} ({r.strategies[i].sleeve})</td>
                    {row.map((v,j) => <td key={j} className="n" data-tip={r.strategies[j].name}
                      style={{backgroundColor:v == null ? undefined : "rgba(" + (v < 0 ? "195,105,34," : "36,136,127,") + Math.abs(v)*0.25 + ")"}}>{f.num(v)}</td>)}
                  </tr>)}</tbody>
                </table></div>
              </Fold>}
              {!unified && <Fold id="strategies" title={t("strat.title")}>
              <StrategyFigures t={t} f={f} rows={r.strategies} ccy={ccy} />
              {r.holdings && <Contribution t={t} f={f} rows={r.strategies} ccy={ccy} total={r.curve.equity[0]} />}
              {r.holdings && (
                <>
                  <h3 data-tip={t("tip.res.holdings")}>{t("res.holdings")}</h3>
                  <Sorted testid="result-holdings" rows={r.holdings} cols={[
                    { key: "name", label: t("hold.strategy"), tip: t("tip.hold.strategy"), of: (h) => h.name },
                    { key: "pool", label: t("hold.pool"), tip: t("tip.hold.pool"), of: (h) => pools?.pools.find((p) => poolKey(p) === poolKey(h))?.label ?? h.sleeve },
                    { key: "adds", n: true, label: t("res.adds"), tip: t("tip.res.adds"), of: (h) => h.adds },
                    { key: "plus5", n: true, label: t("res.plus5"), tip: t("tip.res.plus5"), of: (h) => h.plus_5 },
                    { key: "minus5", n: true, label: t("res.minus5"), tip: t("tip.res.minus5"), of: (h) => h.minus_5 }]}>
                      {(h, i) => (
                        <tr key={i}><td>{h.name}</td><td>{pools?.pools.find((p) => poolKey(p) === poolKey(h))?.label ?? h.sleeve}</td>
                          <td className="n">{f.pct(h.adds, 3)}</td><td className="n">{f.pct(h.plus_5, 3)}</td><td className="n">{f.pct(h.minus_5, 3)}</td></tr>
                      )}
                  </Sorted>
                </>
              )}
              </Fold>}
        </div>
      )}
    </section>
  );
}

// how much of the mix could really be traded over the years the figures cover, as the website's portfolio page says it
function Tradable({ t, f, r }) {
  const x = r.tradable;
  if (!x) return null;
  const p = (v) => f.pct(v, 1), words = { traded: t("trad.traded"), simulated: t("trad.simulated"), filled: t("trad.filled") };
  return (
    <div data-testid="tradable">
      <h3 data-tip={t("tip.trad")}>{t("trad.title")}</h3>
      {!x.late.length ? <p>{t("trad.all", { day: r.first_day })}</p> : (
        <>
          <p>{t("trad.text", { day: r.first_day, first: p(x.steps[0].traded), average: p(x.average.traded) })}
            {x.average.simulated > 0.0005 ? ` ${t("trad.text.simulated", { pct: p(x.average.simulated) })}` : ""}
            {x.average.filled > 0.0005 ? ` ${t("trad.text.filled", { pct: p(x.average.filled) })}` : ""}</p>
          <Shares t={x} last={r.last_day} words={words} format={p} />
          <div className="wide"><Sorted testid="tradable-late" rows={x.late} cols={[
            { key: "name", label: t("hold.strategy"), tip: t("tip.hold.strategy"), of: (l) => l.name },
            { key: "market", label: t("strat.market"), tip: t("tip.strat.market"), of: (l) => l.sleeve },
            { key: "weight", n: true, label: t("strat.weight"), tip: t("tip.strat.weight"), of: (l) => l.share },
            { key: "simFrom", label: t("trad.simFrom"), tip: t("tip.trad.simFrom"), of: (l) => l.simulated_from },
            { key: "from", label: t("trad.from"), tip: t("tip.trad.from"), of: (l) => l.tradable_from }]}>
            {(l) => <tr key={l.run}><td>{l.name}</td><td>{l.sleeve}</td><td className="n">{p(l.share)}</td><td>{l.simulated_from ?? t("trad.notSim")}</td><td>{l.tradable_from}</td></tr>}
          </Sorted></div>
        </>
      )}
    </div>
  );
}

// the Monte Carlo's figures beside its chart
function FutureTiles({ t, f, mc, ccy }) {
  const end = mc.fan.at(-1);
  return (
    <div className="tiles">
      <Tile tip={t("tip.mc.median")} label={t("mc.median", { year: end.year })} value={`${f.money(end.q[2])} ${ccy}`} testid="fig-mc-median" raw={end.q[2]} />
      <Tile tip={t("tip.mc.p5")} label={t("mc.p5", { year: end.year })} value={`${f.money(end.q[0])} ${ccy}`} testid="fig-mc-p5" raw={end.q[0]} />
      <Tile tip={t("tip.mc.ruinNone")} label={t("mc.ruinNone")} value={f.pct(mc.ruin_none, 1)} testid="fig-mc-ruin" raw={mc.ruin_none} />
      <Tile tip={t("tip.mc.history")} label={t("mc.history")} value={t("res.months.sub", { n: mc.months })} sub={t("res.drawdown.sub", { from: mc.from, to: mc.to })} testid="fig-mc-months" raw={mc.months} />
    </div>
  );
}

// each strategy's own backtest, the columns of the website's portfolio page
function StrategyFigures({ t, f, rows, ccy }) {
  const year = (r, y) => (r == null ? "–" : `${f.pct(r)} (${y})`);
  const num3 = (v) => f.num(v, 3), num0 = (v) => f.num(v, 0);
  // [key, its value, how that is shown]
  const cols = [
    ["weight", (x) => x.weight, f.pct], ["amount", (x) => x.amount, f.money], ["grade", (x) => gradeRank(x.grade), (v, x) => x.grade ?? "–"],
    ["cagr", (x) => x.figures.cagr, f.pct], ["sortino", (x) => x.figures.sortino, num3], ["drawdown", (x) => x.figures.max_dd, f.pct],
    ["total", (x) => x.figures.total_return, f.pct], ["sharpe", (x) => x.figures.sharpe, num3], ["volatility", (x) => x.figures.volatility, f.pct],
    ["calmar", (x) => x.figures.calmar, num3], ["under", (x) => x.figures.under_days, num0],
    ["best", (x) => x.figures.best_year_return, (v, x) => year(v, x.figures.best_year)], ["worst", (x) => x.figures.worst_year_return, (v, x) => year(v, x.figures.worst_year)],
    ["months", (x) => x.figures.positive_months, f.pct], ["fills", (x) => x.fills, num0], ["fees", (x) => x.fees, f.money],
  ];
  return (
    <>
      <h3 data-tip={t("tip.strat")}>{t("strat.title")}</h3>
      <p className="mute">{t("strat.note", { ccy })}</p>
      <div className="wide"><Sorted testid="strategy-figures" rows={rows} cols={[
        { key: "name", label: t("hold.strategy"), tip: t("tip.hold.strategy"), of: (x) => x.name },
        { key: "market", label: t("strat.market"), tip: t("tip.strat.market"), of: (x) => x.sleeve },
        ...cols.map(([k, of]) => ({ key: k, n: true, label: t(`strat.${k}`), tip: t(`tip.strat.${k}`), of }))]}>
        {(x) => <tr key={x.run}><td className="name">{x.name}</td><td>{x.sleeve}</td>
          {cols.map(([k, of, cell]) => <td key={k} className="n">{cell === f.pct ? f.pct(of(x)) : cell(of(x), x)}</td>)}</tr>}
      </Sorted></div>
    </>
  );
}

// what each strategy adds to the withdrawal, a year, in every account together
function Contribution({ t, f, rows, ccy, total }) {
  const signed = (v) => (v == null ? "–" : `${v * total >= 0.5 ? "+" : ""}${f.money(v * total)}`);
  return (
    <>
      <h3 data-tip={t("tip.con")}>{t("con.title")}</h3>
      <p className="mute">{t("con.note")}</p>
      <div className="wide"><Sorted testid="contribution" rows={rows} cols={[
        { key: "name", label: t("hold.strategy"), tip: t("tip.hold.strategy"), of: (x) => x.name },
        { key: "market", label: t("strat.market"), tip: t("tip.strat.market"), of: (x) => x.sleeve },
        { key: "adds", n: true, label: t("con.adds", { ccy }), tip: t("tip.con.adds"), of: (x) => x.adds },
        { key: "band", n: true, label: t("con.band"), tip: t("tip.con.band"), of: (x) => x.adds_lo },
        { key: "cluster", n: true, label: t("con.cluster"), tip: t("tip.con.cluster"), of: (x) => x.moves_with },
        { key: "together", n: true, label: t("con.together"), tip: t("tip.con.together"), of: (x) => x.together_adds }]}>
        {(x) => <tr key={x.run}><td className="name">{x.name}</td><td>{x.sleeve}</td><td className="n">{signed(x.adds)}</td>
          <td className="n">{x.adds_lo == null ? "–" : t("res.drawdown.sub", { from: signed(x.adds_lo), to: signed(x.adds_hi) })}</td>
          <td className="n">{x.moves_with}</td><td className="n">{signed(x.together_adds)}</td></tr>}
      </Sorted></div>
    </>
  );
}

function Tile({ tip, label, value, sub, testid, raw, main }) {
  return <div className={main ? "tile main" : "tile"} data-tip={tip} data-testid={testid} data-raw={raw}><div className="tl">{label}</div><div className="tv">{value}</div>{sub && <div className="ts">{sub}</div>}</div>;
}
