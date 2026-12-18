import { describe, expect, it } from "vitest";
import { BENCH_MIN_GAMES, benchStats, championBaseline, liveVisionPerMin, type BenchOptions } from "./benchmark";
import type { StatRow } from "./liveStats";
import type { GameSnapshot, MatchRecord } from "./types";

const ALL: BenchOptions = { csm: true, gpm: true, kp: true, kda: true, vis: true, compare: "game" };
const rows: StatRow[] = [
  { key: "csm", label: "CSM", mine: 7.2, avg: 6.2, mineText: "7.2", avgText: "6.2", tone: "up" },
  { key: "gpm", label: "GPM", mine: 240, avg: 280, mineText: "240", avgText: "280", tone: "down" },
  { key: "kp", label: "KP", mine: 0.5, avg: 0.48, mineText: "50%", avgText: "48%", tone: "even" },
  { key: "kda", label: "KDA", mine: 3, avg: 2, mineText: "3.0", avgText: "2.0", tone: "up" },
  { key: "lvl", label: "LVL", mine: 11, avg: 10, mineText: "11", avgText: "10", tone: "up" },
];

const rec = (o: Partial<MatchRecord>): MatchRecord => ({
  id: Math.random().toString(36),
  date: "2026-12-01T10:00:00Z",
  champion: "Lux",
  result: "Win",
  kills: 5,
  deaths: 2,
  assists: 10,
  durationSec: 1200,
  items: [],
  augments: [],
  enemies: [],
  gameMode: "CLASSIC",
  ...o,
});
const withTimeline = (cs: number, itemGold: number) =>
  rec({ timeline: { samples: [{ t: 1200, level: 16, cs, kills: 0, deaths: 0, assists: 0, itemGold, teamItemGold: 0, enemyItemGold: 0 }], items: [], levels: [] }, teamKills: 30, stats: { visionScore: 24 } });

describe("benchStats", () => {
  it("compares with the game average, in a fixed order, without the level row", () => {
    const out = benchStats(rows, ALL);
    expect(out.map((r) => r.key)).toEqual(["csm", "gpm", "kp", "kda"]);
    expect(out[0]).toMatchObject({ mine: "7.2", avg: "6.2", diff: "+1.0", tone: "up" });
    expect(out[1]).toMatchObject({ mine: "240", avg: "280", diff: "−40", tone: "down" });
    expect(out[2]).toMatchObject({ mine: "50%", avg: "48%", diff: "+2%", tone: "even" });
    expect(out.some((r) => r.champ)).toBe(false);
  });

  it("only sends the stats switched on", () => {
    expect(benchStats(rows, { ...ALL, gpm: false, kp: false }).map((r) => r.key)).toEqual(["csm", "kda"]);
  });

  it("uses your champion average where there are enough games, else the game's", () => {
    const base = { games: 4, avg: { csm: 6.8, kda: 4 } };
    const out = benchStats(rows, { ...ALL, compare: "champion" }, base);
    const by = Object.fromEntries(out.map((r) => [r.key, r]));
    expect(by.csm).toMatchObject({ avg: "6.8", diff: "+0.4", champ: true });
    expect(by.kda).toMatchObject({ avg: "4.0", diff: "−1.0", tone: "down", champ: true });
    expect(by.gpm.champ).toBeUndefined();
    expect(by.gpm.avg).toBe("280");
  });

  it("never compares vision with other players: alone, or against your own games", () => {
    expect(benchStats(rows, ALL, undefined, 0.84).find((r) => r.key === "vis")).toEqual({ key: "vis", label: "VIS", mine: "0.8", tone: "even" });
    const vs = benchStats(rows, { ...ALL, compare: "champion" }, { games: 3, avg: { vis: 1.2 } }, 0.84).find((r) => r.key === "vis");
    expect(vs).toMatchObject({ avg: "1.2", diff: "−0.4", tone: "down", champ: true });
    expect(benchStats(rows, { ...ALL, vis: false }, undefined, 0.84).some((r) => r.key === "vis")).toBe(false);
  });
});

describe("championBaseline", () => {
  it(`needs ${BENCH_MIN_GAMES} games with a stat, on the champion, in the mode`, () => {
    const games = [withTimeline(140, 9000), withTimeline(160, 11000), withTimeline(150, 10000), rec({ champion: "Ahri" }), rec({ gameMode: "ARAM" })];
    const b = championBaseline(games, "Lux", "sr")!;
    expect(b.games).toBe(3);
    expect(b.avg.csm).toBeCloseTo(7.5, 1);
    expect(b.avg.gpm).toBeCloseTo(500, 0);
    expect(b.avg.kp).toBeCloseTo(0.5, 2);
    expect(b.avg.kda).toBeCloseTo(7.5, 2);
    expect(b.avg.vis).toBeCloseTo(1.2, 2);
    // Two games: a count, but no averages yet.
    const two = championBaseline(games.slice(0, 2), "Lux", "sr")!;
    expect(two.games).toBe(2);
    expect(two.avg).toEqual({});
    expect(championBaseline(games, "Zed", "sr")).toBeUndefined();
    expect(championBaseline(games, undefined, "sr")).toBeUndefined();
  });
});

describe("liveVisionPerMin", () => {
  const g = (visionScore: number | undefined, gameTime: number): GameSnapshot => ({
    source: "live",
    gameMode: "CLASSIC",
    gameTime,
    gold: 0,
    me: { championName: "Lux", riotId: "x", team: "ORDER", level: 9, items: [], kills: 0, deaths: 0, assists: 0, isMe: true, ...(visionScore !== undefined ? { visionScore } : {}) },
    allies: [],
    enemies: [],
  });
  it("is your vision score per minute once minions are out", () => {
    expect(liveVisionPerMin(g(12, 600))).toBeCloseTo(1.2);
    expect(liveVisionPerMin(g(2, 60))).toBeUndefined();
    expect(liveVisionPerMin(g(undefined, 600))).toBeUndefined();
  });
});

describe("live vision score", () => {
  it("is kept for you only", async () => {
    const { parseLiveGame } = await import("./live");
    const p = (riotId: string, team: "ORDER" | "CHAOS", wardScore: number) => ({ championName: "X", riotId, team, level: 5, items: [], scores: { kills: 0, deaths: 0, assists: 0, wardScore } });
    const snap = parseLiveGame({ activePlayer: { riotId: "me#1" }, allPlayers: [p("me#1", "ORDER", 14), p("ally#1", "ORDER", 30), p("foe#1", "CHAOS", 22)], gameData: { gameTime: 600 } }, null)!;
    expect(snap.me.visionScore).toBe(14);
    expect([...snap.allies, ...snap.enemies].some((x) => x.visionScore !== undefined)).toBe(false);
  });
});
