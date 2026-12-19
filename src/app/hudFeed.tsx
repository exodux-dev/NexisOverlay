// Main window → HUD layer. The engine runs once, here in the main window; the layer gets a small
// view of what it draws (views/layerView.ts) and renders it without game data of its own.
//
// Sent from the store's own updates (Live Client polls, the 250 ms ability watch, augment scans,
// shop detection, settings, demo stages), never from a timer or an animation frame: the main
// window is often hidden in game and its timers are throttled then. Only the parts that changed are
// sent; the layer asks for the whole view when it (re)loads or is shown again (`request-hud-view`).

import { useEffect, useMemo, useState } from "react";
import * as bridge from "../bridge";
import { rerollAdvice, type AugmentScore } from "../engine/augments";
import { loadingTags as buildLoadingTags } from "../engine/loadingTags";
import { statName } from "../engine/statPicks";
import { hudWakeReason } from "../views/hudLogic";
import { useHudModel, sampleHudModel } from "../views/hudModel";
import { hudOf } from "../views/hudSettings";
import { augmentBadge } from "../views/layerParts";
import { HUD_VIEW_EVENT, HUD_VIEW_REQUEST, type HudViewMessage, type LayerBadge, type LayerView } from "../views/layerView";
import { themeVars, useApp, useDerived, type Settings } from "./store";

/** Gold for a purchase worth looking at the HUD for (wakes a faded HUD). */
const MEANINGFUL_BUY = 800;
const NO_TAGS: LayerView["loadingTags"] = [];

/**
 * Whether this (main) window is on screen. The desktop app tells a hidden window's WebView2 it's
 * hidden (lib.rs `suspend_webview`), so `document.visibilityState` follows the overlay opening and
 * closing. In a browser tab (tests, dev) the main window never sits over the game: always false.
 */
function useMainShown(): boolean {
  const read = () => bridge.isTauri && document.visibilityState === "visible";
  const [shown, setShown] = useState(read);
  useEffect(() => {
    const on = () => setShown(read());
    document.addEventListener("visibilitychange", on);
    on();
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return shown;
}

/** The layer's view of the current state (the same rules the layer used to apply itself). */
export function useLayerView(): LayerView {
  const derived = useDerived();
  const model = useHudModel();
  const data = useApp((s) => s.data);
  const settings = useApp((s) => s.settings);
  const live = useApp((s) => s.live);
  const demo = useApp((s) => s.demo);
  const cards = useApp((s) => s.cards);
  const statCards = useApp((s) => s.statCards);
  const shopOpen = useApp((s) => s.shopOpen);
  const myAugments = useApp((s) => s.myAugments);
  const demoStage = useApp((s) => s.demoStage);
  const profiles = useApp((s) => s.scout.profiles);
  const teamOrder = useApp((s) => s.teamOrder);
  const mainShown = useMainShown();
  // The layout editor's sample follows the stats box options (only the rows switched on).
  const bench = useMemo(() => hudOf(settings).bench, [settings]);
  const benchKey = JSON.stringify(bench);
  const sample = useMemo(() => sampleHudModel(data, bench), [data, benchKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cardsRanked, statOfferRanked } = derived;

  const layerSettings = useMemo(() => layerSettingsFrom(settings), [settings]);
  const theme = useMemo(
    () => ({ vars: themeVars(settings.theme, settings.opacity), preset: settings.theme.preset, density: settings.theme.density }),
    [settings.theme, settings.opacity],
  );

  // Badges under the augment cards on screen, the best one marked when two or more are rated.
  const augmentBadges = useMemo((): LayerBadge[] => {
    const byName = new Map(cardsRanked.map((r) => [r.augment.name, r]));
    const scored = cards.map((c) => ({ c, score: byName.get(c.augment.name) }));
    const rated = scored.filter((x) => x.score);
    const best = rated.length >= 2 ? rated.reduce((a, b) => (b.score!.score > a.score!.score ? b : a)) : undefined;
    return scored.map(({ c, score }) => ({ name: c.augment.name, x: c.x, best: c.augment.name === best?.c.augment.name, ...augmentBadge(score) }));
  }, [cards, cardsRanked]);
  // Stat Anvil: a badge per stat card (left to right), the best for your champion marked.
  const statBadges = useMemo((): LayerBadge[] => {
    const bestName = statOfferRanked.length >= 2 ? statOfferRanked[0]!.card.name : undefined;
    return [...statOfferRanked]
      .sort((a, b) => a.card.x - b.card.x)
      .map((s) => ({ name: s.card.name, x: s.card.x, best: s.card.name === bestName, grade: s.grade, line: { k: "stat", stats: s.card.stats.map(statName) }, reason: s.reason }));
  }, [statOfferRanked]);
  const reroll = useMemo(() => {
    if (!cards.length) return null;
    const byName = new Map(cardsRanked.map((r) => [r.augment.name, r]));
    const advice = rerollAdvice(cards.map((c) => byName.get(c.augment.name)).filter((x): x is AugmentScore => !!x));
    return advice?.reroll ? advice.reason : null;
  }, [cards, cardsRanked]);

  // The demo's sample game counts as the game here (e.g. its Dead / shopping stage).
  const game = live ?? (demo ? derived.game : null);
  const dead = !!game?.me.dead;
  const cardsUp = cards.length > 0 || statCards.length > 0;
  const wake = !!hudWakeReason({
    dead,
    augmentCards: cardsUp,
    // Your next core item, or any real purchase (800 g+) the shop suggests — not a lone component.
    canBuy: !!model.next?.affordable || !!model.shop?.buyNow.some((b) => b.affordable && b.cost >= MEANINGFUL_BUY),
    gameTime: game ? game.gameTime : 0,
  });

  // The loading screen's scouting tags (the demo's loading stage counts too). Not while the overlay
  // is open over the game: they'd be drawn on top of it.
  const loadingGame = live?.loading ? live : demo && demoStage === "loading" ? derived.game : null;
  const loadingTags = useMemo(
    () => (settings.loadingTags && loadingGame && !mainShown ? buildLoadingTags(loadingGame, profiles, teamOrder) : NO_TAGS),
    [settings.loadingTags, loadingGame, profiles, teamOrder, mainShown],
  );

  return {
    settings: layerSettings,
    theme,
    live: live ? { loading: !!live.loading } : null,
    game: game ? { dead, ...(game.respawnIn ? { respawnIn: game.respawnIn } : {}) } : null,
    demo,
    model,
    sample,
    wake,
    shopOpen,
    cards: cards.map((c) => c.augment.name),
    cardsUp,
    augmentBadges,
    statBadges,
    reroll,
    myAugments,
    loadingTags,
  };
}

function layerSettingsFrom(s: Settings): LayerView["settings"] {
  return { language: s.language, hotkeyToggle: s.hotkeyToggle, hotkeyHud: s.hotkeyHud, hotkeyHudEdit: s.hotkeyHudEdit, hudEnabled: s.hudEnabled, scanRegion: s.scanRegion, badgePlacement: s.badgePlacement, hud: hudOf(s) };
}

// ------------------------------------------------------------------ sending

let latest: LayerView | null = null;
/** What the layer has of each part (JSON), to send only what changed. */
let sent: Record<string, string> = {};
/** The objects last serialised (an unchanged reference needs no new JSON). */
let seen: Record<string, unknown> = {};

/** Sends the parts of `view` the layer doesn't have yet (all of them with `full`). */
export function sendView(view: LayerView, full = false): HudViewMessage | null {
  latest = view;
  if (full) {
    sent = {};
    seen = {};
  }
  const first = Object.keys(sent).length === 0;
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(view)) {
    if (k in seen && seen[k] === v) continue;
    seen[k] = v;
    const json = JSON.stringify(v ?? null);
    if (sent[k] === json) continue;
    sent[k] = json;
    patch[k] = v;
  }
  if (!Object.keys(patch).length) return null;
  const msg: HudViewMessage = { full: first, view: patch as Partial<LayerView> };
  void bridge.broadcast(HUD_VIEW_EVENT, msg);
  return msg;
}

/** Mounted once by the main window: keeps the HUD layer's view up to date. */
export function HudFeed() {
  const view = useLayerView();
  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    void bridge
      .on(HUD_VIEW_REQUEST, () => {
        if (latest) sendView(latest, true);
      })
      .then((u) => (alive ? (off = u) : u()));
    return () => {
      alive = false;
      off?.();
    };
  }, []);
  useEffect(() => {
    sendView(view);
  }, [view]);
  return null;
}
