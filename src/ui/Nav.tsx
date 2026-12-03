// Top menu bar (one row under the title bar): the sections on the left — a pulsing "Live game" first
// while champ select or a game is on — and Demo, Settings and the patch on the right. Sections that
// don't fit a narrow window move into a "More" menu.

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { displayPatch } from "./format";
import { t } from "../i18n";
import { actions, DEMO_STAGES, liveTabAvailable, useApp, type DemoStage, type Tab } from "../app/store";
import { Icon, type IconName } from "./icons";
import { dragWindow } from "./TopBar";

interface Section {
  tab: Tab;
  label: string;
  icon: IconName;
}

const LIVE: Section = { tab: "live", label: "Live game", icon: "play" };
const SECTIONS: Section[] = [
  { tab: "home", label: "Home", icon: "home" },
  { tab: "build", label: "Champions", icon: "build" },
  { tab: "augments", label: "Augments", icon: "augments" },
  { tab: "guide", label: "Guide", icon: "book" },
  { tab: "tiers", label: "Tiers", icon: "tiers" },
  { tab: "history", label: "Profile", icon: "history" },
];

/** The tab a menu entry stands for (the old Champ select / Players tabs live on the Live game page). */
const isActive = (item: Tab, current: Tab) => item === current || (item === "live" && (current === "champselect" || current === "enemies"));

function MenuItem({ s, active, badge, live, measure }: { s: Section; active: boolean; badge?: number; live?: boolean; measure?: boolean }) {
  return (
    <button
      type="button"
      className={`mb-item ${active ? "active" : ""} ${s.tab === "live" ? "mb-live" : ""}`}
      onClick={measure ? undefined : () => actions.setTab(s.tab)}
      aria-current={!measure && active ? "page" : undefined}
      data-tab={measure ? undefined : s.tab}
      tabIndex={measure ? -1 : undefined}
    >
      {s.tab === "live" ? <span className={`mb-live-dot ${live ? "is-on" : ""}`} aria-hidden="true" /> : <Icon name={s.icon} size={15} />}
      <span className="mb-label">{t(`${s.label}||nav`)}</span>
      {badge ? (
        <span className="mb-badge" aria-label={`${badge}`}>
          {badge}
        </span>
      ) : null}
    </button>
  );
}

/** "More" menu: the sections that didn't fit. ↑ ↓ move, Home / End jump, Esc closes back to the button. */
function MoreMenu({ items, tab, badgeFor }: { items: Section[]; tab: Tab; badgeFor: (s: Section) => number | undefined }) {
  const [open, setOpen] = useState(false);
  const [focusAt, setFocusAt] = useState<"first" | "last">("first");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const menuItems = () => Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
  useEffect(() => {
    if (!open) return;
    const els = menuItems();
    (focusAt === "last" ? els[els.length - 1] : els[0])?.focus();
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Close just the menu (not the overlay) and give focus back to its button.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const els = menuItems();
    const i = els.indexOf(document.activeElement as HTMLElement);
    const to = (n: number) => {
      e.preventDefault();
      els[(n + els.length) % els.length]?.focus();
    };
    if (e.key === "ArrowDown") to(i + 1);
    else if (e.key === "ArrowUp") to(i < 0 ? -1 : i - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(-1);
    else if (e.key === "Tab") setOpen(false);
  };
  const show = (at: "first" | "last") => {
    setFocusAt(at);
    setOpen(true);
  };
  const hasActive = items.some((s) => isActive(s.tab, tab));
  const badges = items.reduce((n, s) => n + (badgeFor(s) ?? 0), 0);
  return (
    <div className="mb-more" ref={root}>
      <button
        ref={trigger}
        type="button"
        className={`mb-item mb-more-btn ${hasActive ? "active" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? setOpen(false) : show("first"))}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            show(e.key === "ArrowUp" ? "last" : "first");
          }
        }}
      >
        <span className="mb-label">{t("More||nav")}</span>
        {badges ? <span className="mb-badge">{badges}</span> : null}
        <Icon name="chevronDown" size={13} className="mb-chev" />
      </button>
      {open && (
        <div ref={menu} id={menuId} className="dd-menu dd-right mb-menu" role="menu" aria-label={t("More||nav")} onKeyDown={onMenuKey}>
          {items.map((s) => {
            const active = isActive(s.tab, tab);
            const badge = badgeFor(s);
            return (
              <button
                key={s.tab}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`mb-menu-item ${active ? "active" : ""}`}
                aria-current={active ? "page" : undefined}
                data-tab={s.tab}
                onClick={() => {
                  setOpen(false);
                  actions.setTab(s.tab);
                }}
              >
                <Icon name={s.icon} size={15} />
                <span>{t(`${s.label}||nav`)}</span>
                {badge ? <span className="mb-badge">{badge}</span> : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Demo stages in the menu, in the order a game goes. `short` names the stage on the pill. */
export const DEMO_STAGE_LABELS: Record<DemoStage, { label: string; short: string }> = {
  pick: { label: "Champ select (picking)", short: "Champ select" },
  hover: { label: "Champ select (hovering)", short: "Hovering" },
  locked: { label: "Champ select (locked in)", short: "Locked in" },
  loading: { label: "Loading screen", short: "Loading screen" },
  game: { label: "In game", short: "In game" },
  augments: { label: "Augment offer", short: "Augment offer" },
  stats: { label: "Stat Anvil offer", short: "Stat Anvil" },
  dead: { label: "Dead / shopping", short: "Dead" },
  postgame: { label: "Post-game", short: "Post-game" },
};

/**
 * "Demo" menu: preview each stage of a game (champ select → post-game) with sample data. The pill
 * names the stage on show. Hidden during a real game or champ select (which also end the demo).
 * ↑ ↓ move, Home / End jump, Esc closes back to the button.
 */
function DemoMenu() {
  const stage = useApp((s) => s.demoStage);
  const busy = useApp((s) => !!s.live || (!!s.champSelect && !s.demoStage));
  const [open, setOpen] = useState(false);
  const [focusAt, setFocusAt] = useState<"current" | "first" | "last">("current");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const menuItems = () => Array.from(menu.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? []);
  useEffect(() => {
    if (!open) return;
    const els = menuItems();
    const current = els.find((el) => el.getAttribute("aria-checked") === "true");
    (focusAt === "last" ? els[els.length - 1] : focusAt === "first" ? els[0] : (current ?? els[0]))?.focus();
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (busy) setOpen(false);
  }, [busy]);
  if (busy) return null;
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const els = menuItems();
    const i = els.indexOf(document.activeElement as HTMLElement);
    const to = (n: number) => {
      e.preventDefault();
      els[(n + els.length) % els.length]?.focus();
    };
    if (e.key === "ArrowDown") to(i + 1);
    else if (e.key === "ArrowUp") to(i < 0 ? -1 : i - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(-1);
    else if (e.key === "Tab") setOpen(false);
  };
  const show = (at: "current" | "first" | "last") => {
    setFocusAt(at);
    setOpen(true);
  };
  const pick = (next: DemoStage | null) => {
    setOpen(false);
    trigger.current?.focus();
    actions.setDemoStage(next);
  };
  const item = (value: DemoStage | null, label: string) => (
    <button
      key={value ?? "off"}
      type="button"
      role="menuitemradio"
      aria-checked={stage === value}
      tabIndex={-1}
      className={`mb-menu-item demo-stage-item ${stage === value ? "active" : ""}`}
      data-stage={value ?? "off"}
      onClick={() => pick(value)}
    >
      <span className="demo-stage-check" aria-hidden="true">
        {stage === value && <Icon name="check" size={14} />}
      </span>
      <span>{label}</span>
    </button>
  );
  return (
    <div className="mb-demo-wrap" ref={root}>
      <button
        ref={trigger}
        type="button"
        className={`nav-demo mb-demo ${stage ? "is-on" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? setOpen(false) : show("current"))}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            show(e.key === "ArrowUp" ? "last" : "first");
          }
        }}
        title={t(stage ? "Pick another demo stage, or turn the demo off" : "Preview each stage of a game with sample data")}
      >
        <span className="nav-demo-dot" />
        {t("Demo")}
        {stage && " "}
        {stage && <span className="mb-demo-stage">· {t(`${DEMO_STAGE_LABELS[stage].short}||demo stage`)}</span>}
        <Icon name="chevronDown" size={12} className="mb-chev" />
      </button>
      {open && (
        <div ref={menu} id={menuId} className="dd-menu dd-right mb-menu mb-demo-menu" role="menu" aria-label={t("Demo stage")} onKeyDown={onMenuKey}>
          <div className="mb-menu-head" aria-hidden="true">
            {t("Demo stage")}
          </div>
          {item(null, t("Off||demo"))}
          <div className="mb-menu-sep" role="separator" />
          {DEMO_STAGES.map((s) => item(s, t(DEMO_STAGE_LABELS[s].label)))}
        </div>
      )}
    </div>
  );
}

/**
 * How many sections fit next to the "More" button: measured from an invisible copy of the row, and
 * again whenever the row resizes or its items change.
 */
function useFit(count: number, deps: unknown[]) {
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(count);
  useLayoutEffect(() => {
    const el = row.current;
    const m = measure.current;
    if (!el || !m) return;
    const calc = () => {
      const kids = Array.from(m.children) as HTMLElement[];
      const more = kids.pop();
      const gap = parseFloat(getComputedStyle(m).columnGap) || 0;
      const widths = kids.map((k) => k.getBoundingClientRect().width);
      // Bounding boxes on both sides: they agree under the UI-scale zoom (clientWidth does not).
      const avail = el.getBoundingClientRect().width;
      const total = widths.reduce((a, w) => a + w, 0) + gap * Math.max(0, widths.length - 1);
      if (total <= avail + 0.5) return setFit(widths.length);
      const moreW = (more?.getBoundingClientRect().width ?? 70) + gap;
      let used = 0;
      let n = 0;
      for (const w of widths) {
        if (used + w + (n ? gap : 0) + moreW > avail) break;
        used += w + (n ? gap : 0);
        n++;
      }
      setFit(Math.max(1, n));
    };
    calc();
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(calc);
    });
    ro.observe(el);
    // Webfonts change label widths once they load.
    void document.fonts?.ready.then(calc).catch(() => {});
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { row, measure, fit: Math.min(fit, count) };
}

export function Nav() {
  const tab = useApp((s) => s.tab);
  const offered = useApp((s) => s.offered.length + s.statCards.length);
  const version = useApp((s) => s.data?.version);
  const available = useApp(liveTabAvailable);
  const lang = useApp((s) => s.settings.language);
  // The Live game tab: while something is on, and while you're on it (it says "no game" then).
  const showLive = available || tab === "live";
  const items = showLive ? [LIVE, ...SECTIONS] : SECTIONS;
  const { row, measure, fit } = useFit(items.length, [items.length, lang]);
  const shown = items.slice(0, fit);
  const rest = items.slice(fit);
  const badgeFor = (s: Section) => (offered && s.tab === "live" && tab !== "live" ? offered : undefined);
  return (
    <nav className="mb" aria-label={t("Sections")} onMouseDown={dragWindow}>
      <div className="mb-main" ref={row}>
        {shown.map((s) => (
          <MenuItem key={s.tab} s={s} active={isActive(s.tab, tab)} badge={badgeFor(s)} live={s.tab === "live" && available} />
        ))}
        {rest.length > 0 && <MoreMenu items={rest} tab={tab} badgeFor={badgeFor} />}
        <div className="mb-measure" ref={measure} aria-hidden="true" inert>
          {items.map((s) => (
            <MenuItem key={s.tab} s={s} active={false} measure />
          ))}
          <span className="mb-item mb-more-btn">
            <span className="mb-label">{t("More||nav")}</span>
            <Icon name="chevronDown" size={13} />
          </span>
        </div>
      </div>
      <div className="mb-right">
        <DemoMenu />
        <MenuItem s={{ tab: "settings", label: "Settings", icon: "settings" }} active={tab === "settings"} />
        {version && (
          <span className="nav-version mb-patch" title={`Game data ${version}`}>
            {t("Patch")} {displayPatch(version)}
          </span>
        )}
      </div>
    </nav>
  );
}
