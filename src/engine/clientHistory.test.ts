import { describe, expect, it } from "vitest";
import { parseClientHistory, sameGame } from "./clientHistory";
import type { Champion, MatchRecord } from "./types";

const ahri = { id: "Ahri", key: 103, name: "Ahri" } as Champion;
const byKey = new Map([[103, ahri]]);
const game = (o: Record<string, unknown> = {}) => ({
  gameId: 5001,
  gameCreation: Date.parse("2026-11-20T20:00:00Z"),
  gameDuration: 1200,
  gameMode: "KIWI",
  participants: [{ championId: 103, stats: { win: true, kills: 9, deaths: 2, assists: 11, item0: 6655, item1: 0, item2: 3020, item6: 3364, totalMinionsKilled: 40, neutralMinionsKilled: 2 } }],
  ...o,
});

describe("League client match history", () => {
  it("turns client games into History records", () => {
    const [r] = parseClientHistory({ games: { games: [game()] } }, byKey);
    expect(r).toEqual({
      id: "lcu-5001",
      date: "2026-11-20T20:20:00.000Z",
      champion: "Ahri",
      result: "Win",
      kills: 9,
      deaths: 2,
      assists: 11,
      durationSec: 1200,
      items: [6655, 3020, 3364],
      augments: [],
      enemies: [],
      gameMode: "KIWI",
      source: "client",
      cs: 42,
    });
  });
  it("skips games it can't read", () => {
    const bad = [game({ gameId: undefined }), game({ participants: [{ championId: 999, stats: { win: true } }] }), game({ participants: [] })];
    expect(parseClientHistory({ games: { games: bad } }, byKey)).toEqual([]);
    expect(parseClientHistory(null, byKey)).toEqual([]);
    expect(parseClientHistory({ games: {} }, byKey)).toEqual([]);
  });
  it("spots a game Nexis already recorded live", () => {
    const [r] = parseClientHistory({ games: { games: [game()] } }, byKey);
    const live = { ...r, id: "live-1", source: undefined, date: "2026-11-20T20:20:40.000Z" } as MatchRecord;
    expect(sameGame(live, r)).toBe(true);
    expect(sameGame({ ...live, kills: 3 }, r)).toBe(false);
    expect(sameGame({ ...live, date: "2026-11-21T20:20:40.000Z" }, r)).toBe(false);
  });
});
