import { describe, expect, it } from "vitest";
import { loadingTagSpot, loadingTags } from "./loadingTags";
import type { GameSnapshot, PlayerState } from "./types";
import type { PlayerProfile } from "./sources/opggProfile";

const pl = (name: string, team: "ORDER" | "CHAOS", slot: number, isMe = false): PlayerState => ({
  championName: name,
  riotId: `${name}#X`,
  team,
  slot,
  level: 1,
  items: [],
  kills: 0,
  deaths: 0,
  assists: 0,
  isMe,
});

const game = (o: Partial<GameSnapshot> = {}): GameSnapshot => ({
  source: "live",
  gameMode: "KIWI",
  gameTime: 0,
  gold: 1400,
  me: pl("Ahri", "ORDER", 2, true),
  allies: [pl("Jinx", "ORDER", 0), pl("Lux", "ORDER", 1), pl("Leona", "ORDER", 3), pl("Darius", "ORDER", 4)],
  enemies: ["Zed", "Soraka", "Aatrox", "Vladimir", "Malphite"].map((n, i) => pl(n, "CHAOS", i)),
  loading: true,
  ...o,
});

// A profile on a long loss streak: always gets a tag.
const streak = (): PlayerProfile => ({
  riotId: "X#X",
  ranks: [],
  topChampions: [],
  source: "json",
  recent: Array.from({ length: 12 }, (_, i) => ({
    result: i < 6 ? "LOSE" : "WIN",
    champion: "Ahri",
    championKey: "Ahri",
    queue: "ARAM",
    kills: 5,
    deaths: 5,
    assists: 5,
    playedAt: new Date(Date.now() - i * 3_600_000).toISOString(),
  })),
});

describe("loadingTags", () => {
  it("places each scouted player in its row and card", () => {
    const g = game();
    const profiles = { "Ahri#X": streak(), "Zed#X": streak() };
    const out = loadingTags(g, profiles);
    expect(out.map((p) => [p.row, p.col])).toEqual([
      ["top", 2],
      ["bottom", 0],
    ]);
    expect(out[0].tags.length).toBeGreaterThan(0);
    expect(out[0].tags.length).toBeLessThanOrEqual(2);
  });
  it("lays your team out in champ select's order when it has all five", () => {
    const profiles = { "Ahri#X": streak(), "Darius#X": streak(), "Zed#X": streak() };
    // The loading screen shows your team as champ select had it: Darius first, Ahri last.
    const order = ["Darius", "Jinx", "Lux", "Leona", "Ahri"];
    expect(loadingTags(game(), profiles, order).map((p) => [p.row, p.col])).toEqual([
      ["top", 0],
      ["top", 4],
      ["bottom", 0],
    ]);
    // A stale or partial order (another game's champions): the game's own order.
    expect(loadingTags(game(), profiles, ["Garen", "Jinx", "Lux", "Leona", "Ahri"]).map((p) => p.col)).toEqual([2, 4, 0]);
  });
  it("draws nothing off the loading screen, in Arena, or without profiles", () => {
    const profiles = { "Ahri#X": streak() };
    expect(loadingTags(game({ loading: false }), profiles)).toEqual([]);
    expect(loadingTags(game({ gameMode: "CHERRY" }), profiles)).toEqual([]);
    expect(loadingTags(game({ allies: [] }), profiles)).toEqual([]);
    expect(loadingTags(game(), { "Ahri#X": "loading" })).toEqual([]);
  });
});

describe("loadingTagSpot", () => {
  it("follows the 16:9 card columns and the gap between the rows", () => {
    const top = loadingTagSpot("top", 0, 2000, 1125);
    expect(top.x).toBeCloseTo(378, 0);
    expect(top.y).toBeCloseTo(550, 0);
    expect(loadingTagSpot("bottom", 4, 2000, 1125).y).toBeCloseTo(607.5, 0);
    // A wider window: the 16:9 layout is centered.
    const wide = loadingTagSpot("top", 2, 2520, 1080);
    expect(wide.x).toBeCloseTo(1254, 0);
  });
});
