import { describe, expect, it } from "vitest";
import { eogRecordIndex, eogRows, normalizePlayers, orderPlayers, parseEogBlock, teamsOf, withEog } from "./eogStats";
import { parseHistoryImport, withValidTimeline } from "./history";
import type { Champion, MatchPlayer, MatchRecord } from "./types";

const champs: Array<[number, string]> = [
  [103, "Ahri"],
  [222, "Jinx"],
  [99, "Lux"],
  [89, "Leona"],
  [122, "Darius"],
  [16, "Soraka"],
  [266, "Aatrox"],
  [8, "Vladimir"],
  [238, "Zed"],
  [54, "Malphite"],
  [51, "Caitlyn"],
  [25, "Morgana"],
  [86, "Garen"],
  [11, "MasterYi"],
  [21, "MissFortune"],
  [1, "Annie"],
];
const byKey = new Map(champs.map(([key, id]) => [key, { id, key, name: id } as Champion]));

// Made-up players. Stats use the client's UPPER_SNAKE names.
function player(n: number, championId: number, teamId: number, stats: Record<string, number> = {}) {
  return {
    championId,
    riotIdGameName: `Player ${n}`,
    riotIdTagLine: "TEST",
    puuid: `puuid-${n}`,
    summonerId: 1000 + n,
    teamId,
    stats: {
      CHAMPIONS_KILLED: n,
      NUM_DEATHS: 2,
      ASSISTS: 10 - n,
      TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: 10_000 + n * 1000,
      TOTAL_DAMAGE_TAKEN: 20_000 - n * 500,
      TOTAL_HEAL: 3000,
      GOLD_EARNED: 9000 + n * 100,
      MINIONS_KILLED: 40,
      NEUTRAL_MINIONS_KILLED: n,
      VISION_SCORE: 10,
      TIME_CCING_OTHERS: 12,
      LARGEST_MULTI_KILL: n > 5 ? 2 : 1,
      LEVEL: 18,
      ...stats,
    },
  };
}

function aramBlock(o: Record<string, unknown> = {}) {
  const blue = [player(1, 103, 100), player(2, 222, 100), player(3, 99, 100), player(4, 89, 100), player(5, 122, 100)];
  const red = [player(6, 16, 200), player(7, 266, 200), player(8, 8, 200), player(9, 238, 200), player(10, 54, 200)];
  return {
    gameId: 777,
    gameLength: 1124,
    gameMode: "KIWI",
    localPlayer: { ...player(3, 99, 100), championId: 99 },
    // The client lists the enemy team first here: yours still comes first.
    teams: [
      { teamId: 200, isPlayerTeam: false, players: red },
      { teamId: 100, isPlayerTeam: true, players: blue },
    ],
    ...o,
  };
}

const rec = (o: Partial<MatchRecord> = {}): MatchRecord => ({
  id: "r1",
  date: new Date().toISOString(),
  champion: "Lux",
  result: "Win",
  kills: 3,
  deaths: 2,
  assists: 7,
  durationSec: 1120,
  items: [],
  augments: [],
  enemies: [],
  gameMode: "KIWI",
  ...o,
});

describe("end-of-game stats block", () => {
  it("parses all 10 players, your team first and you first in it", () => {
    const g = parseEogBlock(aramBlock(), byKey)!;
    expect(g.gameId).toBe(777);
    expect(g.durationSec).toBe(1124);
    expect(g.myChampion).toBe("Lux");
    expect(g.remake).toBe(false);
    expect(g.players).toHaveLength(10);
    expect(g.players.map((p) => p.ch)).toEqual(["Lux", "Ahri", "Jinx", "Leona", "Darius", "Soraka", "Aatrox", "Vladimir", "Zed", "Malphite"]);
    expect(g.players[0]).toEqual({ ch: "Lux", n: "Player 3", t: 100, me: 1, k: 3, d: 2, a: 7, dmg: 13_000, taken: 18_500, heal: 3000, gold: 9300, cs: 43, vision: 10, cc: 12, multi: 1, level: 18 });
    expect(g.players.filter((p) => p.me)).toHaveLength(1);
    // Your own stats under their match-history names, for the record's Stats tab.
    expect(g.myStats).toMatchObject({ totalDamageDealtToChampions: 13_000, goldEarned: 9300, totalMinionsKilled: 40, neutralMinionsKilled: 3, champLevel: 18 });
  });

  it("copes with missing fields", () => {
    expect(parseEogBlock(null, byKey)).toBeUndefined();
    expect(parseEogBlock({ teams: [] }, byKey)).toBeUndefined();
    expect(parseEogBlock({ teams: "nope" }, byKey)).toBeUndefined();
    const g = parseEogBlock(
      {
        teams: [
          { teamId: 100, players: [{ championId: 103, summonerName: "Player One", stats: { CHAMPIONS_KILLED: 4 } }, { championId: 9999, championName: "NewChamp" }, null, "x"] },
          { players: [{ stats: { NUM_DEATHS: "lots", ASSISTS: -1 } }] },
        ],
      },
      byKey,
    )!;
    expect(g.durationSec).toBe(0);
    expect(g.gameMode).toBe("");
    expect(g.myChampion).toBeUndefined();
    expect(g.myStats).toBeUndefined();
    // Without you, teams go by their id.
    expect(g.players).toEqual([{ ch: "", t: 0 }, { ch: "Ahri", n: "Player One", t: 100, k: 4 }, { ch: "NewChamp", t: 100 }]);
    // Nothing to match a record with when you aren't in the block.
    expect(eogRecordIndex([rec({ champion: "Ahri" })], g)).toBe(-1);
  });

  it("finds you by the flag or your champion when the identity isn't there", () => {
    const flagged = aramBlock({ localPlayer: undefined });
    (flagged.teams[1].players[1] as Record<string, unknown>).isLocalPlayer = true;
    expect(parseEogBlock(flagged, byKey)!.myChampion).toBe("Jinx");
    const byChamp = aramBlock({ localPlayer: { championId: 89 } });
    expect(parseEogBlock(byChamp, byKey)!.myChampion).toBe("Leona");
    // Listed only as localPlayer: added to the list.
    const alone = parseEogBlock({ gameLength: 900, localPlayer: player(1, 103, 100), teams: [] }, byKey)!;
    expect(alone.players).toHaveLength(1);
    expect(alone.players[0].me).toBe(1);
  });

  it("Arena: every duo (16 players), by placement, with yours first", () => {
    const ids = champs.map(([k]) => k);
    const players = ids.map((key, i) => {
      const duo = Math.floor(i / 2) + 1;
      // Duo 3 is yours; placement is the reverse of the duo number.
      return player(i + 1, key, 0, { PLAYER_SUBTEAM: duo, PLAYER_SUBTEAM_PLACEMENT: 9 - duo });
    });
    const g = parseEogBlock({ gameMode: "CHERRY", gameLength: 1000, localPlayer: player(6, ids[5], 0), teams: [{ teamId: 0, players }] }, byKey)!;
    expect(g.players).toHaveLength(16);
    const me = g.players[0];
    expect(me).toMatchObject({ ch: champs[5][1], me: 1, t: 3, pl: 6 });
    expect(g.players[1]).toMatchObject({ t: 3, pl: 6 });
    // Then the other duos from 1st to 8th.
    expect(g.players.slice(2).map((p) => p.pl)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 7, 7, 8, 8]);
    const teams = teamsOf(g.players);
    expect(teams).toHaveLength(8);
    expect(teams[0]).toMatchObject({ team: 3, mine: true, place: 6 });
    const rows = eogRows(g.players);
    expect(rows[0].key).toBe("place");
    expect([...rows[0].best]).toEqual([2, 3]);
  });

  it("Arena with 8 players (four duos)", () => {
    const players = champs.slice(0, 8).map(([key], i) => player(i + 1, key, 100 + (i % 2) * 100, { PLAYER_SUBTEAM: (i >> 1) + 1, PLAYER_SUBTEAM_PLACEMENT: (i >> 1) + 1 }));
    const g = parseEogBlock({ gameMode: "CHERRY", localPlayer: player(1, champs[0][0], 100), teams: [{ teamId: 100, players: players.filter((_, i) => i % 2 === 0) }, { teamId: 200, players: players.filter((_, i) => i % 2 === 1) }] }, byKey)!;
    expect(teamsOf(g.players).map((t) => [t.team, t.players.length, t.place])).toEqual([
      [1, 2, 1],
      [2, 2, 2],
      [3, 2, 3],
      [4, 2, 4],
    ]);
  });

  it("flags remakes, which are never matched to a game", () => {
    const g = parseEogBlock(aramBlock({ gameLength: 190, gameEndedInEarlySurrender: true }), byKey)!;
    expect(g.remake).toBe(true);
    expect(eogRecordIndex([rec({ durationSec: 190 })], g)).toBe(-1);
    const perPlayer = aramBlock({ gameLength: 190 });
    (perPlayer.teams[0].players[0].stats as Record<string, number>).GAME_ENDED_IN_EARLY_SURRENDER = 1;
    expect(parseEogBlock(perPlayer, byKey)!.remake).toBe(true);
  });
});

describe("matching the stats to a recorded game", () => {
  const g = parseEogBlock(aramBlock(), byKey)!;
  it("picks the recent game on your champion of about the same length", () => {
    const now = Date.now();
    const history = [
      rec({ id: "old", date: new Date(now - 3 * 3600_000).toISOString() }),
      rec({ id: "other", champion: "Ahri" }),
      rec({ id: "long", durationSec: 1500 }),
      rec({ id: "this" }),
    ];
    expect(eogRecordIndex(history, g, now)).toBe(3);
    // Already has its players: not again.
    expect(eogRecordIndex([rec({ players: g.players })], g, now)).toBe(-1);
    expect(eogRecordIndex([rec({ date: new Date(now - 3 * 3600_000).toISOString() })], g, now)).toBe(-1);
  });

  it("adds the players, and your stats only when the record had none", () => {
    const out = withEog(rec(), g);
    expect(out.players).toBe(g.players);
    expect(out.stats?.goldEarned).toBe(9300);
    expect(withEog(rec({ stats: { goldEarned: 1 } }), g).stats).toEqual({ goldEarned: 1 });
  });
});

describe("the Stats table", () => {
  const ps: MatchPlayer[] = [
    { ch: "Ahri", t: 100, me: 1, k: 5, d: 1, a: 9, dmg: 20_000, gold: 10_000, cs: 50, shield: 0, cc: 10 },
    { ch: "Jinx", t: 100, k: 9, d: 4, a: 3, dmg: 25_000, gold: 10_000, cs: 80, shield: 0, cc: 10 },
    { ch: "Zed", t: 200, k: 2, d: 6, a: 1, gold: 10_000, cs: 40, shield: 0 },
  ];
  it("bolds the best of each row (fewest deaths), skips empty and all-zero rows and ties", () => {
    const rows = eogRows(ps);
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(rows.map((r) => r.key)).toEqual(["kda", "k", "d", "a", "dmg", "gold", "cs", "cc"]);
    expect([...by.kda.best]).toEqual([0]);
    expect([...by.k.best]).toEqual([1]);
    expect([...by.d.best]).toEqual([0]);
    expect(by.dmg.values).toEqual([20_000, 25_000, undefined]);
    // Everyone tied: nothing bold.
    expect(by.gold.best.size).toBe(0);
    expect(by.cc.best.size).toBe(0);
  });

  it("orders your team first even when the list doesn't", () => {
    expect(orderPlayers([ps[2], ps[1], ps[0]]).map((p) => p.ch)).toEqual(["Ahri", "Jinx", "Zed"]);
  });
});

describe("stored players", () => {
  it("old records load unchanged; malformed players are dropped", () => {
    const old = rec();
    expect(withValidTimeline(old)).toBe(old);
    const bad = { ...rec(), players: [{ ch: 5 }, "x"] } as unknown as MatchRecord;
    expect("players" in withValidTimeline(bad)).toBe(false);
    const mixed = { ...rec(), players: [{ ch: "Ahri", t: 100, me: 1, k: 2.4, d: -1, n: "Player One" }, { t: 1 }] } as unknown as MatchRecord;
    expect(withValidTimeline(mixed).players).toEqual([{ ch: "Ahri", t: 100, me: 1, k: 2, n: "Player One" }]);
    expect(normalizePlayers(undefined)).toBeUndefined();
  });

  it("survive a backup export / import", () => {
    const players: MatchPlayer[] = [{ ch: "Ahri", n: "Player One", t: 100, me: 1, k: 1, d: 2, a: 3, dmg: 100 }];
    const { records } = parseHistoryImport([{ ...rec(), players }]);
    expect(records[0].players).toEqual(players);
  });
});
