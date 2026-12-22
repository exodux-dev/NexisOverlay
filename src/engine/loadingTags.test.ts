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
  it("lays your teammates out in champ select's order around you, always in the middle", () => {
    const profiles = { "Ahri#X": streak(), "Darius#X": streak(), "Leona#X": streak(), "Zed#X": streak() };
    // Champ select had Darius first and you (Ahri) fourth: the loading screen shows Darius, Jinx,
    // you, Lux, Leona.
    const order = ["Darius", "Jinx", "Lux", "Ahri", "Leona"];
    expect(loadingTags(game(), profiles, order).map((p) => [p.row, p.col])).toEqual([
      ["top", 0],
      ["top", 2],
      ["top", 4],
      ["bottom", 0],
    ]);
    // A stale or partial order (another game's champions): the game's own order, you in the middle.
    const me4 = game({ me: pl("Ahri", "ORDER", 4, true), allies: [pl("Jinx", "ORDER", 0), pl("Lux", "ORDER", 1), pl("Leona", "ORDER", 2), pl("Darius", "ORDER", 3)] });
    expect(loadingTags(me4, profiles, ["Garen", "Jinx", "Lux", "Leona", "Ahri"]).map((p) => p.col)).toEqual([2, 3, 4, 0]); // you, Leona, Darius; Zed
  });
  it("puts your own card in the middle even when you're on the bottom row", () => {
    const profiles = { "Kayle#X": streak(), "Yone#X": streak(), "Thresh#X": streak() };
    const g = game({
      me: pl("Yone", "CHAOS", 3, true),
      allies: [pl("Warwick", "CHAOS", 0), pl("Seraphine", "CHAOS", 1), pl("Kayle", "CHAOS", 2), pl("Thresh", "CHAOS", 4)],
      enemies: ["Zed", "Soraka", "Aatrox", "Vladimir", "Malphite"].map((n, i) => pl(n, "ORDER", i)),
    });
    // Kayle's tags go on Kayle's card (4th), not on yours.
    const out = loadingTags(g, profiles, ["Warwick", "Seraphine", "Kayle", "Yone", "Thresh"]);
    expect(out.map((p) => [p.row, p.col])).toEqual([
      ["bottom", 2],
      ["bottom", 3],
      ["bottom", 4],
    ]);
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
