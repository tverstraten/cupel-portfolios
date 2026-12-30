import { Fragment, useRef, useState } from "react";
import { poolKey, setHolding, toPool, fromPool } from "./lib/book.js";
import { orderOf, pressed } from "./lib/sorted.js";
import { gradeRank } from "./lib/search.js";
import { preference, remember } from "./Workspace.jsx";
import "./holdings.css";

const views = {
  overview:["grade","cagr","drawdown"],
  performance:["cagr","total","best","worst","months"],
  risk:["drawdown","volatility","sharpe","sortino","calmar","under"],
  impact:["adds","band","cluster","together"],
  cost:["sold","held","fills","fees"]
};
const identity = h => h.run+"|"+poolKey(h);

function useSetting(key,defaultValue) {
  const [value,set] = useState(() => preference("table."+key,defaultValue));
  return [value,next => { set(next); remember("table."+key,next); }];
}

function metrics(t,f,ccy,total) {
  const number = v => f.num(v,2);
  const integer = v => f.num(v,0);
  const money = v => (v*total >= .5 ? "+" : "") + f.money(v*total);
  const result = {};
  function add(key,get,format=f.pct,label=t(`strat.${key}`),tip=t(`tip.strat.${key}`)) {
    result[key] = {key,label,tip,get,format:format===f.pct ? v => f.pct(v) : format};
  }
  const figure = k => x => x.s?.figures?.[k];
  add("grade",x => x.s?.grade ? gradeRank(x.s.grade) : null,(_,x) => x.s.grade);
  add("cagr",figure("cagr"),f.pct,t("table.annual"));
  add("drawdown",figure("max_dd"),f.pct,t("table.fall"));
  add("total",figure("total_return"));
  for (const k of ["best","worst"]) add(k,figure(k+"_year_return"),(v,x) => f.pct(v)+" ("+x.s.figures[k+"_year"]+")");
  add("months",figure("positive_months"));
  add("volatility",figure("volatility"));
  for (const k of ["sharpe","sortino","calmar"]) add(k,figure(k),number);
  add("under",figure("under_days"),integer);
  add("fills",x => x.s?.fills,integer);
  add("fees",x => x.s?.fees,f.money);
  add("sold",x => x.tax?.turnover,f.pct,t("tax.sold"),t("tip.tax.sold"));
  add("held",x => x.tax ? x.tax.holding_days ?? Infinity : null,
      v => v === Infinity ? t("tax.held.never") : t("tax.held.days",{days:integer(v)}),t("tax.held"),t("tip.tax.held"));
  add("adds",x => x.s?.adds,money,t("con.adds",{ccy}),t("tip.con.adds"));
  add("band",x => x.s?.adds_lo,(v,x) => money(v)+" … "+money(x.s.adds_hi),t("con.band"),t("tip.con.band"));
  add("cluster",x => x.s?.moves_with,integer,t("con.cluster"),t("tip.con.cluster"));
  add("together",x => x.s?.together_adds,money,t("con.together"),t("tip.con.together"));
  return result;
}

function Weight({h,book,setBook,pools,label,t,busy}) {
  const [draft,setDraft] = useState(null);
  const actual = Math.round(toPool(h,pools)*10000)/100;
  const commit = e => {
    const value = e.target.value;
    setDraft(null);
    if (!value || !e.target.validity.valid || Number(value) === actual) return;
    setBook(setHolding(book,h.run,h.sleeve,h.lever,fromPool(Number(value)/100,h.sleeve,h.lever,pools)));
  };
  return <input type="number" min="0" step="any" disabled={busy} aria-label={label+" · "+t("hold.weight")}
    data-testid={"holdings-weight-"+identity(h)} value={draft ?? actual} onChange={e => setDraft(e.target.value)}
    onBlur={commit} onKeyDown={e => {
      if (e.key === "Enter") e.currentTarget.blur();
      if (e.key === "Escape") { e.currentTarget.value = actual; e.currentTarget.blur(); }
    }}/>;
}

export function HoldingsTable({t,f,book,setBook,names,pools,figures,ccy,busy,evaluate}) {
  const [view,select] = useSetting("view","overview");
  const [group,groupBy] = useSetting("group","strategy");
  const [custom,customize] = useSetting("columns",views.overview);
  const [expanded,expand] = useState([]);
  const [sort,sortBy] = useState(null);
  const modal = useRef(null);
  const byPool = group === "pool";
  const runs = new Map(figures?.strategies.map(s => [s.run,s]));
  const taxes = new Map(figures?.after_tax?.holdings?.map(h => [identity(h),h]));
  const sensitivity = new Map(figures?.holdings?.map(h => [identity(h),h]));
  const labels = new Map(pools.pools.map(p => [poolKey(p),p.label]));
  const grouped = new Map();
  for (const h of book.holdings) {
    const id = byPool ? identity(h) : String(h.run);
    const s = runs.get(h.run);
    if (!grouped.has(id)) grouped.set(id,{id,name:names.get(h.run)?.name ?? s?.name ?? String(h.run),
      sleeve:h.sleeve,s,tax:taxes.get(identity(h)),weight:0,parts:[],pool:poolKey(h)});
    const row = grouped.get(id);
    row.weight += h.weight;
    row.parts.push(h);
  }
  const rows = [...grouped.values()];
  const cols = metrics(t,f,ccy,figures?.curve.equity[0]);
  const extra = (view === "custom" ? custom : views[view]).map(k => cols[k]).filter(Boolean);
  const fixed = [
    {key:"name",label:t("hold.strategy"),tip:t("tip.hold.strategy"),get:x=>x.name},
    {key:"weight",label:t("table.portion"),tip:t("tip.strat.weight"),get:x=>x.weight},
    {key:"amount",label:t("work.amount",{ccy}),tip:t("tip.strat.amount"),get:x=>x.weight*pools.capital}
  ];
  const columns = [...fixed,...extra];
  const sorted = columns.find(c => c.key === sort?.key);
  // Freeze the order chosen by the reader while weights are being edited.
  const positions = new Map(sort?.order?.map((id,index) => [id,index]));
  const ordered = sorted ? [...rows].sort((a,b) => (positions.get(a.id) ?? Infinity)-(positions.get(b.id) ?? Infinity)) : rows;
  function reorder(c) {
    const by = pressed(sort,c.key,rows,c.get);
    sortBy({...by,order:orderOf(rows,c.get,by.dir).map(i => rows[i].id)});
  }
  const all = rows.every(x => expanded.includes(x.id));
  const invested = book.holdings.reduce((sum,h) => sum+h.weight,0);
  const detail = (h,x) => {
    const a = sensitivity.get(identity(h));
    const label = labels.get(poolKey(h)) ?? h.sleeve;
    return <div className="allocation-line" key={identity(h)}>
      <div><strong>{label}</strong><small>{f.money(h.weight*pools.capital)} {ccy} · {t("table.portion")} {f.pct(h.weight)}</small></div>
      <label data-tip={t("tip.hold.weight")}>{t("hold.weight")}
        <Weight {...{h,book,setBook,pools,t,busy}} label={x.name+" · "+label}/>
      </label>
      {a && <div className="sensitivity" data-tip={t("tip.res.holdings")}>
        {["adds","plus5","minus5"].map((k,i) => <span key={k} data-tip={t(`tip.res.${k}`)}>
          <small>{t(`res.${k}`)}</small>{f.pct([a.adds,a.plus_5,a.minus_5][i],3)}
        </span>)}
      </div>}
      <button className="text-action" disabled={busy} data-tip={t("tip.hold.remove")}
        onClick={() => setBook(setHolding(book,h.run,h.sleeve,h.lever,0))}>{t("hold.remove")}</button>
    </div>;
  };
  const line = x => {
    const open = expanded.includes(x.id);
    return <Fragment key={x.id}>
      <tr className={open ? "open" : ""} data-testid="holdings-row">
        <td><button className="holdings-name" aria-expanded={open} data-tip={t("table.detail",{name:x.name})}
          onClick={() => expand(open ? expanded.filter(k=>k!==x.id) : [...expanded,x.id])}>
          <span>{open ? "▾" : "▸"}</span><span>{x.name}<small>{byPool ? x.sleeve : x.parts.map(h => labels.get(poolKey(h))).join(" / ")}</small></span>
        </button></td>
        <td className="n"><div className="holdings-weight"><i><b style={{width:Math.min(100,100*x.weight)+"%"}}/></i>{f.pct(x.weight)}</div></td>
        <td className="n">{f.money(x.weight*pools.capital)}</td>
        {extra.map(c => {
          const v = c.get(x);
          return <td className="n" key={c.key}>{v == null ? "—" : c.format(v,x)}</td>;
        })}
      </tr>
      {open && <tr className="allocation"><td colSpan={columns.length}>
        {x.parts.map(h => detail(h,x))}
      </td></tr>}
    </Fragment>;
  };
  return <div className="unified" data-tip={t("table.edit")}>
    <div className="holdings-tools">
      <div className="holdings-tabs">
        {[...Object.keys(views),"custom"].map(key => <button key={key} data-testid={"view-"+key}
          aria-pressed={view === key} onClick={() => {select(key);if (!["name","amount","weight"].includes(sort?.key)) sortBy(null);}}>{t(`table.${key}`)}</button>)}
      </div>
      <button className="secondary" data-testid="holdings-columns" data-tip={t("table.choose")} onClick={() => modal.current.showModal()}>{t("table.columns")} ⚙</button>
    </div>
    <div className="holdings-tools">
      <label>{t("table.group")} <select data-testid="holdings-group" value={group} onChange={e => {groupBy(e.target.value);expand([]);sortBy(null);}}>
        <option value="strategy">{t("table.strategy")}</option>
        <option value="pool">{t("table.pool")}</option>
      </select></label>
      <button className="text-action" data-testid="holdings-expand" onClick={() => expand(all ? [] : rows.map(x=>x.id))}>{all ? t("table.collapse") : t("table.expand")}</button>
      <span className="mute">{t("table.edit")}</span>
    </div>
    {!figures && <p className="notice">{t("table.stale")} <button disabled={busy} onClick={evaluate} data-testid="holdings-recalc">{t("edit.recalculate")}</button></p>}
    <div className="holdings-scroll">
      <table data-testid="holdings-table">
        <thead><tr>{columns.map(c => {
          const on = sorted === c;
          return <th key={c.key} className={c.key==="name" ? "" : "n"} data-tip={c.tip}
            aria-sort={on ? sort.dir==="asc" ? "ascending" : "descending" : undefined}>
            <button className="sort" onClick={() => reorder(c)}>{c.label}{on ? sort.dir==="asc" ? " ▲" : " ▼" : ""}</button>
          </th>;
        })}</tr></thead>
        <tbody>{byPool ? pools.pools.map(p => {
          const list = ordered.filter(x => x.pool === poolKey(p));
          if (!list.length) return null;
          const sum = list.reduce((n,x)=>n+x.weight,0);
          return <Fragment key={poolKey(p)}>
            <tr className="pool-row"><td>{p.label}</td><td className="n">{f.pct(sum)}</td><td className="n">{f.money(sum*pools.capital)}</td>
              {!!extra.length && <td colSpan={extra.length}>{f.pct(sum/p.share)} · {t("table.invested")}</td>}
            </tr>
            {list.map(line)}
          </Fragment>;
        }) : ordered.map(line)}</tbody>
        <tfoot><tr><td>{t("table.total")}</td><td className="n">{f.pct(invested)}</td>
          <td className="n">{f.money(invested*pools.capital)}</td>{!!extra.length && <td colSpan={extra.length}/>}</tr></tfoot>
      </table>
    </div>
    {byPool && <p className="label">{t("table.groupNote")}</p>}
    {figures && <p className="mute">{view==="impact" ? t("con.note") : view==="cost" ? taxes.size ? t("tax.note") : t("table.noTax") : t("table.backtest")}</p>}
    <dialog ref={modal} className="holdings-picker" aria-label={t("table.columns")} data-tip={t("table.choose")}>
      <h2>{t("table.columns")}</h2>
      <p>{t("table.choose")}</p>
      <div>{Object.values(cols).map(c => <label key={c.key} data-tip={c.tip}>
        <input type="checkbox" value={c.key} checked={custom.includes(c.key)} onChange={e => {
          customize(e.target.checked ? [...custom,c.key] : custom.filter(k=>k!==c.key)); select("custom");
        }}/>{c.label}</label>)}</div>
      <div className="row">
        <button className="text-action" onClick={() => {customize(views.overview);select("custom");}}>{t("table.reset")}</button>
        <button onClick={() => modal.current.close()}>{t("table.done")}</button>
      </div>
    </dialog>
  </div>;
}
