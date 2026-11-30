// A small themed dropdown: a trigger button and a menu of options (with an optional hint line each).
// Used in the top bar for the game mode and the playstyle. Keyboard: Enter / Space / ↓ opens,
// ↑ ↓ move (Home / End jump), Enter picks, Esc closes.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { t as tx } from "../i18n";
import { Icon } from "./icons";
import "./dropdown.css";

export interface DropdownOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
  /** Small colored marker before the label. */
  dot?: string;
}

export function Dropdown<T extends string>({
  label,
  value,
  options,
  onChange,
  trigger,
  className = "",
  title,
  align = "left",
  "data-mode": dataMode,
}: {
  /** Accessible name, e.g. "Game mode". */
  label: string;
  value: T;
  options: DropdownOption<T>[];
  onChange: (v: T) => void;
  /** What the closed button shows. */
  trigger: ReactNode;
  className?: string;
  title?: string;
  align?: "left" | "right";
  "data-mode"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const el = list.current?.querySelectorAll<HTMLElement>("[role=option]")[active];
    // Don't let focus scroll the list (hovering a long list would make it jump); only bring the
    // option into view when it's actually out of view (keyboard moves).
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const show = () => {
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  };
  const pick = (v: T) => {
    setOpen(false);
    if (v !== value) onChange(v);
    root.current?.querySelector<HTMLElement>(".dd-trigger")?.focus();
  };

  return (
    <div className={`dd ${open ? "is-open" : ""} ${className}`} ref={root} data-mode={dataMode}>
      <button
        type="button"
        className="dd-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={label}
        title={title && tx(title)}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            show();
          }
        }}
      >
        {trigger}
        <Icon name="chevronDown" size={14} className="dd-chev" />
      </button>
      {open && (
        <ul
          className={`dd-menu dd-${align}`}
          role="listbox"
          id={id}
          aria-label={label}
          ref={list}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              root.current?.querySelector<HTMLElement>(".dd-trigger")?.focus();
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const n = options.length;
              setActive((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
            } else if (e.key === "Home" || e.key === "End") {
              e.preventDefault();
              setActive(e.key === "Home" ? 0 : options.length - 1);
            } else if (e.key === "Tab") setOpen(false);
          }}
        >
          {options.map((o, i) => (
            <li
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              tabIndex={i === active ? 0 : -1}
              className={`dd-opt ${o.value === value ? "is-sel" : ""}`}
              onClick={() => pick(o.value)}
              onMouseEnter={() => setActive(i)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  pick(o.value);
                }
              }}
            >
              {o.dot && (
                <span className="dd-dot" style={{ background: o.dot }} />
              )}
              <span className="dd-opt-text">
                <span className="dd-opt-label">{tx(o.label)}</span>
                {o.hint && <span className="dd-opt-hint">{tx(o.hint)}</span>}
              </span>
              {o.value === value && (
                <Icon name="check" size={14} className="dd-check" />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
