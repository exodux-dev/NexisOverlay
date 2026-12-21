// Big centered section tabs (Live game: Players · Build · Threats & intel; Champions: Build ·
// Augments · Counters · Guide). One section at a time; arrow keys move between tabs.
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { Icon, type IconName } from "./icons";
import "./sectionTabs.css";

export interface SectionTab<T extends string> {
  id: T;
  label: string;
  icon: IconName;
}

export function SectionTabs<T extends string>({
  sections,
  value,
  onChange,
  label,
  idPrefix = "st",
  panels = false,
  className = "",
}: {
  sections: Array<SectionTab<T>>;
  value: T;
  onChange: (s: T) => void;
  /** Accessible name of the tab list (translated here). */
  label: string;
  /** Tab ids are `${idPrefix}-${id}-tab`. */
  idPrefix?: string;
  /** The panels carry the section ids (`aria-controls` points at them). */
  panels?: boolean;
  className?: string;
}) {
  // "stuck" while the bar sits at the top of its scrolling page: only then does it cover the page
  // behind it (and cast a shadow); unstuck it leaves whatever is above it alone.
  const ref = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const target: HTMLElement | Window = scroller ?? window;
    let frame = 0;
    const check = () => {
      frame = 0;
      const top = scroller ? scroller.getBoundingClientRect().top + parseFloat(getComputedStyle(scroller).paddingTop || "0") : 0;
      const scrolled = scroller ? scroller.scrollTop > 0 : window.scrollY > 0;
      setStuck(scrolled && el.getBoundingClientRect().top <= top + 1);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    check();
    target.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      target.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  const move = (from: HTMLElement, dir: number) => {
    const i = sections.findIndex((s) => s.id === value);
    const next = sections[(i + dir + sections.length) % sections.length];
    onChange(next.id);
    const list = from.closest(".sec-tabs");
    requestAnimationFrame(() => list?.querySelector<HTMLElement>(`[data-section="${next.id}"]`)?.focus());
  };
  return (
    <div
      ref={ref}
      className={`sec-tabs ${stuck ? "is-stuck" : ""} ${className}`.replace(/\s+/g, " ").trim()}
      role="tablist"
      aria-label={t(label)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          move(e.currentTarget, e.key === "ArrowRight" ? 1 : -1);
        }
      }}
    >
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          id={`${idPrefix}-${s.id}-tab`}
          aria-controls={panels ? s.id : undefined}
          aria-selected={value === s.id}
          tabIndex={value === s.id ? 0 : -1}
          data-section={s.id}
          className={`sec-tab ${value === s.id ? "active" : ""}`}
          onClick={() => onChange(s.id)}
        >
          <Icon name={s.icon} size={14} />
          {t(s.label)}
        </button>
      ))}
    </div>
  );
}
