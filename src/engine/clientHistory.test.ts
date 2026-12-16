import { describe, expect, it } from "vitest";
import { fetchClientGames, parseClientHistory, sameGame } from "./clientHistory";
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
      stats: { totalMinionsKilled: 40, neutralMinionsKilled: 2 },
    });
  });
  it("keeps the patch and the end-of-game stats", () => {
    const stats = { win: false, kills: 3, deaths: 5, assists: 20, totalDamageDealtToChampions: 31250, goldEarned: 11800, visionScore: 14, largestMultiKill: 3, firstBloodKill: true, someNewField: 7, item0: 3020 };
    const [r] = parseClientHistory({ games: { games: [game({ gameVersion: "16.23.734.5521", participants: [{ championId: 103, stats }] })] } }, byKey);
    expect(r.patch).toBe("16.23");
    expect(r.stats).toEqual({ totalDamageDealtToChampions: 31250, goldEarned: 11800, visionScore: 14, largestMultiKill: 3, firstBloodKill: 1 });
    expect(r.cs).toBeUndefined();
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

describe("League client match history: edge cases", () => {
  it("skips remakes", () => {
    const remake = game({ gameDuration: 190, participants: [{ championId: 103, stats: { win: false, kills: 0, deaths: 0, assists: 0, gameEndedInEarlySurrender: true } }] });
    expect(parseClientHistory({ games: { games: [remake, game({ gameId: 5002 })] } }, byKey).map((r) => r.id)).toEqual(["lcu-5002"]);
  });
  it("picks your own entry when a game lists every player", () => {
    const lux = { id: "Lux", key: 99, name: "Lux" } as Champion;
    const keys = new Map([
      [103, ahri],
      [99, lux],
    ]);
    const all = game({
      participants: [
        { participantId: 1, championId: 99, stats: { win: false, kills: 1, deaths: 5, assists: 2 } },
        { participantId: 2, championId: 103, stats: { win: true, kills: 9, deaths: 2, assists: 11 } },
      ],
      participantIdentities: [
        { participantId: 1, player: { accountId: 111 } },
        { participantId: 2, player: { accountId: 222 } },
      ],
    });
    const [r] = parseClientHistory({ accountId: 222, games: { games: [all] } }, keys);
    expect(r).toMatchObject({ champion: "Ahri", result: "Win", kills: 9 });
    // Can't tell which one is you: skipped rather than guessing.
    expect(parseClientHistory({ games: { games: [all] } }, keys)).toEqual([]);
  });
});

describe("League client match history: paging", () => {
  const page = (from: number, count: number) => ({ games: { games: Array.from({ length: count }, (_, i) => game({ gameId: 9000 - from - i })) } });
  const parse = (raw: unknown) => parseClientHistory(raw, byKey);

  it("pages with an inclusive end index", async () => {
    const calls: Array<[number, number]> = [];
    const total = 45;
    const got = await fetchClientGames(
      async (b, e) => {
        calls.push([b, e]);
        return page(b, Math.max(0, Math.min(e, total - 1) - b + 1));
      },
      100,
      parse,
    );
    expect(got).toHaveLength(45);
    expect(calls).toEqual([
      [0, 19],
      [20, 39],
      [40, 59],
    ]);
  });
  it("pages with an exclusive end index (doesn't stop after 19 games)", async () => {
    const total = 60;
    const got = await fetchClientGames(async (b, e) => page(b, Math.max(0, Math.min(e, total) - b)), 100, parse);
    expect(got).toHaveLength(60);
  });
  it("stops at max", async () => {
    expect(await fetchClientGames(async (b, e) => page(b, e - b + 1), 30, parse)).toHaveLength(30);
  });
  it("keeps a game listed twice once (a new game shifted the pages)", async () => {
    // A game finished between the two calls: the second page starts one game earlier.
    const got = await fetchClientGames(async (b) => (b === 0 ? page(0, 20) : page(b - 1, 5)), 100, parse);
    expect(got).toHaveLength(24);
  });
  it("keeps the games fetched before the client stopped answering", async () => {
    const got = await fetchClientGames(
      async (b) => {
        if (b > 0) throw new Error("Couldn't reach the League client");
        return page(0, 20);
      },
      100,
      parse,
    );
    expect(got).toHaveLength(20);
    await expect(fetchClientGames(() => Promise.reject(new Error("not running")), 100, parse)).rejects.toThrow("not running");
  });
});
