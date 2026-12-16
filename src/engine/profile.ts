// Profile: totals, day groups, champion pool, form and per-game awards, all from your own
// recorded games (History). Pure functions; the Profile views format and translate the results.

import { avgCsPerMin, gameCsPerMin } from "./farm";
import { matchMode, type GameModeKind } from "./mode";
import type { MatchRecord } from "./types";

// ------------------------------------------------------------------ basics

export const MODE_ORDER: GameModeKind[] = ["mayhem", "aram", "sr", "arena"];

export const kdaRatio = (k: number, d: number, a: number): number => (d === 0 ? k + a : (k + a) / d);

/** "16.23.1" / "16.23.734.5521" → "16.23" (undefined when it isn't a version). */
export function patchOf(version: string | undefined | null): string | undefined {
  const m = /^(\d+)\.(\d+)/.exec((version ?? "").trim());
  return m ? `${Number(m[1])}.${Number(m[2])}` : undefined;
}

/** Order patches oldest → newest ("9.9" < "16.2" < "16.23"). */
export function comparePatch(a: string, b: string): number {
  const [a1, a2] = a.split(".").map(Number);
  const [b1, b2] = b.split(".").map(Number);
  return a1 - b1 || a2 - b2;
}

/** Your share of your team's kills you took part in (0..1), when the team's kills are known. */
export function killParticipation(m: MatchRecord): number | undefined {
  if (!m.teamKills || m.teamKills <= 0) return undefined;
  return Math.min(1, (m.kills + m.assists) / m.teamKills);
}

// ------------------------------------------------------------------ totals

export interface ProfileTotals {
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  kills: number;
  deaths: number;
  assists: number;
  /** (K + A) / D over every game. */
  kda: number;
  mostPlayed?: { mode: GameModeKind; games: number };
  /** Average CS/min over games that have it. */
  csPerMin?: { perMin: number; games: number };
}

export function profileTotals(games: MatchRecord[]): ProfileTotals {
  const wins = games.filter((m) => m.result === "Win").length;
  const k = games.reduce((s, m) => s + m.kills, 0);
  const d = games.reduce((s, m) => s + m.deaths, 0);
  const a = games.reduce((s, m) => s + m.assists, 0);
  const byMode = new Map<GameModeKind, number>();
  for (const m of games) {
    const mode = matchMode(m);
    if (mode) byMode.set(mode, (byMode.get(mode) ?? 0) + 1);
  }
  const top = [...byMode.entries()].sort((x, y) => y[1] - x[1] || MODE_ORDER.indexOf(x[0]) - MODE_ORDER.indexOf(y[0]))[0];
  const cs = avgCsPerMin(games);
  return {
    games: games.length,
    wins,
    losses: games.length - wins,
    winRate: games.length ? wins / games.length : 0,
    kills: k,
    deaths: d,
    assists: a,
    kda: kdaRatio(k, d, a),
    ...(top ? { mostPlayed: { mode: top[0], games: top[1] } } : {}),
    ...(cs ? { csPerMin: cs } : {}),
  };
}

// ------------------------------------------------------------------ day groups

/** Local calendar day of an ISO date: "2026-11-20". */
export function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export interface DayGroup {
  /** Local day, "YYYY-MM-DD". */
  day: string;
  /** 0 = today, 1 = yesterday, … (local days). */
  daysAgo: number;
  games: MatchRecord[];
  wins: number;
  losses: number;
  kda: number;
}

/** Games (any order) grouped by local day, newest day first and newest game first in each. */
export function groupByDay(games: MatchRecord[], now = new Date()): DayGroup[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const by = new Map<string, MatchRecord[]>();
  for (const m of [...games].sort((a, b) => b.date.localeCompare(a.date))) {
    const k = localDay(m.date);
    const list = by.get(k);
    if (list) list.push(m);
    else by.set(k, [m]);
  }
  return [...by.entries()].map(([day, list]) => {
    const [y, mo, d] = day.split("-").map(Number);
    const wins = list.filter((m) => m.result === "Win").length;
    return {
      day,
      daysAgo: Math.round((today - new Date(y, mo - 1, d).getTime()) / 86_400_000),
      games: list,
      wins,
      losses: list.length - wins,
      kda: kdaRatio(
        list.reduce((s, m) => s + m.kills, 0),
        list.reduce((s, m) => s + m.deaths, 0),
        list.reduce((s, m) => s + m.assists, 0),
      ),
    };
  });
}

// ------------------------------------------------------------------ champion pool

export interface PoolChampion {
  champion: string;
  games: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  kda: number;
  csPerMin?: number;
  lastPlayed: string;
}

export interface PoolGroup {
  /** undefined: games whose mode isn't known. */
  mode?: GameModeKind;
  games: number;
  champions: PoolChampion[];
}

/** Champions per mode (modes in the usual order), each list sorted by games played. */
export function championPool(games: MatchRecord[]): PoolGroup[] {
  const by = new Map<GameModeKind | undefined, Map<string, MatchRecord[]>>();
  for (const m of games) {
    const mode = matchMode(m);
    const champs = by.get(mode) ?? new Map<string, MatchRecord[]>();
    by.set(mode, champs);
    const list = champs.get(m.champion);
    if (list) list.push(m);
    else champs.set(m.champion, [m]);
  }
  const order = (m: GameModeKind | undefined) => (m ? MODE_ORDER.indexOf(m) : MODE_ORDER.length);
  return [...by.entries()]
    .sort((a, b) => order(a[0]) - order(b[0]))
    .map(([mode, champs]) => {
      const champions = [...champs.entries()].map(([champion, list]): PoolChampion => {
        const k = list.reduce((s, m) => s + m.kills, 0);
        const d = list.reduce((s, m) => s + m.deaths, 0);
        const a = list.reduce((s, m) => s + m.assists, 0);
        const cs = avgCsPerMin(list)?.perMin;
        return {
          champion,
          games: list.length,
          wins: list.filter((m) => m.result === "Win").length,
          kills: k,
          deaths: d,
          assists: a,
          kda: kdaRatio(k, d, a),
          ...(cs !== undefined ? { csPerMin: cs } : {}),
          lastPlayed: list.reduce((x, m) => (m.date > x ? m.date : x), list[0].date),
        };
      });
      champions.sort((a, b) => b.games - a.games || b.wins - a.wins || b.lastPlayed.localeCompare(a.lastPlayed));
      return { ...(mode ? { mode } : {}), games: champions.reduce((s, c) => s + c.games, 0), champions };
    });
}

// ------------------------------------------------------------------ form

export type FormMetric = "wr" | "kda";

export interface FormPoint {
  id: string;
  /** Rolling win rate (0..1) or this game's KDA ratio. */
  value: number;
  win: boolean;
  patch?: string;
}

export interface FormSeries {
  points: FormPoint[];
  /** Window used for the rolling win rate. */
  window: number;
  /** Indexes where a new patch starts (not the first point). */
  patchMarks: Array<{ index: number; patch: string }>;
}

/**
 * Your last `last` games (history oldest → newest) as a rolling win rate (window of 10, or 5 with
 * fewer than 20 games) or one KDA ratio per game, with the points where the patch changes.
 */
export function formSeries(history: MatchRecord[], metric: FormMetric, last: number): FormSeries {
  const sorted = [...history].sort((a, b) => a.date.localeCompare(b.date));
  const window = sorted.length >= 20 ? 10 : 5;
  const start = Math.max(0, sorted.length - last);
  const points: FormPoint[] = [];
  for (let i = start; i < sorted.length; i++) {
    const m = sorted[i];
    let value: number;
    if (metric === "kda") value = kdaRatio(m.kills, m.deaths, m.assists);
    else {
      const from = Math.max(0, i - window + 1);
      const span = sorted.slice(from, i + 1);
      value = span.filter((x) => x.result === "Win").length / span.length;
    }
    points.push({ id: m.id, value, win: m.result === "Win", ...(m.patch ? { patch: m.patch } : {}) });
  }
  const patchMarks: FormSeries["patchMarks"] = [];
  let prev: string | undefined;
  points.forEach((p, i) => {
    if (!p.patch) return;
    if (prev && p.patch !== prev) patchMarks.push({ index: i, patch: p.patch });
    prev = p.patch;
  });
  return { points, window, patchMarks };
}

export interface PatchRow {
  patch: string;
  games: number;
  wins: number;
  kda: number;
  csPerMin?: number;
}

/** Your record per patch, newest patch first (games without a known patch are left out). */
export function byPatch(history: MatchRecord[]): PatchRow[] {
  const by = new Map<string, MatchRecord[]>();
  for (const m of history) {
    if (!m.patch) continue;
    const list = by.get(m.patch);
    if (list) list.push(m);
    else by.set(m.patch, [m]);
  }
  return [...by.entries()]
    .sort((a, b) => comparePatch(b[0], a[0]))
    .map(([patch, list]) => {
      const cs = avgCsPerMin(list)?.perMin;
      return {
        patch,
        games: list.length,
        wins: list.filter((m) => m.result === "Win").length,
        kda: kdaRatio(
          list.reduce((s, m) => s + m.kills, 0),
          list.reduce((s, m) => s + m.deaths, 0),
          list.reduce((s, m) => s + m.assists, 0),
        ),
        ...(cs !== undefined ? { csPerMin: cs } : {}),
      };
    });
}

// ------------------------------------------------------------------ awards

export type AwardId = "perfect" | "carry" | "teamPlayer" | "comeback" | "farmer" | "triple" | "quadra" | "penta" | "best";

export interface Award {
  id: AwardId;
  /** Numbers for the award's description (share, gold, CS/min, kills…). */
  value?: number;
}

export const AWARD = {
  perfectMinTakedowns: 3,
  perfectMinSeconds: 300,
  carryShare: 0.35,
  teamPlayerKp: 0.7,
  comebackGold: 800,
  comebackShare: 0.12,
  farmerCsPerMin: 8,
  bestMinEarlier: 4,
};

/** Largest gold deficit (enemy avg item gold − your team's) during the game, if it counts as trailing. */
export function worstDeficit(m: MatchRecord): number | undefined {
  let worst: number | undefined;
  for (const s of m.timeline?.samples ?? []) {
    const gap = s.enemyItemGold - s.teamItemGold;
    if (s.enemyItemGold <= 0 || gap < AWARD.comebackGold || gap / s.enemyItemGold < AWARD.comebackShare) continue;
    if (worst === undefined || gap > worst) worst = gap;
  }
  return worst;
}

/**
 * Awards for one game, each only when the data behind it was recorded:
 * - Perfect game: no deaths, at least 3 takedowns, at least 5 minutes.
 * - Carry: 35%+ of your team's kills. Team player: 70%+ kill participation.
 * - Comeback: a win after trailing by 800+ gold and 12%+ (team item gold, from the timeline).
 * - Farmer: 8+ CS/min (Summoner's Rift only).
 * - Triple / Quadra / Penta kill: the largest multi-kill from the client's end-of-game stats.
 * - Personal best: most kills on that champion in that mode, after at least 4 earlier games.
 * Carry, Team player and Comeback don't apply to Arena (2-player teams, rounds).
 */
export function matchAwards(m: MatchRecord, history: MatchRecord[] = []): Award[] {
  const out: Award[] = [];
  const mode = matchMode(m);
  const arena = mode === "arena";
  if (m.deaths === 0 && m.kills + m.assists >= AWARD.perfectMinTakedowns && m.durationSec >= AWARD.perfectMinSeconds) out.push({ id: "perfect" });
  if (!arena && m.teamKills && m.teamKills > 0) {
    const share = m.kills / m.teamKills;
    if (share >= AWARD.carryShare) out.push({ id: "carry", value: Math.min(1, share) });
    const kp = killParticipation(m);
    if (kp !== undefined && kp >= AWARD.teamPlayerKp) out.push({ id: "teamPlayer", value: kp });
  }
  if (!arena && m.result === "Win") {
    const gap = worstDeficit(m);
    if (gap !== undefined) out.push({ id: "comeback", value: Math.round(gap) });
  }
  if (mode === "sr") {
    const cs = gameCsPerMin(m);
    if (cs !== undefined && cs >= AWARD.farmerCsPerMin) out.push({ id: "farmer", value: cs });
  }
  const multi = m.stats?.largestMultiKill;
  if (typeof multi === "number") {
    if (multi >= 5) out.push({ id: "penta" });
    else if (multi === 4) out.push({ id: "quadra" });
    else if (multi === 3) out.push({ id: "triple" });
  }
  if (m.kills > 0) {
    const earlier = history.filter((h) => h.id !== m.id && h.champion === m.champion && matchMode(h) === mode && h.date < m.date);
    if (earlier.length >= AWARD.bestMinEarlier && m.kills > Math.max(...earlier.map((h) => h.kills))) out.push({ id: "best", value: m.kills });
  }
  return out;
}

// ------------------------------------------------------------------ end-of-game stats

export type StatGroupId = "combat" | "damage" | "income" | "vision" | "game";

/** End-of-game stats kept from the League client (match history), by group, in display order. */
export const STAT_FIELDS: Record<StatGroupId, Array<{ key: string; label: string; kind?: "time" | "bool" }>> = {
  combat: [
    { key: "largestKillingSpree", label: "Largest killing spree" },
    { key: "largestMultiKill", label: "Largest multi-kill" },
    { key: "doubleKills", label: "Double kills" },
    { key: "tripleKills", label: "Triple kills" },
    { key: "quadraKills", label: "Quadra kills" },
    { key: "pentaKills", label: "Penta kills" },
    { key: "firstBloodKill", label: "First blood", kind: "bool" },
    { key: "timeCCingOthers", label: "Time crowd-controlling others", kind: "time" },
    { key: "longestTimeSpentLiving", label: "Longest time alive", kind: "time" },
  ],
  damage: [
    { key: "totalDamageDealtToChampions", label: "Damage to champions" },
    { key: "physicalDamageDealtToChampions", label: "Physical damage to champions" },
    { key: "magicDamageDealtToChampions", label: "Magic damage to champions" },
    { key: "trueDamageDealtToChampions", label: "True damage to champions" },
    { key: "totalDamageDealt", label: "Total damage dealt" },
    { key: "totalDamageTaken", label: "Damage taken" },
    { key: "damageSelfMitigated", label: "Damage mitigated" },
    { key: "totalHeal", label: "Healing done" },
    { key: "damageDealtToObjectives", label: "Damage to objectives" },
    { key: "damageDealtToTurrets", label: "Damage to turrets" },
  ],
  income: [
    { key: "goldEarned", label: "Gold earned" },
    { key: "goldSpent", label: "Gold spent" },
    { key: "totalMinionsKilled", label: "Minions killed" },
    { key: "neutralMinionsKilled", label: "Monsters killed" },
  ],
  vision: [
    { key: "visionScore", label: "Vision score" },
    { key: "wardsPlaced", label: "Wards placed" },
    { key: "wardsKilled", label: "Wards destroyed" },
    { key: "visionWardsBoughtInGame", label: "Control wards bought" },
  ],
  game: [
    { key: "champLevel", label: "Champion level" },
    { key: "turretKills", label: "Turrets destroyed" },
    { key: "inhibitorKills", label: "Inhibitors destroyed" },
  ],
};

export const STAT_KEYS: string[] = Object.values(STAT_FIELDS).flatMap((g) => g.map((f) => f.key));

/** The known end-of-game stats in an LCU participant `stats` block (numbers; booleans as 1/0). */
export function pickStats(raw: Record<string, unknown> | undefined): Record<string, number> | undefined {
  if (!raw) return undefined;
  const out: Record<string, number> = {};
  for (const k of STAT_KEYS) {
    const v = raw[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[k] = v;
    else if (typeof v === "boolean") out[k] = v ? 1 : 0;
  }
  return Object.keys(out).length ? out : undefined;
}

export interface StatRow {
  key: string;
  label: string;
  value: number;
  kind?: "time" | "bool" | "pct" | "dec";
}

/**
 * The Stats tab: only what was recorded for this game, grouped. Your score, CS and length come
 * from the record itself; the rest from the client's end-of-game stats (imports).
 */
export function statGroups(m: MatchRecord): Array<{ id: StatGroupId; rows: StatRow[] }> {
  const s = m.stats ?? {};
  const rows: Record<StatGroupId, StatRow[]> = { combat: [], damage: [], income: [], vision: [], game: [] };
  rows.combat.push({ key: "kills", label: "Kills", value: m.kills }, { key: "deaths", label: "Deaths", value: m.deaths }, { key: "assists", label: "Assists", value: m.assists });
  const kp = killParticipation(m);
  if (kp !== undefined) rows.combat.push({ key: "kp", label: "Kill participation", value: kp, kind: "pct" });
  if (m.teamKills) rows.combat.push({ key: "teamKills", label: "Team kills", value: m.teamKills });
  const cs = m.timeline?.samples.at(-1)?.cs ?? m.cs;
  if (cs !== undefined && s.totalMinionsKilled === undefined) rows.income.push({ key: "cs", label: "CS", value: cs });
  const csMin = gameCsPerMin(m);
  for (const [group, fields] of Object.entries(STAT_FIELDS) as Array<[StatGroupId, (typeof STAT_FIELDS)[StatGroupId]]>) {
    for (const f of fields) if (s[f.key] !== undefined) rows[group].push({ key: f.key, label: f.label, value: s[f.key], ...(f.kind ? { kind: f.kind } : {}) });
  }
  if (csMin !== undefined) rows.income.push({ key: "csMin", label: "CS per minute", value: csMin, kind: "dec" });
  if (s.goldEarned !== undefined && m.durationSec >= 60) rows.income.push({ key: "gpm", label: "Gold per minute", value: Math.round(s.goldEarned / (m.durationSec / 60)) });
  if (m.durationSec > 0) rows.game.push({ key: "duration", label: "Game length", value: m.durationSec, kind: "time" });
  return (Object.keys(rows) as StatGroupId[]).map((id) => ({ id, rows: rows[id] })).filter((g) => g.rows.length > 0);
}
