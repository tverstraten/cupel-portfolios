// The strategies to choose from, on the Portfolio screen: the website's search (its filters, shortcuts, sorting and
// pages; src/lib/search.js does the finding) over the data in hand, each strategy with what puts it in the portfolio.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fromPool, poolKey, setHolding, strategies } from "./lib/book.js";
import { CHOICES, FIGURES, GOALS, KINDS, SIZES, VIEWS, asked, find, goalLook, newLook, offered, pageOf, wordOf } from "./lib/search.js";
import { Btn } from "./Flyover.jsx";

export function Strategies({ t, f, core, book, setBook, pools, catalogue, release, setNotice }) {
  const [look, setLook] = useState(newLook), [mech, setMech] = useState({ list: [], of: [] }), [rule, setRule] = useState(null);
  const [more, setMore] = useState(false);
  useEffect(() => { let off = false; core.current.call("mechanisms").then((m) => { if (!off) setMech(m); }).catch(() => {}); return () => { off = true; }; }, [release, core]);
  const ask = (patch) => setLook((was) => ({ ...was, page: 1, ...patch }));

  // US dollars can be had where there are none by converting some, in an account that may
  const room = Object.values(pools.may_convert ?? {}).some((x) => x > 0), usd = pools.pools.some((p) => p.sleeve === "USD");
  const sleeves = !pools.pools.length ? ["CAD", "USD"] : ["CAD", "USD"].filter((s) => pools.pools.some((p) => p.sleeve === s) || (s === "USD" && room));
  const may = sleeves.join();
  // one row a strategy, with its backtest in each currency the accounts hold
  const all = useMemo(() => strategies(catalogue).map((s) => ({ ...s, runs: s.runs.filter((r) => may.includes(r.sleeve)) })).filter((s) => s.runs.length), [catalogue, may]);
  const can = useMemo(() => offered(all), [all]);
  const found = useMemo(() => find(all, look, mech), [all, look, mech]);
  const at = pageOf(found, look);
  const figures = FIGURES.filter(([k]) => can.figures.includes(k));
  const choices = Object.keys(CHOICES).filter((k) => k !== "sleeve" && can.choices.includes(k));

  const add = (r, p) => setBook(setHolding(book, r.run_id, p.sleeve, p.lever, fromPool(0.1, p.sleeve, p.lever, pools)));
  const addUsd = async (r) => {
    try {
      const got = await core.current.call("open_usd", { book });
      const next = { ...book, holdings: got.holdings, accounts: book.accounts.map((a) => ({ ...a, convert: got.accounts[a.name] ?? 0 })) };
      const share = (await core.current.call("pools", { book: next })).pools.find((p) => p.sleeve === "USD" && !p.lever).share;
      setBook(setHolding(next, r.run_id, "USD", false, share));
      setNotice(t("cat.converted"));
    } catch (e) { setNotice(String(e.message)); }
  };
  const showRule = async (run) => {
    if (rule?.run === run) return setRule(null);
    setRule({ run, text: null });
    const text = await core.current.call("rule", { run }).catch((e) => String(e.message));
    setRule((was) => (was?.run === run ? { run, text } : was));
  };

  const checks = (key, values, label, title = () => undefined) => (
    <Checks t={t} on={look.checks[key] ?? []} values={values} label={label} title={title} testid={`cat-${key}`}
            set={(on) => ask({ checks: { ...look.checks, [key]: on } })} />);
  const range = (key, scale) => ["min", "max"].map((end) => (
    <input key={end} type="number" step="any" placeholder={t(`cat.${end}`)} aria-label={`${t(`cat.col.${key}`)} ${t(`cat.${end}`)}${scale === 100 ? " (%)" : ""}`}
           value={look.ranges[`${key}_${end}`] ?? ""} onChange={(e) => ask({ ranges: { ...look.ranges, [`${key}_${end}`]: e.target.value } })} data-testid={`cat-${key}-${end}`} />));
  const word = (key) => (v) => (v === "none" ? t("cat.unrated") : key === "grade" ? v : t(`cat.v.${wordOf(v)}`));
  const sort = (key, cls) => {
    const on = look.sort === key, dir = on && look.dir === "desc" ? "asc" : on ? "desc" : ["name", "source", "sleeve"].includes(key) ? "asc" : "desc";
    return <th key={key} className={cls} data-tip={t(`tip.cat.col.${key}`)} aria-sort={on ? (look.dir === "asc" ? "ascending" : "descending") : undefined}>
      <button className="sort" data-tip={t(`tip.cat.col.${key}`)} onClick={() => ask({ sort: key, dir })} data-testid={`cat-sort-${key}`}>{t(`cat.col.${key}`)}{on ? (look.dir === "asc" ? " ▲" : " ▼") : ""}</button></th>;
  };
  const lines = (s, of) => s.runs.map((r) => <div key={r.run_id}>{of(r)}</div>);
  const show = { pct: (x) => f.pct(x), num: (x) => f.num(x, 2), num1: (x) => f.num(x, 1) };
  const page = (n, key) => <Btn tip={t(`tip.cat.page.${key}`)} disabled={n < 1 || n > at.pages || n === at.page} onClick={() => setLook({ ...look, page: n })} data-testid={`cat-page-${key}`}>{t(`cat.page.${key}`)}</Btn>;

  return (
    <>
      <h3 id="strategies" data-tip={t("tip.catalogue")}>{t("book.catalogue")}</h3>
      <p className="mute">{t("cat.gradeNote")}</p>
      <div className="row">
        <input placeholder={t("cat.search")} value={look.q} onChange={(e) => ask({ q: e.target.value })} data-testid="cat-search" data-tip={t("tip.cat.search")} />
        {sleeves.length > 1 && <label data-tip={t("tip.cat.sleeve")}>{t("cat.sleeve")}
          <select value={look.checks.sleeve?.[0] ?? ""} onChange={(e) => ask({ checks: { ...look.checks, sleeve: e.target.value ? [e.target.value] : [] } })} data-testid="cat-sleeve">
            <option value="">{t("cat.all")}</option>{sleeves.map((s) => <option key={s}>{s}</option>)}</select></label>}
        <button data-tip={t("tip.cat.more")} aria-expanded={more} onClick={() => setMore(!more)} data-testid="cat-more">{t(more ? "cat.less" : "cat.more")}</button>
        {asked(look) && <button data-tip={t("tip.cat.clear")} onClick={() => setLook({ ...newLook(), size: look.size, sort: look.sort, dir: look.dir })} data-testid="cat-clear">{t("cat.clear")}</button>}
      </div>
      {more && (
        <div className="filters" data-testid="cat-filters">
          <h4 data-tip={t("tip.cat.goals")}>{t("cat.goals")}</h4>
          <div className="row">{GOALS.filter(([k, ranges, sleeve]) => (!sleeve || sleeves.includes(sleeve)) && Object.keys(ranges).every((x) => can.figures.includes(x.split("_")[0])))
            .map((g) => <button key={g[0]} data-tip={t("tip.cat.goal")} onClick={() => setLook(goalLook(look, g))} data-testid={`cat-goal-${g[0]}`}>{t(`cat.goal.${g[0]}`)}</button>)}</div>
          {(mech.list.length > 0 || choices.length > 0) && <h4 data-tip={t("tip.cat.kinds")}>{t("cat.kinds")}</h4>}
          <div className="row">
            {KINDS.map((k) => [k, mech.list.filter((m) => m.kind === k)]).filter(([, ms]) => ms.length).map(([k, ms]) => (
              <label key={k} data-tip={t(`tip.cat.kind.${wordOf(k)}`)}>{t(`cat.kind.${wordOf(k)}`)}
                <Checks t={t} on={(look.checks.style ?? []).filter((n) => ms.some((m) => m.name === n))} values={ms.map((m) => m.name)} testid={`cat-style-${wordOf(k)}`}
                        label={(n) => ms.find((m) => m.name === n).title} title={(n) => ms.find((m) => m.name === n).description}
                        set={(on) => ask({ checks: { ...look.checks, style: [...(look.checks.style ?? []).filter((n) => !ms.some((m) => m.name === n)), ...on] } })} /></label>))}
            {mech.list.length > 0 && <label data-tip={t("tip.cat.view")}>{t("cat.view")}
              <select value={look.view} onChange={(e) => ask({ view: e.target.value })} data-testid="cat-view">{VIEWS.map((v) => <option key={v} value={v}>{t(`cat.view.${v}`)}</option>)}</select></label>}
            {choices.map((k) => <label key={k} data-tip={t(`tip.cat.col.${k}`)}>{t(`cat.col.${k}`)}{checks(k, CHOICES[k].values, word(k))}</label>)}
          </div>
          <h4 data-tip={t("tip.cat.figures")}>{t("cat.figures")}</h4>
          <div className="ranges">{figures.map(([k, , scale]) => <label key={k} data-tip={t(`tip.cat.col.${k}`)}>{t(`cat.col.${k}`)}{scale === 100 ? " (%)" : ""}<span>{range(k, scale)}</span></label>)}</div>
        </div>
      )}
      <div className="row pager">
        <span data-testid="cat-count">{t("cat.count", { from: f.money(at.from), to: f.money(at.to), total: f.money(at.total) })}</span>
        {page(1, "first")}{page(at.page - 1, "prev")}{page(at.page + 1, "next")}{page(at.pages, "last")}
        <label data-tip={t("tip.cat.size")}>{t("cat.size")}
          <select value={look.size} onChange={(e) => ask({ size: Number(e.target.value) })} data-testid="cat-size">{SIZES.map((n) => <option key={n}>{n}</option>)}</select></label>
      </div>
      {!at.total ? <p className="mute">{t("cat.none")}</p> : (
        <Fitted data-testid="catalogue-box"><table data-testid="catalogue">
          <thead><tr>{sort("name")}{sort("sleeve")}<th />{sort("grade")}{sort("evidence")}
            {figures.map(([k]) => sort(k, "n"))}{sort("source")}<th data-tip={t("tip.cat.rule")}>{t("cat.rule")}</th>{sort("id", "n")}</tr></thead>
          <tbody>
            {at.rows.map((s) => (
              <tr key={s.id}>
                <td className="name">{s.name}{rule && s.runs.some((r) => r.run_id === rule.run) && <pre className="rule" data-testid="cat-rule-text">{rule.text ?? t("cat.rule.reading")}</pre>}</td>
                <td>{lines(s, (r) => r.sleeve)}</td>
                <td>{s.runs.flatMap((r) => {
                  const into = pools.pools.filter((p) => p.sleeve === r.sleeve && (!r.shorts || p.may_short)).map((p) => {
                    const has = book.holdings.some((h) => h.run === r.run_id && poolKey(h) === poolKey(p));
                    return <Btn tip={t("tip.cat.add")} key={`${r.run_id}-${poolKey(p)}`} disabled={has} onClick={() => add(r, p)} data-testid={`add-${r.run_id}-${p.sleeve}-${p.lever ? 1 : 0}`}>
                      {has ? t("cat.added") : `${t("cat.add")}: ${p.label}`}</Btn>;
                  });
                  return r.sleeve === "USD" && room && !usd && !r.shorts ? [...into, <Btn tip={t("tip.cat.addUsd")} key={`${r.run_id}-usd`} onClick={() => addUsd(r)} data-testid={`add-usd-${r.run_id}`}>{t("cat.addUsd")}</Btn>] : into;
                })}</td>
                <td>{lines(s, (r) => r.evidence ?? r.grade ?? "–")}</td>
                <td>{lines(s, (r) => (r.evidence_status ? t(`cat.v.${r.evidence_status}`) : "–"))}</td>
                {figures.map(([k, get, , kind, letter]) => <td key={k} className="n">{lines(s, (r) => { const x = get(r), l = letter?.(r); return `${l ? `${k === "fit" ? t(`cat.v.${l}`) : l} ` : ""}${show[kind](x)}`; })}</td>)}
                <td className="source">{s.runs[0].source}</td>
                <td><button className="link" data-tip={t("tip.cat.rule")} onClick={() => showRule(s.runs[0].run_id)} data-testid={`cat-rule-${s.id}`}>{t(rule?.run === s.runs[0].run_id ? "cat.rule.hide" : "cat.rule.show")}</button></td>
                <td className="n">{s.id}</td>
              </tr>
            ))}
          </tbody>
        </table></Fitted>
      )}
    </>
  );
}

// a filter of one or more values, as the website has it: closed it says what is chosen, open a box for each
function Checks({ t, on, values, label, title = () => undefined, set, testid }) {
  const box = useRef(null);
  useEffect(() => {
    const away = (e) => { if (box.current?.open && !box.current.contains(e.target)) box.current.open = false; };
    const esc = (e) => { if (e.key === "Escape" && box.current) box.current.open = false; };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, []);
  const said = on.length === 0 ? t("cat.any") : on.length <= 2 ? on.map(label).join(", ") : t("cat.chosen", { n: on.length });
  return (
    <details className="checks" ref={box} data-testid={testid}>
      <summary>{said}</summary>
      <div>{values.map((v) => <label key={v} data-tip={title(v)}><input type="checkbox" checked={on.includes(v)} onChange={(e) => set(e.target.checked ? [...on, v] : on.filter((x) => x !== v))} data-testid={`${testid}-${wordOf(v)}`} />{label(v)}</label>)}</div>
    </details>
  );
}

// The list of strategies, scrolled in its own box: as tall as what the window has left under what stands above it, or,
// where that is too little, as tall as lets the list, its heading and the page's last line fill the window together.
function Fitted({ children, ...rest }) {
  const box = useRef(null);
  useLayoutEffect(() => {
    const fit = () => {
      const el = box.current, app = el?.closest(".app");
      if (!app) return;
      const at = el.getBoundingClientRect(), head = at.top - document.getElementById("strategies").getBoundingClientRect().top;
      const under = app.getBoundingClientRect().bottom - at.bottom, left = innerHeight - (at.top + scrollY) - under;
      // Reserve a usable fraction for the list on shorter windows. A hard
      // breakpoint here made the list shrink when the window grew taller.
      const header = app.querySelector("header");
      const pinned = getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
      const available = innerHeight - head - under - pinned - 8;
      const height = Math.min(available, Math.max(left, innerHeight * 0.4));
      el.style.maxHeight = `${Math.max(180, Math.floor(height))}px`;
    };
    fit();
    const seen = new ResizeObserver(fit);                    // what stands above it grew or shrank
    seen.observe(document.body);
    addEventListener("resize", fit);
    return () => { seen.disconnect(); removeEventListener("resize", fit); };
  }, []);
  return <div ref={box} className="fitted" tabIndex={0} {...rest}>{children}</div>;
}
