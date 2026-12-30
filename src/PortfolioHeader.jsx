import { useEffect, useRef, useState } from "react";
import { analysisKey, exportBook, importBook, newBook } from "./lib/book.js";
import { fileName, openPortfolio, saveFile } from "./lib/savefile.js";
import { inTauri } from "./lib/store.js";
import { LANGUAGES } from "./lib/strings.js";

// Recent entries are local working copies. Native write access lives in memory.
export function useDocuments({store, book, release, summary, replace, setNotice, t}) {
  const [files, setFiles] = useState({active:{}, recent:[]});
  const [working, setWorking] = useState(false);
  const handles = useRef(new Map());
  const file = useRef(null);
  const {active, recent} = files;
  const label = (b,info) => b.name || info.path?.split(/[\\/]/).pop() || t("file.untitled");
  const currentName = label(book,active);
  const key = analysisKey(book);
  const [cached,setCached] = useState(null);
  useEffect(() => {
    if (!summary) return;
    const record = {id:active.id,key,summary};
    setCached(record);
    store.current.writeText("books/analysis.json",JSON.stringify(record)).catch(e => setNotice(String(e.message)));
  },[summary,key,active.id]);
  const comparison = summary ?? (cached && cached.id === active.id && cached.key === key ? cached.summary :
    active.key === key ? active.summary : null);
  const target = handles.current.get(active.id);
  const dirty = active.baseline ? JSON.stringify(book) !== active.baseline :
    !!(book.name || book.accounts.length || book.holdings.length);
  const remember = async next => {
    await store.current.writeText("books/documents.json", JSON.stringify({...next,unified:true}));
    setFiles(next);
  };
  const archive = () => {
    const {summary:old, ...meta} = active;
    return {...meta,id:active.id ?? crypto.randomUUID(),book,summary:comparison};
  };
  const change = async (next, metadata = {}, tab = "book") => {
    const history = recent.filter(item => item.id !== metadata.id);
    if (book.accounts.length || book.name || active.path) history.unshift(archive());
    const {book:ignored, ...info} = metadata;
    await remember({active:{...info,key:analysisKey(next),id:info.id ?? crypto.randomUUID()}, recent:history});
    replace(next, tab);
  };
  const task = async fn => {
    if (working) return;
    setWorking(true);
    setNotice(null);
    try { await fn(); return true; }
    catch (e) { setNotice(t("file.readError",{why:e.message})); }
    finally { setWorking(false); }
  };
  const load = async ({at,text}, native) => {
    let next;
    try { next = importBook(text); }
    catch (e) { setNotice(t(e.message)); return; }
    const id = crypto.randomUUID();
    await change(next, {id, path:at, baseline:JSON.stringify(next)});
    if (native) handles.current.set(id, {at,text});
  };
  const open = () => {
    if (!inTauri()) return file.current.click();
    task(async () => { const selected = await openPortfolio(); if (selected) await load(selected,true); });
  };
  const upload = e => {
    const selected = e.target.files[0];
    e.target.value = "";
    if (selected) task(async () => load({at:selected.name,text:await selected.text()},false));
  };
  const save = (as = false) => task(async () => {
    const fork = as;
    const saved = fork ? {...book,name:unique(currentName)} : book;
    const text = exportBook(saved,release);
    const id = fork ? crypto.randomUUID() : active.id ?? crypto.randomUUID();
    try {
      const at = await saveFile(fileName(saved.name),text,as ? null : target);
      if (!at) return;
      if (inTauri()) handles.current.set(id,{at,text});
      await remember({active:{id,path:at,baseline:JSON.stringify(saved),key,summary:comparison},recent:fork ? [archive(),...recent] : recent});
      if (fork) replace(saved,saved.holdings.length ? "results" : "book");
      setNotice(t("book.saved",{at}));
    } catch (e) {
      setNotice(e.message === "file.other" ? t("file.other") : t("book.notSaved",{why:e.message}));
    }
  });
  const taken = name => currentName === name || recent.some(x => label(x.book,x) === name);
  const unique = base => {
    const copy = t("file.copy",{name:base});
    let name = copy, i = 2;
    while (taken(name)) name = copy+" ("+(i++)+ ")";
    return name;
  };
  const update = list => task(() => remember({active,recent:list}));
  return {comparison,setCached,currentName,unique,taken,label,update,file,upload,open,save,setFiles,working,active,recent,dirty,target,
    switchTo:(...args) => task(() => change(...args))};
}

export function PortfolioHeader({t,book,setBook,docs,profile,lang,chooseLang,tab,setTab,busy,preview,children}) {
  const [menu,setMenu] = useState("");
  const [renaming,setRenaming] = useState(false);
  const header = useRef(null);
  const {active,dirty,recent,save,switchTo,open,working,target} = docs;
  const name = book.name || active.path?.split(/[\\/]/).pop() || t("file.untitled");
  const close = () => setMenu("");
  const locked = busy || working;
  const newPortfolio = () => switchTo(newBook(book.country));
  useEffect(() => {
    document.title = profile ? (dirty ? "• " : "") + name + " — " + t("app.name") : t("app.name");
    const outside = e => { if (!header.current?.contains(e.target)) close(); };
    const keys = e => {
      if (e.key === "Escape") { close(); setRenaming(false); return; }
      if (!profile || !(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector("dialog[open]")) return;
      const key = e.key.toLowerCase();
      if (!["s","o","n"].includes(key)) return;
      e.preventDefault();
      if (locked || e.repeat) return;
      close();
      if (key === "s") { if (!preview) save(e.shiftKey); }
      if (key === "o") open();
      if (key === "n") newPortfolio();
    };
    document.addEventListener("pointerdown",outside);
    window.addEventListener("keydown",keys);
    return () => { document.removeEventListener("pointerdown",outside); window.removeEventListener("keydown",keys); };
  });
  const toggle = key => setMenu(menu === key ? "" : key);
  const action = fn => () => { close(); fn(); };
  const language = <label className="lang" data-tip={t("tip.lang")}>{t("lang.label")}{" "}
    <select value={lang} onChange={e => {chooseLang(e.target.value); close();}} data-testid="lang">
      {Object.entries(LANGUAGES).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  </label>;
  return <header ref={header} className="document-header">
    <div className="document-bar">
      <div className="brand"><span className="mark" aria-hidden="true">◒</span> {t("app.name")}</div>
      {profile ? <>
        <div className="menu-anchor portfolio-picker">
          {renaming ? <input autoFocus aria-label={t("book.name")} data-tip={t("tip.book.name")} data-testid="book-name"
            value={book.name} onChange={e => setBook({...book,name:e.target.value})}
            onFocus={e => e.target.select()} onBlur={() => setRenaming(false)}
            onKeyDown={e => {if (e.key === "Enter") e.target.blur();}}/> :
            <button className="portfolio-trigger" data-testid="portfolio-menu" aria-expanded={menu === "files"}
              onClick={() => toggle("files")} data-tip={[active.path || t("quick.manage"),dirty && t("file.dirty")].filter(Boolean).join(" · ")}>
              <span>{name}</span>{dirty && <b aria-label={t("file.dirty")}>●</b>} ▾
            </button>}
          {menu === "files" && <div className="popover" data-tip={t("tip.book")}>
            {active.path && <small>{active.path}{!target && inTauri() && <div>{t("file.local")}</div>}</small>}
            <button data-testid="book-new" disabled={locked} data-tip={t("file.newTip")} onClick={action(newPortfolio)}>{t("book.new")} <kbd>{"Ctrl N"}</kbd></button>
            <button data-testid="book-rename" onClick={action(() => setRenaming(true))}>{t("file.rename")}</button>
            <button data-testid="book-duplicate" disabled={locked} onClick={action(() => switchTo({...book,name:docs.unique(name)},{summary:docs.comparison}))}>{t("file.duplicate")}</button>
            <button data-testid="book-save-as" disabled={locked || preview} data-tip={t("tip.book.export")} onClick={action(() => save(true))}>{t("file.as")} <kbd>{"Ctrl ⇧ S"}</kbd></button>
            {!!recent.length && <small data-tip={t("file.recentTip")}>{t("file.recent")}</small>}
            {recent.map(x => <button key={x.id} disabled={locked} className="recent" data-testid="recent-book"
              data-tip={x.path || t("file.recentTip")} onClick={action(() => switchTo(x.book,x,x.book.holdings.length ? "results" : "book"))}>
              {x.book.name || x.path?.split(/[\\/]/).pop() || t("file.untitled")}
              {x.path && <small>{x.path}</small>}
            </button>)}
          </div>}
        </div>
        <button className="secondary" data-tip={preview ? t("file.preview") : t("file.saveTip")} disabled={locked || preview}
          data-testid="book-export" onClick={action(() => save())}>{t("file.save")}</button>
        <button className="secondary" disabled={locked} data-testid="book-import" data-tip={t("book.import")} onClick={action(open)}>{t("file.open")}</button>
        <input ref={docs.file} type="file" accept=".json,application/json" hidden onChange={docs.upload} data-testid="book-file"/>
        <div className="menu-anchor overflow-menu">
          <button className="secondary" data-testid="more-menu" aria-label={t("file.more")} data-tip={t("file.more")}
            aria-expanded={menu === "more"} onClick={() => toggle("more")}>•••</button>
          {menu === "more" && <div className="popover">
            {["data","account"].map(k => <button key={k} data-tip={t(`tip.nav.${k}`)} data-testid={"tab-"+k}
              className={tab === k ? "on" : ""} onClick={action(() => setTab(k))}>{t(`nav.${k}`)}</button>)}
            {language}
          </div>}
        </div>
      </> : language}
    </div>
    {profile && <nav onClick={close}>{children}</nav>}
  </header>;
}
