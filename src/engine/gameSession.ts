// The running game's session, kept on disk so a restart of Nexis (it crashed, or the PC did) in
// the middle of a game picks up where it left off: the augments you took, the offer on screen, the
// scoreboard intel and the timeline behind the post-game charts. Items need no saving (the Live
// Client API always lists them); only what Nexis worked out itself is kept.
//
// It is restored ONLY into the same game: the same players on the same champions, the same mode,
// a game that started at the same moment (now − game time, within a minute and a half) and a save
// at most 2 hours old. Anything else is thrown away.
//
//   const id = sessionIdentity(players, gameMode, gameTime);           // from a live snapshot
//   const saved = normalizeSession(await loadStore("session.json"));   // at startup
//   if (saved && sessionMatches(saved, id)) …restore…

import type { IntelEvent } from "./intel";
import type { TimelineRecorder } from "./timeline";

export const SESSION_VERSION = 1;
/** A save older than this is never restored. */
export const SESSION_MAX_AGE_MS = 2 * 3600_000;
/** How far apart two estimates of the game's start (wall clock − game time) may be for one game. */
export const START_TOLERANCE_MS = 90_000;

export interface GameIdentity {
  /** Hash of everyone in the game (Riot ID, else champion), sorted: no names are stored. */
  key: string;
  /** The Live Client API's game mode (KIWI, ARAM, CHERRY, CLASSIC…). */
  mode: string;
  /** When the game started (epoch ms): the wall clock minus the game time. */
  start: number;
  /** Game time (s) at the time of the save. */
  gameTime: number;
}

export interface SavedSession extends GameIdentity {
  v: number;
  /** When it was saved (epoch ms). */
  savedAt: number;
  myAugments: string[];
  offered: string[];
  offeredSource: "auto" | "manual";
  /** The augment offer the pick detection was following (names only). */
  pickOffer: string[];
  intel: IntelEvent[];
  /** Build reminders already shown this game (so they don't pop up again). */
  toasted: string[];
  timeline: TimelineRecorder | null;
  /** Your champion (id), shown when asking whether to recover; must match the live game's. */
  champion?: string;
}

/** FNV-1a 32-bit (two seeds) → hex: tells games apart without keeping anyone's Riot ID. */
export function hashKey(str: string): string {
  const h = (seed: number) => {
    let x = seed;
    for (let i = 0; i < str.length; i++) {
      x ^= str.charCodeAt(i);
      x = Math.imul(x, 0x01000193);
    }
    return (x >>> 0).toString(16).padStart(8, "0");
  };
  return h(0x811c9dc5) + h(0x2b5a5d3f);
}

/** The game's identity from its players (as the store's game key lists them), mode and game time. */
export function sessionIdentity(playersKey: string, mode: string, gameTime: number, now = Date.now()): GameIdentity {
  return { key: hashKey(playersKey), mode, start: Math.round(now - gameTime * 1000), gameTime: Math.round(gameTime) };
}

/**
 * Whether a saved session belongs to the game being played now: same players, same mode, the same
 * start (within `START_TOLERANCE_MS`), game time not gone backwards, and saved at most
 * `SESSION_MAX_AGE_MS` ago.
 */
export function sessionMatches(saved: SavedSession, live: GameIdentity, now = Date.now(), champion?: string): boolean {
  if (saved.champion && champion && saved.champion !== champion) return false;
  if (saved.v !== SESSION_VERSION) return false;
  if (now - saved.savedAt > SESSION_MAX_AGE_MS || saved.savedAt > now + 60_000) return false;
  if (saved.key !== live.key || saved.mode !== live.mode) return false;
  if (Math.abs(saved.start - live.start) > START_TOLERANCE_MS) return false;
  return live.gameTime + 5 >= saved.gameTime;
}

const strs = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 120).slice(0, max) : [];
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function recorderOf(raw: unknown): TimelineRecorder | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const tl = r.timeline as Record<string, unknown> | undefined;
  if (!tl || !Array.isArray(tl.samples) || !Array.isArray(tl.items) || !Array.isArray(tl.levels)) return null;
  if (!Array.isArray(r.owned) || !r.owned.every(fin) || ![r.level, r.lastT, r.every, r.nextAt].every(fin) || (r.every as number) <= 0) return null;
  return raw as TimelineRecorder;
}

/** A stored session, validated; undefined when it isn't one (or is from another version). */
export function normalizeSession(raw: unknown): SavedSession | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (o.v !== SESSION_VERSION || typeof o.key !== "string" || typeof o.mode !== "string") return undefined;
  if (![o.start, o.gameTime, o.savedAt].every(fin)) return undefined;
  const intel = Array.isArray(o.intel)
    ? o.intel.filter((e): e is IntelEvent => !!e && typeof e === "object" && typeof (e as IntelEvent).id === "string" && fin((e as IntelEvent).at)).slice(-80)
    : [];
  return {
    v: SESSION_VERSION,
    key: o.key,
    mode: o.mode,
    start: o.start as number,
    gameTime: o.gameTime as number,
    savedAt: o.savedAt as number,
    myAugments: strs(o.myAugments, 6),
    offered: strs(o.offered, 4),
    offeredSource: o.offeredSource === "auto" ? "auto" : "manual",
    pickOffer: strs(o.pickOffer, 6),
    intel,
    toasted: strs(o.toasted, 200),
    timeline: recorderOf(o.timeline),
    ...(typeof o.champion === "string" && o.champion.length < 40 ? { champion: o.champion } : {}),
  };
}

/** What a save would write, without the parts that change every poll (game time, save time). */
export function sessionSignature(s: SavedSession): string {
  const tl = s.timeline;
  return JSON.stringify([
    s.key,
    s.myAugments,
    s.offered,
    s.offeredSource,
    s.pickOffer,
    s.intel.length && s.intel[s.intel.length - 1].id,
    s.intel.length,
    s.toasted.length,
    tl ? [tl.timeline.samples.length, tl.timeline.samples[tl.timeline.samples.length - 1]?.t, tl.timeline.items.length, tl.timeline.levels.length, tl.owned] : null,
  ]);
}

/** Whether a restored session has anything worth telling the player about. */
export function sessionHasPicks(s: SavedSession): boolean {
  return s.myAugments.length > 0 || s.offered.length > 0 || (s.timeline?.timeline.items.length ?? 0) > 0;
}
