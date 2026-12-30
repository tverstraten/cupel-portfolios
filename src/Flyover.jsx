import { createPortal } from "react-dom";
// The flyover: the words of a thing's data-tip (src/lib/tips.js), shown beside it when the pointer rests on it or the
// keyboard reaches it, and taken away by leaving it, Escape, a press, or scrolling. One of these serves every screen. A
// button that may be switched off sits in a span holding its data-tip (Btn): a disabled button tells the page nothing of
// the pointer.
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const WAIT_MS = 350, GAP = 8;

export function Btn({ tip, ...rest }) {
  return <span className="tipped" data-tip={tip}><button {...rest} /></span>;
}

export function Flyover() {
  const [at, setAt] = useState(null);                    // {text, box}: what is shown, and the thing it is about
  const [place, setPlace] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    let timer = null, on = null, keyboard = false, scrolled = false;
    const hide = () => { clearTimeout(timer); on?.removeAttribute("aria-describedby"); on = null; setAt(null); };
    const show = (el, wait, described) => {
      if (el === on) return;
      hide();
      if (!el) return;
      on = el;
      timer = setTimeout(() => {
        if (!el.isConnected) return hide();
        described?.setAttribute("aria-describedby", "flyover");
        setPlace(null);
        setAt({ text: el.dataset.tip, box: el.getBoundingClientRect() });
      }, wait);
    };
    const over = (e) => { keyboard = scrolled = false; show(e.target.closest?.("[data-tip]"), WAIT_MS); };
    // the page moved under a resting pointer: its next move, though it enters nothing, asks for the words again
    const scroll = () => { hide(); scrolled = true; };
    const move = (e) => { if (scrolled) over(e); };
    const focus = ({target}) => {
      if (!keyboard) return;
      // Tab can scroll the focused control into view before the next paint.
      requestAnimationFrame(() => {
        if (keyboard && document.activeElement === target) show(target.closest("[data-tip]"), 0, target);
      });
    };
    const key = (e) => { keyboard = e.key === "Tab"; if (!keyboard) hide(); };
    const out = (e) => { if (!e.relatedTarget) hide(); };
    const events = [["mouseover", over], ["mouseout", out], ["focusin", focus], ["keydown", key], ["mousedown", hide], ["mousemove", move], ["scroll", scroll, true]];
    for (const [k, fn, capture] of events) document.addEventListener(k, fn, !!capture);
    return () => { clearTimeout(timer); for (const [k, fn, capture] of events) document.removeEventListener(k, fn, !!capture); };
  }, []);
  // under the thing, or above it where there is no room, and always within the window
  useLayoutEffect(() => {
    if (!at || !box.current) return;
    const { width, height } = box.current.getBoundingClientRect(), b = at.box;
    const left = Math.max(GAP, Math.min(b.left, innerWidth - width - GAP));
    const below = b.bottom + GAP + height <= innerHeight;
    setPlace({ left, top: below ? b.bottom + GAP : Math.max(GAP, b.top - GAP - height) });
  }, [at]);
  if (!at) return null;
  const tip = <div ref={box} id="flyover" role="tooltip" className="flyover" data-testid="flyover"
              style={place ?? { left: 0, top: 0, visibility: "hidden" }}>{at.text}</div>;
  const modal = document.querySelector("dialog[open]");
  return modal ? createPortal(tip, modal) : tip;
}
