import { describe, expect, it } from "vitest";
import { makeFixtureStaticData } from "../dev/fixture";
import { championProfile, championRecord, guideGrid, yourChampions } from "./guideFacts";
import type { ChampionTierRow } from "./sources/tierlists";
import { findChampion } from "./staticData";
import type { MatchRecord } from "./types";

const data = makeFixtureStaticData();
const c = (id: string) => findChampion(data, id)!;
const row = (championKey: string, tier: string, winRate: number, position?: string): ChampionTierRow => ({ championKey, tier, winRate, position }) as ChampionTierRow;
let n = 0;
const game = (champion: string, result: "Win" | "Lose", date = "2026-11-20T10:00:00Z"): MatchRecord => ({
  id: String(n++),
  date,
  champion,
  result,
  kills: 4,
  deaths: 2,
  assists: 6,
  durationSec: 1200,
  items: [],
  augments: [],
  enemies: [],
  gameMode: "ARAM",
});

describe("champion profile", () => {
  it("derives strengths and weaknesses from the champion knowledge", () => {
    const tank = championProfile(c("Malphite"));
    expect(tank.strengths).toContain("Reliable engage to start fights on your terms");
    expect(tank.weaknesses).not.toContain("Squishy: dies quickly when caught");
    const adc = championProfile(c("Jinx"));
    expect(adc.peak).toBe("late");
    expect(adc.weaknesses).toContain("Squishy: dies quickly when caught");
    for (const p of [tank, adc]) {
      expect(p.strengths.length).toBeGreaterThan(0);
      expect(p.weaknesses.length).toBeGreaterThan(0);
      expect(p.weaknesses.length).toBeLessThanOrEqual(4);
    }
  });
});

describe("guide grid", () => {
  const rows = [row("Jinx", "A", 0.53), row("Malphite", "S", 0.51), row("Lux", "A", 0.55)];
  it("lists every champion, tiered ones first by tier, and filters by class tag", () => {
    const all = guideGrid(data.champions, rows);
    expect(all).toHaveLength(data.champions.length);
    expect(all.slice(0, 3).map((e) => e.champion.id)).toEqual(["Malphite", "Lux", "Jinx"]);
    expect(guideGrid(data.champions, rows, { sort: "winrate" })[0].champion.id).toBe("Lux");
    const names = guideGrid(data.champions, rows, { sort: "name" }).map((e) => e.champion.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    const marksmen = guideGrid(data.champions, rows, { tag: "Marksman" });
    expect(marksmen.length).toBeGreaterThan(0);
    expect(marksmen.every((e) => e.champion.tags.includes("Marksman"))).toBe(true);
  });
  it("filters by a typed name and by Summoner's Rift role", () => {
    expect(guideGrid(data.champions, rows, { query: "jin" })[0].champion.id).toBe("Jinx");
    const sr = [row("Jinx", "A", 0.53, "adc"), row("Malphite", "S", 0.51, "top"), row("Malphite", "B", 0.49, "support")];
    const top = guideGrid(data.champions, sr, { position: "top" });
    expect(top.map((e) => e.champion.id)).toEqual(["Malphite"]);
    expect(guideGrid(data.champions, sr, { position: "support" })[0].row?.tier).toBe("B");
  });
});

describe("your record", () => {
  const history = [game("Ahri", "Win"), game("Ahri", "Lose", "2026-11-22T10:00:00Z"), game("Jinx", "Win")];
  it("sums games, wins and KDA per champion", () => {
    expect(championRecord(history, "Ahri")).toMatchObject({ games: 2, wins: 1, kills: 8, deaths: 4, assists: 12, last: "2026-11-22T10:00:00Z" });
    expect(championRecord(history, "Lux").games).toBe(0);
    expect(yourChampions(history, () => true).map((x) => x.id)).toEqual(["Ahri", "Jinx"]);
  });
});
