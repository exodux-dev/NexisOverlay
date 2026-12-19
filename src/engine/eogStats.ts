// Everyone's end-of-game stats, from the League client's end-of-game stats block (read-only LCU:
// the `/lol-end-of-game/v1/eog-stats-block` push event, or a GET of the same resource). It is what
// the client's own post-game stats screen shows: each player's champion, Riot ID name, team and
// totals (damage, gold, CS, vision…). Parsed into a compact per-player list stored with the match
// (`MatchRecord.players`) for the post-game Stats tab and the match page in Profile.

import type { Champion, MatchRecord, MatchPlayer } from "./types";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "boolean" ? (v ? 1 : 0) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** First numeric value among `keys` (the block uses UPPER_SNAKE stat names; camelCase accepted too). */
function pick(st: Obj | undefined, ...keys: string[]): number | undefined {
  if (!st) return undefined;
  for (const k of keys) {
    const v = num(st[k]);
    if (v !== undefined && v >= 0) return v;
  }
  return undefined;
}

/** Per-player stats kept with the match (short keys: stored for every game in history.json). */
const PLAYER_STATS: Array<[keyof MatchPlayer, string[]]> = [
  ["k", ["CHAMPIONS_KILLED", "kills"]],
  ["d", ["NUM_DEATHS", "deaths"]],
  ["a", ["ASSISTS", "assists"]],
  ["dmg", ["TOTAL_DAMAGE_DEALT_TO_CHAMPIONS", "totalDamageDealtToChampions"]],
  ["taken", ["TOTAL_DAMAGE_TAKEN", "totalDamageTaken"]],
  ["heal", ["TOTAL_HEAL", "totalHeal"]],
  ["shield", ["TOTAL_DAMAGE_SHIELDED_ON_TEAMMATES", "totalDamageShieldedOnTeammates"]],
  ["gold", ["GOLD_EARNED", "goldEarned"]],
  ["vision", ["VISION_SCORE", "visionScore"]],
  ["cc", ["TIME_CCING_OTHERS", "timeCCingOthers"]],
  ["multi", ["LARGEST_MULTI_KILL", "largestMultiKill"]],
  ["level", ["LEVEL", "champLevel"]],
];

/** Your own stats in the record's `stats` (Profile → match → Stats), by their match-history names. */
const MY_STATS: Record<string, string[]> = {
  largestKillingSpree: ["LARGEST_KILLING_SPREE"],
  largestMultiKill: ["LARGEST_MULTI_KILL"],
  doubleKills: ["DOUBLE_KILLS"],
  tripleKills: ["TRIPLE_KILLS"],
  quadraKills: ["QUADRA_KILLS"],
  pentaKills: ["PENTA_KILLS"],
  timeCCingOthers: ["TIME_CCING_OTHERS"],
  longestTimeSpentLiving: ["LONGEST_TIME_SPENT_LIVING"],
  totalDamageDealtToChampions: ["TOTAL_DAMAGE_DEALT_TO_CHAMPIONS"],
  physicalDamageDealtToChampions: ["PHYSICAL_DAMAGE_DEALT_TO_CHAMPIONS"],
  magicDamageDealtToChampions: ["MAGIC_DAMAGE_DEALT_TO_CHAMPIONS"],
  trueDamageDealtToChampions: ["TRUE_DAMAGE_DEALT_TO_CHAMPIONS"],
  totalDamageDealt: ["TOTAL_DAMAGE_DEALT"],
  totalDamageTaken: ["TOTAL_DAMAGE_TAKEN"],
  damageSelfMitigated: ["TOTAL_DAMAGE_SELF_MITIGATED"],
  totalHeal: ["TOTAL_HEAL"],
  damageDealtToObjectives: ["TOTAL_DAMAGE_DEALT_TO_OBJECTIVES"],
  damageDealtToTurrets: ["TOTAL_DAMAGE_DEALT_TO_TURRETS"],
  goldEarned: ["GOLD_EARNED"],
  goldSpent: ["GOLD_SPENT"],
  totalMinionsKilled: ["MINIONS_KILLED"],
  neutralMinionsKilled: ["NEUTRAL_MINIONS_KILLED"],
  visionScore: ["VISION_SCORE"],
  wardsPlaced: ["WARD_PLACED"],
  wardsKilled: ["WARD_KILLED"],
  visionWardsBoughtInGame: ["VISION_WARDS_BOUGHT_IN_GAME"],
  champLevel: ["LEVEL"],
  turretKills: ["TURRETS_KILLED"],
  inhibitorKills: ["BARRACKS_KILLED"],
};

export interface EogGame {
  gameId?: number;
  /** Game length in seconds (0 when the block doesn't say). */
  durationSec: number;
  gameMode: string;
  /** Your champion (DDragon id), when you're found in the block. */
  myChampion?: string;
  /** Ended by the early surrender vote (remake). */
  remake: boolean;
  /** Your team first, then the others (Arena: by placement). */
  players: MatchPlayer[];
  /** Your stats under their match-history names, for `MatchRecord.stats`. */
  myStats?: Record<string, number>;
}

interface RawPlayer {
  p: Obj;
  team: Obj | undefined;
}

function playerName(p: Obj): string | undefined {
  return str(p.riotIdGameName) ?? str(p.gameName) ?? str(p.summonerName)?.split("#")[0];
}

function sameIdentity(a: Obj, b: Obj): boolean {
  for (const k of ["puuid", "summonerId"]) {
    const x = a[k];
    const y = b[k];
    if ((typeof x === "string" && x) || (typeof x === "number" && x)) return x === y;
  }
  return false;
}

/**
 * Parse the end-of-game stats block. `undefined` when it isn't one (no players). Missing stats are
 * left out per player; unknown champions keep the client's champion name. Arena lists every duo
 * (8 to 16 players); its team is the duo (`PLAYER_SUBTEAM`) and its placement is kept per player.
 */
export function parseEogBlock(raw: unknown, championsByKey: Map<number, Champion>): EogGame | undefined {
  const block = obj(raw);
  if (!block) return undefined;
  const local = obj(block.localPlayer);
  const rows: RawPlayer[] = [];
  for (const t of Array.isArray(block.teams) ? block.teams : []) {
    const team = obj(t);
    for (const p of Array.isArray(team?.players) ? (team!.players as unknown[]) : []) {
      const po = obj(p);
      if (po) rows.push({ p: po, team });
    }
  }
  // You: by Riot account, else the client's flag, else the only player on your champion.
  let meIndex = local ? rows.findIndex((r) => sameIdentity(r.p, local)) : -1;
  if (meIndex < 0) meIndex = rows.findIndex((r) => r.p.isLocalPlayer === true);
  if (meIndex < 0 && local && num(local.championId)) {
    const same = rows.filter((r) => num(r.p.championId) === num(local.championId));
    if (same.length === 1) meIndex = rows.indexOf(same[0]);
  }
  // Some blocks list you only as `localPlayer`.
  if (meIndex < 0 && local && (num(local.championId) || obj(local.stats))) meIndex = rows.push({ p: local, team: undefined }) - 1;
  if (rows.length === 0) return undefined;

  const gameMode = str(block.gameMode) ?? "";
  const arena = gameMode.toUpperCase() === "CHERRY" || rows.some((r) => pick(obj(r.p.stats), "PLAYER_SUBTEAM") !== undefined && pick(obj(r.p.stats), "PLAYER_SUBTEAM_PLACEMENT") !== undefined);

  let remake = block.gameEndedInEarlySurrender === true;
  const players: MatchPlayer[] = rows.map(({ p, team }, i) => {
    const st = obj(p.stats);
    if (pick(st, "GAME_ENDED_IN_EARLY_SURRENDER", "gameEndedInEarlySurrender") === 1) remake = true;
    const key = num(p.championId);
    const champ = key !== undefined ? championsByKey.get(key) : undefined;
    const subteam = arena ? (pick(st, "PLAYER_SUBTEAM") ?? num(p.subteamId) ?? num(p.playerSubteamId)) : undefined;
    const teamId = subteam ?? num(p.teamId) ?? num(team?.teamId) ?? 0;
    const place = arena ? (pick(st, "PLAYER_SUBTEAM_PLACEMENT") ?? num(p.subteamPlacement) ?? num(p.placement) ?? num(team?.placement)) : undefined;
    const out: MatchPlayer = { ch: champ?.id ?? str(p.championName) ?? (key !== undefined ? String(key) : ""), t: teamId };
    const name = playerName(p);
    if (name) out.n = name;
    if (i === meIndex) out.me = 1;
    if (place !== undefined && place > 0) out.pl = place;
    for (const [field, keys] of PLAYER_STATS) {
      const v = pick(st, ...keys);
      if (v !== undefined) (out as unknown as Record<string, number>)[field] = Math.round(v);
    }
    const minions = pick(st, "MINIONS_KILLED", "totalMinionsKilled");
    const monsters = pick(st, "NEUTRAL_MINIONS_KILLED", "neutralMinionsKilled");
    if (minions !== undefined || monsters !== undefined) out.cs = Math.round((minions ?? 0) + (monsters ?? 0));
    return out;
  });

  const me = meIndex >= 0 ? rows[meIndex] : undefined;
  const myStats = me ? statsOf(obj(me.p.stats)) : undefined;
  const myChampion = meIndex >= 0 ? players[meIndex].ch : undefined;
  return {
    ...(num(block.gameId) ? { gameId: num(block.gameId) } : {}),
    durationSec: Math.round(num(block.gameLength) ?? 0),
    gameMode,
    ...(myChampion ? { myChampion } : {}),
    remake,
    players: orderPlayers(players),
    ...(myStats ? { myStats } : {}),
  };
}

function statsOf(st: Obj | undefined): Record<string, number> | undefined {
  if (!st) return undefined;
  const out: Record<string, number> = {};
  for (const [k, keys] of Object.entries(MY_STATS)) {
    const v = pick(st, ...keys, k);
    if (v !== undefined) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Your team first (you first in it), then the other teams: Arena duos by placement, else by team
 * id. The order inside a team is the client's.
 */
export function orderPlayers(players: MatchPlayer[]): MatchPlayer[] {
  const myTeam = players.find((p) => p.me)?.t;
  const teamPlace = new Map<number, number>();
  for (const p of players) if (p.pl !== undefined) teamPlace.set(p.t, Math.min(teamPlace.get(p.t) ?? 99, p.pl));
  const rank = (p: MatchPlayer) => [p.t === myTeam ? 0 : 1, teamPlace.get(p.t) ?? 99, p.t, p.me ? 0 : 1];
  return players
    .map((p, i) => ({ p, i, r: rank(p) }))
    .sort((a, b) => {
      for (let k = 0; k < a.r.length; k++) if (a.r[k] !== b.r[k]) return a.r[k] - b.r[k];
      return a.i - b.i;
    })
    .map((x) => x.p);
}

/** Teams in display order (your team first), each with its players. */
export function teamsOf(players: MatchPlayer[]): Array<{ team: number; mine: boolean; place?: number; players: MatchPlayer[] }> {
  const out: Array<{ team: number; mine: boolean; place?: number; players: MatchPlayer[] }> = [];
  for (const p of orderPlayers(players)) {
    let g = out.find((x) => x.team === p.t);
    if (!g) out.push((g = { team: p.t, mine: false, players: [] }));
    g.players.push(p);
    if (p.me) g.mine = true;
    if (p.pl !== undefined) g.place = Math.min(g.place ?? p.pl, p.pl);
  }
  return out;
}

/** How long after the game a record still takes its end-of-game stats. */
const EOG_WINDOW_MS = 60 * 60_000;

/**
 * The game in your history these end-of-game stats belong to: a recent game without them, on your
 * champion, about as long. `-1` when none (or a remake, or you aren't in the block).
 */
export function eogRecordIndex(history: MatchRecord[], eog: EogGame, now = Date.now()): number {
  if (eog.remake || !eog.myChampion) return -1;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (now - Date.parse(m.date) > EOG_WINDOW_MS) break;
    if (m.players?.length || m.champion !== eog.myChampion) continue;
    if (eog.durationSec > 0 && m.durationSec > 0 && Math.abs(m.durationSec - eog.durationSec) > 45) continue;
    return i;
  }
  return -1;
}

/** The record with the game's players (and your own stats, if it had none) added. */
export function withEog(m: MatchRecord, eog: EogGame): MatchRecord {
  return { ...m, players: eog.players, ...(!m.stats && eog.myStats ? { stats: eog.myStats } : {}) };
}

// ------------------------------------------------------------------ stored records

const PLAYER_FIELDS = ["k", "d", "a", "dmg", "taken", "heal", "shield", "gold", "cs", "vision", "cc", "multi", "level"] as const;

/** A stored / imported `players` list, validated (malformed entries dropped). */
export function normalizePlayers(raw: unknown): MatchPlayer[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: MatchPlayer[] = [];
  for (const r of raw.slice(0, 20)) {
    const o = obj(r);
    if (!o || typeof o.ch !== "string" || typeof o.t !== "number" || !Number.isFinite(o.t)) continue;
    const p: MatchPlayer = { ch: o.ch.slice(0, 40), t: o.t };
    if (typeof o.n === "string" && o.n) p.n = o.n.slice(0, 40);
    if (o.me === 1 || o.me === true) p.me = 1;
    const pl = num(o.pl);
    if (pl !== undefined && pl > 0) p.pl = Math.round(pl);
    for (const f of PLAYER_FIELDS) {
      const v = num(o[f]);
      if (v !== undefined && v >= 0) p[f] = Math.round(v);
    }
    out.push(p);
  }
  return out.length ? out : undefined;
}

// ------------------------------------------------------------------ the Stats table

export type EogRowKind = "int" | "kda" | "time" | "multi" | "place";

export interface EogRow {
  key: string;
  label: string;
  kind: EogRowKind;
  /** One value per player (table column), `undefined` when the block didn't have it. */
  values: Array<number | undefined>;
  /** Columns holding the best value (bold); empty when everyone is tied. */
  best: Set<number>;
}

const kdaRatio = (p: MatchPlayer): number | undefined => (p.k === undefined || p.d === undefined || p.a === undefined ? undefined : (p.k + p.a) / Math.max(1, p.d));

const ROWS: Array<{ key: string; label: string; kind: EogRowKind; get: (p: MatchPlayer) => number | undefined; lowBest?: boolean; arenaOnly?: boolean; always?: boolean }> = [
  { key: "place", label: "Placement", kind: "place", get: (p) => p.pl, lowBest: true, arenaOnly: true },
  { key: "kda", label: "KDA", kind: "kda", get: kdaRatio, always: true },
  { key: "k", label: "Kills", kind: "int", get: (p) => p.k, always: true },
  { key: "d", label: "Deaths", kind: "int", get: (p) => p.d, lowBest: true, always: true },
  { key: "a", label: "Assists", kind: "int", get: (p) => p.a, always: true },
  { key: "dmg", label: "Damage to champions", kind: "int", get: (p) => p.dmg },
  { key: "taken", label: "Damage taken", kind: "int", get: (p) => p.taken },
  { key: "heal", label: "Healing done", kind: "int", get: (p) => p.heal },
  { key: "shield", label: "Shielding on teammates", kind: "int", get: (p) => p.shield },
  { key: "gold", label: "Gold earned", kind: "int", get: (p) => p.gold },
  { key: "cs", label: "CS", kind: "int", get: (p) => p.cs },
  { key: "vision", label: "Vision score", kind: "int", get: (p) => p.vision },
  { key: "cc", label: "Time crowd-controlling others", kind: "time", get: (p) => p.cc },
  { key: "multi", label: "Largest multi-kill", kind: "multi", get: (p) => p.multi },
  { key: "level", label: "Champion level", kind: "int", get: (p) => p.level },
];

/**
 * The Stats table's rows for these players (columns in the given order). A row is left out when no
 * player has it, or (beyond K/D/A) when it's 0 for everyone. The best value of each row is marked:
 * most, or fewest for deaths and placement.
 */
export function eogRows(players: MatchPlayer[]): EogRow[] {
  const arena = players.some((p) => p.pl !== undefined);
  const out: EogRow[] = [];
  for (const r of ROWS) {
    if (r.arenaOnly && !arena) continue;
    const values = players.map(r.get);
    const known = values.filter((v): v is number => v !== undefined);
    if (known.length === 0) continue;
    if (!r.always && known.every((v) => v === 0)) continue;
    const top = r.lowBest ? Math.min(...known) : Math.max(...known);
    const tied = known.every((v) => v === top);
    const best = new Set<number>();
    if (!tied) values.forEach((v, i) => v !== undefined && Math.abs(v - top) < 1e-9 && best.add(i));
    out.push({ key: r.key, label: r.label, kind: r.kind, values, best });
  }
  return out;
}

// ------------------------------------------------------------------ your stats, compared

export type FocusTone = "good" | "bad" | "even" | "neutral";

export interface FocusStat {
  key: string;
  label: string;
  kind: EogRowKind;
  /** Your value. */
  value: number;
  /** Average of your teammates (your duo partner in Arena), you left out; undefined with no teammate value. */
  team?: number;
  /** Average of everyone on the other team(s). */
  enemy?: number;
  /** Your rank among everyone with this stat (1 = best; ties share a rank). */
  rank: number;
  /** How many players have this stat. */
  of: number;
  /** You vs your team's average, as a fraction (+0.34 = 34% more); undefined when that average is 0. */
  vsTeam?: number;
  /** You vs the enemy average, as a fraction. */
  vsEnemy?: number;
  /** Good / bad for you, from your rank in the game (damage taken is neither: tanks take more). */
  tone: FocusTone;
}

export interface MyFocus {
  me: MatchPlayer;
  arena: boolean;
  /** Arena: your duo's placement and how many duos there were. */
  place?: number;
  teams?: number;
  stats: FocusStat[];
}

const FOCUS: Array<{ key: string; label: string; kind: EogRowKind; get: (p: MatchPlayer) => number | undefined; neutral?: boolean }> = [
  { key: "kda", label: "KDA", kind: "kda", get: kdaRatio },
  { key: "dmg", label: "Damage to champions", kind: "int", get: (p) => p.dmg },
  { key: "taken", label: "Damage taken", kind: "int", get: (p) => p.taken, neutral: true },
  {
    key: "heal",
    label: "Healing and shielding",
    kind: "int",
    get: (p) => (p.heal === undefined && p.shield === undefined ? undefined : (p.heal ?? 0) + (p.shield ?? 0)),
  },
  { key: "gold", label: "Gold earned", kind: "int", get: (p) => p.gold },
  { key: "cs", label: "CS", kind: "int", get: (p) => p.cs },
  { key: "vision", label: "Vision score", kind: "int", get: (p) => p.vision },
  { key: "cc", label: "Time crowd-controlling others", kind: "time", get: (p) => p.cc },
];

const avg = (xs: number[]): number | undefined => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
const vs = (v: number, base: number | undefined): number | undefined => (base === undefined || base <= 0 ? undefined : v / base - 1);

/** Rank 1 = most (ties share the best rank). */
export function rankOf(value: number, all: number[]): number {
  return 1 + all.filter((v) => v > value + 1e-9).length;
}

/** Top third of the game is good, bottom third bad (a game of 2–3 players: best / worst only). */
function toneOf(rank: number, of: number, tied: boolean): FocusTone {
  if (tied || of < 2) return "even";
  const third = Math.max(1, Math.floor(of / 3));
  if (rank <= third) return "good";
  if (rank > of - third) return "bad";
  return "even";
}

/**
 * Your key end-of-game stats, each against your team's average (teammates only), the enemy
 * average and your rank among everyone. Undefined when you aren't in the list. A stat is left out
 * when you don't have it, or when it's 0 for everyone (KDA always shows).
 */
export function myFocus(players: MatchPlayer[]): MyFocus | undefined {
  const me = players.find((p) => p.me);
  if (!me) return undefined;
  const arena = players.some((p) => p.pl !== undefined) || new Set(players.map((p) => p.t)).size > 2;
  const mates = players.filter((p) => p !== me && p.t === me.t);
  const others = players.filter((p) => p.t !== me.t);
  const stats: FocusStat[] = [];
  for (const f of FOCUS) {
    const value = f.get(me);
    if (value === undefined) continue;
    const all = players.map(f.get).filter((v): v is number => v !== undefined);
    if (f.key !== "kda" && all.every((v) => v === 0)) continue;
    const team = avg(mates.map(f.get).filter((v): v is number => v !== undefined));
    const enemy = avg(others.map(f.get).filter((v): v is number => v !== undefined));
    const rank = rankOf(value, all);
    const tied = all.every((v) => Math.abs(v - value) < 1e-9);
    stats.push({
      key: f.key,
      label: f.label,
      kind: f.kind,
      value,
      ...(team !== undefined ? { team } : {}),
      ...(enemy !== undefined ? { enemy } : {}),
      rank,
      of: all.length,
      ...(vs(value, team) !== undefined ? { vsTeam: vs(value, team) } : {}),
      ...(vs(value, enemy) !== undefined ? { vsEnemy: vs(value, enemy) } : {}),
      tone: f.neutral ? "neutral" : toneOf(rank, all.length, tied),
    });
  }
  const teams = arena ? new Set(players.map((p) => p.t)).size : undefined;
  return { me, arena, ...(me.pl !== undefined ? { place: me.pl } : {}), ...(teams ? { teams } : {}), stats };
}
