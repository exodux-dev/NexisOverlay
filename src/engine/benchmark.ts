// The HUD's benchmarking box: your live numbers (engine/liveStats.ts) against either the other
// players in this game (the scoreboard average) or your own average on this champion in this mode
// (your match history). Pure; the main window turns the result into the small rows the HUD draws.

import { gameCsPerMin } from "./farm";
import type { StatRow } from "./liveStats";
import { matchMode, type GameModeKind } from "./mode";
import { killParticipation } from "./profile";
import type { GameSnapshot, MatchRecord } from "./types";

/** The stats the box can show (`vis` = vision score per minute, compared with your own games only). */
export type BenchKey = "csm" | "gpm" | "kp" | "kda" | "vis";
export const BENCH_KEYS: BenchKey[] = ["csm", "gpm", "kp", "kda", "vis"];

/** What a row is compared with: the game's other players, or your own games on this champion. */
export type BenchCompare = "game" | "champion";

/** Your games on a champion needed before its average is used. */
export const BENCH_MIN_GAMES = 3;

/** One row as the HUD draws it (already formatted). No `avg`: nothing to compare with. */
export interface HudStat {
  key: BenchKey;
  label: string;
  mine: string;
  avg?: string;
  /** Signed difference, e.g. "+0.8", "−12", "+6%". */
  diff?: string;
  tone: "up" | "down" | "even";
  /** Compared with your own champion average (else the game average). */
  champ?: true;
}

/** Your averages on one champion in one mode, per stat (only stats with enough games). */
export interface ChampionBaseline {
  /** Your games on the champion in this mode. */
  games: number;
  avg: Partial<Record<BenchKey, number>>;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const MIN_TIME = 120;

/** Item gold per minute at the end of a recorded game (same basis as the live GPM row). */
function gameItemGpm(m: MatchRecord): number | undefined {
  const last = m.timeline?.samples.at(-1);
  return last && last.t >= MIN_TIME ? last.itemGold / (last.t / 60) : undefined;
}

/** Vision score per minute (the League client's end-of-game stats: imported games only). */
function gameVisionPerMin(m: MatchRecord): number | undefined {
  const v = m.stats?.visionScore;
  return typeof v === "number" && m.durationSec >= MIN_TIME ? v / (m.durationSec / 60) : undefined;
}

const PICK: Record<BenchKey, (m: MatchRecord) => number | undefined> = {
  csm: gameCsPerMin,
  gpm: gameItemGpm,
  kp: killParticipation,
  kda: (m) => (m.kills + m.assists) / Math.max(1, m.deaths),
  vis: gameVisionPerMin,
};

/** Your averages on `champion` (Data Dragon id) in `mode`; undefined without any game there. */
export function championBaseline(history: MatchRecord[], champion: string | undefined, mode: GameModeKind): ChampionBaseline | undefined {
  if (!champion) return undefined;
  const games = history.filter((m) => m.champion === champion && matchMode(m) === mode);
  if (!games.length) return undefined;
  const avg: ChampionBaseline["avg"] = {};
  for (const k of BENCH_KEYS) {
    const xs = games.map(PICK[k]).filter((v): v is number => v !== undefined && Number.isFinite(v));
    if (xs.length >= BENCH_MIN_GAMES) avg[k] = mean(xs);
  }
  return { games: games.length, avg };
}

/** Your vision score per minute in the live game (none before minions are out). */
export function liveVisionPerMin(game: GameSnapshot | null | undefined): number | undefined {
  const v = game?.me.visionScore;
  const t = game?.gameTime ?? 0;
  if (!game || game.source !== "live" || game.loading || typeof v !== "number" || t < MIN_TIME) return undefined;
  return v / (t / 60);
}

interface Fmt {
  value: (v: number) => string;
  diff: (d: number) => string;
  /** Differences this small read as "about even". */
  even: number;
}

const signed = (d: number, digits: number, unit = "") => {
  const r = Number(Math.abs(d).toFixed(digits));
  return `${r === 0 ? "±" : d > 0 ? "+" : "−"}${r.toFixed(digits)}${unit}`;
};

const FMT: Record<BenchKey, Fmt> = {
  csm: { value: (v) => v.toFixed(1), diff: (d) => signed(d, 1), even: 0.3 },
  gpm: { value: (v) => String(Math.round(v)), diff: (d) => signed(d, 0), even: 15 },
  kp: { value: (v) => `${Math.round(v * 100)}%`, diff: (d) => signed(d * 100, 0, "%"), even: 0.05 },
  kda: { value: (v) => v.toFixed(1), diff: (d) => signed(d, 1), even: 0.2 },
  vis: { value: (v) => v.toFixed(1), diff: (d) => signed(d, 1), even: 0.1 },
};

const LABEL: Record<BenchKey, string> = { csm: "CSM", gpm: "GPM", kp: "KP", kda: "KDA", vis: "VIS" };

function row(key: BenchKey, mine: number, avg: number | undefined, champ: boolean): HudStat {
  const f = FMT[key];
  if (avg === undefined) return { key, label: LABEL[key], mine: f.value(mine), tone: "even" };
  const d = mine - avg;
  return {
    key,
    label: LABEL[key],
    mine: f.value(mine),
    avg: f.value(avg),
    diff: f.diff(d),
    tone: Math.abs(d) <= f.even ? "even" : d > 0 ? "up" : "down",
    ...(champ ? { champ: true as const } : {}),
  };
}

/** Which stats are switched on, and what they're compared with. */
export type BenchOptions = Record<BenchKey, boolean> & { compare: BenchCompare };

/**
 * The rows the HUD draws, in a fixed order, only for the stats switched on. Compared with your
 * champion average where it has enough games (`compare: "champion"`), else the game average.
 * Vision is never compared with other players (their vision score isn't on the scoreboard): only
 * with your own games, else it shows your number alone.
 */
export function benchStats(rows: StatRow[], opts: BenchOptions, baseline?: ChampionBaseline, visionPerMin?: number): HudStat[] {
  const out: HudStat[] = [];
  const byKey = new Map(rows.map((r) => [r.key, r]));
  for (const key of BENCH_KEYS) {
    if (!opts[key]) continue;
    const champAvg = opts.compare === "champion" ? baseline?.avg[key] : undefined;
    if (key === "vis") {
      if (visionPerMin !== undefined) out.push(row(key, visionPerMin, champAvg, champAvg !== undefined));
      continue;
    }
    const r = byKey.get(key);
    if (!r) continue;
    out.push(row(key, r.mine, champAvg ?? r.avg, champAvg !== undefined));
  }
  return out;
}
