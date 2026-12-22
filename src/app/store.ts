// Central app state. A tiny external store (no state library) + React hooks.
// The UI reads state with `useApp(selector)` and derived recommendations with `useDerived()`.

import { LANGUAGES, type Lang } from "../i18n";
import { createContext, createElement, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import * as bridge from "../bridge";
import { AUGMENTS, findAugment, rankAugments, registerArenaAugments, registerAugments, setAugmentPool, type AugmentScore, type GlobalAugmentStat } from "../engine/augments";
import { AUGMENTS_URL, championUrl, parseAugmentTable, parseChampionPage, toChampionStats } from "../engine/sources/hexmayhem";
import { mergeOpggChampion, opggChampionUrl, opggPosition, opggRunePages, opggToChampionStats, parseOpggChampionPage, withOpggRunes, type OpggMode } from "../engine/sources/opgg";
import { loadProfile, opggRegionFromPlatform, profileUrl, type PlayerProfile, type RecentGame } from "../engine/sources/opggProfile";
import { parseLcuHistory, withLcuHistory } from "../engine/sources/lcuHistory";
import { itemMapFor, setItemMap } from "../engine/staticData";
import { arenaStatsProvider } from "../engine/sources/arena";
import { COMBOS_URL, parseCombos, type AugmentCombo } from "../engine/sources/combos";
import { appendIntel, buildChanges, diffSnapshots, type IntelEvent } from "../engine/intel";
import { scoreboardPower, type TeamPower } from "../engine/power";
import { toast } from "../ui/Toasts";
import { HUD_DEFAULTS, HUD_FULL_WIDGETS, activeHudPreset, hudPreset, migrateBadgeLayout, normalizeHud, type HudSettings } from "../views/hudSettings";
import { parseTierList, tierListPatch, tierListUrl, type ChampionTierRow, type TierPosition } from "../engine/sources/tierlists";
import { recordTierSnapshot } from "./tierHistory";
import { browserOffline, isNetworkError } from "./net";
import { recommendBuild, type BuildPlan } from "../engine/build";
import { buildItemSetBlocks, buildRunePage, itemSetTitle } from "../engine/importLeague";
import { mergeChoice, migrateChoice, needsMigration, runeKey, runeOptions, spellKey, spellOptions, type BuildChoice, type ChoiceValue } from "../engine/options";
import { personalChampionStats } from "../engine/history";
import { patchOf } from "../engine/profile";
import { stepTimeline, type GameTimeline, type TimelineRecorder } from "../engine/timeline";
import { datasetMode, historyForMode, modeFromGameMode, type GameModeKind } from "../engine/mode";
import { activeRoles, applyRoles, assignRole, NO_OVERRIDES, playerKey, roleGameKey, type RoleOverrides } from "../engine/roles";
import type { Lane } from "../engine/power";
import { NEW_TRACKER, stepPick, type PickTracker } from "../engine/pickDetect";
import { decodeBuild } from "../engine/shareCode";
import { pickUpdate, shownUpdate, type ReleaseLite, type UpdateOffer } from "../engine/update";
import { fetchClientGames, parseClientHistory, sameGame } from "../engine/clientHistory";
import { eogRecordIndex, parseEogBlock, withEog, type EogGame } from "../engine/eogStats";
import { normalizeSession, sessionHasPicks, sessionIdentity, sessionMatches, sessionSignature, SESSION_VERSION, type SavedSession } from "../engine/gameSession";
import { defaultWebSource, fallbackNotice, resolveSource, selectedSource, sourcesForMode, type DataSourceId, type SourceResolution } from "../engine/dataSource";
import { parseLiveGame, type AllGameDataRaw } from "../engine/live";
import { stabilizeSnapshot } from "../engine/liveStable";
import { matchAugments, type OcrLine, type OcrMatch } from "../engine/ocrMatch";
import { isShopScreen } from "../engine/shopScreen";
import { isStatOffer, matchStatCards, rankStatCards, rankStats, type StatCard, type StatCardScore, type StatScore } from "../engine/statPicks";
import { findChampion, loadStaticData } from "../engine/staticData";
import { analyzeEnemies, type ThreatReport } from "../engine/threat";
import { applyVariant, pickVariant, variantsFor, type BuildVariant } from "../engine/variants";
import { guideFor, levelSequence, matchupAdvice, skillPlanFor, type ChampionGuide, type CoachAdvice, type SkillKey, type SkillPlan } from "../engine/guide";
import { loadChampionDetail, loadChampionSpells, type ChampionDetail } from "../engine/staticData";
import { shopAdvice, type ShopAdvice } from "../engine/phase";
import type { ChampionSpell } from "../engine/types";
import { useEffect, useState } from "react";
import type { Champion, ChampionStats, GameSnapshot, MatchRecord, PlayerState, Playstyle, StaticData, StatsDataset } from "../engine/types";

export type Tab = "live" | "champselect" | "home" | "build" | "augments" | "guide" | "tiers" | "enemies" | "history" | "overlays" | "settings";
/** Sections of the Champions page. */
export type ChampSection = "build" | "augments" | "counters" | "guide";

/** Pages where you change settings: champ select or a game starting never pulls you away from them
 *  (unless the page was only restored from the last session and not opened since). */
const keepsTab = (tab: Tab) => !tabRestored && (tab === "settings" || tab === "overlays");

// ------------------------------------------------------------------ last page (ui.json)

/** Where the main window was when it closed: page, Champions section, Profile tab, Settings section. */
export interface UiPlace {
  tab?: Tab;
  champSection?: ChampSection;
  profileTab?: string;
  settingsSection?: string;
  /** Post-game / match Stats: everyone's table shown under your stats. */
  eogShowAll?: boolean;
}
const UI_STORE = "ui.json";
/** Pages reopened at startup (the Live game page needs a game, so it never is). */
const RESTORABLE_TABS: readonly Tab[] = ["home", "build", "augments", "guide", "tiers", "history", "overlays", "settings"];
const CHAMP_SECTIONS: readonly ChampSection[] = ["build", "augments", "counters", "guide"];
/** The open page came from ui.json and hasn't been picked since: a game starting still takes over. */
let tabRestored = false;
let uiPlace: UiPlace = {};
let uiSaveTimer: ReturnType<typeof setTimeout> | undefined;

/** The saved place, with anything unknown dropped. */
export function cleanUiPlace(raw: unknown): UiPlace {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: UiPlace = {};
  if (RESTORABLE_TABS.includes(r.tab as Tab)) out.tab = r.tab as Tab;
  if (CHAMP_SECTIONS.includes(r.champSection as ChampSection)) out.champSection = r.champSection as ChampSection;
  if (typeof r.profileTab === "string" && r.profileTab.length < 32) out.profileTab = r.profileTab;
  if (typeof r.settingsSection === "string" && r.settingsSection.length < 32) out.settingsSection = r.settingsSection;
  if (typeof r.eogShowAll === "boolean") out.eogShowAll = r.eogShowAll;
  return out;
}

/** Remember part of the place (written shortly after, once per burst of changes). Main window only. */
function rememberPlace(patch: UiPlace) {
  if (currentView !== "main") return;
  uiPlace = { ...uiPlace, ...patch };
  clearTimeout(uiSaveTimer);
  uiSaveTimer = setTimeout(() => void bridge.saveStore(UI_STORE, uiPlace).catch(() => {}), 250);
}

/** The page on show was restored from the last session and not picked since (a game may take over). */
export const tabIsRestored = () => tabRestored;

export type { GameModeKind } from "../engine/mode";
export { modeFromGameMode } from "../engine/mode";
export const MODE_LABEL: Record<GameModeKind, string> = { mayhem: "ARAM: Mayhem", aram: "ARAM", sr: "Summoner's Rift", arena: "Arena" };

export const BUILD = {
  sha: typeof __BUILD_SHA__ === "string" ? __BUILD_SHA__ : "dev",
  date: typeof __BUILD_DATE__ === "string" ? __BUILD_DATE__ : "",
  version: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "",
};
export const REPO_URL = "https://github.com/exodux-dev/NexisOverlay";

export interface TierListState {
  rows?: ChampionTierRow[];
  status: "loading" | "ok" | "error";
  error?: string;
  patch?: string;
  fetchedAt?: number;
}

export type UpdateInfo = UpdateOffer;

export interface ClientInfo {
  phase?: string | null;
  gameMode?: string | null;
  queueId?: number | null;
  region?: string | null;
  platformId?: string | null;
}

export type ThemePreset = "nexis" | "league" | "midnight" | "hextech" | "void" | "crimson" | "frost" | "light";

export interface ThemeSettings {
  preset: ThemePreset;
  accent: string; // hex; "" = preset default
  scale: number; // UI scale 0.85..1.25
  density: "comfortable" | "compact";
  badgeScale: number; // in-game augment badge size 0.75..1.5
  radius: number; // corner radius px 6..20
}

export const THEME_PRESETS: Record<ThemePreset, { label: string; bg: string; panel: string; text: string; muted: string; accent: string; accent2: string; light?: boolean }> = {
  // Default: neutral graphite with a violet accent and teal highlights.
  nexis: { label: "Nexis", bg: "12,13,17", panel: "22,24,31", text: "#eceef3", muted: "#8a90a2", accent: "#8b7cff", accent2: "#2dd4bf" },
  // "Classic": matches the League client (hextech black/navy, gold frames, cyan accents).
  league: { label: "Classic", bg: "1,10,19", panel: "9,20,40", text: "#f0e6d2", muted: "#a09b8c", accent: "#c8aa6e", accent2: "#0ac8b9" },
  midnight: { label: "Midnight", bg: "10,13,22", panel: "19,24,38", text: "#e8ecf4", muted: "#8b95a8", accent: "#2dd4bf", accent2: "#facc15" },
  hextech: { label: "Hextech", bg: "8,14,22", panel: "14,26,36", text: "#f0e6d2", muted: "#a09b8c", accent: "#c8aa6e", accent2: "#0ac8b9" },
  void: { label: "Void", bg: "14,8,26", panel: "26,16,44", text: "#ece6ff", muted: "#9d93b8", accent: "#a855f7", accent2: "#f472b6" },
  crimson: { label: "Crimson", bg: "20,8,10", panel: "34,14,18", text: "#fde8e8", muted: "#b39595", accent: "#f43f5e", accent2: "#fb923c" },
  frost: { label: "Frost", bg: "8,16,28", panel: "14,28,46", text: "#e6f4ff", muted: "#8fa9c2", accent: "#38bdf8", accent2: "#a5f3fc" },
  light: { label: "Daylight", bg: "244,246,250", panel: "255,255,255", text: "#141824", muted: "#5d6678", accent: "#0d9488", accent2: "#d97706", light: true },
};

export const DEFAULT_THEME: ThemeSettings = { preset: "nexis", accent: "", scale: 1, density: "comfortable", badgeScale: 1, radius: 2 };

/** Hotkeys that clash with common software or League's own binds. */
export const KNOWN_HOTKEY_CONFLICTS: Record<string, string> = {
  "Alt+Z": "NVIDIA GeForce overlay",
  "Alt+F1": "NVIDIA instant replay",
  "Alt+F9": "NVIDIA recording",
  "Alt+F10": "NVIDIA instant replay save",
  "Alt+R": "AMD Radeon overlay / League self-cast",
  "Super+G": "Xbox Game Bar",
  "Super+Alt+R": "Xbox Game Bar recording",
  "Shift+Tab": "Steam overlay",
  "Shift+`": "Discord overlay",
  "Alt+Q": "League self-cast Q",
  "Alt+W": "League self-cast W",
  "Alt+E": "League self-cast E",
  "Alt+D": "League self-cast summoner",
  "Alt+F": "League self-cast summoner",
  "Ctrl+Q": "League level-up Q",
  "Ctrl+W": "League level-up W",
  "Ctrl+E": "League level-up E",
  "Ctrl+R": "League level-up R",
};

export interface Settings {
  /** Your own Riot ID ("Name#TAG") and OP.GG region, remembered on this PC from the game / client (for "Copy OP.GG link"). */
  myRiotId?: string;
  myRegion?: string;
  hotkeyToggle: string;
  hotkeyScan: string;
  hotkeyHud: string;
  /** Toggles the in-game HUD layout editor (drag / resize the mini HUD). */
  hotkeyHudEdit: string;
  hudEnabled: boolean;
  playstyle: Playstyle;
  statsUrl: string;
  /** Use public HexMayhem stats (win/pick rates, builds, skill orders, augment tiers). */
  webStats: boolean;
  /** Last champion auto-detected in champ select / a live game (used when no game is running). */
  lastChampion: string;
  /** In-game mini HUD layout + modules. */
  hud: HudSettings;
  /** Open the overlay automatically when champ select starts. */
  autoShowChampSelect: boolean;
  /** Champ select opens the full overlay instead of the compact side view. */
  champSelectFull: boolean;
  /** Live game page during a game: the players (teams, damage split) first, or your build first. */
  liveOrder: "players" | "build";
  /** Launch to the tray without opening the window (it still opens in champ select / by hotkey). */
  startHidden: boolean;
  /** Hide the overlay when the game starts (so it's never over your screen at spawn). */
  autoHideInGame: boolean;
  /** Show a post-game summary after each game. */
  showPostGame: boolean;
  /** Draw each player's scouting tags on the loading screen (HUD layer). */
  loadingTags: boolean;
  /** "auto" follows the queue you're in; otherwise forced. */
  mode: "auto" | GameModeKind;
  /** Last auto-detected mode (used when not in a lobby/game). */
  lastMode: GameModeKind;
  leaguePath: string;
  scanRegion: { x: number; y: number; w: number; h: number };
  startGold: number;
  opacity: number; // 0.6..1 overlay background opacity (see-through window only)
  /** Transparent main window (the game shows through). Off = solid window: much cheaper to draw,
   *  so the mouse stays smooth over it. Takes effect after a restart. */
  seeThroughWindow: boolean;
  /** Leave every Nexis window out of screenshots / recordings (Windows 10 2004+; off by default). */
  hideFromCapture: boolean;
  autoDetectAugments: boolean; // OCR the augment cards automatically while in game
  badgeOffset: number; // extra vertical offset (fraction of screen) for the in-game tier badges
  /** Tier badges above the augment cards (default: clear of the reroll buttons) or below them. */
  badgePlacement: "above" | "below";
  /** Each mode keeps its own in-game HUD layout (`hud` is the active one, see hudSwap). */
  hudPerMode: boolean;
  /** Stored HUD layouts of the modes not currently active. */
  hudByMode: Partial<Record<GameModeKind, HudSettings>>;
  /** Optional Discord status (off by default; needs your own Discord application ID). */
  discord: { enabled: boolean; appId: string };
  /** UI language (see i18n.ts). */
  language: Lang;
  /** Keep the main window above every other window (the in-game HUD is always on top). */
  alwaysOnTop: boolean;
  /** Summoner's Rift role picked on the Build tab ("" = auto: champ select, else the main role). */
  srRole: string;
  /** Hide player names / Riot IDs everywhere (safe to show on stream). */
  streamerMode: boolean;
  /** A release version the user chose to skip ("" = none). */
  skipUpdate: string;
  /** "Don't show again" on the notice that League runs in exclusive fullscreen. */
  fullscreenNoticeOff: boolean;
  /** History: include games imported from the League client's match history. */
  showClientGames: boolean;
  /** Cards the user collapsed (Card collapseId), e.g. "build.boots". */
  collapsedCards: string[];
  /** Mark your augment pick automatically when only the chosen card is left on screen. */
  detectPicks: boolean;
  /** Read the screen for League's shop window, so the HUD shows what to buy only while you shop. */
  shopDetect: boolean;
  theme: ThemeSettings;
  /** Chosen build style per champion id (see engine/variants.ts). */
  buildStyles: Record<string, string>;
  /** Opt-in "Import to League" (the only feature that writes to the League *client*). All off by default. */
  leagueImport: LeagueImportSettings;
  /** Main window can't be moved / resized by dragging (size presets still work). */
  windowLocked: boolean;
  /** Starred champions (Data Dragon ids), shown on Home. */
  favorites: string[];
  /** Picked rune page / spells / core / starter / boots option per champion + mode (key: webKey). */
  buildChoices: Record<string, BuildChoice>;
  /** Picked recommendation data source per mode ("auto" when missing). */
  dataSources: Partial<Record<GameModeKind, DataSourceId>>;
  /** Summoner's Rift role fixes for the current game only (ignored once another game starts). */
  roleOverrides: RoleOverrides | null;
}

export interface LeagueImportSettings {
  /** Write the recommended rune page ("Nexis: <champion>") into the League client. */
  runes: boolean;
  /** Write the recommended build as an Item Set ("Nexis: <champion>") into the League client. */
  itemSets: boolean;
  /** Import automatically once per champion when champ select locks one. */
  auto: boolean;
}

export const DEFAULT_LEAGUE_IMPORT: LeagueImportSettings = { runes: false, itemSets: false, auto: false };

export const DEFAULT_SETTINGS: Settings = {
  hotkeyToggle: "`",
  hotkeyScan: "Ctrl+Shift+X",
  hotkeyHud: "Ctrl+Shift+H",
  hotkeyHudEdit: "Ctrl+Shift+L",
  hudEnabled: true,
  playstyle: "auto",
  statsUrl: "https://raw.githubusercontent.com/exodux-dev/NexisOverlay/main/data/stats/aram-mayhem.json",
  webStats: true,
  lastChampion: "",
  mode: "auto",
  lastMode: "mayhem",
  hud: HUD_DEFAULTS,
  autoShowChampSelect: true,
  startHidden: false,
  champSelectFull: false,
  liveOrder: "build",
  autoHideInGame: true,
  showPostGame: true,
  loadingTags: true,
  leaguePath: "",
  scanRegion: { x: 0.14, y: 0.16, w: 0.72, h: 0.46 },
  startGold: 1400,
  opacity: 0.72,
  seeThroughWindow: false,
  hideFromCapture: false,
  autoDetectAugments: true,
  badgeOffset: 0,
  badgePlacement: "above",
  detectPicks: true,
  shopDetect: true,
  streamerMode: false,
  skipUpdate: "",
  fullscreenNoticeOff: false,
  showClientGames: true,
  collapsedCards: [],
  srRole: "",
  alwaysOnTop: false,
  language: "en",
  discord: { enabled: false, appId: "" },
  hudPerMode: false,
  hudByMode: {},
  theme: DEFAULT_THEME,
  buildStyles: {},
  leagueImport: DEFAULT_LEAGUE_IMPORT,
  windowLocked: false,
  favorites: [],
  buildChoices: {},
  dataSources: {},
  roleOverrides: null,
};

/** Merge stored settings with defaults and migrate old values. */
/** The top-level keys whose value differs between two settings objects (what a save sends). */
export function settingsPatch(prev: Partial<Settings> | Record<string, unknown>, next: Partial<Settings> | Record<string, unknown>): Record<string, unknown> {
  const a = prev as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) if (v !== undefined && JSON.stringify(v) !== JSON.stringify(a[k])) out[k] = v;
  return out;
}

export function normalizeSettings(raw: Partial<Settings> | Record<string, unknown>, migrate = false): Settings {
  const r = raw as Partial<Settings>;
  const s: Settings = { ...DEFAULT_SETTINGS, ...r, theme: { ...DEFAULT_THEME, ...(r.theme ?? {}) }, buildStyles: { ...(r.buildStyles ?? {}) }, hud: normalizeHud(r.hud) };
  s.collapsedCards = Array.isArray(r.collapsedCards) ? r.collapsedCards.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
  // Badge position / size moved into the HUD layout (per mode, set in the layout editor): a HUD
  // without its own badge layout takes the old global values over, so nothing moves.
  {
    const legacy = { badgeOffset: r.badgeOffset, badgeScale: (r.theme as Partial<ThemeSettings> | undefined)?.badgeScale };
    s.hud = migrateBadgeLayout(s.hud, r.hud, legacy);
    const byMode = r.hudByMode;
    if (byMode && typeof byMode === "object" && !Array.isArray(byMode)) {
      s.hudByMode = {};
      for (const [k, v] of Object.entries(byMode)) if (v && typeof v === "object") s.hudByMode[k as GameModeKind] = migrateBadgeLayout(normalizeHud(v), v, legacy);
    }
  }
  // v0.1 defaults collided with the NVIDIA overlay (Alt+Z) — move stored *old defaults* off it,
  // once, at startup (a user who deliberately picks Alt+Z later keeps it).
  // The HUD's default got leaner (next buy, skills, augments): a HUD whose widgets were never
  // changed from the old defaults switches once; a customized one is left alone.
  if (migrate && !(r as { hudV2?: boolean }).hudV2) {
    (s as Settings & { hudV2?: boolean }).hudV2 = true;
    const h = (r.hud ?? {}) as Partial<HudSettings>;
    const untouched = Object.entries(HUD_FULL_WIDGETS).every(([k, v]) => (h[k as keyof HudSettings] ?? v) === v);
    if (untouched) s.hud = normalizeHud({ ...s.hud, ...hudPreset("standard") });
  }
  // Standard got slimmer (no header, no titles, augments off): a HUD still on the old Standard
  // moves to the new one once; a customized HUD is left alone.
  if (migrate && !(r as { hudV3?: boolean }).hudV3) {
    (s as Settings & { hudV3?: boolean }).hudV3 = true;
    const OLD_STANDARD = { showNextItem: true, showSkillOrder: true, showBuildPath: false, showThreats: false, showAugments: true, showPower: false, showHint: false, showTips: false, compact: false, collapsed: false };
    const h = s.hud as unknown as Record<string, unknown>;
    if (Object.entries(OLD_STANDARD).every(([k, v]) => h[k] === v)) s.hud = normalizeHud({ ...s.hud, ...hudPreset("standard") });
  }
  // The tiny stats table (Minimal) became the default look: a HUD on Standard moves to it once.
  if (migrate && !(r as { hudV4?: boolean }).hudV4) {
    (s as Settings & { hudV4?: boolean }).hudV4 = true;
    // A HUD saved before the slim look / stats table existed keeps its look: those switches
    // default to on for new installs only (a HUD still on Standard moves to the table below).
    const stored = r.hud as Record<string, unknown> | undefined;
    if (stored && !("slim" in stored) && !("showStats" in stored) && activeHudPreset(s.hud) !== "standard") s.hud = normalizeHud({ ...s.hud, slim: false, showStats: false });
    if (activeHudPreset(s.hud) === "standard") s.hud = normalizeHud({ ...s.hud, ...hudPreset("minimal") });
  }
  // The HUD got more see-through: a panel still on the old 92% background moves to the new default
  // once (per-mode layouts too); a customized opacity is left alone.
  if (migrate && !(r as { hudV5?: boolean }).hudV5) {
    (s as Settings & { hudV5?: boolean }).hudV5 = true;
    const lighter = (h: HudSettings) => (Math.abs(h.opacity - 0.92) < 0.005 ? normalizeHud({ ...h, opacity: HUD_DEFAULTS.opacity }) : h);
    s.hud = lighter(s.hud);
    for (const k of Object.keys(s.hudByMode ?? {}) as GameModeKind[]) if (s.hudByMode[k]) s.hudByMode[k] = lighter(s.hudByMode[k]!);
  }
  // The live game page opens on your build now: a stored "players" (the old default) moves once.
  if (migrate && !(r as { liveV2?: boolean }).liveV2) {
    (s as Settings & { liveV2?: boolean }).liveV2 = true;
    s.liveOrder = "build";
  }
  // The HUD moved to the middle of the right edge (clear of League's scoreboard and FPS counter):
  // a HUD still on the old top-right default, never dragged, moves once.
  if (migrate && !(r as { hudV6?: boolean }).hudV6) {
    (s as Settings & { hudV6?: boolean }).hudV6 = true;
    const moved = (h: HudSettings) => (h.position === "top-right" && h.x === null && h.y === null ? normalizeHud({ ...h, position: "right-middle" }) : h);
    s.hud = moved(s.hud);
    for (const k of Object.keys(s.hudByMode ?? {}) as GameModeKind[]) if (s.hudByMode[k]) s.hudByMode[k] = moved(s.hudByMode[k]!);
  }
  // The show / hide hotkey became the backquote key (easier to reach): a toggle still on the old
  // Ctrl+Shift+Space default moves once; a custom one is left alone.
  if (migrate && !(r as { hotkeysV2?: boolean }).hotkeysV2) {
    (s as Settings & { hotkeysV2?: boolean }).hotkeysV2 = true;
    if (s.hotkeyToggle === "Ctrl+Shift+Space") s.hotkeyToggle = "`";
  }
  // The navy + gold "League" look stopped being the default: move it to the new default once
  // (it stays available as "Classic" in Appearance, and a later pick of it is kept).
  if (migrate && !(r as { themeV2?: boolean }).themeV2) {
    (s as Settings & { themeV2?: boolean }).themeV2 = true;
    if (s.theme.preset === "league") s.theme = { ...s.theme, preset: "nexis" };
  }
  if (migrate && !(r as { hotkeysMigrated?: boolean }).hotkeysMigrated) (s as Settings & { hotkeysMigrated?: boolean }).hotkeysMigrated = true;
  else return finishNormalize(s);
  if (s.hotkeyToggle === "Alt+Z") s.hotkeyToggle = DEFAULT_SETTINGS.hotkeyToggle;
  if (s.hotkeyScan === "Alt+X") s.hotkeyScan = DEFAULT_SETTINGS.hotkeyScan;
  if (s.hotkeyHud === "Alt+C") s.hotkeyHud = DEFAULT_SETTINGS.hotkeyHud;
  return finishNormalize(s);
}

function finishNormalize(s: Settings): Settings {
  if (!(s.theme.preset in THEME_PRESETS)) s.theme.preset = "nexis";
  s.leagueImport = { ...DEFAULT_LEAGUE_IMPORT, ...(s.leagueImport ?? {}) };
  // Additive: only fills the key in (bad entries are ignored when read, see engine/options).
  if (!s.buildChoices || typeof s.buildChoices !== "object" || Array.isArray(s.buildChoices)) s.buildChoices = {};
  else {
    // Rift picks saved under the client's role names ("sr:Ahri:middle") also get the normalized key
    // ("sr:Ahri:mid") the app uses now. Additive: the original entries stay.
    for (const [k, v] of Object.entries(s.buildChoices)) {
      const m = /^sr:([^:]+):(middle|bottom|utility)$/.exec(k);
      const norm = m ? `sr:${m[1]}:${opggPosition(m[2])}` : undefined;
      if (norm && !(norm in s.buildChoices)) s.buildChoices = { ...s.buildChoices, [norm]: v };
    }
  }
  // Additive: only fills the key in (unknown values are read as "auto", see engine/dataSource).
  if (!s.dataSources || typeof s.dataSources !== "object" || Array.isArray(s.dataSources)) s.dataSources = {};
  if (s.roleOverrides === undefined) s.roleOverrides = null;
  if (s.badgePlacement !== "above" && s.badgePlacement !== "below") s.badgePlacement = "above";
  if (typeof s.detectPicks !== "boolean") s.detectPicks = true;
  if (typeof s.shopDetect !== "boolean") s.shopDetect = true;
  if (typeof s.streamerMode !== "boolean") s.streamerMode = false;
  if (typeof s.srRole !== "string") s.srRole = "";
  if (typeof s.alwaysOnTop !== "boolean") s.alwaysOnTop = false;
  if (s.liveOrder !== "players" && s.liveOrder !== "build") s.liveOrder = "build";
  if (!LANGUAGES.some((l) => l.value === s.language)) s.language = "en";
  {
    const d = s.discord as Partial<Settings["discord"]> | undefined;
    s.discord = { enabled: d?.enabled === true, appId: typeof d?.appId === "string" ? d.appId : "" };
  }
  if (typeof s.hudPerMode !== "boolean") s.hudPerMode = false;
  if (!s.hudByMode || typeof s.hudByMode !== "object" || Array.isArray(s.hudByMode)) s.hudByMode = {};
  if (!Array.isArray(s.favorites)) s.favorites = [];
  else if (s.favorites.some((f) => typeof f !== "string")) s.favorites = s.favorites.filter((f): f is string => typeof f === "string");
  // The project moved to exodux-dev: an untouched old default stats URL follows it (custom URLs are kept).
  if (s.statsUrl === "https://raw.githubusercontent.com/burtonexec/NexisOverlay/main/data/stats/aram-mayhem.json") s.statsUrl = DEFAULT_SETTINGS.statsUrl;
  return s;
}

/** CSS custom properties for a theme (applied on :root by both windows). */
export function themeVars(t: ThemeSettings, opacity: number): Record<string, string> {
  const p = THEME_PRESETS[t.preset] ?? THEME_PRESETS.nexis;
  return {
    "--bg-rgb": p.bg,
    "--panel-rgb": p.panel,
    "--text": p.text,
    "--muted": p.muted,
    "--accent": t.accent || p.accent,
    "--accent-2": p.accent2,
    "--opacity": String(opacity),
    "--ui-scale": String(t.scale),
    "--radius": `${t.radius}px`,
    "--density": t.density === "compact" ? "0.78" : "1",
    "--badge-scale": String(t.badgeScale),
    "color-scheme": p.light ? "light" : "dark",
    // UI typography (bundled, works offline): Inter — see src/ui/fonts.css.
    "--font-display": "var(--nx-display)",
    "--font-body": "var(--nx-sans)",
  };
}

export function applyTheme(s: Settings) {
  const root = document.documentElement;
  // The main window is solid unless "See-through window" is on: then the glass opacity applies.
  const solid = root.classList.contains("nx-main") && !s.seeThroughWindow;
  for (const [k, v] of Object.entries(themeVars(s.theme, solid ? 1 : s.opacity))) root.style.setProperty(k, v);
  root.classList.toggle("nx-solid", solid);
  root.dataset.theme = s.theme.preset;
  root.dataset.density = s.theme.density;
}

export interface ChampSelectState {
  /** Your assigned role on Summoner's Rift (top/jungle/middle/bottom/utility), if any. */
  position?: string;
  me?: Champion;
  /** The champion you're hovering (pick intent) while nothing is locked in; undefined once `me` is set. */
  hover?: Champion;
  team: Champion[];
  bench: Champion[];
  /** Champions offered to you as cards (ARAM / Mayhem "Pick your champion") before you choose. */
  offers?: Champion[];
  /** Your team in pick order, with Riot IDs when the client shows them. */
  mates?: Array<{ riotId?: string; champion?: Champion; position?: string; isMe: boolean; hover?: Champion }>;
}

export interface ScanState {
  status: "idle" | "scanning" | "done" | "error";
  error?: string;
  ms?: number;
  lines?: OcrLine[];
  matches?: OcrMatch[];
  /** Stat cards read by the scan (a Stat Anvil offer instead of augments). */
  stats?: number;
}

/** When no game is running the user can explore any matchup. */
export interface Explore {
  champion: string; // DDragon id
  enemies: string[]; // DDragon ids
  /** How `champion` was chosen: auto-detected from the League client/game, or picked by hand. */
  source: "detected" | "manual";
}

export interface WebStatsState {
  champions: Record<string, ChampionStats | "loading" | "error">;
  global: Record<string, GlobalAugmentStat> | null;
  globalAvgWr: number;
  patch?: string;
  totalAugments?: number;
  status: "idle" | "loading" | "ok" | "error";
  error?: string;
  version: number; // bumps when the augment catalogue/global stats change
  /** HexMayhem "God-Tier Combos" (champion + augment + core build). */
  combos?: AugmentCombo[];
  /** HexMayhem "data date" (YYYY-MM-DD) of the global table, if published. */
  dataDate?: string;
  /** When we last (re)loaded web stats. */
  fetchedAt?: number;
}

export interface State {
  status: "loading" | "ready" | "error";
  loadingMsg: string;
  error?: string;
  data: StaticData | null;
  settings: Settings;
  hotkeyErrors: string[];
  live: GameSnapshot | null; // real game from the Live Client API
  /** A sample game is shown (the in-game demo stages; kept in sync with `demoStage`). */
  demo: boolean;
  /** Demo stage picked in the menu bar (null = off): a sample champ select, game, offer or post-game. */
  demoStage: DemoStage | null;
  explore: Explore;
  champSelect: ChampSelectState | null;
  /** Your team's champions in champ select's order (its last poll), kept into the loading screen,
   *  which lays your team's cards out in that order. */
  teamOrder: string[];
  history: MatchRecord[];
  stats: StatsDataset | null;
  statsStatus: "none" | "loading" | "ok" | "error";
  web: WebStatsState;
  /** Queue / phase / region reported by the League client. */
  clientInfo: ClientInfo | null;
  /** OP.GG profiles of the players in your current game, keyed by Riot ID. */
  scout: { region?: string; profiles: Record<string, PlayerProfile | "loading" | "error" | "private">; gameKey?: string };
  /** Scoreboard intel for the current game (oldest → newest). */
  intel: IntelEvent[];
  /** The game that just ended (post-game summary), until dismissed. */
  postGame: MatchRecord | null;
  /** Newer build available on GitHub (checked at startup, every 6 h). */
  update: UpdateInfo | null;
  /** League runs in exclusive fullscreen: overlays can't draw over it (backend check). */
  fullscreenExclusive: boolean;
  /** A saved game from before Nexis restarted, waiting for you to recover it or start fresh. */
  recovery: { champion: string; mode: string; augments: string[]; gameTime: number } | null;
  /** Champion tier lists per mode (HexMayhem / OP.GG). */
  tierLists: Partial<Record<GameModeKind, TierListState>>;
  /** Role shown on the Summoner's Rift tier list (defaults to your champ-select role). */
  tierPosition?: TierPosition;
  /** Mode picked on the Tiers tab's own mode tabs; only while the app's mode is still `base`. */
  tierView?: { mode: GameModeKind; base: GameModeKind };
  /** Mode picked on the Champions page's own mode tabs; only while the app's mode is still `base`. */
  champView?: { mode: GameModeKind; base: GameModeKind };
  /** Last section opened on the Champions page (remembered in ui.json). */
  champSection?: ChampSection;
  /** Last tab opened on the Profile page (remembered in ui.json). */
  profileTab?: string;
  /** Last section opened in Settings (remembered in ui.json). */
  settingsSection?: string;
  /** End-of-game Stats: everyone's stats shown under yours (remembered in ui.json). */
  eogShowAll: boolean;
  /** Online, or offline: the network is down or the last fetches never reached their site. */
  net: "online" | "offline";
  /** Last role from champ select (used to pick the right OP.GG build on Summoner's Rift). */
  lastPosition?: string;
  statsError?: string;
  myAugments: string[]; // augments taken this game
  offered: string[]; // augments currently offered (scan or manual)
  scan: ScanState;
  /** Augment cards currently detected on screen (auto-detect), for the in-game badges. */
  cards: OcrMatch[];
  /** Stat Anvil cards currently offered (scan / auto-detect). Never recorded as augments. */
  statCards: StatCard[];
  /** League's shop window is open (read from the screen by the backend). */
  shopOpen: boolean;
  /** Scouting tags for the loading screen's cards (built in the main window, mirrored to the HUD). */
  /** Who filled `offered`: background detection may replace its own picks, never the user's. */
  offeredSource: "auto" | "manual";
  tab: Tab;
  /** Champions picked by hand to explore (newest first, persisted in localStorage), for Home. */
  recentPicks: RecentPick[];
}

export interface RecentPick {
  id: string;
  /** epoch ms */
  at: number;
}
const RECENT_PICKS_KEY = "nexis.recentPicks";
function loadRecentPicks(): RecentPick[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_PICKS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((p): p is RecentPick => typeof p?.id === "string" && typeof p?.at === "number").slice(0, 12) : [];
  } catch {
    return [];
  }
}
function rememberPick(id: string) {
  const recentPicks = [{ id, at: Date.now() }, ...state.recentPicks.filter((p) => p.id !== id)].slice(0, 12);
  set({ recentPicks });
  try {
    localStorage.setItem(RECENT_PICKS_KEY, JSON.stringify(recentPicks));
  } catch {
    /* storage unavailable */
  }
}

let state: State = {
  status: "loading",
  loadingMsg: "Starting…",
  data: null,
  settings: DEFAULT_SETTINGS,
  hotkeyErrors: [],
  live: null,
  demo: false,
  demoStage: null,
  explore: { champion: "", enemies: [], source: "detected" },
  champSelect: null,
  teamOrder: [],
  history: [],
  stats: null,
  statsStatus: "none",
  web: { champions: {}, global: null, globalAvgWr: 0.5, status: "idle", version: 0 },
  clientInfo: null,
  scout: { profiles: {} },
  update: null,
  fullscreenExclusive: false,
  recovery: null,
  postGame: null,
  eogShowAll: false,
  intel: [],
  tierLists: {},
  myAugments: [],
  offered: [],
  scan: { status: "idle" },
  cards: [],
  statCards: [],
  shopOpen: false,
  offeredSource: "manual",
  tab: "home",
  recentPicks: loadRecentPicks(),
  net: browserOffline() ? "offline" : "online",
};

const listeners = new Set<() => void>();
let lastAugmentFlag: boolean | undefined;

function syncAugmentMode() {
  const augMode = effectiveMode(state);
  setAugmentPool(augMode === "arena" ? "arena" : "default");
  const on = augMode === "mayhem" || augMode === "arena";
  if (on !== lastAugmentFlag && currentView === "main" && started) {
    lastAugmentFlag = on;
    void bridge.setAugmentMode(on);
  }
}
function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach((l) => l());
  if ("myAugments" in p || "offered" in p || "intel" in p) noteSessionChange();
  syncAugmentMode();
  syncHudMode();
}

/**
 * Per-mode HUD layouts: on a mode change, park the active layout under the mode being left and
 * bring in the new mode's (a mode without one yet keeps the current layout as its start).
 */
export function hudSwap(s: Pick<Settings, "hud" | "hudByMode" | "hudPerMode">, from: GameModeKind, to: GameModeKind): Pick<Settings, "hud" | "hudByMode"> | undefined {
  if (!s.hudPerMode || from === to) return undefined;
  const byMode = { ...s.hudByMode, [from]: s.hud };
  const next = byMode[to] ? normalizeHud(byMode[to]) : s.hud;
  delete byMode[to];
  return { hud: next, hudByMode: byMode };
}

let lastHudMode: GameModeKind | undefined;
function syncHudMode() {
  // Main window only (it owns settings writes; the HUD window follows via settings-changed).
  if (currentView !== "main" || !started || state.status !== "ready") return;
  const mode = effectiveMode(state);
  const from = lastHudMode;
  lastHudMode = mode;
  if (!from || from === mode) return;
  const patch = hudSwap(state.settings, from, mode);
  if (patch) void actions.updateSettings(patch);
}
/** Your most recently played recorded game (imported games can be older than ones recorded live). */
export function lastGame(history: MatchRecord[]): MatchRecord | undefined {
  let best: MatchRecord | undefined;
  for (const m of history) if (!best || m.date > best.date) best = m;
  return best;
}

export function getState(): State {
  return state;
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useApp<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

// ------------------------------------------------------------------ derived

/** The game being displayed: live game > demo > explore (built from chosen champions). */
/** The mode currently detected from the game or League client, if any. */
export function detectedMode(s: State): GameModeKind | undefined {
  return modeFromGameMode(s.live?.gameMode) ?? modeFromGameMode(s.clientInfo?.gameMode);
}

/** The mode used for data: forced in Settings, else detected, else the last detected one. */
export function effectiveMode(s: State): GameModeKind {
  if (s.settings.mode !== "auto") return s.settings.mode;
  return detectedMode(s) ?? s.settings.lastMode ?? "mayhem";
}

/** Key for per-mode champion stats in `state.web.champions`. */
export function webKey(mode: GameModeKind, championId: string, position?: string): string {
  return mode === "sr" ? `sr:${championId}:${position || "main"}` : `${mode}:${championId}`;
}

/** Your Summoner's Rift role for stats: picked on the Build tab, else champ select's assignment. */
export function rolePosition(s: State): string | undefined {
  // One spelling everywhere ("middle" / "MIDDLE" / "mid" → "mid"), so cache and saved-pick keys match.
  return opggPosition(s.settings.srRole || s.lastPosition) ?? (s.settings.srRole || s.lastPosition);
}

export function currentGame(s: State, mode?: GameModeKind): GameSnapshot | null {
  if (s.live) return s.live;
  if (!s.data) return null;
  if (s.demo && demoKit) return demoKit.game(s.data, s.demoStage ?? "game");
  // Champ select: your pick, unless you clicked another option (pick helper / pick bar) to see its
  // build; that preview lasts until your own pick changes.
  const preview = s.champSelect && s.explore.source === "manual" && s.explore.champion ? findChampion(s.data, s.explore.champion) : undefined;
  // Nothing locked in yet: the champion you're hovering, so its build shows right away.
  const champ = preview ?? s.champSelect?.me ?? s.champSelect?.hover ?? (s.explore.champion ? findChampion(s.data, s.explore.champion) : undefined);
  if (!champ) return null;
  const mk = (c: Champion, team: "ORDER" | "CHAOS", isMe = false): PlayerState => ({
    championName: c.name,
    champion: c,
    riotId: isMe ? "You" : c.name,
    team,
    level: 1,
    items: [],
    kills: 0,
    deaths: 0,
    assists: 0,
    isMe,
  });
  const enemies = s.champSelect
    ? [] // enemies unknown during ARAM champ select
    : s.explore.enemies.map((id) => findChampion(s.data!, id)).filter((c): c is Champion => !!c);
  return {
    source: "demo",
    gameMode: "EXPLORE",
    gameTime: 0,
    gold: (mode ?? effectiveMode(s)) === "sr" ? 500 : s.settings.startGold,
    me: mk(champ, "ORDER", true),
    allies: (s.champSelect?.team ?? []).filter((c) => c.id !== champ.id).map((c) => mk(c, "ORDER")),
    enemies: enemies.map((c) => mk(c, "CHAOS")),
  };
}

/**
 * Demo stages, in the order a game goes: champ select (hover / lock in / reset with the demo
 * controls), the loading screen, the game, an augment offer, a Stat Anvil offer, dead (shopping),
 * the post-game summary.
 */
export type DemoStage = "champselect" | "loading" | "game" | "augments" | "stats" | "dead" | "postgame";
export const DEMO_STAGES: DemoStage[] = ["champselect", "loading", "game", "augments", "stats", "dead", "postgame"];
/** Stages that show the sample game (the rest are champ select or the post-game summary). */
const DEMO_GAME_STAGES: ReadonlySet<DemoStage> = new Set(["loading", "game", "augments", "stats", "dead"]);
/** gameKey of the sample OP.GG profiles in `scout`. */
const DEMO_SCOUT_KEY = "demo";

/** Your slot in the demo champ select (DDragon ids): hovering a champion, or locked in on one. */
export interface DemoPick {
  hover?: string;
  locked?: string;
}

/** The sample data behind the demo stages (src/app/demo.ts, registered from main.tsx). */
export interface DemoKit {
  game(data: StaticData, stage: DemoStage): GameSnapshot;
  /** The sample champ select session with your slot as `pick` says (nothing hovered by default). */
  champSelect(data: StaticData, pick?: DemoPick): ChampSelectRaw;
  /** OP.GG-like profiles keyed by Riot ID. */
  profiles(data: StaticData): Record<string, PlayerProfile>;
  offered: string[];
  /** Augments already taken in the sample game. */
  owned: string[];
  statCards: StatCard[];
  postGame(data: StaticData): MatchRecord;
  /** Id of the post-game record (it's never added to History). */
  recordId: string;
}

let demoKit: DemoKit | null = null;
/** Registers the demo stages' sample data (kept out of the main bundle path). */
export function registerDemo(kit: DemoKit) {
  demoKit = kit;
}

export interface DataSourceInfo extends SourceResolution {
  available: DataSourceId[];
  notice?: string;
}

export interface Derived {
  game: GameSnapshot | null;
  mode: "live" | "demo" | "champselect" | "explore";
  /** Your champion with the selected build style applied (archetype/damage may differ from base). */
  champion?: Champion;
  baseChampion?: Champion;
  variants: BuildVariant[];
  variant?: BuildVariant;
  threat: ThreatReport;
  plan?: BuildPlan;
  championStats?: ChampionStats;
  statsSource: "global" | "personal" | "none";
  /** Which provider the champion stats came from. */
  statsProvider: "riot" | "hexmayhem" | "opgg" | "personal" | "none";
  /** Picked data source, what's active, sources offered for the mode and any fallback notice. */
  source?: DataSourceInfo;
  /** Your Summoner's Rift role for stats (override → champ select), lowercase. */
  position?: string;
  /** Role editor: the game key overrides are stored under (SR live / demo game only). */
  roleGame?: string;
  roleOverridden: boolean;
  /** Mode used for data (see effectiveMode) and whether it was detected automatically. */
  gameMode: GameModeKind;
  gameModeDetected: boolean;
  offeredRanked: AugmentScore[];
  /** The augment cards on screen (auto-detect), rated: the HUD's tier badges. */
  cardsRanked: AugmentScore[];
  allRanked: AugmentScore[];
  /** The stat cards on offer (Stat Anvil), best first for your champion. */
  statOfferRanked: StatCardScore[];
  /** Every stat option ranked for your champion (the "Stat picks" priority list). */
  statPriority: StatScore[];
  skillPlan?: SkillPlan & { source: "stats" | "curated" | "generic" };
  /** 18 entries: which ability to level at each champion level. */
  levelOrder: SkillKey[];
  guide?: ChampionGuide;
  advice: CoachAdvice[];
  /** Gold-aware "what to buy now" for the current phase (see engine/phase.ts). */
  shop: ShopAdvice;
  /** Scoreboard team power: item gold / levels / kills per team, SR lanes, enemy builds (engine/power.ts). */
  power?: TeamPower;
  /** Settings key for this champion's option picks (webKey) and the picks themselves. */
  choiceKey?: string;
  choice?: BuildChoice;
}

// One computation per window: <DerivedProvider> runs the engine once and every component reads
// the shared result through useDerived(). Without a provider (tests, isolated mounts) it computes locally.
const DerivedContext = createContext<Derived | null>(null);

export function DerivedProvider({ children }: { children: ReactNode }) {
  const value = useDerivedCompute();
  return createElement(DerivedContext.Provider, { value }, children);
}

/**
 * The engine run for another mode than the app's (the Champions page's own mode tabs): everything
 * inside reads that mode's results through useDerived(). Mount it only when `mode` differs from the
 * app's mode; it has no side effects on the app (no item-map switch, no build-change intel).
 */
export function DerivedModeProvider({ mode, children }: { mode: GameModeKind; children: ReactNode }) {
  const value = useDerivedCompute(mode);
  return createElement(DerivedContext.Provider, { value }, children);
}

export function useDerived(): Derived {
  const shared = useContext(DerivedContext);
  // The provider (or its absence) never changes for a mounted component, so hook order is stable.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return shared ?? useDerivedCompute();
}

function useDerivedCompute(modeOverride?: GameModeKind): Derived {
  const data = useApp((s) => s.data);
  const live = useApp((s) => s.live);
  const demo = useApp((s) => s.demo);
  const demoStage = useApp((s) => s.demoStage);
  const explore = useApp((s) => s.explore);
  const champSelect = useApp((s) => s.champSelect);
  const settings = useApp((s) => s.settings);
  const history = useApp((s) => s.history);
  const stats = useApp((s) => s.stats);
  const web = useApp((s) => s.web);
  const myAugments = useApp((s) => s.myAugments);
  const offered = useApp((s) => s.offered);
  const statCards = useApp((s) => s.statCards);

  // The mode picks the explore starting gold, so a mode switch must rebuild the stand-in game.
  const modeForGame = modeOverride ?? effectiveMode(state);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rawGame = useMemo(() => currentGame(state, modeOverride), [data, live, demo, demoStage, explore, champSelect, settings.startGold, modeForGame]);
  // Summoner's Rift role overrides (Players tab / Build row) apply on top of the API's roles.
  const roleKey = modeForGame === "sr" && rawGame && (live || demo) ? roleGameKey(rawGame) : undefined;
  const roles = useMemo(() => activeRoles(settings.roleOverrides, roleKey), [settings.roleOverrides, roleKey]);
  const game = useMemo(() => applyRoles(rawGame, roles), [rawGame, roles]);
  const baseChampion = game?.me.champion;
  const variants = useMemo(() => (baseChampion ? variantsFor(baseChampion) : []), [baseChampion]);
  const chosenStyle = baseChampion ? settings.buildStyles[baseChampion.id] : undefined;
  const variant = useMemo(() => (baseChampion ? pickVariant(baseChampion, chosenStyle) : undefined), [baseChampion, chosenStyle]);
  const champion = useMemo(() => (baseChampion ? applyVariant(baseChampion, variant) : undefined), [baseChampion, variant]);
  const variantIsDefault = !variant || variants[0]?.id === variant.id;
  const enemiesKey = (game?.enemies ?? []).map((e) => `${e.champion?.id ?? e.championName}:${e.items.map((i) => i.id).join(".")}`).join("|");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const threat = useMemo(() => analyzeEnemies(game?.enemies ?? []), [enemiesKey]);

  const clientInfo = useApp((s) => s.clientInfo);
  const champSelectPosition = useApp((s) => rolePosition(s));
  // Your role: a manual override wins over champ select's assignment (SR stats are per role).
  const myOverride = game && roles !== NO_OVERRIDES ? roles[playerKey(game.me)] : undefined;
  const lastPosition = myOverride ? opggPosition(myOverride) : champSelectPosition;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const gameMode = useMemo(() => modeOverride ?? effectiveMode(state), [live, clientInfo, settings.mode, settings.lastMode, modeOverride]);
  const gameModeDetected = !modeOverride && settings.mode === "auto" && !!detectedMode(state);
  const choiceKey = baseChampion ? webKey(gameMode, baseChampion.id, lastPosition) : undefined;
  const choice = choiceKey ? settings.buildChoices?.[choiceKey] : undefined;

  // Personal history and the Riot dataset only count for the mode they were recorded in, so e.g.
  // Mayhem games never drive Arena/ARAM/SR items or augment win rates.
  const modeHistory = useMemo(() => historyForMode(history, gameMode), [history, gameMode]);
  const modeDataset = stats && datasetMode(stats) === gameMode ? stats : undefined;

  const pickedSource = selectedSource(gameMode, settings.dataSources?.[gameMode], !!modeDataset);
  useEffect(() => {
    if (baseChampion && settings.webStats) void ensureChampionStats(gameMode, baseChampion.id, false, lastPosition);
  }, [baseChampion, settings.webStats, gameMode, lastPosition]);

  const source = useMemo((): DataSourceInfo | undefined => {
    if (!champion) return undefined;
    // One web provider per mode (HexMayhem for Mayhem, OP.GG otherwise), cached under webKey.
    const r = resolveSource(gameMode, pickedSource, {
      riot: modeDataset?.champions[champion.id],
      web: { [defaultWebSource(gameMode)]: web.champions[webKey(gameMode, champion.id, lastPosition)] },
      personal: personalChampionStats(modeHistory, champion.id),
      webEnabled: settings.webStats,
    });
    return { ...r, available: sourcesForMode(gameMode, !!modeDataset), notice: fallbackNotice(r, champion.name) };
  }, [champion, modeDataset, modeHistory, web, settings.webStats, gameMode, lastPosition, pickedSource]);
  const championStats = source?.stats;
  const statsSource = source?.statsSource ?? "none";
  const statsProvider = source?.active ?? "none";
  // "Baseline" is the plain template: no personal history either. HexMayhem's mode-wide augment
  // stats and combos only join when HexMayhem (or Auto) drives the recommendation.
  const sourceHistory = useMemo(() => (source?.active === "none" && source.selected === "baseline" ? [] : modeHistory), [source?.active, source?.selected, modeHistory]);
  const useHexGlobal = settings.webStats && gameMode !== "arena" && (pickedSource === "auto" || source?.active === "hexmayhem");

  const plan = useMemo(() => {
    if (!data || !champion || !game) return undefined;
    // The app-wide item map follows the app's mode only (recommendBuild uses `mode` itself).
    if (!modeOverride) setItemMap(itemMapFor(gameMode));
    return recommendBuild({
      data,
      champion,
      threat,
      me: game.me,
      // Arena hands out gold per round: only a live game has a real value to compare against.
      gold: gameMode === "arena" && game.source !== "live" ? undefined : game.gold,
      playstyle: settings.playstyle,
      stats: statsSource === "global" ? championStats : undefined,
      history: sourceHistory,
      startGold: gameMode === "sr" ? 500 : settings.startGold,
      variant,
      variantIsDefault,
      mode: gameMode,
      choice,
      // Item quests, granted items and item re-weighting from the augments you took.
      augments: myAugments,
    });
    // Only the parts of `game` it reads (live snapshots share unchanged parts, see liveStable.ts):
    // a poll where only the clock moved doesn't rebuild the plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, champion, game?.me, game?.gold, game?.source, threat, settings.playstyle, settings.startGold, championStats, statsSource, sourceHistory, variant, variantIsDefault, gameMode, choice, myAugments]);

  // Build-change intel: announce when the enemy team's items change your situational recommendations.
  useEffect(() => {
    if (modeOverride || !plan || !live || live.loading || !champion) return;
    const key = `${champion.id}|${variant?.id ?? ""}|${settings.playstyle}`;
    const sig = plan.situational.map((x) => `${x.item.id}:${x.owned ? 1 : 0}:${(x.urgency ?? 0).toFixed(2)}`).join(",");
    const prev = intelPlan;
    if (prev?.key === key && prev.sig === sig) return;
    intelPlan = { key, sig, plan };
    if (!prev || prev.key !== key) return;
    const ev = buildChanges(prev.plan, plan, { at: live.gameTime, recent: state.intel, data: state.data ?? undefined });
    if (!ev.length) return;
    set((s) => ({ intel: appendIntel(s.intel, ev) }));
    if (currentView !== "main") return;
    for (const e of ev) {
      if (toastedBuild.has(e.id)) continue;
      toastedBuild.add(e.id);
      toast(e.title, e.tone === "warn" ? "warn" : "info", { id: "intel-build", detail: e.detail, duration: 7000 });
    }
  }, [plan, live, champion, variant, settings.playstyle]);

  const ctx = useMemo(
    () => ({
      champion,
      threat,
      owned: myAugments,
      stats: statsSource === "global" ? championStats : undefined,
      history: sourceHistory,
      // HexMayhem's mode-wide augment stats and combos are Mayhem-only data.
      global: useHexGlobal ? (web.global ?? undefined) : undefined,
      globalAvgWr: web.globalAvgWr,
      combos: useHexGlobal ? web.combos : undefined,
      // Another mode than the app's: name it, so the augment pool isn't the app's.
      mode: gameMode === "arena" ? "arena" : modeOverride,
    }),
    [champion, threat, myAugments, championStats, statsSource, sourceHistory, web.global, web.globalAvgWr, web.combos, useHexGlobal, gameMode],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const allRanked = useMemo(() => rankAugments([...AUGMENTS], ctx), [ctx, web.version]);
  const offeredRanked = useMemo(
    () => rankAugments(offered.map(findAugment).filter((a): a is NonNullable<typeof a> => !!a), ctx),
    [offered, ctx],
  );
  const cards = useApp((s) => s.cards);
  const cardsRanked = useMemo(() => rankAugments(cards.map((c) => c.augment), ctx), [cards, ctx]);
  const statPriority = useMemo(() => rankStats({ champion, threat }), [champion, threat]);
  const statOfferRanked = useMemo(() => rankStatCards(statCards, { champion, threat }), [statCards, champion, threat]);

  const skillPlan = useMemo(
    () => (baseChampion ? skillPlanFor(baseChampion, variant, variantIsDefault && statsSource === "global" ? championStats : undefined) : undefined),
    [baseChampion, variant, variantIsDefault, championStats, statsSource],
  );
  const levelOrder = useMemo(() => (skillPlan ? levelSequence(skillPlan) : []), [skillPlan]);
  const guide = useMemo(() => (baseChampion ? guideFor(baseChampion) : undefined), [baseChampion]);
  const advice = useMemo(() => (baseChampion ? matchupAdvice(baseChampion, game?.enemies ?? []) : []), [baseChampion, game?.enemies]);
  const shop = useMemo(
    () => (data ? shopAdvice({ data, plan, game, mode: gameMode, threat }) : { phase: "pregame" as const, phaseLabel: "Pre-game", buyNow: [], tips: [] }),
    [data, plan, game, gameMode, threat],
  );

  // Scoreboard only (players + mode), not the clock / gold.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const power = useMemo(() => scoreboardPower(game, data, { mode: gameMode, myChampion: champion }), [data, game?.me, game?.allies, game?.enemies, game?.gameMode, !game, gameMode, champion]);
  const mode: Derived["mode"] = live ? "live" : demo ? "demo" : champSelect ? "champselect" : "explore";
  return { game, mode, champion, baseChampion, variants, variant, threat, plan, championStats, statsSource, statsProvider, source, position: lastPosition, roleGame: roleKey, roleOverridden: roles !== NO_OVERRIDES, gameMode, gameModeDetected, offeredRanked, cardsRanked, allRanked, statOfferRanked, statPriority, skillPlan, levelOrder, guide, advice, shop, power, choiceKey, choice };
}

/** Passive + Q/W/E/R info (names, icons, descriptions) for a champion; [] while loading. */
export function useChampionSpells(championId: string | undefined): ChampionSpell[] {
  const version = useApp((s) => s.data?.version);
  const [spells, setSpells] = useState<ChampionSpell[]>([]);
  useEffect(() => {
    let alive = true;
    setSpells([]);
    if (version && championId) void loadChampionSpells(version, championId).then((s) => alive && setSpells(s));
    return () => {
      alive = false;
    };
  }, [version, championId]);
  return spells;
}

/** Riot's title, lore, tips and ratings for a champion (Data Dragon); undefined while loading / unavailable. */
export function useChampionDetail(championId: string | undefined): ChampionDetail | undefined {
  const version = useApp((s) => s.data?.version);
  const [detail, setDetail] = useState<ChampionDetail | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    setDetail(undefined);
    if (version && championId) void loadChampionDetail(version, championId).then((x) => alive && setDetail(x));
    return () => {
      alive = false;
    };
  }, [version, championId]);
  return detail;
}

// ------------------------------------------------------------------ actions

export const actions = {
  setTab(tab: Tab) {
    tabRestored = false;
    set({ tab });
    if (RESTORABLE_TABS.includes(tab)) rememberPlace({ tab });
  },
  async updateSettings(patch: Partial<Settings>) {
    const prev = state.settings;
    const settings = normalizeSettings({ ...prev, ...patch });
    applyTheme(settings);
    set({ settings });
    // Only the changed keys: the other window (HUD layout editor / main) may have saved meanwhile.
    const errors = await bridge.saveSettingsRaw(settingsPatch(prev, settings), false, true);
    set({ hotkeyErrors: errors });
    if (patch.statsUrl !== undefined) void loadStats();
    if (patch.webStats) {
      void loadWebGlobal();
      void loadCombos();
      void actions.loadTierList(effectiveMode(state));
    }
  },
  /** Re-download all live stats now, ignoring caches. */
  async refreshData() {
    set((s) => ({ web: { ...s.web, champions: {} } }));
    await Promise.all([loadWebGlobal(true), loadCombos(true)]);
    const g = currentGame(state);
    const c = g?.me.champion;
    if (!c) return;
    const mode = effectiveMode(state);
    const mine = mode === "sr" && (state.live || state.demo) ? activeRoles(state.settings.roleOverrides, roleGameKey(g))[playerKey(g.me)] : undefined;
    await ensureChampionStats(mode, c.id, true, mine ? opggPosition(mine) : rolePosition(state));
  },
  /** Load (or refresh) the champion tier list for a mode. Cached 3 h. */
  async loadTierList(mode: GameModeKind, force = false) {
    if (!state.data || !state.settings.webStats) return;
    const cur = state.tierLists[mode];
    if (!force && cur && (cur.status === "loading" || (cur.status === "ok" && Date.now() - (cur.fetchedAt ?? 0) < STATS_MAX_AGE_H * 3600e3))) return;
    set((s) => ({ tierLists: { ...s.tierLists, [mode]: { ...cur, status: "loading" } } }));
    try {
      const html = await bridge.fetchText(tierListUrl(mode), `tierlist-${mode}.html`, force ? 0 : STATS_MAX_AGE_H);
      noteNet(true);
      const rows = parseTierList(mode, html, state.data!);
      if (!rows.length) throw new Error("No tier data on the page (the site may have changed)");
      const patch = tierListPatch(html);
      set((s) => ({ tierLists: { ...s.tierLists, [mode]: { rows, status: "ok", patch, fetchedAt: Date.now() } } }));
      void recordTierSnapshot(mode, patch, rows); // Home's "Patch movers"
    } catch (e) {
      noteNet(false, e);
      set((s) => ({ tierLists: { ...s.tierLists, [mode]: { ...s.tierLists[mode], status: "error", error: String(e) } } }));
    }
  },
  /** Star / unstar a champion (shown on Home). */
  toggleFavorite(id: string) {
    const favs = state.settings.favorites ?? [];
    return actions.updateSettings({ favorites: favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id] });
  },
  /** Open the post-game summary of your most recent recorded game (top bar → Last game). */
  /** Crash recovery: bring back the saved game's picks (asked first, see `state.recovery`). */
  recoverGame() {
    applyRecovery();
  },
  /** Crash recovery: don't bring the saved game back; start this game's picks fresh. */
  discardRecovery() {
    discardRecovery();
  },
  openLastGame() {
    const rec = lastGame(state.history);
    if (rec) set({ postGame: rec });
  },
  dismissPostGame() {
    // Closing the demo's summary ends the demo (there's nothing else on that stage).
    if (state.demoStage === "postgame") return setDemoStage(null);
    set({ postGame: null });
  },
  setTierPosition(position: TierPosition) {
    set({ tierPosition: position });
  },
  /** Show another mode's tier list on the Tiers tab (the app's own mode setting stays as it is). */
  setTierViewMode(mode: GameModeKind) {
    set({ tierView: { mode, base: effectiveMode(state) } });
  },
  /** Show another mode on the Champions page (the app's own mode setting stays as it is). */
  setChampViewMode(mode: GameModeKind) {
    set({ champView: { mode, base: effectiveMode(state) } });
  },
  setChampSection(section: ChampSection) {
    set({ champSection: section });
    rememberPlace({ champSection: section });
  },
  setProfileTab(tab: string) {
    set({ profileTab: tab });
    rememberPlace({ profileTab: tab });
  },
  setSettingsSection(section: string) {
    set({ settingsSection: section });
    rememberPlace({ settingsSection: section });
  },
  setEogShowAll(on: boolean) {
    set({ eogShowAll: on });
    rememberPlace({ eogShowAll: on });
  },
  /** Try the stats sites again (the offline note's "Try again", or the network coming back). */
  retryNetwork() {
    webErrorAt.clear();
    // Failed champion stats are fetched again by the next derive.
    set((s) => ({
      web: { ...s.web, champions: Object.fromEntries(Object.entries(s.web.champions).filter(([, v]) => v !== "error")) },
    }));
    void loadWebGlobal();
    void loadCombos();
    if (state.statsStatus === "error") void loadStats();
    void actions.loadTierList(effectiveMode(state));
  },
  setMode(mode: "auto" | GameModeKind) {
    return actions.updateSettings({ mode });
  },
  /** Pick a rune page / spells / core / starter / boots option (its stable key) for a champion + mode; undefined resets to auto. */
  setBuildChoice(key: string, patch: Partial<BuildChoice>) {
    const next = { ...state.settings.buildChoices };
    const merged = mergeChoice(next[key], patch);
    if (merged) next[key] = merged;
    else delete next[key];
    return actions.updateSettings({ buildChoices: next });
  },
  /** Settings → About → Check for updates. */
  checkForUpdates() {
    return checkForUpdate(true);
  },
  /** Never offer this release again (a newer one is offered as usual). */
  skipUpdate(version: string) {
    set({ update: null });
    return actions.updateSettings({ skipUpdate: version });
  },
  /** Pick your Summoner's Rift role ("" = auto). In a live game this sets your lane too. */
  setSrRole(role: string) {
    const lane = ({ top: "TOP", jungle: "JUNGLE", mid: "MIDDLE", adc: "BOTTOM", support: "UTILITY" } as Record<string, Lane>)[role];
    const g = currentGame(state);
    if (lane && g && state.live && effectiveMode(state) === "sr") void actions.setRole(roleGameKey(g), g.me, lane);
    return actions.updateSettings({ srRole: role });
  },
  /** Move a player to a lane in the current SR game (a teammate in that lane swaps). */
  setRole(gameKey: string, player: Pick<PlayerState, "team" | "championName">, lane: Lane) {
    // Compare against the API's roles: the raw snapshot, not the overridden one.
    const game = currentGame(state);
    if (!game || roleGameKey(game) !== gameKey) return;
    const raw = [game.me, ...game.allies, ...game.enemies].find((p) => playerKey(p) === playerKey(player));
    if (!raw) return;
    const roles = assignRole(game, activeRoles(state.settings.roleOverrides, gameKey), raw, lane);
    return actions.updateSettings({ roleOverrides: Object.keys(roles).length ? { game: gameKey, roles } : null });
  },
  resetRoles() {
    return actions.updateSettings({ roleOverrides: null });
  },
  /** Save a pasted share code's picks (and build style) for its champion + mode; shows that champion. */
  importBuildCode(text: string): { ok: true; champion: string; mode: GameModeKind } | { ok: false; error: string } {
    const b = decodeBuild(text);
    if (!b) return { ok: false, error: "That isn't a Nexis build code (it starts with NX1-)." };
    const champ = state.data ? findChampion(state.data, b.champion) : undefined;
    if (!champ) return { ok: false, error: `Unknown champion in the code: ${b.champion}` };
    const key = webKey(b.mode, champ.id, b.position);
    const patch: Partial<Settings> = { buildChoices: { ...state.settings.buildChoices, [key]: b.choice } };
    if (b.style) patch.buildStyles = { ...state.settings.buildStyles, [champ.id]: b.style };
    void actions.updateSettings(patch);
    if (!state.live) actions.setExploreChampion(champ.id);
    return { ok: true, champion: champ.name, mode: b.mode };
  },
  /** Pick the recommendation data source for a mode ("auto" removes the pick). */
  setDataSource(mode: GameModeKind, id: DataSourceId) {
    const next = { ...state.settings.dataSources };
    if (id === "auto") delete next[mode];
    else next[mode] = id;
    return actions.updateSettings({ dataSources: next });
  },
  setBuildStyle(championId: string, variantId: string) {
    return actions.updateSettings({ buildStyles: { ...state.settings.buildStyles, [championId]: variantId } });
  },
  updateTheme(patch: Partial<ThemeSettings>) {
    return actions.updateSettings({ theme: { ...state.settings.theme, ...patch } });
  },
  /** Release/restore global hotkeys while recording a new keybind. */
  async suspendHotkeys(suspended: boolean) {
    const errors = await bridge.suspendHotkeys(suspended);
    if (!suspended) set({ hotkeyErrors: errors });
  },
  /** The demo on (the sample game) or off. */
  setDemo(demo: boolean) {
    setDemoStage(demo ? "game" : null);
  },
  /** Show a demo stage (null = off). Switching stages clears the previous stage's sample state. */
  setDemoStage(stage: DemoStage | null) {
    setDemoStage(stage);
  },
  /** Demo champ select: hover a champion (not once locked in, nor a teammate's). True when it did. */
  demoHover(id: string): boolean {
    const cs = state.champSelect;
    if (state.demoStage !== "champselect" || !cs || demoPick.locked || !state.data?.championsById.has(id)) return false;
    if (cs.mates?.some((m) => !m.isMe && (m.champion?.id === id || m.hover?.id === id))) return false;
    setDemoPick({ hover: id });
    return true;
  },
  /** Demo champ select: lock in the hovered champion. */
  demoLockIn() {
    if (demoPick.hover && !demoPick.locked) setDemoPick({ locked: demoPick.hover });
  },
  /** Demo champ select: back to picking (nothing hovered or locked in). */
  demoResetPick() {
    setDemoPick({});
  },
  setExploreChampion(id: string) {
    if (id) rememberPick(id);
    set((s) => (s.live ? { explore: { ...s.explore, champion: id, source: "manual" } } : { explore: { ...s.explore, champion: id, source: "manual" }, myAugments: [], offered: [] }));
  },
  setExploreEnemies(ids: string[]) {
    set((s) => ({ explore: { ...s.explore, enemies: ids.slice(0, 5) } }));
  },
  takeAugment(name: string) {
    set((s) => ({
      myAugments: s.myAugments.includes(name) ? s.myAugments : [...s.myAugments, name].slice(-6),
      offered: [],
      offeredSource: "manual",
      scan: { status: "idle" },
    }));
  },
  removeAugment(name: string) {
    set((s) => ({ myAugments: s.myAugments.filter((a) => a !== name) }));
  },
  toggleOffered(name: string) {
    set((s) => ({
      offeredSource: "manual",
      offered: s.offered.includes(name) ? s.offered.filter((a) => a !== name) : [...s.offered, name].slice(-4),
    }));
  },
  clearOffered() {
    set({ offered: [], scan: { status: "idle" } });
  },
  clearStatOffer() {
    set({ statCards: [] });
  },
  async scan() {
    if (!bridge.isTauri) {
      set({ scan: { status: "error", error: "Screen scanning needs the desktop app (Windows). Pick the offered augments below instead." } });
      return;
    }
    await bridge.requestScan();
  },
  async clearHistory() {
    set({ history: [] });
    await bridge.saveHistory([]);
  },
  /**
   * History → Import past games: your recent games from the League client's own match history
   * (up to `max`). Games Nexis already recorded live are kept as they are (they have more detail).
   * Returns how many were added.
   */
  importClientHistory(max = 100): Promise<number> {
    // One import at a time: a second click joins the one already running.
    clientImport ??= runClientImport(max).finally(() => (clientImport = undefined));
    return clientImport;
  },
  async importHistory(records: MatchRecord[]) {
    const merged = [...state.history];
    const ids = new Set(merged.map((m) => m.id));
    for (const r of records) if (!ids.has(r.id)) (ids.add(r.id), merged.push(r));
    merged.sort((a, b) => a.date.localeCompare(b.date));
    set({ history: merged });
    await bridge.saveHistory(merged);
  },
  /**
   * Opt-in "Import to League": write the recommended rune page and/or item set into the League
   * client (whichever is enabled in Settings). Uses the current champion's recommendations unless
   * `input` is given. Shows a toast and returns a per-part summary.
   */
  importToLeague(input?: LeagueImportInput, opts: { auto?: boolean } = {}): Promise<LeagueImportResult> {
    return runLeagueImport(input ?? leagueImportInput, opts.auto ?? false);
  },
  hide() {
    void bridge.hideOverlay();
  },
  quit() {
    void bridge.quitApp();
  },
};

// ------------------------------------------------------------------ History: import past games

let clientImport: Promise<number> | undefined;
async function runClientImport(max: number): Promise<number> {
  const data = state.data;
  if (!data) throw new Error("Game data is still loading.");
  // The backend serves indexes 0..199.
  const found = await fetchClientGames(bridge.lcuMatchHistory, Math.min(max, 200), (raw) => parseClientHistory(raw, data.championsByKey));
  const fresh = found.filter((r) => !state.history.some((m) => m.id === r.id || sameGame(m, r)));
  if (fresh.length) await actions.importHistory(fresh);
  if (!state.settings.showClientGames) await actions.updateSettings({ showClientGames: true });
  return fresh.length;
}

// ------------------------------------------------------------------ Import to League (opt-in)

/** What gets imported: the champion (build style applied) plus its recommendations. */
export interface LeagueImportInput {
  champion: Champion;
  stats?: ChampionStats;
  plan?: BuildPlan;
  /** Enemy team known (live game / explore) → label the situational block accordingly. */
  enemiesKnown?: boolean;
  modeLabel?: string;
  /** Game mode the recommendations are for (Arena has no rune pages). */
  mode?: GameModeKind;
  /** Rune page picked on the Build view (its runeKey); most played otherwise. */
  runeChoice?: ChoiceValue;
}

export interface LeagueImportPart {
  status: "ok" | "skipped" | "error";
  message: string;
}

export interface LeagueImportResult {
  ok: boolean;
  runes: LeagueImportPart;
  itemSet: LeagueImportPart;
}

/** Latest recommendations of the main window (kept fresh by useLeagueAutoImport). */
let leagueImportInput: LeagueImportInput | undefined;
let leagueImportBusy = false;
/**
 * Champion last auto-imported during the current champ select. Only one "Nexis:" page / set exists
 * at a time (each import replaces the previous one), so swapping A → B → A (ARAM bench, trades)
 * must import A again; staying on the same champion must not write again on every poll.
 */
let lastAutoImported: string | undefined;

/** Should auto-import write for `meId` now? (pure, exported for tests) */
export function autoImportDue(lastImported: string | undefined, meId: string | undefined): boolean {
  return !!meId && lastImported !== meId;
}

export function importInputFrom(d: Derived): LeagueImportInput | undefined {
  if (!d.champion) return undefined;
  return { champion: d.champion, stats: d.championStats, plan: d.plan, enemiesKnown: (d.game?.enemies.length ?? 0) > 0, modeLabel: MODE_LABEL[d.gameMode], mode: d.gameMode, runeChoice: d.choice?.rune };
}

async function runLeagueImport(input: LeagueImportInput | undefined, auto: boolean): Promise<LeagueImportResult> {
  const li = state.settings.leagueImport;
  const skipped = (message: string): LeagueImportPart => ({ status: "skipped", message });
  const result: LeagueImportResult = { ok: false, runes: skipped("Rune import is off"), itemSet: skipped("Item set import is off") };
  // The demo never writes to the League client.
  if (state.demoStage) {
    if (!auto) toast("Not available in the demo", "warn", { id: "league-import", detail: "Turn the demo off to import a build." });
    return { ...result, runes: skipped("Demo"), itemSet: skipped("Demo") };
  }
  if (!li.runes && !li.itemSets) {
    if (!auto) toast("Import to League is off", "warn", { id: "league-import", detail: "Turn it on in Settings → League client." });
    return result;
  }
  if (!input) {
    if (!auto) toast("Pick a champion first", "warn", { id: "league-import" });
    return { ...result, runes: skipped("No champion"), itemSet: skipped("No champion") };
  }
  if (leagueImportBusy) return { ...result, runes: skipped("Already importing"), itemSet: skipped("Already importing") };
  leagueImportBusy = true;
  const err = (e: unknown): LeagueImportPart => ({ status: "error", message: String(e instanceof Error ? e.message : e).replace(/^Error:\s*/, "") });
  try {
    const { champion } = input;
    if (li.runes && input.mode === "arena") {
      result.runes = skipped("Arena has no rune pages");
    } else if (li.runes) {
      const page = buildRunePage(champion, input.stats, undefined, input.runeChoice);
      if ("error" in page) result.runes = { status: "error", message: page.error };
      else
        result.runes = await bridge
          .lcuApplyRunes(page.name, page.primary, page.sub, page.perks)
          .then((): LeagueImportPart => ({ status: "ok", message: `Rune page "${page.name}"` }), err);
    }
    if (li.itemSets) {
      const blocks = input.plan ? buildItemSetBlocks(input.plan, { enemiesKnown: input.enemiesKnown }) : [];
      const title = itemSetTitle(champion, input.modeLabel);
      if (!blocks.length) result.itemSet = { status: "error", message: `No build for ${champion.name} yet.` };
      else
        result.itemSet = await bridge
          .lcuApplyItemSet(champion.key, title, JSON.stringify(blocks))
          .then((): LeagueImportPart => ({ status: "ok", message: `Item set "${title}"` }), err);
    }
  } finally {
    leagueImportBusy = false;
  }
  const parts = [result.runes, result.itemSet].filter((p) => p.status !== "skipped");
  const failed = parts.filter((p) => p.status === "error");
  result.ok = parts.length > 0 && failed.length === 0;
  const done = parts.filter((p) => p.status === "ok").map((p) => p.message);
  if (!parts.length) {
    if (!auto) toast("Nothing to import", "warn", { id: "league-import", detail: [result.runes, result.itemSet].map((p) => p.message).join(" · ") });
  } else if (result.ok) toast(`Imported to League${auto ? " (auto)" : ""}`, "good", { id: "league-import", detail: done.join(" · ") });
  else if (done.length) toast("Imported to League (partly)", "warn", { id: "league-import", detail: [...done, ...failed.map((f) => f.message)].join(" · ") });
  else toast("Couldn't import to League", "bad", { id: "league-import", detail: failed.map((f) => f.message).join(" · ") });
  return result;
}

/**
 * Mount once in the main window (App). One-time migration of legacy index-based option picks
 * (settings.buildChoices) to stable option keys, once this champion's stats-based options are known:
 * indices that still name an option become its key, the rest are dropped. Rune keys saved before
 * stat shards were part of the key are upgraded to the full key of the first page with the same runes.
 */
export function useMigrateBuildChoice(d: Derived) {
  const { choiceKey, choice, championStats, statsSource, plan } = d;
  const variantIsDefault = !d.variant || d.variants[0]?.id === d.variant.id;
  useEffect(() => {
    if (currentView !== "main" || !choiceKey || !choice || statsSource !== "global" || !plan) return;
    if (!needsMigration(choice)) return; // nothing legacy: no index picks, no rune key without shards
    const patch = migrateChoice(choice, {
      rune: runeOptions(championStats).map(runeKey),
      spells: spellOptions(championStats).map(spellKey),
      // Core / starter options only exist for the champion's default build style: leave them until then.
      ...(variantIsDefault ? { core: plan.coreOptions.map((o) => o.key), starter: plan.starterOptions.map((o) => o.key) } : {}),
      boots: plan.bootsOptions.map((o) => o.key),
    });
    if (patch) void actions.setBuildChoice(choiceKey, patch);
  }, [choiceKey, choice, championStats, statsSource, plan, variantIsDefault]);
}

/**
 * Mount once in the main window (App). Keeps the import input current for the "Import to League"
 * button and, when auto-import is on, imports once per champion locked in champ select (debounced,
 * after that champion's stats finished loading).
 */
export function useLeagueAutoImport(d: Derived) {
  const champSelect = useApp((s) => s.champSelect);
  const li = useApp((s) => s.settings.leagueImport);
  const statsEntry = useApp((s) => (d.champion ? s.web.champions[webKey(d.gameMode, d.champion.id, d.position)] : undefined));
  const input = useMemo(() => importInputFrom(d), [d.champion, d.championStats, d.plan, d.game, d.gameMode, d.choice]);
  useEffect(() => {
    leagueImportInput = input;
  }, [input]);

  const meId = champSelect?.me?.id;
  const inChampSelect = !!champSelect;
  const statsLoading = state.settings.webStats && statsEntry === "loading";
  useEffect(() => {
    if (!inChampSelect) lastAutoImported = undefined; // next champ select imports again
  }, [inChampSelect]);
  useEffect(() => {
    if (!li.auto || !(li.runes || li.itemSets) || !meId || currentView !== "main" || statsLoading || state.demoStage) return;
    if (!autoImportDue(lastAutoImported, meId) || input?.champion.id !== meId || !input.plan) return;
    const t = setTimeout(() => {
      if (!autoImportDue(lastAutoImported, meId) || leagueImportInput?.champion.id !== meId) return;
      lastAutoImported = meId;
      void runLeagueImport(leagueImportInput, true);
    }, 1500);
    return () => clearTimeout(t);
  }, [li.auto, li.runes, li.itemSets, meId, statsLoading, input?.champion.id, !!input?.plan]);
}

// ------------------------------------------------------------------ backend wiring

export interface ChampSelectRaw {
  localPlayerCellId?: number;
  myTeam?: Array<{ cellId: number; championId: number; championPickIntent?: number; assignedPosition?: string; gameName?: string; tagLine?: string; nameVisibilityType?: string }>;
  benchChampions?: Array<{ championId: number }>;
  benchEnabled?: boolean;
  /** Added by the backend: champion keys offered to you as cards. */
  subsetChampionIds?: number[];
}

function parseChampSelect(raw: ChampSelectRaw | null, data: StaticData): ChampSelectState | null {
  if (!raw || !raw.myTeam) return null;
  const byKey = (k: number) => data.championsByKey.get(k);
  const meCell = raw.myTeam.find((p) => p.cellId === raw.localPlayerCellId);
  // Hover (pick intent): only while nothing is locked in that slot.
  const hoverOf = (p: { championId: number; championPickIntent?: number }) => (!byKey(p.championId) && p.championPickIntent ? byKey(p.championPickIntent) : undefined);
  const hover = meCell ? hoverOf(meCell) : undefined;
  return {
    position: meCell?.assignedPosition || undefined,
    me: meCell ? byKey(meCell.championId) : undefined,
    ...(hover ? { hover } : {}),
    team: raw.myTeam.map((p) => byKey(p.championId)).filter((c): c is Champion => !!c),
    // Riot IDs only when the client shows them (hidden in ranked solo / duo champ select).
    mates: raw.myTeam.map((p) => ({
      ...(p.gameName && p.tagLine && p.nameVisibilityType !== "HIDDEN" ? { riotId: `${p.gameName}#${p.tagLine}` } : {}),
      champion: byKey(p.championId),
      position: p.assignedPosition || undefined,
      isMe: p.cellId === raw.localPlayerCellId,
      ...(hoverOf(p) ? { hover: hoverOf(p) } : {}),
    })),
    bench: (raw.benchChampions ?? []).map((b) => byKey(b.championId)).filter((c): c is Champion => !!c),
    ...(raw.subsetChampionIds?.length ? { offers: raw.subsetChampionIds.map(byKey).filter((c): c is Champion => !!c) } : {}),
  };
}

let lastGameKey = "";
let tabSwitchedFor = "";
let intelPrev: GameSnapshot | null = null;
let intelPlan: { key: string; sig: string; plan: BuildPlan } | null = null;
const toastedBuild = new Set<string>();
let recordedGame = "";
/** Post-game timeline of the current game (main window only). */
let timelineRec: TimelineRecorder | null = null;

/** Remember the auto-detected champion so the app stays on it after the game / outside champ select. */
function rememberChampion(id: string) {
  if (state.explore.champion !== id || state.explore.source !== "detected") set((s) => ({ explore: { ...s.explore, champion: id, source: "detected" } }));
  if (state.settings.lastChampion !== id && currentView === "main") {
    const settings = { ...state.settings, lastChampion: id };
    set({ settings });
    void bridge.saveSettingsRaw({ lastChampion: id }, true, true);
  }
}

function rememberMode(mode: GameModeKind | undefined) {
  if (!mode || mode === state.settings.lastMode || currentView !== "main") return;
  const settings = { ...state.settings, lastMode: mode };
  set({ settings });
  void bridge.saveSettingsRaw({ lastMode: mode }, true, true);
}

/** Identifies one game: everyone in it (Riot ID, else champion), sorted — so it doesn't change if
 *  a poll lists players in another order or briefly gets your team wrong. */
function gameKeyOf(snap: GameSnapshot): string {
  return gamePlayers(snap).join(",");
}
function gamePlayers(snap: GameSnapshot): string[] {
  return [snap.me, ...snap.allies, ...snap.enemies].map((p) => p.riotId || p.championName).sort();
}
/** A poll that lists only some of the same players (partial data) is not a new game. */
function samePlayersSubset(snap: GameSnapshot, key: string): boolean {
  if (!key) return false;
  const known = new Set(key.split(","));
  return gamePlayers(snap).every((p) => known.has(p));
}

/** Augments of a game that just "ended", kept briefly in case it was only a gap in the data. */
let parkedAugments: { key: string; augs: string[]; at: number } | null = null;
const PARK_MS = 10 * 60_000;

function onLiveGame(raw: AllGameDataRaw) {
  const parsed = parseLiveGame(raw, state.data, state.champSelect?.me?.id || state.explore.champion || state.settings.lastChampion);
  if (!parsed) return;
  // A real game ends the demo (and clears its sample champ select / offers first).
  if (state.demoStage) setDemoStage(null);
  // Reuse unchanged parts of the previous snapshot (an identical poll keeps the same object).
  const snap = stabilizeSnapshot(state.live, parsed);
  // New game → reset per-game augment state. The key ignores player order, and a snapshot with
  // no enemies listed (a partial poll) never counts as a new game.
  const key = gameKeyOf(snap);
  if (key !== lastGameKey && !samePlayersSubset(snap, lastGameKey)) {
    // Keep what you had, in case this "new game" turns out to be the same one.
    if (lastGameKey && state.myAugments.length) parkedAugments = { key: lastGameKey, augs: [...state.myAugments], at: Date.now() };
    lastGameKey = key;
    intelPrev = null;
    intelPlan = null;
    timelineRec = null;
    pickTracker = NEW_TRACKER;
    if (offerActive) {
      offerActive = false;
      if (currentView === "main") void bridge.setOfferActive(false);
    }
    toastedBuild.clear();
    // The same game coming back after a gap in the game's data (it looked over for a few seconds):
    // keep the augments you had picked.
    const parked = parkedAugments && parkedAugments.key === key && Date.now() - parkedAugments.at < PARK_MS ? parkedAugments.augs : [];
    parkedAugments = null;
    // The main window owns your augments (the HUD layer draws them from its view, app/hudFeed.tsx).
    set({ ...(currentView === "main" ? { myAugments: parked } : {}), offered: [], scan: { status: "idle" }, intel: [] });
  }
  // Nexis restarted mid-game (it or the PC crashed): bring back this game's picks, if it's the same game.
  if (savedSession && currentView === "main" && !snap.loading && !snap.ended) restoreSession(snap, key);
  const fromChampSelect = !!state.champSelect;
  if (snap !== state.live || state.champSelect) set({ live: snap, champSelect: null, ...(state.tab === "champselect" ? { tab: "live" as Tab } : {}) });
  // Scoreboard intel: what changed since the last snapshot (items completed, levels, fights).
  if (intelPrev && state.data && !snap.loading) {
    const ev = diffSnapshots(intelPrev, snap, state.data);
    if (ev.length) set((s) => ({ intel: appendIntel(s.intel, ev) }));
  }
  if (!snap.loading) intelPrev = snap;
  if (currentView === "main" && state.data) {
    const before = timelineRec;
    timelineRec = stepTimeline(timelineRec, snap, state.data);
    if (timelineRec !== before) noteSessionChange();
  }
  // Open the Live game page once per game: on the loading screen, straight from champ select or
  // from Home (only matters if the overlay is open; never mid-change in Settings or Overlays).
  if (tabSwitchedFor !== key && currentView === "main" && !snap.ended && (snap.loading || fromChampSelect || state.tab === "home" || tabRestored)) {
    tabSwitchedFor = key;
    if (!keepsTab(state.tab)) set({ tab: "live" });
  }
  void scoutPlayers(snap, key);
  if (snap.me.champion) rememberChampion(snap.me.champion.id);
  rememberMode(modeFromGameMode(snap.gameMode));
  // Only the main window records history (the HUD window has no augment picks), and never
  // spectated games (no active player).
  rememberMe(raw.activePlayer?.riotId);
  if (snap.ended && recordedGame !== key && currentView === "main" && (raw.activePlayer?.riotId || raw.activePlayer?.summonerName)) {
    recordedGame = key;
    clearSession();
    void recordMatch(snap);
  }
}

// ------------------------------------------------------------------ game session (crash recovery)

/** The in-game session on disk (main window): what Nexis worked out during the game. */
const SESSION_STORE = "session.json";
/** At most one write this often (and within this long of a change). */
const SESSION_SAVE_MS = 2000;
/** The saved session read at startup, until the first in-game snapshot decides its fate. */
let savedSession: SavedSession | null = null;
let sessionTimer: ReturnType<typeof setTimeout> | undefined;
let sessionSig = "";

/** This game's session as it would be saved (null: no game to save). */
function currentSession(now = Date.now()): SavedSession | null {
  const snap = state.live;
  if (!snap || snap.loading || snap.ended || snap.source !== "live" || !lastGameKey || recordedGame === lastGameKey) return null;
  return {
    v: SESSION_VERSION,
    ...sessionIdentity(lastGameKey, snap.gameMode, snap.gameTime, now),
    savedAt: now,
    myAugments: [...state.myAugments],
    offered: [...state.offered],
    offeredSource: state.offeredSource,
    pickOffer: [...pickTracker.offer],
    intel: state.intel,
    toasted: [...toastedBuild],
    timeline: timelineRec,
    champion: snap.me.champion?.id ?? snap.me.championName,
  };
}

/** Something of the session changed: save it within `SESSION_SAVE_MS` (never more often). */
function noteSessionChange() {
  // Not until a saved session was restored or turned down (it would be overwritten by an empty one).
  if (currentView !== "main" || !started || savedSession || pendingRecovery || sessionTimer || !state.live || state.demoStage) return;
  sessionTimer = setTimeout(() => {
    sessionTimer = undefined;
    const s = currentSession();
    if (!s) return;
    const sig = sessionSignature(s);
    if (sig === sessionSig) return;
    sessionSig = sig;
    void bridge.saveStore(SESSION_STORE, s).catch(() => {});
  }, SESSION_SAVE_MS);
}

/** The game is over (recorded): its session has nothing more to give. */
function clearSession() {
  if (currentView !== "main") return;
  if (sessionTimer) clearTimeout(sessionTimer);
  sessionTimer = undefined;
  savedSession = null;
  pendingRecovery = null;
  if (state.recovery) set({ recovery: null });
  if (sessionSig === "cleared") return;
  sessionSig = "cleared";
  void bridge.saveStore(SESSION_STORE, null).catch(() => {});
}

/** Read the saved session at startup (main window). */
async function loadSession() {
  try {
    savedSession = normalizeSession(await bridge.loadStore<unknown>(SESSION_STORE)) ?? null;
  } catch {
    savedSession = null;
  }
}

/** A saved session of this very game, waiting for your answer (see `state.recovery`). */
let pendingRecovery: SavedSession | null = null;

/**
 * The first in-game snapshot after a start: when the saved session is this same game (same
 * players, mode, start time and champion) and has something in it, ask before recovering it;
 * anything else is dropped without asking. Nothing is restored until you say so.
 */
function restoreSession(snap: GameSnapshot, key: string) {
  const saved = savedSession;
  savedSession = null;
  if (!saved) return;
  const champion = snap.me.champion?.id ?? snap.me.championName;
  if (!sessionMatches(saved, sessionIdentity(key, snap.gameMode, snap.gameTime), Date.now(), champion) || !sessionHasPicks(saved)) {
    bridge.diagNote("ui", "saved game session is for another game or empty: discarded");
    clearSession();
    return;
  }
  pendingRecovery = saved;
  set({ recovery: { champion, mode: snap.gameMode, augments: saved.myAugments, gameTime: saved.gameTime } });
  bridge.diagNote("ui", "saved game session matches this game: asking to recover it");
  // Ask where you'll see it: the overlay comes up once with the question.
  void bridge.showOverlay();
}

/** You chose to recover the saved game: bring back its augments, offer, intel and timeline. */
function applyRecovery() {
  const saved = pendingRecovery;
  pendingRecovery = null;
  set({ recovery: null });
  if (!saved || !state.live || state.live.ended) return;
  const myAugments = [...saved.myAugments, ...state.myAugments.filter((a) => !saved.myAugments.includes(a))].slice(-6);
  if (saved.timeline && !timelineRec) timelineRec = saved.timeline;
  for (const id of saved.toasted) toastedBuild.add(id);
  if (saved.pickOffer.length && !pickTracker.offer.length) pickTracker = { offer: saved.pickOffer };
  set((s) => ({
    myAugments,
    ...(s.offered.length ? {} : { offered: saved.offered, offeredSource: saved.offeredSource }),
    intel: s.intel.length ? appendIntel(saved.intel, s.intel) : saved.intel,
  }));
  bridge.diagNote("ui", `recovered this game's session (${myAugments.length} augment${myAugments.length === 1 ? "" : "s"})`);
  toast("Recovered this game's augments and picks", "good", { id: "session-restore" });
  noteSessionChange();
}

/** You chose to start fresh: the saved game is deleted and this game saves from now on. */
function discardRecovery() {
  clearSession();
  noteSessionChange();
}

/** Remember your Riot ID and region (local settings only) so links to your OP.GG profile can be built. */
function rememberMe(riotId?: string | null) {
  if (currentView !== "main") return;
  const region = opggRegionFromPlatform(state.clientInfo?.platformId || state.clientInfo?.region || "");
  const patch: Partial<Settings> = {};
  if (riotId && riotId.includes("#") && riotId !== state.settings.myRiotId) patch.myRiotId = riotId;
  if (region && region !== state.settings.myRegion) patch.myRegion = region;
  if (Object.keys(patch).length) void actions.updateSettings(patch);
}

/** Your OP.GG profile link, once Nexis has seen your Riot ID and region. */
export function myOpggLink(settings: Pick<Settings, "myRiotId" | "myRegion">): string | undefined {
  return settings.myRiotId && settings.myRegion ? profileUrl(settings.myRiotId, settings.myRegion) : undefined;
}

async function recordMatch(snap: GameSnapshot) {
  const champ = snap.me.champion;
  if (!champ || !snap.ended) return;
  const rec: MatchRecord = {
    id: `${Date.now()}-${champ.id}`,
    date: new Date().toISOString(),
    champion: champ.id,
    result: snap.ended.result,
    kills: snap.me.kills,
    deaths: snap.me.deaths,
    assists: snap.me.assists,
    durationSec: Math.round(snap.gameTime),
    items: snap.me.items.map((i) => i.id),
    augments: [...state.myAugments],
    enemies: snap.enemies.map((e) => e.champion?.id ?? e.championName),
    gameMode: snap.gameMode,
    ...gameExtras(snap),
    ...(timelineRec?.timeline.samples.length ? { timeline: timelineRec.timeline } : {}),
  };
  // Never record the same game twice (e.g. the end screen still answering after a lost poll).
  const dup = state.history.some(
    (m) => m.champion === rec.champion && m.gameMode === rec.gameMode && Math.abs(m.durationSec - rec.durationSec) <= 5 && m.kills === rec.kills && m.deaths === rec.deaths && m.assists === rec.assists && Date.now() - Date.parse(m.date) < 30 * 60_000,
  );
  if (dup) return;
  await saveGameRecord(rec);
}

/** Your team's kills (for kill participation) and the patch (the game data's version), when known. */
function gameExtras(snap: GameSnapshot): Pick<MatchRecord, "teamKills" | "patch"> {
  const teamKills = snap.me.kills + snap.allies.reduce((n, p) => n + (p.kills || 0), 0);
  const patch = patchOf(state.data?.version);
  return { ...(teamKills > 0 ? { teamKills } : {}), ...(patch ? { patch } : {}) };
}

/** Add a finished game to History and open its post-game summary (if that's on). */
async function saveGameRecord(rec: MatchRecord) {
  const history = [...state.history, rec];
  set({ history, postGame: state.settings.showPostGame ? rec : null });
  await bridge.saveHistory(history);
  if (state.settings.showPostGame) void bridge.showOverlay();
  // End-of-game stats that came in before the record: add them now; else read them in a moment.
  const early = pendingEog && Date.now() - pendingEog.at < 10 * 60_000 ? pendingEog.eog : undefined;
  if (!(early && (await attachEog(early)))) void readEogStats(rec.id);
}

// ------------------------------------------------------------------ end-of-game stats (everyone)

/** End-of-game stats that arrived before their game was recorded. */
let pendingEog: { eog: EogGame; at: number } | null = null;

function onEogStats(raw: unknown) {
  if (currentView !== "main" || !state.data) return;
  const eog = parseEogBlock(raw, state.data.championsByKey);
  if (!eog || eog.remake) return;
  void attachEog(eog).then((done) => {
    if (!done) pendingEog = { eog, at: Date.now() };
  });
}

/** Add the game's players to its record (and the open post-game summary). False: no such game. */
async function attachEog(eog: EogGame): Promise<boolean> {
  const i = eogRecordIndex(state.history, eog);
  if (i < 0) return false;
  const rec = withEog(state.history[i], eog);
  const history = state.history.slice();
  history[i] = rec;
  pendingEog = null;
  set({ history, ...(state.postGame?.id === rec.id ? { postGame: rec } : {}) });
  await bridge.saveHistory(history);
  return true;
}

/**
 * The push event can be missed (the client's event socket down): read the stats block a few times
 * after the game is recorded, until the record has its players (read-only GET).
 */
async function readEogStats(id: string) {
  for (const wait of [20_000, 40_000, 60_000]) {
    await new Promise((r) => setTimeout(r, wait));
    const rec = state.history.find((m) => m.id === id);
    if (!rec || rec.players?.length) return;
    const data = state.data;
    if (!data) continue;
    try {
      const eog = parseEogBlock(await bridge.lcuEogStats(), data.championsByKey);
      if (eog && !eog.remake && (await attachEog(eog))) return;
    } catch {
      /* no stats block yet, or the client is closed */
    }
  }
}

/**
 * The game closed before League's "game over" event was seen (e.g. Continue clicked right away):
 * look the game up in the League client's own match history (read-only) for the result, and record
 * it with what Nexis saw live (augments, timeline). Retries for about a minute while the client
 * files the game.
 */
async function recoverUnrecordedGame(snap: GameSnapshot, augments: string[], timeline: GameTimeline | undefined) {
  const champ = snap.me.champion;
  if (!champ || snap.gameTime < 120 || currentView !== "main") return;
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, i ? 15_000 : 4_000));
    const data = state.data;
    if (!data) continue;
    try {
      const games = parseClientHistory(await bridge.lcuMatchHistory(0, 4), data.championsByKey);
      const g = games.find((r) => r.champion === champ.id && Math.abs(r.durationSec - snap.gameTime) < 150 && Date.now() - Date.parse(r.date) < 30 * 60_000);
      if (!g) continue;
      if (state.history.some((m) => m.id === g.id || sameGame(m, g))) return;
      const { source: _source, ...found } = g;
      await saveGameRecord({
        ...found,
        id: `${Date.now()}-${champ.id}`,
        augments,
        enemies: snap.enemies.map((e) => e.champion?.id ?? e.championName),
        items: found.items.length ? found.items : snap.me.items.map((it) => it.id),
        // The client's patch (the game's own version) wins over the game data's.
        ...gameExtras(snap),
        ...(found.patch ? { patch: found.patch } : {}),
        ...(timeline?.samples.length ? { timeline } : {}),
      });
      bridge.diagNote("ui", `recorded ${champ.id} from the client's match history (no game-over event seen)`);
      return;
    } catch {
      /* client not answering yet: try again */
    }
  }
}

let missedScans = 0;
let pendingCards = "";
let missedStatScans = 0;
let pendingStats = "";
let pickTracker: PickTracker = NEW_TRACKER;

/**
 * Whether a background scan's cards should show right away. Three recognized augment names at once
 * is an offer (stray fight text never matches three); with only two, wait for the same pair in the
 * next scan (~0.6 s later) so random text can't flash badges.
 */
export function offerConfirmed(count: number, sig: string, pending: string): boolean {
  return count >= 3 || sig === pending;
}

let offerActive = false;
let lastTrace = "";

function onScan(payload: { ok: boolean; auto?: boolean; error?: string; scan?: { lines: OcrLine[]; millis: number; bright?: number[] } }) {
  if (payload.auto) {
    // Background detection: update the in-game badges quietly.
    // The open shop is never an offer: its item tags read like stat cards.
    const shop = payload.ok && !!payload.scan && isShopScreen(payload.scan.lines);
    const augMatches = payload.ok && payload.scan && !shop ? matchAugments(payload.scan.lines, AUGMENTS) : [];
    // A Stat Anvil offer (stat cards, not augments): rated separately, never recorded as a pick.
    const statOffer = payload.ok && payload.scan && !shop ? matchStatCards(payload.scan.lines) : undefined;
    // With the shop open, bare stat names aren't enough: only the "Stat Anvil" label / shard titles.
    const statsUp = !!statOffer && isStatOffer(statOffer, augMatches.length) && (!state.shopOpen || statOffer.anvil || statOffer.shards >= 2);
    const matches = statsUp ? [] : augMatches;
    if (statsUp) {
      missedStatScans = 0;
      const sig = statOffer.cards.map((c) => c.name).join("|");
      // The "Stat Anvil" label / shard titles are certain; bare stat names need the same cards twice.
      const confirmed = statOffer.anvil || statOffer.shards >= 2 || offerConfirmed(statOffer.cards.length, sig, pendingStats);
      pendingStats = sig;
      if (confirmed && sig !== state.statCards.map((c) => c.name).join("|")) set({ statCards: statOffer.cards });
    } else if (payload.ok) {
      pendingStats = "";
      if (state.statCards.length && ++missedStatScans >= 2) set({ statCards: [] });
    }
    // Pick detection from the scans alone (the card left on screen after you choose).
    // A failed scan says nothing about the cards: don't count it as "no cards" for pick detection.
    const step = payload.ok
      ? stepPick(pickTracker, matches.map((m) => m.augment.name), Date.now(), {
          xs: matches.length >= 3 ? Object.fromEntries(matches.map((m) => [m.augment.name, m.x])) : undefined,
          bright: payload.scan?.bright,
        })
      : { tracker: pickTracker, picked: undefined };
    pickTracker = step.tracker;
    // Pick-detection trace for Settings → Diagnostics: only when what's on screen changes.
    if (currentView === "main" && payload.ok && (pickTracker.offer.length || matches.length)) {
      const seen = matches.map((m) => m.augment.name).join(" | ");
      if (seen !== lastTrace) {
        lastTrace = seen;
        bridge.diagNote("picks", `${matches.length} card${matches.length === 1 ? "" : "s"}${seen ? `: ${seen}` : ""}`);
      }
    }
    if (step.picked && currentView === "main") bridge.diagNote("picks", `picked ${step.picked}${state.settings.detectPicks ? "" : " (detection off)"}`);
    // Fast scans while an offer is open (cards on screen or the pick still being decided).
    const active = pickTracker.offer.length > 0;
    if (active !== offerActive) {
      offerActive = active;
      if (currentView === "main") void bridge.setOfferActive(active);
    }
    if (step.picked && currentView === "main" && state.settings.detectPicks && !state.myAugments.includes(step.picked)) actions.takeAugment(step.picked);
    if (matches.length >= 2) {
      missedScans = 0;
      const names = matches.map((m) => m.augment.name);
      const sig = names.join("|");
      const confirmed = offerConfirmed(matches.length, sig, pendingCards);
      pendingCards = sig;
      const changed = sig !== state.cards.map((c) => c.augment.name).join("|");
      if (confirmed && changed) {
        const keepManual = state.offeredSource === "manual" && state.offered.length > 0;
        set({ cards: matches, ...(keepManual ? {} : { offered: names, offeredSource: "auto" as const }) });
      }
    } else {
      pendingCards = "";
      if (state.cards.length && ++missedScans >= 2) set({ cards: [] });
    }
    return;
  }
  if (!payload.ok || !payload.scan) {
    set({ scan: { status: "error", error: payload.error ?? "Scan failed" } });
    return;
  }
  const shop = isShopScreen(payload.scan.lines);
  const augMatches = shop ? [] : matchAugments(payload.scan.lines, AUGMENTS);
  const statOffer = shop ? { cards: [], anvil: false, shards: 0 } : matchStatCards(payload.scan.lines);
  if (isStatOffer(statOffer, augMatches.length)) {
    set({ scan: { status: "done", ms: payload.scan.millis, lines: payload.scan.lines, matches: [], stats: statOffer.cards.length }, statCards: statOffer.cards });
    return;
  }
  const matches = augMatches;
  set({
    scan: {
      status: matches.length ? "done" : "error",
      error: matches.length ? undefined : shop ? "The shop is open. Close it and scan again while the cards are on screen." : "No augment names recognized. Press the scan hotkey while the augment cards are on screen, or adjust the scan region in Settings.",
      ms: payload.scan.millis,
      lines: payload.scan.lines,
      matches,
    },
    offered: matches.map((m) => m.augment.name),
    offeredSource: "auto",
    ...(matches.length ? { statCards: [] } : {}),
  });
}

// ------------------------------------------------------------------ HexMayhem web stats

async function loadCombos(force = false) {
  if (!state.settings.webStats) return;
  try {
    const html = await bridge.fetchText(COMBOS_URL, "hexmayhem-combos.html", force ? 0 : STATS_MAX_AGE_H);
    const combos = parseCombos(html);
    if (combos.length) set((s) => ({ web: { ...s.web, combos, version: s.web.version + 1 } }));
  } catch {
    /* optional data: the app works without combos */
  }
}

async function loadWebGlobal(force = false) {
  if (!state.settings.webStats || state.web.status === "loading") return;
  set((s) => ({ web: { ...s.web, status: "loading", error: undefined } }));
  try {
    const html = await bridge.fetchText(AUGMENTS_URL, "hexmayhem-augments.html", force ? 0 : STATS_MAX_AGE_H);
    noteNet(true);
    const { patch, rows } = parseAugmentTable(html);
    const dataDate = /Data date[^0-9]{0,80}(\d{4}-\d{2}-\d{2})/.exec(html.replace(/<[^>]+>/g, " "))?.[1];
    if (!rows.length) throw new Error("No augment data found on the page (site layout may have changed)");
    registerAugments(rows);
    const global: Record<string, GlobalAugmentStat> = {};
    let n = 0;
    let wins = 0;
    for (const r of rows) {
      global[r.name] = { wr: r.wr / 100, pr: r.pr / 100, n: r.n, tier: r.tier };
      n += r.n;
      wins += (r.n * r.wr) / 100;
    }
    set((s) => ({
      web: { ...s.web, global, globalAvgWr: n ? wins / n : 0.5, patch, dataDate, totalAugments: rows.length, status: "ok", version: s.web.version + 1, fetchedAt: Date.now() },
    }));
  } catch (e) {
    noteNet(false, e);
    set((s) => ({ web: { ...s.web, status: "error", error: String(e) } }));
  }
}

/** A fetch reached its site (`ok`) or failed: a network failure marks the app offline, unless
 *  another site answered just now (then only that site is down, which its own card says). */
function noteNet(ok: boolean, error?: unknown) {
  if (ok) lastFetchOk = Date.now();
  // A cached copy also "succeeds" while offline: only the browser saying it's online clears the note.
  const down = browserOffline() || (!ok && isNetworkError(error) && Date.now() - lastFetchOk > 30_000);
  const next = ok ? (down ? "offline" : "online") : down ? "offline" : state.net;
  if (next !== state.net) set({ net: next });
}
let lastFetchOk = 0;

/** Loads per-champion stats for a mode. Providers register per mode (HexMayhem for Mayhem, OP.GG for ARAM / SR). */
export type ChampionStatsProvider = (championId: string, data: StaticData, maxAgeHours: number, position?: string) => Promise<ChampionStats | undefined>;
const providers: Partial<Record<GameModeKind, ChampionStatsProvider>> = {
  mayhem: async (id, data, maxAge) => {
    // HexMayhem publishes no runes: OP.GG's Mayhem runes page fills them in (failure = no runes).
    const runes = bridge
      .fetchText(opggChampionUrl("aram-mayhem", id, undefined, "runes"), `opgg-aram-mayhem-${id.toLowerCase()}-main-runes.html`, maxAge)
      .then(opggRunePages)
      .catch(() => undefined);
    const html = await bridge.fetchText(championUrl(id), `hexmayhem-${id.toLowerCase()}.html`, maxAge);
    const parsed = parseChampionPage(html);
    if (!parsed) return undefined;
    registerAugments(parsed.augments);
    return withOpggRunes(toChampionStats(parsed, data), await runes);
  },
};
const opggProvider =
  (mode: OpggMode): ChampionStatsProvider =>
  async (id, data, maxAge, pos) => {
    const position = mode === "ranked" ? pos : undefined;
    const get = (page: "build" | "items" | "runes") =>
      bridge
        .fetchText(opggChampionUrl(mode, id, position, page), `opgg-${mode}-${id.toLowerCase()}-${position ?? "main"}-${page}.html`, maxAge)
        .then(parseOpggChampionPage)
        .catch(() => undefined);
    const merged = mergeOpggChampion(...(await Promise.all([get("build"), get("items"), get("runes")])));
    return merged ? opggToChampionStats(merged, data) : undefined;
  };
providers.aram = opggProvider("aram");
providers.sr = opggProvider("ranked");
providers.arena = arenaStatsProvider(bridge.fetchText, bridge.fetchJson, registerArenaAugments);

export function registerStatsProvider(mode: GameModeKind, provider: ChampionStatsProvider) {
  providers[mode] = provider;
}

/** Stats are refreshed at most this often (hours) unless the user forces a refresh. */
const STATS_MAX_AGE_H = 3;

async function ensureChampionStats(mode: GameModeKind, id: string, force = false, position = rolePosition(state)) {
  const key = webKey(mode, id, position);
  const prev = state.web.champions[key];
  // 10: failed fetches are retried after 2 minutes instead of never.
  const retryable = prev === "error" && Date.now() - (webErrorAt.get(key) ?? 0) > 120_000;
  if (!state.data || (!force && prev && !retryable)) return;
  const provider = providers[mode];
  if (!provider) return;
  set((s) => ({ web: { ...s.web, champions: { ...s.web.champions, [key]: "loading" } } }));
  try {
    const cs = await provider(id, state.data!, force ? 0 : STATS_MAX_AGE_H, position);
    if (!cs) throw new Error("No stats on page");
    set((s) => ({ web: { ...s.web, champions: { ...s.web.champions, [key]: cs }, version: s.web.version + 1, fetchedAt: Date.now() } }));
  } catch (e) {
    noteNet(false, e);
    webErrorAt.set(key, Date.now());
    set((s) => ({ web: { ...s.web, champions: { ...s.web.champions, [key]: "error" } } }));
  }
}
const webErrorAt = new Map<string, number>();

// ------------------------------------------------------------------ OP.GG player scouting

/** FNV-1a 32-bit hash → hex, for collision-free cache file names. */
function hashString(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0") + str.length.toString(16);
}

/** Fetch OP.GG profiles for everyone in the game, 3 at a time, cached ~1 h. Runs once per game. */
async function scoutPlayers(snap: GameSnapshot, gameKey: string) {
  await scoutRiotIds([snap.me, ...snap.allies, ...snap.enemies].map((p) => p.riotId), gameKey);
}

/** Fetch OP.GG profiles for these Riot IDs (game or champ select), 3 at a time, cached ~1 h. */
async function scoutRiotIds(ids: string[], gameKey: string) {
  if (currentView !== "main" || !state.settings.webStats || state.scout.gameKey === gameKey) return;
  const region = opggRegionFromPlatform(state.clientInfo?.platformId || state.clientInfo?.region || "");
  if (!region) return; // need the League client's region first; retried on the next snapshot
  const players = ids.filter((id) => /#/.test(id)); // skip hidden / streamer-mode names
  set({ scout: { region, gameKey, profiles: Object.fromEntries(players.map((id) => [id, "loading" as const])) } });
  const get = (url: string) => bridge.fetchText(url, `opgg-profile-${region}-${hashString(url)}`, 1);
  const queue = [...players];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      let found: PlayerProfile | undefined;
      try {
        found = await loadProfile(id, region, get);
      } catch {
        /* unknown / private account */
      }
      // OP.GG no longer lists recent matches: fill them from the League client's match history.
      if (!found?.recent.length) found = withLcuHistory(found, id, await clientRecentGames(id));
      const result: PlayerProfile | "error" = found ?? "error";
      if (state.scout.gameKey !== gameKey) return; // a new game started
      set((s) => ({ scout: { ...s.scout, profiles: { ...s.scout.profiles, [id]: result } } }));
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

/** Recent games from the League client's history per Riot ID (shared by champ select and the game). */
const clientGamesCache = new Map<string, { at: number; games: RecentGame[] }>();
const CLIENT_GAMES_TTL = 30 * 60_000;

/**
 * A player's last 20 games from the League client's own match history (read-only), newest first.
 * Empty outside the desktop app, when the client is closed, the player isn't found or their
 * history is hidden: no error is shown, the history tags just don't appear.
 */
async function clientRecentGames(riotId: string): Promise<RecentGame[]> {
  if (!bridge.lcuScoutAvailable() || !state.data) return [];
  const hit = clientGamesCache.get(riotId);
  if (hit && Date.now() - hit.at < CLIENT_GAMES_TTL) return hit.games;
  try {
    const puuid = await bridge.lcuPuuid(riotId);
    const games = parseLcuHistory(await bridge.lcuPlayerHistory(puuid, 20), state.data.championsByKey, puuid);
    clientGamesCache.set(riotId, { at: Date.now(), games });
    return games;
  } catch {
    // Client closed, player not found or history hidden: try again in a couple of minutes at most.
    clientGamesCache.set(riotId, { at: Date.now() - CLIENT_GAMES_TTL + 2 * 60_000, games: [] });
    return [];
  }
}

// ------------------------------------------------------------------ update check

const GH_API = "https://api.github.com/repos/exodux-dev/NexisOverlay";

/**
 * A newer release than this app (GitHub API, public repo; cached 6 h unless `force`), with the
 * commit titles since this version. Update opens the releases page; Nexis never replaces its own exe.
 */
async function checkForUpdate(force = false): Promise<"latest" | "available" | "error" | "dev"> {
  if (currentView !== "main" || BUILD.sha === "dev") return "dev";
  const age = force ? 0 : 6;
  try {
    const release = await bridge.fetchJson<ReleaseLite>(`${GH_API}/releases/latest`, "update-release.json", age);
    let changes: string[] = [];
    if (release?.tag_name && pickUpdate({ release, appVersion: BUILD.version })) {
      const cmp = await bridge
        .fetchJson<{ commits?: Array<{ commit?: { message?: string } }> }>(`${GH_API}/compare/${BUILD.sha}...${release.tag_name}`, `update-compare-${BUILD.sha.slice(0, 7)}-${release.tag_name}.json`, 24)
        .catch(() => undefined);
      changes = (cmp?.commits ?? []).map((c) => c.commit?.message ?? "").reverse();
    }
    const offer = pickUpdate({ release, changes, appVersion: BUILD.version });
    set({ update: shownUpdate(offer, state.settings.skipUpdate, force) });
    return offer ? "available" : "latest";
  } catch {
    return "error"; // offline or GitHub unreachable: no notice
  }
}

async function loadStats() {
  const url = state.settings.statsUrl.trim();
  if (!url) {
    set({ stats: null, statsStatus: "none", statsError: undefined });
    return;
  }
  set({ statsStatus: "loading" });
  try {
    const ds = await bridge.fetchJson<StatsDataset>(url, `stats-${url}`, 6);
    if (!ds || typeof ds !== "object" || !ds.champions) throw new Error("Not a Nexis stats dataset");
    set({ stats: ds, statsStatus: "ok", statsError: undefined });
  } catch (e) {
    const msg = String(e);
    set({
      stats: null,
      statsStatus: "error",
      statsError: /404/.test(msg)
        ? "No dataset published at this URL yet — run the stats aggregator (see docs/STATS.md). Using your own match history + baseline builds meanwhile."
        : msg,
    });
  }
}

/**
 * A champ select update from the League client (`demo`: a demo stage's sample session, which shows
 * the same way but saves nothing, scouts no one and never ends the demo).
 */
function onChampSelect(raw: ChampSelectRaw | null, demo = false) {
  if (!demo && state.demoStage) {
    // Nothing real going on: keep the demo. A real champ select ends it (its sample state first).
    if (!raw) return;
    setDemoStage(null);
  }
  const cs = state.data ? parseChampSelect(raw, state.data) : null;
  const fresh = !!cs && !state.champSelect;
  const prevMe = state.champSelect?.me?.id;
  const prevHover = state.champSelect?.hover?.id;
  set({ champSelect: cs });
  if (cs?.mates?.length && cs.mates.every((m) => m.champion)) {
    const order = cs.mates.map((m) => m.champion!.id);
    if (order.join() !== state.teamOrder.join()) set({ teamOrder: order });
  }
  // Champ select opens the Live game page (not from Settings or Overlays, mid-change). When nothing is on any
  // more (a dodge), App leaves that page for Home; a game starting keeps it.
  if (fresh && currentView === "main" && !keepsTab(state.tab)) set({ tab: "live" });
  // A champion browsed by hand before queueing isn't a pick preview: until you hover or lock one,
  // champ select shows suggested picks.
  if (fresh && state.explore.source === "manual") set((s) => ({ explore: { ...s.explore, source: "detected" } }));
  // A new game is starting: augments marked in an earlier game don't belong to it.
  if (fresh && !state.live) {
    if (!demo) parkedAugments = null; // a new champ select is a new game
    set({ myAugments: [], offered: [] });
  }
  if (demo) {
    // The sample session saves nothing (Riot ID, role, last champion) and scouts no one.
    if (cs?.me) void ensureChampionStats(effectiveMode(state), cs.me.id);
    if (cs?.hover && state.settings.webStats) void ensureChampionStats(effectiveMode(state), cs.hover.id);
    if (cs && currentView === "main") void actions.loadTierList(effectiveMode(state));
    return;
  }
  if (cs?.position && cs.position !== state.lastPosition) set({ lastPosition: cs.position });
  if (fresh) rememberMe(cs?.mates?.find((m) => m.isMe)?.riotId);
  // A new champ select with an assigned role replaces a role picked by hand earlier (even when
  // it's the same role as last time, so a browsed role never leaks into this game's build).
  if (fresh && cs?.position && state.settings.srRole && currentView === "main") void actions.updateSettings({ srRole: "" });
  // A new hover replaces a pick-helper preview, so the build follows what you're hovering.
  if (cs && !cs.me && cs.hover && cs.hover.id !== prevHover) {
    const id = cs.hover.id;
    if (state.explore.source === "manual") set((s) => ({ explore: { ...s.explore, champion: id, source: "detected" } }));
    if (state.settings.webStats) void ensureChampionStats(effectiveMode(state), id);
  }
  if (cs?.me) {
    // Only when your pick changes: a champion clicked in the pick helper stays previewed meanwhile.
    if (cs.me.id !== prevMe) rememberChampion(cs.me.id);
    // Warm the stats cache now so augment ratings are instant once the game starts.
    if (state.settings.webStats) void ensureChampionStats(effectiveMode(state), cs.me.id);
  }
  // Scout your teammates (when their names are visible) while you pick.
  const ids = (cs?.mates ?? []).map((m) => m.riotId).filter((x): x is string => !!x);
  if (ids.length) void scoutRiotIds(ids, `cs:${[...ids].sort().join(",")}`);
  // Champ select helper needs this mode's tier list (bench / trade suggestions).
  if (cs && currentView === "main") void actions.loadTierList(effectiveMode(state));
}

// ------------------------------------------------------------------ demo stages

/** What the user had before the demo started (restored when it's switched off). */
let beforeDemo: { explore: Explore } | null = null;
/** Your slot in the demo champ select (the demo controls change it). */
let demoPick: DemoPick = {};

/**
 * The demo champ select's controls: a new sample session with your slot changed, fed through the
 * same path a real champ select update takes. Only Nexis's own state changes: nothing reaches the
 * League client. Ignored outside the champ select demo stage.
 */
function setDemoPick(pick: DemoPick) {
  const data = state.data;
  if (state.demoStage !== "champselect" || !state.champSelect || !demoKit || !data) return;
  demoPick = pick;
  // The build follows what you hover or lock in, like a real champ select (not an earlier preview).
  if (state.explore.source === "manual") set((s) => ({ explore: { ...s.explore, champion: pick.locked ?? pick.hover ?? s.explore.champion, source: "detected" } }));
  onChampSelect(demoKit.champSelect(data, pick), true);
}

/** Clears the sample state the current demo stage put in place (never a real game's). */
function clearDemoStage() {
  const stage = state.demoStage;
  if (!stage) return;
  const patch: Partial<State> = { demo: false, demoStage: null };
  if (!state.live) {
    if (stage === "champselect") patch.champSelect = null;
    Object.assign(patch, { offered: [], offeredSource: "manual", statCards: [], cards: [], myAugments: [], scan: { status: "idle" }, intel: [] } satisfies Partial<State>);
  }
  if (state.postGame && state.postGame.id === demoKit?.recordId) patch.postGame = null;
  if (state.scout.gameKey === DEMO_SCOUT_KEY) patch.scout = { profiles: {} };
  set(patch);
}

/**
 * Show a demo stage (null = off), fed through the same paths real data takes: a sample champ
 * select session (onChampSelect), the sample game (currentGame), offers / stat cards as a scan
 * sets them, the post-game summary. Nothing is saved, imported or sent to the League client, and
 * switching stages (or off) clears the previous stage's state. Ignored during a real game or
 * champ select (they end the demo).
 */
function setDemoStage(stage: DemoStage | null) {
  if (stage === state.demoStage) return;
  if (stage && (state.live || (state.champSelect && !state.demoStage))) return;
  if (stage && !state.demoStage) beforeDemo = { explore: state.explore };
  clearDemoStage();
  if (!stage) {
    if (beforeDemo) set({ explore: beforeDemo.explore });
    beforeDemo = null;
    return;
  }
  set({ demoStage: stage, demo: DEMO_GAME_STAGES.has(stage) });
  const data = state.data;
  if (!demoKit || !data) return;
  if (stage === "champselect") {
    demoPick = {};
    onChampSelect(demoKit.champSelect(data, demoPick), true);
  } else if (stage === "postgame") {
    set({ postGame: demoKit.postGame(data) });
    return;
  } else {
    set({
      myAugments: [...demoKit.owned],
      offered: stage === "augments" ? [...demoKit.offered] : [],
      offeredSource: "manual",
      statCards: stage === "stats" ? [...demoKit.statCards] : [],
    });
  }
  set({ scout: { region: "na", gameKey: DEMO_SCOUT_KEY, profiles: demoKit.profiles(data) } });
  if (currentView === "main") set({ tab: "live" });
}

let started = false;
let currentView: "main" | "hud" = "main";
export async function init(view: "main" | "hud" = "main") {
  if (started) return;
  started = true;
  currentView = view;
  try {
    const raw = await bridge.getSettingsRaw();
    const settings = normalizeSettings(raw, view === "main");
    applyTheme(settings);
    set((s) => ({ settings, explore: { ...s.explore, champion: settings.lastChampion || "", source: "detected" } }));
    // Listen right away (not after the static data loads, nor never when that fails): the hud
    // window saves settings too (layout editor), and must never write back a stale copy that
    // predates a save made by the main window (migrations, a setting changed meanwhile).
    await bridge.on("settings-changed", async () => {
      const settings = normalizeSettings(await bridge.getSettingsRaw());
      applyTheme(settings);
      set({ settings });
    });
    // Persist migrations (e.g. moved hotkeys) so the backend re-registers them.
    if (JSON.stringify(raw) !== JSON.stringify(settings) && view === "main") set({ hotkeyErrors: await bridge.saveSettingsRaw(settingsPatch(raw, settings), true, true) });
    set({ history: await bridge.loadHistory() });
    if (view === "main") await restorePlace();
    const data = await loadStaticData((m) => set({ loadingMsg: m }));
    set({ data, status: "ready" });
  } catch (e) {
    // The failure screen (App.tsx) turns this into a friendly message.
    set({ status: "error", error: String(e), net: isNetworkError(e) || browserOffline() ? "offline" : state.net });
    return;
  }
  if (view === "main") {
    window.addEventListener("offline", () => set({ net: "offline" }));
    window.addEventListener("online", () => actions.retryNetwork());
  }
  void loadStats();
  void loadWebGlobal();
  void loadCombos();
  void checkForUpdate();

  if (view === "main") await loadSession();
  await bridge.on<AllGameDataRaw>("live-game", onLiveGame);
  await bridge.on("live-game-ended", () => {
    // No real game to end: leave a demo stage's sample offers alone.
    if (state.demoStage && !state.live) return;
    // Missed the game-over event? Recover the game from the client's match history.
    if (currentView === "main" && state.live && !state.live.loading && recordedGame !== lastGameKey) {
      void recoverUnrecordedGame(state.live, [...state.myAugments], timelineRec?.timeline);
    }
    if (lastGameKey && state.myAugments.length) parkedAugments = { key: lastGameKey, augs: [...state.myAugments], at: Date.now() };
    lastGameKey = "";
    recordedGame = "";
    tabSwitchedFor = "";
    pendingCards = "";
    pickTracker = NEW_TRACKER;
    // The game is over (its record already holds the augments): nothing carries into the next one.
    set({ live: null, cards: [], statCards: [], shopOpen: false, myAugments: [], offered: [], scan: { status: "idle" } });
  });
  await bridge.on<ClientInfo>("client-info", (info) => {
    set({ clientInfo: info });
    rememberMode(modeFromGameMode(info?.gameMode));
    rememberMe();
  });
  await bridge.on<ChampSelectRaw | null>("champ-select", (raw) => onChampSelect(raw));
  await bridge.on("augment-scan", onScan);
  await bridge.on<boolean>("shop-open", (open) => set({ shopOpen: !!open }));
  if (view === "main") {
    // A scan's result shows on the Live game page (and Augments): it doesn't switch tabs.
    await bridge.on("augment-scan-started", () => set({ scan: { status: "scanning" } }));
    await bridge.on<Tab>("navigate", (tab) => set({ tab: navigateTarget(tab) }));
    await bridge.on<boolean>("fullscreen-exclusive", (on) => set({ fullscreenExclusive: !!on }));
    void bridge
      .getFullscreenExclusive()
      .then((on) => set({ fullscreenExclusive: on }))
      .catch(() => {});
    // Tray menu → Check for updates: a found update shows its prompt, anything else a toast.
    await bridge.on("check-updates", () => void checkUpdatesFromTray());
    // The League client's end-of-game stats (everyone's damage, gold…): added to the game's record.
    await bridge.on<unknown>("eog-stats", (raw) => onEogStats(raw));
  }
}

async function checkUpdatesFromTray() {
  const result = await checkForUpdate(true);
  const msg = {
    available: "A new version is out: see Update in the top bar.",
    latest: "You're on the newest version.",
    error: "Couldn't reach GitHub. Try again later.",
    dev: "Development build: updates aren't checked.",
  }[result];
  toast(msg, result === "error" ? "warn" : result === "available" ? "good" : "info", { id: "update-check" });
}

/** Reopen the page / sections the main window was on last time (ui.json). */
async function restorePlace() {
  try {
    uiPlace = cleanUiPlace(await bridge.loadStore<unknown>(UI_STORE));
  } catch {
    uiPlace = {};
  }
  const { tab, champSection, profileTab, settingsSection, eogShowAll } = uiPlace;
  // Something may have opened a page already (champ select, a deep link): keep it.
  const restoreTab = tab && state.tab === "home" ? tab : undefined;
  tabRestored = !!restoreTab && restoreTab !== "home";
  set({ ...(restoreTab ? { tab: restoreTab } : {}), champSection, profileTab, settingsSection, eogShowAll: !!eogShowAll });
}

/** The League client is past champ select, loading or running the game. */
function gameStarting(info: ClientInfo | null): boolean {
  return !!info?.phase && ["GameStart", "InProgress", "Reconnect"].includes(info.phase);
}

/** Whether the Live game page has something to show: champ select, a game (or one loading), the demo. */
export function liveTabAvailable(s: State): boolean {
  return !!s.champSelect || !!s.live || s.demo || (!!s.demoStage && s.demoStage !== "postgame") || gameStarting(s.clientInfo);
}

/** Backend `navigate` requests: champ select and in-game augment scans land on the Live game page. */
function navigateTarget(tab: Tab): Tab {
  if (tab === "champselect") return "live";
  if (tab === "augments" && (state.live || state.champSelect)) return "live";
  return tab;
}

/** Test/dev hook: feed a raw Live Client payload or scan result directly. */
export const devHooks = { onLiveGame, onScan, set };
