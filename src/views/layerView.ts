// What the main window sends the HUD layer (the "hud" window). The main window runs the engine
// once (live game, build plan, augment / stat ratings, OCR matching) and turns everything the layer
// draws into this small, serialisable view; the layer only renders it. See app/hudFeed.ts (sender)
// and app/layerStore.ts (receiver).
//
// Light on purpose: the layer imports this, so nothing here may pull in the engine or static data.

import { LANGUAGES, type Lang } from "../i18n";
import type { HudModel } from "./MiniHud";
import { normalizeHud, type HudSettings } from "./hudSettings";
import type { LoadingPlayerTags } from "./loadingTagSpot";

/** Main → HUD: the view changed (only the changed top-level keys, unless `full`). */
export const HUD_VIEW_EVENT = "hud-view";
/** HUD → main: send the whole view again (the layer (re)loaded or came back from being hidden). */
export const HUD_VIEW_REQUEST = "request-hud-view";

export interface HudViewMessage {
  full: boolean;
  view: Partial<LayerView>;
}

/** The settings the layer reads (the main window owns loading / migrating settings). */
export interface LayerSettings {
  language: Lang;
  hotkeyToggle: string;
  hotkeyHud: string;
  hotkeyHudEdit: string;
  hudEnabled: boolean;
  scanRegion: { x: number; y: number; w: number; h: number };
  badgePlacement: "above" | "below";
  hud: HudSettings;
}

/** Defaults for the fields above (must match DEFAULT_SETTINGS in app/store.ts; a test checks). */
export const LAYER_DEFAULTS: Omit<LayerSettings, "hud"> = {
  language: "en",
  hotkeyToggle: "`",
  hotkeyHud: "Ctrl+Shift+H",
  hotkeyHudEdit: "Ctrl+Shift+L",
  hudEnabled: true,
  scanRegion: { x: 0.14, y: 0.16, w: 0.72, h: 0.46 },
  badgePlacement: "above",
};

/**
 * The layer's settings straight from the stored file: only used until the main window's first
 * view arrives (and by the layer opened on its own, e.g. the layout editor in a browser).
 */
export function layerSettingsOf(raw: Record<string, unknown>): LayerSettings {
  const r = raw as Partial<LayerSettings>;
  const region = r.scanRegion;
  const okRegion = !!region && (["x", "y", "w", "h"] as const).every((k) => typeof region[k] === "number");
  return {
    language: LANGUAGES.some((l) => l.value === r.language) ? (r.language as Lang) : LAYER_DEFAULTS.language,
    hotkeyToggle: typeof r.hotkeyToggle === "string" ? r.hotkeyToggle : LAYER_DEFAULTS.hotkeyToggle,
    hotkeyHud: typeof r.hotkeyHud === "string" ? r.hotkeyHud : LAYER_DEFAULTS.hotkeyHud,
    hotkeyHudEdit: typeof r.hotkeyHudEdit === "string" ? r.hotkeyHudEdit : LAYER_DEFAULTS.hotkeyHudEdit,
    hudEnabled: typeof r.hudEnabled === "boolean" ? r.hudEnabled : LAYER_DEFAULTS.hudEnabled,
    scanRegion: okRegion ? region! : LAYER_DEFAULTS.scanRegion,
    badgePlacement: r.badgePlacement === "below" ? "below" : "above",
    hud: normalizeHud(r.hud),
  };
}

/** The theme's CSS variables, applied on the layer's root like the main window applies its own. */
export interface LayerTheme {
  vars: Record<string, string>;
  preset: string;
  density: string;
}

/** One line of a tier badge under an augment / stat card. */
export type BadgeLine =
  | { k: "wr"; rate: number; metric?: "win" | "top4"; pickRate?: number; games: number; source: string }
  | { k: "stat"; stats: string[] }
  | { k: "score"; score: number }
  | { k: "text"; text: string }
  | { k: "none" };

export interface BadgeData {
  grade: string;
  line: BadgeLine;
  /** English engine sentence (translated by the layer). */
  reason?: string;
}

/** A badge under a card on screen: `x` is the card's centre across the scan region (0..1). */
export interface LayerBadge extends BadgeData {
  name: string;
  x: number;
  best: boolean;
}

export interface LayerView {
  settings: LayerSettings;
  theme: LayerTheme | null;
  /** A real game (Live Client API), not the demo. */
  live: { loading: boolean } | null;
  /** The game the HUD panel follows: the real one, else the demo's sample game. */
  game: { dead: boolean; respawnIn?: number } | null;
  demo: boolean;
  /** The mini HUD's content, and sample content for the layout editor. */
  model: HudModel;
  sample: HudModel;
  /** The game reports a reason to look (dead, cards up, something to buy, game start): no fade. */
  wake: boolean;
  shopOpen: boolean;
  /** Augment cards on screen (names, left to right). */
  cards: string[];
  /** Augment or Stat Anvil cards on screen. */
  cardsUp: boolean;
  augmentBadges: LayerBadge[];
  statBadges: LayerBadge[];
  /** Why a reroll is worth it, while a weak offer is on screen. */
  reroll: string | null;
  myAugments: string[];
  /** Scouting tags on the loading screen (empty when it isn't up or the setting is off). */
  loadingTags: LoadingPlayerTags[];
}
