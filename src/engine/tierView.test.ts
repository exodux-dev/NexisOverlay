import { describe, expect, it } from "vitest";
import { compactRows, type TierSnapshot } from "./movers";
import type { ChampionTierRow, Tier, TierPosition } from "./sources/tierlists";
import { championRoles, defaultSortDesc, filterTierEntries, nextSort, sortTierEntries, winRateDeltas, type TierEntry } from "./tierView";

const row = (championKey: string, tier: Tier, winRate: number, extra: Partial<ChampionTierRow> = {}): ChampionTierRow => ({ championKey, tier, winRate, ...extra });
const entry = (name: string, tags: string[], r: ChampionTierRow, wrDelta?: number): TierEntry => ({ row: r, name, tags, ...(wrDelta !== undefined ? { wrDelta } : {}) });

const ENTRIES: TierEntry[] = [
  entry("Jinx", ["Marksman"], row("Jinx", "A", 0.52, { pickRate: 0.1, banRate: 0.02, games: 5000, rank: 3 }), 0.012),
  entry("Ahri", ["Mage", "Assassin"], row("Ahri", "S", 0.51, { pickRate: 0.08, games: 9000, rank: 1 }), -0.004),
  entry("Malphite", ["Tank", "Fighter"], row("Malphite", "S", 0.54, { pickRate: 0.12, banRate: 0.2, rank: 2 })),
  entry("Zed", ["Assassin"], row("Zed", "C", 0.47, { pickRate: 0.03, banRate: 0.15, games: 2000, rank: 9 }), -0.02),
];
const ids = (list: TierEntry[]) => list.map((e) => e.row.championKey);

describe("filterTierEntries", () => {
  it("keeps every entry without filters", () => {
    expect(ids(filterTierEntries(ENTRIES, {}))).toEqual(["Jinx", "Ahri", "Malphite", "Zed"]);
    expect(filterTierEntries(ENTRIES, { tag: "all", query: "  " })).toHaveLength(4);
  });
  it("filters by Riot class tag (any of a champion's tags)", () => {
    expect(ids(filterTierEntries(ENTRIES, { tag: "Assassin" }))).toEqual(["Ahri", "Zed"]);
    expect(ids(filterTierEntries(ENTRIES, { tag: "Tank" }))).toEqual(["Malphite"]);
    expect(filterTierEntries(ENTRIES, { tag: "Support" })).toEqual([]);
  });
  it("searches names forgivingly and combines with the class", () => {
    expect(ids(filterTierEntries(ENTRIES, { query: "malph" }))).toEqual(["Malphite"]);
    expect(ids(filterTierEntries(ENTRIES, { query: "jinx", tag: "Marksman" }))).toEqual(["Jinx"]);
    expect(filterTierEntries(ENTRIES, { query: "jinx", tag: "Mage" })).toEqual([]);
  });
});

describe("sortTierEntries", () => {
  it("sorts by tier, then the site's rank", () => {
    expect(ids(sortTierEntries(ENTRIES, { key: "tier", desc: false }))).toEqual(["Ahri", "Malphite", "Jinx", "Zed"]);
    expect(ids(sortTierEntries(ENTRIES, { key: "tier", desc: true }))).toEqual(["Zed", "Jinx", "Malphite", "Ahri"]);
  });
  it("sorts by win rate both ways", () => {
    expect(ids(sortTierEntries(ENTRIES, { key: "win", desc: true }))).toEqual(["Malphite", "Jinx", "Ahri", "Zed"]);
    expect(ids(sortTierEntries(ENTRIES, { key: "win", desc: false }))).toEqual(["Zed", "Ahri", "Jinx", "Malphite"]);
  });
  it("puts missing values last in either direction", () => {
    expect(ids(sortTierEntries(ENTRIES, { key: "ban", desc: true }))).toEqual(["Malphite", "Zed", "Jinx", "Ahri"]);
    expect(ids(sortTierEntries(ENTRIES, { key: "ban", desc: false }))).toEqual(["Jinx", "Zed", "Malphite", "Ahri"]);
    expect(ids(sortTierEntries(ENTRIES, { key: "games", desc: true }))).toEqual(["Ahri", "Jinx", "Zed", "Malphite"]);
    expect(ids(sortTierEntries(ENTRIES, { key: "delta", desc: true }))).toEqual(["Jinx", "Ahri", "Zed", "Malphite"]);
  });
  it("sorts by name and doesn't touch the input", () => {
    const before = ids(ENTRIES);
    expect(ids(sortTierEntries(ENTRIES, { key: "champion", desc: false }))).toEqual(["Ahri", "Jinx", "Malphite", "Zed"]);
    expect(ids(ENTRIES)).toEqual(before);
  });
  it("starts numbers biggest first and flips on a second click", () => {
    expect(defaultSortDesc("win")).toBe(true);
    expect(defaultSortDesc("tier")).toBe(false);
    expect(nextSort({ key: "tier", desc: false }, "win")).toEqual({ key: "win", desc: true });
    expect(nextSort({ key: "win", desc: true }, "win")).toEqual({ key: "win", desc: false });
    expect(nextSort({ key: "win", desc: true }, "champion")).toEqual({ key: "champion", desc: false });
  });
});

describe("winRateDeltas", () => {
  const pos = (p: TierPosition) => ({ position: p });
  const prev: TierSnapshot = { patch: "16.22", at: 0, rows: compactRows([row("Ahri", "A", 0.5, pos("mid")), row("Zed", "B", 0.5, pos("mid")), row("Zed", "C", 0.48, pos("top"))]) };
  it("compares the same champion in the same role", () => {
    const d = winRateDeltas(prev, [row("Ahri", "S", 0.515, pos("mid")), row("Zed", "C", 0.47, pos("top")), row("Jinx", "A", 0.52, pos("adc"))]);
    expect(d.get("Ahri|mid")).toBeCloseTo(0.015, 6);
    expect(d.get("Zed|top")).toBeCloseTo(-0.01, 6);
    expect(d.has("Zed|mid")).toBe(false);
    expect(d.has("Jinx|adc")).toBe(false);
  });
  it("is empty without a previous snapshot", () => {
    expect(winRateDeltas(undefined, [row("Ahri", "S", 0.5)]).size).toBe(0);
  });
});

describe("championRoles", () => {
  it("lists a champion's roles, most picked first", () => {
    const rows = [row("Zed", "A", 0.5, { position: "mid", pickRate: 0.05 }), row("Zed", "C", 0.48, { position: "top", pickRate: 0.08 }), row("Ahri", "S", 0.5, { position: "mid" })];
    expect(championRoles(rows, "Zed").map((r) => r.position)).toEqual(["top", "mid"]);
    expect(championRoles([row("Zed", "A", 0.5)], "Zed")).toEqual([]);
  });
});
