import { useState, useRef } from "react";
import { gradeRank } from "./lib/search.js";

export function preference(key, fallback = false) {
  try { return JSON.parse(localStorage.getItem("workspace." + key)) ?? fallback; }
  catch { return fallback; }
}

export function remember(key, value) {
  try { localStorage.setItem("workspace." + key, JSON.stringify(value)); }
  catch { /* The disclosure still works if preferences cannot be saved. */ }
}

export function Fold({ id, title, children, initial = false }) {
  const [open, setOpen] = useState(() => preference(id, initial));
  return <details open={open} data-testid={"fold-" + id} onToggle={e => {
    setOpen(e.currentTarget.open);
    remember(id, e.currentTarget.open);
  }}>
    <summary>{title}</summary>
    {children}
  </details>;
}

export function SaveScenario({ t, save, book, result }) {
  const [name, setName] = useState("");
  const [saved, setSaved] = useState(false);
  return <form data-tip={t("work.tipSave")} className="row" onSubmit={async e => {
    e.preventDefault();
    if (await save(name.trim(), book, result)) { setSaved(true); setName(""); }
  }}>
    <label>{t("work.name")}<input required value={name} maxLength={80} onChange={e => {setSaved(false); setName(e.target.value);}} data-testid="scenario-name"/></label>
    <button disabled={!name.trim()} data-testid="scenario-save">{t("work.save")}</button>
    {saved && <span className="good" role="status">{t("work.saved")}</span>}
  </form>;
}

function weights(book) {
  const sums = new Map();
  for (const h of book.holdings) sums.set(h.run, (sums.get(h.run) ?? 0) + h.weight);
  return sums;
}

function Allocations({ t, f, names, entries }) {
  const columns = entries.map(x => weights(x.book));
  const runs = [...new Set(columns.flatMap(c => [...c.keys()]))];
  return <div className="wide"><table data-tip={t("work.previewTip")}>
    <thead><tr><th>{t("work.total")}</th>{entries.map(x => <th key={x.id} className="n">{x.name}</th>)}</tr></thead>
    <tbody>{runs.map(run => <tr key={run}><td>{names.get(run)?.name ?? run} · {names.get(run)?.sleeve}</td>
      {columns.map((c,i) => <td key={i} className="n">{f.pct(c.get(run) ?? 0)}</td>)}</tr>)}</tbody>
  </table></div>;
}

export function Optimizer({ t, f, book, catalogue, names, busy, run, preview, clear, apply, save, said }) {
  const [all, setAll] = useState(true);
  const [aim, setAim] = useState("withdrawal");
  const [grade, setGrade] = useState("B");
  const [cap, setCap] = useState(20);
  const [dd, setDd] = useState(25);
  const enough = all || weights(book).size >= 2;
  const start = () => {
    const limits = { drawdown: aim === "cagr_dd" ? dd / 100 : 0.25 };
    if (all) {
      limits.cap = cap / 100;
      if (grade !== "B") limits.runs = catalogue.filter(r => gradeRank(r.evidence ?? r.grade) >= gradeRank(grade)).map(r => r.run_id);
    }
    run(aim, all, limits, grade);
  };
  const r = preview?.result.value;
  const conversions = preview?.book.accounts.filter(a => a.convert > 0) ?? [];
  return <div className="optimizer" data-testid="optimizer">
    <h3 data-tip={t("tip.auto")}>{t("auto.title")}</h3>
    <fieldset disabled={busy} onChange={clear}>
      <div className="row">
        <label data-tip={t("tip.auto")}>{t("work.universe")}<select value={all ? "all" : "held"} data-testid="universe" onChange={e => {
          setAll(e.target.value === "all"); setAim("withdrawal");
        }}><option value="all">{t("work.all")}</option><option value="held">{t("opt.title")}</option></select></label>
        <label data-tip={all ? t("tip.auto.aim") : t("tip.opt.builder")}>{t("opt.builder")}
          <select value={aim} onChange={e => setAim(e.target.value)} data-testid={all ? "auto-aim" : "opt-builder"}>
            {all ? <><option value="withdrawal">{t("auto.aim.withdrawal")}</option><option value="cagr_dd">{t("auto.aim.cagr_dd")}</option></>
              : ["withdrawal","sortino","cagr_dd","equal"].map(k => <option key={k} value={k}>{t(`builder.${k}`)}</option>)}
          </select></label>
        {all && <>
          <label data-tip={t("work.gradeTip")}>{t("work.grade")}<select value={grade} onChange={e => setGrade(e.target.value)} data-testid="grade-limit">
            {["B","B+","A","A+","A++","A+++"].map(g => <option key={g}>{g}</option>)}</select></label>
          <label data-tip={t("work.capTip")}>{t("work.cap")}<input type="number" min="1" max="100" value={cap} onChange={e => setCap(+e.target.value)} data-testid="cap-limit"/></label>
        </>}
        {aim === "cagr_dd" && <label data-tip={t("tip.opt.maxdd")}>{t("opt.maxdd")}<input type="number" min="1" max="99" value={dd} onChange={e => setDd(+e.target.value)} data-testid="dd-limit"/></label>}
      </div>
      <p className="mute" data-tip={t("tip.opt")}>{all ? t("auto.intro") : t("opt.intro")}</p>
      {!enough && <p>{t("work.two")}</p>}
      <button disabled={!enough || (all && !(cap >= 1 && cap <= 100)) || (aim === "cagr_dd" && !(dd >= 1 && dd <= 99))}
        data-tip={all ? t("tip.auto.build") : t("tip.opt.run")} onClick={start} data-testid={all ? "auto-build" : "opt-run"}>{all ? t("auto.build") : t("opt.run")}</button>
    </fieldset>
    {(busy || preview) && said.length > 0 && <Fold id="log" title={t("work.log")}><pre data-testid="opt-said">{said.join("\n")}</pre></Fold>}
    {preview && <div data-testid={all ? "auto-built" : "opt-found"}>
      <h3 data-tip={t("work.previewTip")}>{t("work.preview")}</h3>
      <p>{t("auto.built", { n: weights(preview.book).size })}</p>
      <p className="label">{t("opt.note")} {t("work.risk")}</p>
      {preview.left_out?.length > 0 && <p className="notice" data-testid="opt-left-out">{t("opt.leftOut", { list: preview.left_out.map(j => j.name + " " + j.tradable_from).join(", ") })}</p>}
      {conversions.length > 0 && <p className="notice" data-testid="opt-convert">{t("book.convertTodo", {list: conversions.map(a => t("book.convertOne",{amount:f.money(a.convert),ccy:"CAD",name:a.name})).join(", ")})}</p>}
      {preview.result.considered?.overfitting != null && <p>{t("work.overfit")} · {f.pct(preview.result.considered.overfitting,0)}</p>}
      {r.breaks?.map((b,i) => <p key={i} className="bad">{b.what}</p>)}
      <div className="tiles">
        <div>{t("res.withdrawal")} <strong data-testid="opt-withdrawal" data-raw={r.withdrawal}>{f.pct(r.withdrawal)}</strong></div>
        <div>{t("res.cagr")} <strong>{f.pct(r.cagr)}</strong></div>
        <div>{t("res.drawdown")} <strong>{f.pct(r.max_drawdown)}</strong></div>
      </div>
      <Allocations {...{t,f,names}} entries={[{id:0, name:t("work.current"), book}, {id:1, name:t("work.proposed"), book:preview.book}]}/>
      <SaveScenario {...{t,save}} book={preview.book} result={preview.result}/>
      <button disabled={busy} data-tip={t("tip.opt.use")} onClick={apply} data-testid="opt-use">{t("opt.use")}</button>
    </div>}
  </div>;
}

// Store only the comparison data. Reopening a copy runs against the current release.
export function snapshot(id, name, book, result) {
  const { as_of, first_day, last_day, withdrawal_amount, cagr, max_drawdown, figures, curve, breaks } = result.value;
  return { id, name, book, as_of, first_day, last_day, withdrawal_amount, cagr, max_drawdown,
    afterTax:result.value.after_tax?.withdrawal_amount, under: figures.under_days, breaks, curve, considered: result.considered, search: result.search };
}

function Overlay({ entries, t, f }) {
  const series = entries.map(x => new Map(x.curve.days.map((d,i) => [d,x.curve.equity[i]])));
  const days = entries[0].curve.days.filter(d => series.every(m => m.has(d)));
  if (days.length < 2 || series.some(m => !(m.get(days[0]) > 0))) return <p>{t("work.noCommon")}</p>;
  const lines = series.map(m => days.map(d => 100 * m.get(d) / m.get(days[0])));
  const max = Math.max(...lines.map(line => Math.max(...line)));
  const y = v => 210 - 195 * v / max;
  return <>
    <h3>{t("work.chart")}</h3>
    <svg viewBox="0 0 960 246" className="chart" role="img" aria-label={t("work.chart")}>
      {[0, max/2, max].map(v => <g key={v}><text x="0" y={y(v)+4} className="tick">{f.num(v,1)}</text><line className="grid" x1="70" x2="950" y1={y(v)} y2={y(v)}/></g>)}
      {lines.map((line,i) => <polyline key={i} fill="none" stroke={entries[i].color} strokeWidth="2" points={line.map((v,j) => [70 + 880*j/(days.length-1),y(v)].join(",")).join(" ")}/>)}
      <text x="70" y="233" className="tick">{days[0]}</text><text textAnchor="end" x="950" y="233" className="tick">{days.at(-1)}</text>
    </svg>
    <div className="legend">{entries.map((x,i) => <span key={x.id} style={{borderColor:x.color}}>{x.name} · {f.num(lines[i].at(-1))}</span>)}</div>
  </>;
}

export function Compare({ t, f, items, current, names, open, remove, duplicate, rename, busy }) {
  const [pending,setPending] = useState(null);
  const dialog = useRef(null);
  const confirm = (x, opening) => {
    setPending({x, opening});
    dialog.current.showModal();
  };
  const [editing,setEditing] = useState(null);
  const [sort,setSort] = useState("name");
  const [hidden,setHidden] = useState([]);
  const metrics = { name:t("work.name"), cagr:t("res.cagr"), max_drawdown:t("res.drawdown"), withdrawal_amount:t("work.income"), under:t("res.underWater") };
  const entries = [...(current ? [current] : []), ...items].map((x,i) => ({...x, color: ["#146660","#b3530b","#5745ab","#2078b5","#ae387a"][i] ?? "hsl(" + i*137%360 + " 60% 38%)"}));
  entries.sort((a,b) => sort === "name" ? a.name.localeCompare(b.name) : (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity));
  const shown = entries.filter(x => !hidden.includes(x.id));
  const unit = x => x.book.country === "CA" ? "CAD" : "USD";
  const row = (label,fn) => <tr><th>{label}</th>{entries.map(x => <td key={x.id}>{fn(x)}</td>)}</tr>;
  return <section data-tip={t("work.compareTip")}>
    <dialog ref={dialog} aria-labelledby="scenario-confirm">
      {pending && <form method="dialog">
        <strong>{pending.x.name}</strong>
        <p id="scenario-confirm">{pending.opening ? t("work.replace") : t("work.delete")}</p>
        <div className="row">
          <button className="secondary" autoFocus>{t("signin.cancel")}</button>
          <button data-testid="scenario-confirm" onClick={() => pending.opening ? open(pending.x) : remove(pending.x)}>
            {pending.opening ? t("work.open") : t("hold.remove")}
          </button>
        </div>
      </form>}
    </dialog>
    <h2>{t("nav.compare")}</h2>
    <p className="mute">{t("work.compareTip")}</p>
    {!current && <p className="label">{t("work.recalculate")}</p>}
    {new Set(entries.map(unit)).size > 1 && <p className="notice">{t("work.mixed")}</p>}
    {!items.length && <p>{t("work.empty")}</p>}
    {!!entries.length && <>
      <h3>{t("work.before")}</h3>
      <label>{t("work.sort")} <select value={sort} onChange={e => setSort(e.target.value)}>{Object.entries(metrics).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      {new Set(entries.map(x => [x.first_day,x.last_day,x.as_of].join())).size > 1 && <p className="notice">{t("work.mismatch")}</p>}
      <div className="wide"><table className="comparison" data-testid="comparison">
        <thead><tr><th>{t("work.name")}</th>{entries.map(x => <th key={x.id} style={{borderTop:"3px solid "+x.color}}>{x.name}</th>)}</tr></thead>
        <tbody>
          {row(t("work.value"), x => f.money(x.curve.equity[0])+" "+unit(x))}
          {row(t("work.estimate"), x => x.withdrawal_amount == null ? "—" : f.money(x.withdrawal_amount)+" "+unit(x))}
          {row(t("work.estimated"), x => x.afterTax == null ? "—" : f.money(x.afterTax)+" "+unit(x))}
          {row(t("res.cagr"), x => f.pct(x.cagr))}
          {row(t("res.drawdown"), x => f.pct(x.max_drawdown))}
          {row(t("res.underWater"), x => t("res.days",{days:x.under}))}
          {row(t("work.overfit"), x => f.pct(x.considered?.overfitting, 0))}
          {row(t("work.period"), x => x.first_day+" – "+x.last_day)}
          {row(t("work.date"), x => x.as_of)}
          {row(t("res.breaks"), x => { return x.breaks?.length ? <span className="bad">{x.breaks.map(b => b.what).join(", ")}</span> : "—"; })}
          {row(t("work.view"), x => <input aria-label={x.name} type="checkbox" checked={!hidden.includes(x.id)} onChange={e => setHidden(e.target.checked ? hidden.filter(id => id !== x.id) : [...hidden,x.id])}/>)}
          {row(t("work.manage"), x => x.id !== "current" && <div className="row">
            <button disabled={busy} onClick={() => confirm(x,true)}>{t("work.open")}</button>
            {editing?.id === x.id ? <form onSubmit={async e => {
              e.preventDefault();
              if (await rename(x,editing.name.trim())) setEditing(null);
            }}>
              <input autoFocus maxLength={80} required aria-label={t("work.name")} value={editing.name}
                onChange={e => setEditing({...editing,name:e.target.value})} onKeyDown={e => { if (e.key === "Escape") setEditing(null); }}/>
              <button>{t("work.duplicateName")}</button>
            </form> : <button onClick={() => setEditing({id:x.id,name:x.name})}>{t("work.duplicateName")}</button>}
            <button onClick={() => duplicate(x)}>{t("work.copy")}</button>
            <button onClick={() => confirm(x,false)}>{t("hold.remove")}</button>
          </div>)}
        </tbody>
      </table></div>
      {shown.length > 0 && <Overlay {...{t,f}} entries={shown}/>}
      <p className="label">{t("work.risk")}</p>
      <h3>{t("book.holdings")}</h3>
      <Allocations {...{t,f,names,entries}}/>
      <Fold id="assumptions" title={t("work.settings")} initial>
        <p>{t("work.settingsTip")}</p>
        <div className="wide"><table className="comparison"><tbody>
          {row(t("work.name"), x => x.name)}
          {row(t("opt.builder"), x => x.search ? t(`builder.${x.search.aim}`) : t("work.manual"))}
          {row(t("work.limit"), x => x.search ? [x.search.all ? t("work.limits",{grade:x.search.grade,cap:f.pct(x.search.cap)}) : t("opt.title"), x.search.aim === "cagr_dd" && t("res.drawdown")+" "+f.pct(x.search.drawdown)].filter(Boolean).join(" · ") : "—")}
          {row(t("book.accounts"), x => x.book.accounts.map((a,i) => <div key={i}>{a.name} ({a.type}) · {f.money(a.balance)} {unit(x)}{a.convert > 0 && " · "+t("work.fx")+" "+f.money(a.convert)}</div>))}
          {row(t("book.rebalance"), x => ["M","Q","Y","none"].includes(x.book.rebalance) ? t(`rebalance.${x.book.rebalance}`) : "—")}
          {row(t("book.years"), x => x.book.years)}
          {row(t("book.ruin"), x => f.pct(x.book.ruin))}
          {row(t("book.inflation"), x => f.pct(x.book.inflation))}
          {row(t("book.margin"), x => x.book.margin === "on" ? t("margin.on") : t("margin.off"))}
          {row(t("book.convertFee"), x => f.pct(x.book.convert_fee ?? 0))}
          {row(t("tax.title"), x => Object.keys(x.book.tax ?? {}).length ? Object.entries(x.book.tax).map(([k,v]) => <div key={k}>{["income","gains","dividends","withdrawals","yield_cad","yield_usd"].includes(k) ? t(`tax.${k}`) : k} · {f.pct(v)}</div>) : t("work.taxes"))}
        </tbody></table></div>
      </Fold>
    </>}
  </section>;
}
