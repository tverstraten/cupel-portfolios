import { useEffect, useRef, useState } from "react";
import { remember } from "./Workspace.jsx";
import "./teaching.css";

export default function TeachingTip({ t, tips, setTips, stage }) {
  const [open, setOpen] = useState(null);
  const box = useRef(null);

  useEffect(() => {
    if (!stage || tips[stage] || open) return;
    const target = document.querySelector(`[data-teach="${stage}"]`);
    if (!target) return;
    let timer;
    let visible = false;
    function schedule() {
      clearTimeout(timer);
      if (!visible || target.disabled) return;
      timer = setTimeout(() => {
        if (!document.querySelector("dialog[open], header [aria-expanded=true]") && !target.disabled)
          setOpen(stage);
      }, stage === "generate" ? 950 : 350);
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= 0.9;
      schedule();
    }, {threshold: 0.9});
    const enabled = new MutationObserver(schedule);
    enabled.observe(target, {attributes:true, attributeFilter:["disabled"]});
    observer.observe(target);
    return () => { clearTimeout(timer); observer.disconnect(); enabled.disconnect(); };
  }, [stage, tips, open]);

  useEffect(() => {
    if (!open) return;
    const target = document.querySelector(`[data-teach="${open}"]`);
    const node = box.current;
    if (!target || open !== stage) { setOpen(null); return; }
    function position() {
      const r = target.getBoundingClientRect();
      const center = r.left + r.width / 2;
      const left = Math.max(12, Math.min(innerWidth - node.offsetWidth - 12, center - node.offsetWidth / 2));
      const above = (open === "results" || r.bottom + node.offsetHeight + 24 > innerHeight)
        && r.top > node.offsetHeight + 16;
      node.style.left = left + "px";
      node.style.top = (above ? r.top - node.offsetHeight - 12 : r.bottom + 12) + "px";
      node.style.setProperty("--pointer", (center - left) + "px");
      node.classList.toggle("above", above);
    }
    position();
    // Record on display so closing the app without dismissing still counts.
    const seen = {...tips, [open]: true};
    remember("gettingStarted", seen);
    setTips(seen);
    function dismiss(e) {
      if (e.type === "keydown" && e.key !== "Escape" && (node.contains(e.target) || e.key === "Tab")) return;
      if (!node.contains(e.target) || e.type === "keydown") setOpen(null);
    }
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keydown", dismiss);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", position);
    };
  }, [open]);

  useEffect(() => {
    if (open === "generate" && !stage) setOpen(null);
  }, [stage, open]);
  if (!open) return null;
  return <aside ref={box} className="teaching-tip" data-stage={open} data-testid="teaching-tip" aria-labelledby="tip-heading">
    <div role="status">
      <strong id="tip-heading">{t(`help.${open}.title`)}</strong>
      <p>{t(`help.${open}.body`)}</p>
    </div>
    <footer>
      <button className="secondary" onClick={() => {
        remember("gettingStarted", {skip:true});
        setTips({skip:true});
      }}>{t("help.skip")}</button>
      <button onClick={() => setOpen(null)}>{t("help.dismiss")}</button>
    </footer>
  </aside>;
}
