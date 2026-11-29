import { describe, expect, it } from "vitest";
import { wrappedFacts } from "./wrappedFacts";
import type { MatchRecord } from "../engine/types";

const rec = (o: Partial<MatchRecord> = {}): MatchRecord => ({
  id: "g1",
  date: "2026-11-29T10:00:00Z",
  champion: "Ahri",
  result: "Win",
  kills: 5,
  deaths: 3,
  assists: 6,
  durationSec: 1500,
  items: [],
  augments: [],
  enemies: [],
  gameMode: "CLASSIC",
  ...o,
});

describe("wrappedFacts", () => {
  it("picks a title for how the game went", () => {
    expect(wrappedFacts(rec({ deaths: 0, kills: 4, assists: 3 }), []).title).toBe("Untouchable");
    expect(wrappedFacts(rec({ kills: 16 }), []).title).toBe("Kill Collector");
    expect(wrappedFacts(rec({ kills: 8, deaths: 2, assists: 6 }), []).title).toBe("The Carry");
    expect(wrappedFacts(rec({ assists: 22, kills: 2, deaths: 9 }), []).title).toBe("Team Player");
    expect(wrappedFacts(rec(), []).title).toBe("Victory Lap");
    expect(wrappedFacts(rec({ result: "Lose", kills: 6, deaths: 3, assists: 6 }), []).title).toBe("Played Well");
    expect(wrappedFacts(rec({ result: "Lose", kills: 1, deaths: 8, assists: 2 }), []).title).toBe("Tough One");
  });

  it("gives up to four tiles, CS/min only where League counts CS", () => {
    const t = { samples: [{ t: 1200, level: 14, cs: 160, kills: 0, deaths: 0, assists: 0, itemGold: 0, teamItemGold: 0, enemyItemGold: 0 }], items: [{ t: 610, itemId: 1 }], levels: [] };
    const sr = wrappedFacts(rec({ timeline: t }), []);
    expect(sr.tiles.map((x) => x.label)).toEqual(["KDA ratio", "CS per minute", "First item", "Kills + assists"]);
    expect(sr.tiles[1].value).toBe("8.0");
    const mayhem = wrappedFacts(rec({ timeline: t, gameMode: "KIWI" }), []);
    expect(mayhem.tiles.some((x) => x.label === "CS per minute")).toBe(false);
  });

  it("highlights your record on the champion when there's nothing better than usual", () => {
    const old = [rec({ id: "a", date: "2026-11-01T00:00:00Z", result: "Lose" }), rec({ id: "b", date: "2026-11-02T00:00:00Z" })];
    expect(wrappedFacts(rec(), old).highlight).toBe("Game 3 on this champion · 2W 1L");
  });
});

describe("wrappedFacts on an old game", () => {
  it("counts only games up to that one, in the same mode", () => {
    const g = (id: string, date: string, gameMode = "CLASSIC") => rec({ id, date, gameMode });
    const all = [g("a", "2026-11-01T00:00:00Z"), g("b", "2026-11-02T00:00:00Z"), g("c", "2026-11-05T00:00:00Z"), g("d", "2026-11-06T00:00:00Z"), g("e", "2026-11-03T00:00:00Z", "KIWI")];
    expect(wrappedFacts(all[1], all).highlight).toBe("Game 2 on this champion · 2W 0L");
  });
});
