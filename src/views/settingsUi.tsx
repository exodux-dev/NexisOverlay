// Settings building blocks: a section header, boxed groups of rows (title + one-line hint on the
// left, the control on the right), an "Advanced" expander and a reset area at the bottom.
import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { t as tr, tn } from "../i18n";
import { Icon } from "../ui/icons";
import { ControlLabelCtx } from "../ui/controls";

/** Local value that commits shortly after the user stops changing it (every save re-registers hotkeys). */
export function useDebounced<T>(value: T, commit: (v: T) => void, ms = 200): [T, (v: T) => void] {
  const [local, setLocal] = useState(value);
  const timer = useRef<number | undefined>(undefined);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => setLocal(value), [value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const change = (v: T) => {
    setLocal(v);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => commitRef.current(v), ms);
  };
  return [local, change];
}

/** True while the settings search is active: every Advanced expander opens so matches show. */
export const SearchingCtx = createContext(false);

export type SettingsSection = "general" | "hotkeys" | "appearance" | "overlay" | "detection" | "data" | "diagnostics" | "about";

/** Switches the open Settings view to another section (cross-links between sections). */
export const GoToSectionCtx = createContext<(s: SettingsSection) => void>(() => {});

let pending: SettingsSection | null = null;
const SECTION_EVENT = "nexis:settings-section";

/**
 * Deep link into Settings: other views call this, then `actions.setTab("settings")`. Works whether
 * Settings is already open (event) or mounts next (pending section).
 */
export function openSettingsSection(s: SettingsSection) {
  pending = s;
  window.dispatchEvent(new CustomEvent(SECTION_EVENT, { detail: s }));
}
export function takePendingSection(): SettingsSection | null {
  const s = pending;
  pending = null;
  return s;
}
export function onSettingsSection(fn: (s: SettingsSection) => void): () => void {
  const h = (e: Event) => {
    pending = null;
    fn((e as CustomEvent<SettingsSection>).detail);
  };
  window.addEventListener(SECTION_EVENT, h);
  return () => window.removeEventListener(SECTION_EVENT, h);
}

export function SectionHead({ title, sub }: { title: string; sub: string }) {
  return (
    <header className="sg-head">
      <h2 className="sg-head-title">{tr(title)}</h2>
      <p className="sg-head-sub">{tr(sub)}</p>
    </header>
  );
}

/** A small heading over a box of rows. `note` is a short footnote under the box. */
export function Group({ title, extra, note, children, className = "" }: { title?: string; extra?: ReactNode; note?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`sg-group ${className}`}>
      {(title || extra) && (
        <div className="sg-group-head">
          {title && <h3 className="sg-group-title">{tr(title)}</h3>}
          {extra}
        </div>
      )}
      <div className="sg-box">{children}</div>
      {note && <p className="sg-note">{tn(note)}</p>}
    </section>
  );
}

/**
 * One setting: bold title, a one-line grey hint, the control on the right. `tip` adds an info icon
 * with the longer explanation on hover (also matched by the settings search). `sub` marks a row
 * that only applies while the row above it is on (indented).
 */
export function Row({
  title,
  hint,
  tip,
  children,
  sub,
  stack,
  className = "",
}: {
  title: ReactNode;
  hint?: ReactNode;
  tip?: string;
  children?: ReactNode;
  sub?: boolean;
  /** Put the control under the text (wide controls). */
  stack?: boolean;
  className?: string;
}) {
  const titleId = useId();
  return (
    <div className={`sg-row ${sub ? "is-sub" : ""} ${stack ? "is-stack" : ""} ${className}`} data-search={tip ? tr(tip) : undefined}>
      <div className="sg-text">
        <span className="sg-title" id={titleId}>
          {tn(title)}
          {tip && (
            <span className="sg-tip" title={tr(tip)} tabIndex={0} role="img" aria-label={tr(tip)}>
              <Icon name="info" size={12} />
            </span>
          )}
        </span>
        {hint && <span className="sg-hint">{tn(hint)}</span>}
      </div>
      {children !== undefined && (
        <div className="sg-control">
          <ControlLabelCtx.Provider value={titleId}>{children}</ControlLabelCtx.Provider>
        </div>
      )}
    </div>
  );
}

/** A full-width block inside a group box (previews, pickers); `search` is the text the settings search matches. */
export function Block({ children, search, className = "" }: { children: ReactNode; search?: string; className?: string }) {
  return (
    <div className={`sg-row sg-block ${className}`} data-search={search ? tr(search) : undefined}>
      {children}
    </div>
  );
}

/** Rarely-needed settings, folded by default. */
export function Advanced({ children, label = "Advanced" }: { children: ReactNode; label?: string }) {
  const searching = useContext(SearchingCtx);
  const [open, setOpen] = useState(false);
  const shown = open || searching;
  return (
    <section className={`sg-group sg-adv ${shown ? "is-open" : ""}`}>
      <button type="button" className="sg-adv-btn" aria-expanded={shown} onClick={() => setOpen(!open)} disabled={searching}>
        <Icon name="chevronDown" size={14} className="sg-adv-chev" />
        {tr(label)}
      </button>
      {shown && <div className="sg-box">{children}</div>}
    </section>
  );
}

/** Reset actions, kept apart at the bottom of a section. */
export function ResetZone({ children }: { children: ReactNode }) {
  return (
    <section className="sg-group sg-reset">
      <div className="sg-group-head">
        <h3 className="sg-group-title">{tr("Reset")}</h3>
      </div>
      <div className="sg-box">{children}</div>
    </section>
  );
}

/** Compact slider for a row's control slot: track + value. */
export function Range({
  value,
  min,
  max,
  step,
  format,
  onChange,
  label,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  label: string;
}) {
  return (
    <span className="slider sg-range">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={tr(label)}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ "--fill": `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
      />
      <span className="slider-val sg-range-val tnum">{format(value)}</span>
    </span>
  );
}

/** A slider setting as a row. */
export function RangeRow(props: { title: string; hint?: string; tip?: string; sub?: boolean } & Omit<Parameters<typeof Range>[0], "label">) {
  const { title, hint, tip, sub, ...range } = props;
  return (
    <Row title={title} hint={hint} tip={tip} sub={sub}>
      <Range {...range} label={title} />
    </Row>
  );
}

/** An on/off setting as a row; clicking anywhere on the row flips it. */
export function ToggleRow({ title, hint, tip, checked, onChange, sub }: { title: ReactNode; hint?: ReactNode; tip?: string; checked: boolean; onChange: (v: boolean) => void; sub?: boolean }) {
  return (
    <label className={`sg-row sg-toggle ${sub ? "is-sub" : ""}`} data-search={tip ? tr(tip) : undefined}>
      <span className="sg-text">
        <span className="sg-title">
          {tn(title)}
          {tip && (
            <span className="sg-tip" title={tr(tip)} role="img" aria-label={tr(tip)}>
              <Icon name="info" size={12} />
            </span>
          )}
        </span>
        {hint && <span className="sg-hint">{tn(hint)}</span>}
      </span>
      <span className="sg-control">
        <button type="button" role="switch" aria-checked={checked} className={`switch ${checked ? "on" : ""}`} onClick={() => onChange(!checked)}>
          <span className="switch-knob" />
        </button>
      </span>
    </label>
  );
}
