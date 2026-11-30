// Styled hover tips for every `title` attribute in the main window: the browser's own tooltip looks
// like a plain Windows one. On hover the title moves to `data-nx-title` (so the native tip never
// shows) and a themed tip appears after a short delay, placed below (or above) the element and always
// inside the window.
// Icon-only controls keep their accessible name: the title becomes their aria-label if they had none.
import { t } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

interface Tip {
  text: string;
  /** The hovered element's box; the tip is measured and kept inside the window around it. */
  anchor: DOMRect;
}

const DELAY_MS = 350;
const MARGIN = 8;

/** While hovered, the title moves to data-nx-title (no native tooltip); `giveBack` restores it. */
function takeTitle(el: Element): string | undefined {
  const t = el.getAttribute("title");
  if (t === null || !t.trim()) return undefined;
  el.removeAttribute("title");
  el.setAttribute("data-nx-title", t);
  return t;
}
/** Put the title back on leave, so React stays the owner of it (a later change / removal works). */
function giveBack(el: Element | null) {
  if (!el) return;
  const t = el.getAttribute("data-nx-title");
  el.removeAttribute("data-nx-title");
  if (t !== null && !el.hasAttribute("title")) el.setAttribute("title", t);
}

export function TitleTips() {
  const [tip, setTip] = useState<Tip | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean } | null>(null);

  // Place the tip once it's rendered and its real size is known: centered under the element (above
  // when there's no room below), never past the window's edges.
  useLayoutEffect(() => {
    if (!tip || !box.current) return setPos(null);
    const a = tip.anchor;
    const { width: w, height: h } = box.current.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const above = a.bottom + MARGIN + h > vh - MARGIN && a.top - MARGIN - h >= MARGIN;
    const left = Math.min(Math.max(MARGIN, a.left + a.width / 2 - w / 2), vw - w - MARGIN);
    const top = above ? a.top - MARGIN - h : a.bottom + MARGIN;
    setPos({ left: Math.max(MARGIN, left), top: Math.max(MARGIN, Math.min(top, vh - h - MARGIN)), above });
  }, [tip]);

  useEffect(() => {
    let timer: number | undefined;
    let watch: number | undefined;
    let current: Element | null = null;
    const hide = () => {
      window.clearTimeout(timer);
      window.clearInterval(watch);
      giveBack(current);
      current = null;
      setTip(null);
    };
    const show = (el: Element) => {
      const text = el.getAttribute("data-nx-title");
      if (!text || !el.isConnected) return;
      setTip({ text, anchor: el.getBoundingClientRect() });
    };
    const onOver = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.("[title], [data-nx-title]");
      if (!el || el === current) return;
      // A styled <Tip> (rich tooltip) already covers this element: leave it alone.
      if (el.closest(".tip-anchor, .nl-root")) return;
      window.clearTimeout(timer);
      giveBack(current);
      setTip(null);
      const text = takeTitle(el);
      current = el;
      if (text) timer = window.setTimeout(() => current === el && show(el), DELAY_MS);
      // The element can vanish under the pointer (a card collapses, a list re-renders) without a
      // mouseout: drop the tip then instead of leaving it floating.
      window.clearInterval(watch);
      watch = window.setInterval(() => {
        if (current && !current.isConnected) hide();
      }, 400);
    };
    const onOut = (e: MouseEvent) => {
      if (!current) return;
      const to = e.relatedTarget as Node | null;
      if (to && current.contains(to)) return;
      hide();
    };
    document.addEventListener("mouseover", onOver, true);
    document.addEventListener("focusin", onOver, true);
    document.addEventListener("mouseout", onOut, true);
    document.addEventListener("focusout", hide, true);
    document.addEventListener("mousedown", hide, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("keydown", hide, true);
    return () => {
      hide();
      document.removeEventListener("mouseover", onOver, true);
      document.removeEventListener("focusin", onOver, true);
      document.removeEventListener("mouseout", onOut, true);
      document.removeEventListener("focusout", hide, true);
      document.removeEventListener("mousedown", hide, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("keydown", hide, true);
    };
  }, []);

  if (!tip) return null;
  return (
    <div
      ref={box}
      className={`nx-tip ${pos ? "nx-tip-in" : ""} ${pos?.above ? "nx-tip-above" : ""}`}
      role="tooltip"
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}
    >
      {t(tip.text)}
    </div>
  );
}
