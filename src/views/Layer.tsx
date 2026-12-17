// The "hud" window: a full-monitor, transparent, click-through layer drawn over the game.
// It renders (1) tier badges under the in-game augment cards detected by OCR,
// (2) notices, the level-up arrow and (3) the persistent mini HUD (MiniHud.tsx). The layer is only
// interactive while the on-screen layout editor (LayoutEditor.tsx) is open: it then draws sample
// versions of every piece so each can be dragged into place.
//
// Riot policy: the HUD only shows static reference info (what to build next, the usual
// skill order). It never issues real-time combat prompts.

import { t as tx } from "../i18n";
import { setLanguage, t } from "../i18n";
import { te } from "../i18nText";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { actions, devHooks, getState, registerDemo, useApp, useDerived } from "../app/store";
import { rerollAdvice, type AugmentScore } from "../engine/augments";
import type { OcrMatch } from "../engine/ocrMatch";
import type { StatCardScore } from "../engine/statPicks";
import { MiniHud, useHudEditing, useHudModel } from "./MiniHud";
import { abilitySlotCss, hudOf, type HudLayout } from "./hudSettings";
import * as bridge from "../bridge";
import { collectMask } from "./captureMask";
import { AbilityArrow, Badge, RerollIcon, SAMPLE_CARDS, badgeStyle, noticesStyle } from "./layerParts";
import { LayoutEditor } from "./LayoutEditor";
import "./layer.css";
import { LoadingTags } from "./LoadingTags";

export { HudCard, hudHasContent, sampleHudModel, useHudModel, type HudModel } from "./MiniHud";

// Only in the hud window: Settings imports HudCard from here and must not clobber main's hooks.
if (import.meta.env.DEV && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("view") === "hud") {
  (window as unknown as { __nexis: unknown }).__nexis = { devHooks, actions, registerDemo, getState };
}

const FADE_MS = 320;

/** The badge layout (position shift + size) of the active HUD layout. */
function useBadgeLayout(): HudLayout["badges"] {
  const settingsObj = useApp((s) => s.settings);
  return useMemo(() => hudOf(settingsObj).layout.badges, [settingsObj]);
}

export default function Layer() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("nexis-layer");
    return () => root.classList.remove("nexis-layer");
  }, []);

  // The HUD window has its own copy of the settings: follow the language too (remount on change).
  const lang = useApp((s) => s.settings.language);
  const settingsObj = useApp((s) => s.settings);
  const layout = useMemo(() => hudOf(settingsObj).layout, [settingsObj]);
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
  const inGame = useApp((s) => !!s.live);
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

interface Shown {
  key: string;
  cards: Array<{ card: OcrMatch; score?: AugmentScore }>;
  bestName?: string;
}

function AugmentBadges() {
  const cards = useApp((s) => s.cards);
  const region = useApp((s) => s.settings.scanRegion);
  const badges = useBadgeLayout();
  const placement = useApp((s) => s.settings.badgePlacement);
  const { offeredRanked } = useDerived();

  // Keep the last set of cards on screen while it fades out.
  const [shown, setShown] = useState<Shown | null>(null);
  const [visible, setVisible] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    window.clearTimeout(timer.current);
    if (cards.length) {
      const byName = new Map(offeredRanked.map((r) => [r.augment.name, r]));
      const withScores = cards.map((card) => ({ card, score: byName.get(card.augment.name) }));
      const scored = withScores.filter((c) => c.score);
      const best = scored.length >= 2 ? scored.reduce((a, b) => (b.score!.score > a.score!.score ? b : a)) : undefined;
      setShown({ key: cards.map((c) => c.augment.name).join("|"), cards: withScores, bestName: best?.card.augment.name });
      setVisible(true);
    } else {
      setVisible(false);
      timer.current = window.setTimeout(() => setShown(null), FADE_MS);
    }
    return () => window.clearTimeout(timer.current);
  }, [cards, offeredRanked]);

  if (!shown) return null;
  return (
    <div key={shown.key} className={`nl-badges ${visible ? "nl-in" : "nl-out"}`}>
      {shown.cards.map(({ card, score }, i) => (
        <Badge
          key={card.augment.name}
          name={card.augment.name}
          score={score}
          best={card.augment.name === shown.bestName}
          style={{ ...badgeStyle(region, card.x, badges, placement), animationDelay: `${i * 70}ms` }}
        />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ stat badges

/** Stat Anvil offer: a badge under each stat card, the best one for your champion highlighted. */
function StatBadges() {
  const region = useApp((s) => s.settings.scanRegion);
  const badges = useBadgeLayout();
  const placement = useApp((s) => s.settings.badgePlacement);
  const { statOfferRanked } = useDerived();
  const [shown, setShown] = useState<StatCardScore[] | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (statOfferRanked.length) {
      setShown(statOfferRanked);
      setVisible(true);
      return;
    }
    setVisible(false);
    const id = window.setTimeout(() => setShown(null), FADE_MS);
    return () => window.clearTimeout(id);
  }, [statOfferRanked]);
  if (!shown) return null;
  const bestName = shown.length >= 2 ? shown[0].card.name : undefined;
  const ordered = [...shown].sort((a, b) => a.card.x - b.card.x);
  return (
    <div key={ordered.map((s) => s.card.name).join("|")} className={`nl-badges nl-stat-badges ${visible ? "nl-in" : "nl-out"}`}>
      {ordered.map((s, i) => (
        <Badge
          key={s.card.name}
          name={s.card.name}
          stat={s}
          best={s.card.name === bestName}
          style={{ ...badgeStyle(region, s.card.x, badges, placement), animationDelay: `${i * 70}ms` }}
        />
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
  const cards = useApp((s) => s.cards);
  const { offeredRanked } = useDerived();
  const advice = useMemo(() => {
    if (!cards.length) return null;
    const byName = new Map(offeredRanked.map((r) => [r.augment.name, r]));
    return rerollAdvice(cards.map((c) => byName.get(c.augment.name)).filter((x): x is AugmentScore => !!x));
  }, [cards, offeredRanked]);
  // Keep the last hint on screen while it fades out with the badges.
  const [shown, setShown] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const reason = advice?.reroll ? advice.reason : null;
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
  const cards = useApp((s) => s.cards);
  const enabled = useApp((s) => hudOf(s.settings).pickReminder);
  const hotkey = useApp((s) => s.settings.hotkeyToggle);
  const [shownFor, setShownFor] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const last = useRef("");
  const timers = useRef<number[]>([]);
  const key = cards.map((c) => c.augment.name).sort().join("|");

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

  const picked = useApp((s) => !!shownFor && shownFor.split("|").some((n) => s.myAugments.includes(n)));
  if (!shownFor || picked) return null;
  return (
    <TopNotice>
      <div className={`nl-pick-reminder ${visible ? "nl-in" : "nl-out"}`} role="status">
        {t("Mark your augment pick in Nexis")} · <b>{hotkey}</b>
      </div>
    </TopNotice>
  );
}

// ------------------------------------------------------------------ picked notice

/** "✓ Picked <augment>" for a few seconds whenever an augment is added (detected or marked in the app). */
function PickedNotice() {
  const mine = useApp((s) => s.myAugments);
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
  const settingsObj = useApp((s) => s.settings);
  const hud = useMemo(() => hudOf(settingsObj), [settingsObj]);
  const live = useApp((s) => s.live);
  const model = useHudModel();
  const key = model.skill?.levelUp;
  if (!hud.levelArrows || !live || live.loading || !key) return null;
  return <AbilityArrow slot={abilitySlotCss(hud, key)} label={key} />;
}

/**
 * Settings → Diagnostics "Preview on HUD": outlines the scan region and draws sample badges where
 * real ones would appear, so the region / badge offset can be tuned against the actual game screen.
 */
function CalibrationPreview() {
  const [on, setOn] = useState(false);
  const region = useApp((s) => s.settings.scanRegion);
  const badges = useBadgeLayout();
  const placement = useApp((s) => s.settings.badgePlacement);
  const settingsObj = useApp((s) => s.settings);
  const hud = useMemo(() => hudOf(settingsObj), [settingsObj]);
  const realCards = useApp((s) => s.cards.length > 0);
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

