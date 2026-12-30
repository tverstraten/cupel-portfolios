// What if: a person's own chances of the futures cupel keeps in view, and what they do to this portfolio's withdrawal
// and worst fall (cupel's plans/DATA-AND-FUTURES-PLAN.md, section 5). The release gives the futures and the past
// episodes like each, and no chance: every chance here is the person's own, kept with their portfolio on this
// computer. The figures come from the core (core/cupel_core/api.py Session.what_if), the same simulation cupel runs.
import { Btn } from "./Flyover.jsx";

// what a future's row starts with before the person enters anything: no chance, so it is left out
const BLANK = { chance: "", first: 1, last: 5, years: 3 };

// the beliefs as the core takes them: only the futures given a chance above zero
export function beliefsOf(book, futures) {
  return futures.map((x) => ({ name: x.name, ...BLANK, ...(book.beliefs?.[x.name] ?? {}) }))
    .filter((b) => Number(b.chance) > 0)
    .map((b) => ({ name: b.name, chance: Number(b.chance) / 100, first: Number(b.first), last: Number(b.last), years: Number(b.years) }));
}

export function WhatIf({ t, f, futures, book, setBook, ready, run, answer, stale, ccy }) {
  const mine = (name) => ({ ...BLANK, ...(book.beliefs?.[name] ?? {}) });
  const change = (name, key, value) => setBook({ ...book, beliefs: { ...(book.beliefs ?? {}), [name]: { ...mine(name), [key]: value } } });
  const given = beliefsOf(book, futures);
  const title = (name) => futures.find((x) => x.name === name)?.title ?? name;
  const number = (name, key, min, max, testid) => (
    <input type="number" min={min} max={max} step="1" value={mine(name)[key]} data-testid={`whatif-${key}-${name}`}
           aria-label={t(`whatif.${key}`)} onChange={(e) => change(name, key, e.target.value === "" ? "" : Number(e.target.value))} />);
  const v = answer?.value;
  return (
    <div data-testid="whatif">
      <p className="mute">{t("whatif.intro", { by: 15 })}</p>
      <div className="wide"><table>
        <thead><tr><th data-tip={t("tip.whatif.future")}>{t("whatif.future")}</th>
          {["chance", "first", "last", "years"].map((k) => <th key={k} className="n" data-tip={t(`tip.whatif.${k}`)}>{t(`whatif.${k}`)}</th>)}</tr></thead>
        <tbody>{futures.map((x) => (
          <tr key={x.name}><td className="name" data-tip={x.about}>{x.title}</td>
            <td className="n">{number(x.name, "chance", 0, 99)}</td><td className="n">{number(x.name, "first", 1, 15)}</td>
            <td className="n">{number(x.name, "last", 1, 30)}</td><td className="n">{number(x.name, "years", 1, 30)}</td></tr>))}</tbody>
      </table></div>
      <p><Btn tip={t("whatif.runTip")} disabled={!ready || !given.length || !book.holdings.length} onClick={() => run(given)} data-testid="whatif-run">{t("whatif.run")}</Btn></p>
      {answer?.error && <p className="bad" data-testid="whatif-error">{answer.error}</p>}
      {v && stale && <p className="mute">{t("whatif.stale")}</p>}
      {v && (
        <div className="wide"><table data-testid="whatif-result">
          <thead><tr><th data-tip={t("tip.whatif.case")}>{t("whatif.case")}</th>
            <th className="n" data-tip={t("tip.whatif.withdrawal")}>{t("whatif.withdrawal", { ccy: v.currency ?? ccy })}</th>
            <th className="n" data-tip={t("tip.whatif.fall")}>{t("whatif.fall")}</th><th data-tip={t("tip.whatif.madeOf")}>{t("whatif.madeOf")}</th></tr></thead>
          <tbody>
            <tr><td>{t("whatif.none")}</td><td className="n" data-raw={v.none.withdrawal}>{f.money(v.none.withdrawal_amount)}</td>
              <td className="n">{f.pct(v.none.worst_fall, 1)}</td><td className="mute">{t("whatif.made.own", { n: v.months })}</td></tr>
            <tr><td>{t("whatif.mixed")}</td><td className="n" data-raw={v.mixed.withdrawal}>{f.money(v.mixed.withdrawal_amount)}</td>
              <td className="n">{f.pct(v.mixed.worst_fall, 1)}</td><td className="mute">{t("whatif.made.mixed")}</td></tr>
            {v.futures.map((x) => (
              <tr key={x.name} data-testid={`whatif-alone-${x.name}`} data-made={x.made_of}>
                <td>{x.made_of === "unstated" ? t("whatif.aloneUnstated", { title: title(x.name) }) : t("whatif.alone", { title: title(x.name), year: x.alone.year })}</td>
                <td className="n">{x.made_of === "unstated" ? t("whatif.unsim") : f.money(x.alone.withdrawal_amount)}</td>
                <td className="n">{x.made_of === "unstated" ? t("whatif.unsim") : f.pct(x.alone.worst_fall, 1)}</td>
                <td className="mute">{t(`whatif.made.${x.made_of}`)}</td></tr>))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}
