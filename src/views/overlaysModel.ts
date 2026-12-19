// The Overlays page model: every overlay Nexis draws, which existing setting turns it on, what it
// needs to work and where its options live in Settings. Pure (tested in overlays.test.ts).

import type { Settings } from "../app/store";
import type { IconName } from "../ui/icons";
import { hudOf } from "./hudSettings";
import type { SettingsSection } from "./settingsUi";

export type OverlayId = "hud" | "augments" | "stats" | "picks" | "shop" | "levelup" | "loadingtags" | "champselect" | "postgame" | "discord";

export type OverlayGroup = "game" | "client";

export interface OverlayDef {
  id: OverlayId;
  group: OverlayGroup;
  title: string;
  desc: string;
  icon: IconName;
  /** Has options for the Customize drawer. */
  customize: boolean;
  /** Has a piece you can move with the in-game layout editor. */
  positions: boolean;
  /** Settings section with all of its options. */
  section: SettingsSection;
}

export const OVERLAY_GROUPS: Array<{ id: OverlayGroup; label: string }> = [
  { id: "game", label: "In game" },
  { id: "client", label: "Client & more" },
];

export const OVERLAYS: OverlayDef[] = [
  { id: "hud", group: "game", title: "In-game HUD", desc: "A small panel over the game: your next buy, core build, skill order and stats.", icon: "grid", customize: true, positions: true, section: "overlay" },
  { id: "augments", group: "game", title: "Augment grades", desc: "Tier badges on the augment cards the moment they show up.", icon: "augments", customize: true, positions: true, section: "detection" },
  { id: "stats", group: "game", title: "Stat Anvil picks", desc: "Rates each Stat Anvil card for your champion and marks the best one.", icon: "star", customize: true, positions: true, section: "detection" },
  { id: "picks", group: "game", title: "Pick detection", desc: "Notices which augment you took, so your build follows it.", icon: "check", customize: true, positions: true, section: "detection" },
  { id: "shop", group: "game", title: "Shop detection", desc: "Buy advice on the HUD while League's shop is open.", icon: "coin", customize: true, positions: true, section: "detection" },
  { id: "levelup", group: "game", title: "Level-up arrow", desc: "A glowing arrow on League's ability bar over the skill to level next.", icon: "chevronUp", customize: true, positions: true, section: "detection" },
  { id: "loadingtags", group: "game", title: "Loading screen tags", desc: "Each player's top scouting tags, like a loss streak or a first game on a champion, in the gap between the loading screen's two rows.", icon: "user", customize: true, positions: false, section: "overlay" },
  { id: "champselect", group: "client", title: "Champ select pick bar", desc: "A slim bar over the League client with your pick and better ones you can still get.", icon: "user", customize: true, positions: false, section: "general" },
  { id: "postgame", group: "client", title: "Post-game summary", desc: "A short recap of your game when it ends: KDA, build and awards. Off: it no longer opens by itself; open it from Last game in the top bar.", icon: "history", customize: false, positions: false, section: "general" },
  { id: "discord", group: "client", title: "Discord status", desc: "Shows the champion and mode you're playing on your Discord profile.", icon: "play", customize: true, positions: false, section: "general" },
];

export const overlayDef = (id: OverlayId): OverlayDef => OVERLAYS.find((o) => o.id === id)!;

/** A Discord application ID is 15–22 digits. */
export const validDiscordAppId = (id: string) => /^\d{15,22}$/.test(id.trim());

/** Whether an overlay is on (read from its existing setting). */
export function overlayOn(id: OverlayId, s: Settings): boolean {
  switch (id) {
    case "hud":
      return s.hudEnabled;
    case "augments":
    case "stats":
      // One screen scan reads both the augment cards and the Stat Anvil cards.
      return s.autoDetectAugments;
    case "picks":
      return s.detectPicks;
    case "shop":
      return s.shopDetect;
    case "levelup":
      return hudOf(s).levelArrows;
    case "loadingtags":
      return s.loadingTags;
    case "champselect":
      return s.autoShowChampSelect;
    case "postgame":
      return s.showPostGame;
    case "discord":
      return s.discord.enabled;
  }
}

/** The settings change that turns an overlay on or off (everything else is kept as it is). */
export function overlayPatch(id: OverlayId, on: boolean, s: Settings): Partial<Settings> {
  switch (id) {
    case "hud":
      return { hudEnabled: on };
    case "augments":
    case "stats":
      return { autoDetectAugments: on };
    case "picks":
      return { detectPicks: on };
    case "shop":
      return { shopDetect: on };
    case "levelup":
      return { hud: { ...hudOf(s), levelArrows: on } };
    case "loadingtags":
      return { loadingTags: on };
    case "champselect":
      // Keeps the pick bar / full overlay choice for when it's turned back on.
      return { autoShowChampSelect: on };
    case "postgame":
      return { showPostGame: on };
    case "discord":
      return { discord: { ...s.discord, enabled: on } };
  }
}

export interface OverlayWarning {
  text: string;
  /** The overlay to turn on to fix it (none: the fix is in Customize). */
  needs?: OverlayId;
}

/** Why an overlay that's on won't show up, if something it relies on is off or missing. */
export function overlayWarning(id: OverlayId, s: Settings): OverlayWarning | null {
  if (!overlayOn(id, s)) return null;
  switch (id) {
    case "shop":
      // Shop advice is drawn on the HUD.
      return s.hudEnabled ? null : { text: "Needs In-game HUD on", needs: "hud" };
    case "levelup":
      // The arrow lives on the in-game layer, which shows while the HUD or augment detection is on.
      return s.hudEnabled || s.autoDetectAugments ? null : { text: "Needs In-game HUD on", needs: "hud" };
    case "loadingtags":
      // Drawn on the in-game layer, from scouted public profiles (web stats).
      if (!s.hudEnabled && !s.autoDetectAugments) return { text: "Needs In-game HUD on", needs: "hud" };
      return s.webStats ? null : { text: "Needs web stats on (Settings → Data & sources)" };
    case "picks":
      // Picks are read from the same scans that grade the augment cards.
      return s.autoDetectAugments ? null : { text: "Needs Augment grades on", needs: "augments" };
    case "discord":
      return validDiscordAppId(s.discord.appId) ? null : { text: "Add your Discord application ID in Customize" };
    default:
      return null;
  }
}

/** How many of the overlays are on. */
export function overlaysOnCount(s: Settings): number {
  return OVERLAYS.filter((o) => overlayOn(o.id, s)).length;
}
