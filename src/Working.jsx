// What the app is doing, while it does it: a panel that stays in view wherever the page is scrolled. It says the task and
// the step it is at, fills as steps end (within one, as its parts do, where they can be counted), and counts the seconds,
// so a step that cannot be measured is still seen to be alive.
import { useEffect, useState } from "react";
import { Btn } from "./Flyover.jsx";

// the steps of each task, in order: the core's own names for its steps (core/cupel_core/pick.py, evaluate.py), and the app's
export const STEPS = {
  build: ["data", "compare", "choose", "weights", "figures", "each", "baseline"],
  evaluate: ["data", "figures", "each"],
  whatif: ["data", "figures", "futures"],
  optimize: ["data", "weights", "figures", "each", "baseline"],
  check: ["check"],
  sync: ["data", "read"],
  folder: ["read"],
  start: ["open", "calculator", "kept", "newest", "read", "check"],        // the splash (Splash)
};

// how much of the task is behind it, 0 to 1
export function shareDone({ task, step, done = 0, total = 0 }) {
  const steps = STEPS[task], at = Math.max(0, steps.indexOf(step));
  return (at + (total ? Math.min(1, done / total) : 0)) / steps.length;
}

// Everything the app does by itself before it can be used, in one place: the window's only content from its opening until
// the data is current and checked. `skip` opens the app on the data in hand, offered when a step keeps someone waiting.
const PATIENCE_MS = 8000;
export function Splash({ t, work, skip }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    const wait = setTimeout(() => setSlow(true), PATIENCE_MS);
    return () => clearTimeout(wait);
  }, [work.step, work.done]);
  const share = shareDone({ task: "start", ...work });
  return (
    <div className="splash" data-testid="splash" data-step={work.step}>
      <div className="mark" aria-hidden="true">◒</div>
      <h1>{t("start.title")}</h1>
      <p role="status" data-testid="splash-step">{t(`start.${work.step}`)}{work.total > 1 ? ` (${t("work.count", work)})` : ""}</p>
      <div className="bar" role="progressbar" aria-label={t("start.title")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}
           data-testid="splash-bar"><div className="fill" style={{ width: `${Math.max(3, share * 100)}%` }} /><div className="sweep" /></div>
      <div className="splash-skip">{slow && skip && <Btn tip={t("tip.start.skip")} onClick={skip} data-testid="splash-skip">{t("start.skip")}</Btn>}</div>
    </div>
  );
}

export function Working({ t, work, stop }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  const steps = STEPS[work.task], step = steps.includes(work.step) ? work.step : steps[0];
  const what = t(`step.${step}`) + (work.total > 1 ? ` (${t("work.count", work)})` : "");
  const share = shareDone({ ...work, step });
  return (
    <div className="working" data-testid="working" data-task={work.task} data-step={step}>
      <div className="working-head">
        <b>{t(`work.${work.task}`)}…</b>
        <span className="mute">{t("work.time", { s: Math.max(0, Math.round((now - work.since) / 1000)) })}</span>
        {stop && <Btn tip={t("tip.stop")} onClick={stop} data-testid="stop">{t("stop")}</Btn>}
      </div>
      <div role="status" className="working-step">{steps.length > 1 ? t("work.step", { n: steps.indexOf(step) + 1, of: steps.length, what }) : what}</div>
      <div className="bar" role="progressbar" aria-label={t(`work.${work.task}`)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}
           data-testid="working-bar"><div className="fill" style={{ width: `${Math.max(3, share * 100)}%` }} /><div className="sweep" /></div>
    </div>
  );
}
