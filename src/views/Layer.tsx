// The "hud" window: a full-monitor, transparent, click-through layer drawn over the game.
// It renders (1) tier badges under the in-game augment cards detected by OCR,
// (2) notices, the level-up arrow and (3) the persistent mini HUD (MiniHud.tsx). The layer is only
// interactive while the on-screen layout editor (LayoutEditor.tsx) is open: it then draws sample
// versions of every piece so each can be dragged into place.
//
// Riot policy: the HUD only shows static reference info (what to build next, the usual
// skill order). It never issues real-time combat prompts.

import { keyLabel } from "../ui/keyLabel";
import { t as tx } from "../i18n";
import { setLanguage, t } from "../i18n";
import { te } from "../i18nText";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { getLayerState, layerActions, useLayer } from "../app/layerStore";
import { MiniHud, useHudEditing } from "./MiniHud";
import { abilitySlotCss, type HudLayout } from "./hudSettings";
import * as bridge from "../bridge";
import { collectMask } from "./captureMask";
import { AbilityArrow, Badge, RerollIcon, SAMPLE_CARDS, badgeStyle, noticesStyle } from "./layerParts";
import type { LayerBadge } from "./layerView";
import { LayoutEditor } from "./LayoutEditor";
import "./layer.css";
import { LoadingTags } from "./LoadingTags";

export { initLayer } from "../app/layerStore";

// The layer has no engine: everything it draws comes from the main window's view (layerView.ts).
if (import.meta.env.DEV && typeof window !== "undefined") {
  (window as unknown as { __nexis: unknown }).__nexis = { actions: layerActions, getState: getLayerState };
}

const NO_BADGES: LayerBadge[] = [];
const NO_NAMES: string[] = [];

const FADE_MS = 320;

/** The badge layout (position shift + size) of the active HUD layout. */
function useBadgeLayout(): HudLayout["badges"] {
  return useLayer((s) => s.settings.hud.layout.badges);
}

export default function Layer() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("nexis-layer");
    return () => root.classList.remove("nexis-layer");
  }, []);

  // The HUD window has its own copy of the settings: follow the language too (remount on change).
  const lang = useLayer((s) => s.settings.language);
  const layout = useLayer((s) => s.settings.hud.layout);
  const editing = useHudEditing();
  setLanguage(lang);
  // Badge size (and the notices, which share its unit) comes from the HUD layout.
  const rootStyle = { "--badge-scale": String(layout.badges.scale) } as CSSProperties;
  return (
    <div className="nl-root" aria-hidden={editing ? undefined : "true"} key={lang} style={rootStyle}>
      <CaptureMask />
      {editing ? (
        <LayoutEditor />
      ) : (
        <>
          <AugmentBadges />
          <StatBadges />
          {/* One row at the top center: never stacks down into the badges (720p is tight). */}
          <div className="nl-top-notices" style={noticesStyle(layout.notices)}>
            <PickReminder />
            <PickedNotice />
            <RerollNotice />
          </div>
          <LevelUpArrow />
          <LoadingTags />
          <CalibrationPreview />
          <MiniHud />
        </>
      )}
    </div>
  );
}

/** Tells the backend where we draw (a few times a second, only when it changed). */
function CaptureMask() {
  // The slow interval (style-only animations) runs only in a game; outside one, changes still
  // come through the MutationObserver (e.g. the calibration preview), so it costs nothing idle.
  const inGame = useLayer((s) => !!s.view?.live);
  useEffect(() => {
    if (!bridge.isTauri) return;
    let last = "";
    const tick = () => {
      const root = document.querySelector(".nl-root");
      if (!root) return;
      const rects = collectMask(root, window.innerWidth, window.innerHeight);
      const key = JSON.stringify(rects);
      if (key !== last) {
        last = key;
        void bridge.setCaptureMask(rects).catch(() => {});
      }
    };
    tick();
    // Right away when something appears or moves (a new badge must be masked before the next
    // scan), plus a slow interval for animations that only change styles.
    let raf = 0;
    const soon = () => {
      if (!raf) raf = requestAnimationFrame(() => ((raf = 0), tick()));
    };
    const obs = new MutationObserver(soon);
    const root = document.querySelector(".nl-root");
    if (root) obs.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "class"] });
    const id = inGame ? window.setInterval(tick, 400) : 0;
    return () => {
      if (id) window.clearInterval(id);
      obs.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [inGame]);
  return null;
}

// ------------------------------------------------------------------ augment badges

/** Keeps the last badges on screen while they fade out. */
function useFading(list: LayerBadge[]): { shown: LayerBadge[] | null; visible: boolean } {
  const [shown, setShown] = useState<LayerBadge[] | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (list.length) {
      setShown(list);
      setVisible(true);
      return;
    }
    setVisible(false);
    const id = window.setTimeout(() => setShown(null), FADE_MS);
    return () => window.clearTimeout(id);
  }, [list]);
  return { shown, visible };
}

function AugmentBadges() {
  const list = useLayer((s) => s.view?.augmentBadges ?? NO_BADGES);
  const region = useLayer((s) => s.settings.scanRegion);
  const badges = useBadgeLayout();
  const placement = useLayer((s) => s.settings.badgePlacement);
  const { shown, visible } = useFading(list);
  if (!shown) return null;
  return (
    <div key={shown.map((b) => b.name).join("|")} className={`nl-badges ${visible ? "nl-in" : "nl-out"}`}>
      {shown.map((b, i) => (
        <Badge key={b.name} name={b.name} data={b} best={b.best} style={{ ...badgeStyle(region, b.x, badges, placement), animationDelay: `${i * 70}ms` }} />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ stat badges

/** Stat Anvil offer: a badge under each stat card, the best one for your champion highlighted. */
function StatBadges() {
  const list = useLayer((s) => s.view?.statBadges ?? NO_BADGES);
  const region = useLayer((s) => s.settings.scanRegion);
  const badges = useBadgeLayout();
  const placement = useLayer((s) => s.settings.badgePlacement);
  const { shown, visible } = useFading(list);
  if (!shown) return null;
  return (
    <div key={shown.map((b) => b.name).join("|")} className={`nl-badges nl-stat-badges ${visible ? "nl-in" : "nl-out"}`}>
      {shown.map((b, i) => (
        <Badge key={b.name} name={b.name} data={b} best={b.best} style={{ ...badgeStyle(region, b.x, badges, placement), animationDelay: `${i * 70}ms` }} />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ top notices

/** Reroll hint + pick reminder: side by side at the top center, away from the cards and their buttons. */
function TopNotice({ children }: { children: ReactNode }) {
  return <div className="nl-top-notice">{children}</div>;
}

/** "Consider a reroll" while a weak offer is on screen (static evaluation: Mayhem lets you reroll). */
function RerollNotice() {
  const reason = useLayer((s) => s.view?.reroll ?? null);
  // Keep the last hint on screen while it fades out with the badges.
  const [shown, setShown] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (reason) {
      setShown(reason);
      setVisible(true);
      return;
    }
    setVisible(false);
    const id = window.setTimeout(() => setShown(null), FADE_MS);
    return () => window.clearTimeout(id);
  }, [reason]);
  if (!shown) return null;
  return (
    <TopNotice>
      <div className={`nl-reroll ${visible ? "nl-in" : "nl-out"}`}>
        <RerollIcon />
        {t("Consider a reroll")}
        <small>{te(shown.replace(/ — consider rerolling\.$| — a reroll will likely do better\.$/, ""))}</small>
      </div>
    </TopNotice>
  );
}

// ------------------------------------------------------------------ pick reminder

/** How long the "mark your pick" reminder stays up after an augment offer is detected. */
export const PICK_REMINDER_MS = 8000;

/**
 * Nexis can't see which card you click (that would mean watching your mouse), so a new offer
 * shows a short reminder to mark the pick in the app. Once per offer (a reroll is a new offer).
 */
function PickReminder() {
  const cards = useLayer((s) => s.view?.cards ?? NO_NAMES);
  const enabled = useLayer((s) => s.settings.hud.pickReminder);
  const hotkey = useLayer((s) => s.settings.hotkeyToggle);
  const [shownFor, setShownFor] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const last = useRef("");
  const timers = useRef<number[]>([]);
  const key = [...cards].sort().join("|");

  // Timers live in a ref: the cards leaving the screen must not cancel the hide (fixed duration).
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  useEffect(() => {
    if (!enabled || !key || key === last.current) return;
    last.current = key;
    timers.current.forEach((t) => window.clearTimeout(t));
    setShownFor(key);
    setVisible(true);
    timers.current = [window.setTimeout(() => setVisible(false), PICK_REMINDER_MS), window.setTimeout(() => setShownFor(null), PICK_REMINDER_MS + FADE_MS)];
  }, [key, enabled]);

  const picked = useLayer((s) => !!shownFor && shownFor.split("|").some((n) => !!s.view?.myAugments.includes(n)));
  if (!shownFor || picked) return null;
  return (
    <TopNotice>
      <div className={`nl-pick-reminder ${visible ? "nl-in" : "nl-out"}`} role="status">
        {t("Mark your augment pick in Nexis")} · <b>{keyLabel(hotkey)}</b>
      </div>
    </TopNotice>
  );
}

// ------------------------------------------------------------------ picked notice

/** "✓ Picked <augment>" for a few seconds whenever an augment is added (detected or marked in the app). */
function PickedNotice() {
  const mine = useLayer((s) => s.view?.myAugments ?? NO_NAMES);
  const prev = useRef<string[] | null>(null);
  const [name, setName] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  // The HUD window can start mid-game: the main window's first sync isn't a new pick.
  const mountedAt = useRef(Date.now());
  useEffect(() => {
    const before = prev.current;
    prev.current = mine;
    if (!before || Date.now() - mountedAt.current < 3000) return; // first render / initial sync: nothing new
    const added = mine.find((a) => !before.includes(a));
    if (!added) return;
    setName(added);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setName(null), 4000);
  }, [mine]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (!name) return null;
  return (
    <TopNotice>
      <div className="nl-pick-reminder nl-picked nl-in" role="status">
        ✓ {t("Picked")} <b>{name}</b>
      </div>
    </TopNotice>
  );
}

// ------------------------------------------------------------------ level-up arrow

/**
 * A glowing arrow over League's own ability bar on the ability your build levels next, while a
 * skill point is waiting (like other companion apps). Position from the calibration in Settings.
 */
function LevelUpArrow() {
  const hud = useLayer((s) => s.settings.hud);
  const live = useLayer((s) => s.view?.live);
  const key = useLayer((s) => s.view?.model.skill?.levelUp);
  if (!hud.levelArrows || !live || live.loading || !key) return null;
  return <AbilityArrow slot={abilitySlotCss(hud, key)} label={key} />;
}

/**
 * Settings → Diagnostics "Preview on HUD": outlines the scan region and draws sample badges where
 * real ones would appear, so the region / badge offset can be tuned against the actual game screen.
 */
function CalibrationPreview() {
  const [on, setOn] = useState(false);
  const region = useLayer((s) => s.settings.scanRegion);
  const badges = useBadgeLayout();
  const placement = useLayer((s) => s.settings.badgePlacement);
  const hud = useLayer((s) => s.settings.hud);
  const realCards = useLayer((s) => !!s.view?.cards.length);
  useEffect(() => {
    let alive = true;
    let off: (() => void) | undefined;
    void bridge
      .on<boolean>("hud-preview", (v) => setOn(!!v))
      .then((u) => {
        if (!alive) return u();
        off = u;
        void bridge.getHudPreview().then((v) => alive && setOn(v)).catch(() => {});
      });
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  if (!on) return null;
  return (
    <div className="nl-calib">
      <div className="nl-calib-region" style={{ left: `${region.x * 100}vw`, top: `${region.y * 100}vh`, width: `${region.w * 100}vw`, height: `${region.h * 100}vh` }}>
        <span>{tx("Nexis scan region \u2014 augment names must be inside")}</span>
      </div>
      {(["Q", "W", "E", "R"] as const).map((k) => (
        <AbilityArrow key={k} slot={abilitySlotCss(hud, k)} label={k} sample />
      ))}
      {!realCards &&
        SAMPLE_CARDS.map((x, i) => (
          <Badge key={i} name={`Sample augment ${i + 1}`} best={false} style={badgeStyle(region, x, badges, placement)} />
        ))}
    </div>
  );
}

