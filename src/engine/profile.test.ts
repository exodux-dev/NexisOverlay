import { describe, expect, it } from "vitest";
import { parseHistoryImport } from "./history";
import { byPatch, championPool, comparePatch, formSeries, groupByDay, localDay, matchAwards, patchOf, pickStats, profileTotals, statGroups } from "./profile";
import type { GameTimeline } from "./timeline";
import type { MatchRecord } from "./types";

let n = 0;
const rec = (o: Partial<MatchRecord> = {}): MatchRecord => ({
  id: `m${++n}`,
  date: `2026-11-${String(10 + (n % 15)).padStart(2, "0")}T20:00:00.000Z`,
  champion: "Ahri",
  result: "Win",
  kills: 5,
  deaths: 3,
  assists: 10,
  durationSec: 1200,
  items: [],
  augments: [],
  enemies: [],
  gameMode: "KIWI",
  ...o,
});

const timeline = (gaps: Array<[team: number, enemy: number]>, cs = 0): GameTimeline => ({
  samples: gaps.map(([team, enemy], i) => ({ t: (i + 1) * 120, level: 5, cs: Math.round(((i + 1) * 120 * cs) / 60), kills: 0, deaths: 0, assists: 0, itemGold: team, teamItemGold: team, enemyItemGold: enemy })),
  items: [],
  levels: [],
});

const ids = (m: MatchRecord, h: MatchRecord[] = []) => matchAwards(m, h).map((a) => a.id);

describe("profile basics", () => {
  it("reads patches from versions and orders them", () => {
    expect(patchOf("16.23.1")).toBe("16.23");
    expect(patchOf("16.3.734.5521")).toBe("16.3");
    expect(patchOf("beta")).toBeUndefined();
    expect(patchOf(undefined)).toBeUndefined();
    expect(["16.23", "9.9", "16.3"].sort(comparePatch)).toEqual(["9.9", "16.3", "16.23"]);
  });

  it("totals games, record, KDA, most played mode and CS/min", () => {
    const games = [
      rec({ result: "Win", kills: 4, deaths: 2, assists: 6, gameMode: "ARAM" }),
      rec({ result: "Lose", kills: 2, deaths: 4, assists: 2, gameMode: "KIWI" }),
      rec({ result: "Win", kills: 6, deaths: 0, assists: 4, gameMode: "KIWI", cs: 180, durationSec: 1200 }),
    ];
    const t = profileTotals(games);
    expect(t).toMatchObject({ games: 3, wins: 2, losses: 1, kills: 12, deaths: 6, assists: 12, mostPlayed: { mode: "mayhem", games: 2 } });
    expect(t.winRate).toBeCloseTo(2 / 3);
    expect(t.kda).toBe(4);
    expect(t.csPerMin).toEqual({ perMin: 9, games: 1 });
    expect(profileTotals([])).toMatchObject({ games: 0, winRate: 0 });
  });

  it("groups games by local day, newest first, with the day's record", () => {
    const now = new Date(2026, 10, 20, 22, 0);
    const at = (d: number, h: number) => new Date(2026, 10, d, h, 0).toISOString();
    const games = [
      rec({ date: at(20, 18), result: "Win", kills: 6, deaths: 1, assists: 3 }),
      rec({ date: at(19, 23), result: "Lose" }),
      rec({ date: at(20, 21), result: "Lose", kills: 2, deaths: 3, assists: 1 }),
      rec({ date: at(15, 12) }),
    ];
    const days = groupByDay(games, now);
    expect(days.map((d) => [d.day, d.daysAgo, d.games.length])).toEqual([
      ["2026-11-20", 0, 2],
      ["2026-11-19", 1, 1],
      ["2026-11-15", 5, 1],
    ]);
    expect(days[0].games[0].date).toBe(at(20, 21));
    expect([days[0].wins, days[0].losses, days[0].kda]).toEqual([1, 1, 3]);
    expect(localDay(at(19, 23))).toBe("2026-11-19");
  });

  it("builds the champion pool per mode, sorted by games", () => {
    const pool = championPool([
      rec({ champion: "Lux", gameMode: "ARAM" }),
      rec({ champion: "Ahri" }),
      rec({ champion: "Lux" }),
      rec({ champion: "Lux", result: "Lose" }),
      rec({ champion: "Jinx", gameMode: "CHERRY" }),
      rec({ champion: "Zed", gameMode: "", augments: [] }),
    ]);
    expect(pool.map((g) => g.mode)).toEqual(["mayhem", "aram", "arena", undefined]);
    expect(pool[0].champions.map((c) => [c.champion, c.games, c.wins])).toEqual([
      ["Lux", 2, 1],
      ["Ahri", 1, 1],
    ]);
    expect(pool[0].games).toBe(3);
  });
});

describe("form", () => {
  const games = Array.from({ length: 30 }, (_, i) =>
    rec({ id: `f${i}`, date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString(), result: i % 3 === 0 ? "Lose" : "Win", deaths: i % 2, kills: 4, assists: 4, patch: i < 18 ? "16.22" : "16.23" }),
  );

  it("rolls the win rate over the last games and marks patch changes", () => {
    const s = formSeries(games, "wr", 20);
    expect(s.points).toHaveLength(20);
    expect(s.window).toBe(10);
    expect(s.points[0].id).toBe("f10");
    // Games 1..10 (f1-f10): losses at 3, 6, 9 → 7 of 10.
    expect(s.points[0].value).toBeCloseTo(0.7);
    expect(s.patchMarks).toEqual([{ index: 8, patch: "16.23" }]);
  });

  it("gives one KDA per game and fewer points when there are fewer games", () => {
    const s = formSeries(games.slice(0, 4), "kda", 50);
    expect(s.points.map((p) => p.value)).toEqual([8, 8, 8, 8]);
    expect(s.window).toBe(5);
    expect(s.patchMarks).toEqual([]);
  });

  it("summarizes each patch, newest first", () => {
    const rows = byPatch([...games, rec({ patch: undefined })]);
    expect(rows.map((r) => [r.patch, r.games])).toEqual([
      ["16.23", 12],
      ["16.22", 18],
    ]);
    expect(rows[1].wins).toBe(12);
  });
});

describe("awards", () => {
  it("perfect game needs no deaths, 3 takedowns and 5 minutes", () => {
    expect(ids(rec({ deaths: 0, kills: 1, assists: 2 }))).toContain("perfect");
    expect(ids(rec({ deaths: 0, kills: 1, assists: 1 }))).not.toContain("perfect");
    expect(ids(rec({ deaths: 0, kills: 5, assists: 2, durationSec: 280 }))).not.toContain("perfect");
    expect(ids(rec({ deaths: 1, kills: 9 }))).not.toContain("perfect");
  });

  it("carry and team player come from the team's kills (and only when it's known)", () => {
    const both = matchAwards(rec({ kills: 14, assists: 16, teamKills: 40 }));
    expect(both.map((a) => a.id)).toEqual(["carry", "teamPlayer"]);
    expect(both[0].value).toBeCloseTo(0.35);
    expect(both[1].value).toBeCloseTo(0.75);
    expect(ids(rec({ kills: 14, assists: 10, teamKills: 40 }))).toEqual(["carry"]);
    expect(ids(rec({ kills: 5, assists: 22, teamKills: 38 }))).toEqual(["teamPlayer"]);
    expect(ids(rec({ kills: 5, assists: 20, teamKills: 38 }))).toEqual([]);
    expect(ids(rec({ kills: 30, assists: 30 }))).toEqual([]);
    // Not in Arena.
    expect(ids(rec({ kills: 14, assists: 10, teamKills: 20, gameMode: "CHERRY" }))).toEqual([]);
  });

  it("comeback: a win after trailing 800+ gold and 12%+", () => {
    const behind = timeline([
      [3000, 3000],
      [5000, 5900],
      [9000, 8000],
    ]);
    expect(ids(rec({ timeline: behind }))).toContain("comeback");
    expect(matchAwards(rec({ timeline: behind })).find((a) => a.id === "comeback")?.value).toBe(900);
    expect(ids(rec({ timeline: behind, result: "Lose" }))).not.toContain("comeback");
    // 900 behind but only 6%: not a comeback.
    expect(ids(rec({ timeline: timeline([[14000, 14900]]) }))).not.toContain("comeback");
    expect(ids(rec({ timeline: behind, gameMode: "CHERRY" }))).not.toContain("comeback");
    expect(ids(rec())).not.toContain("comeback");
  });

  it("farmer: 8+ CS/min on Summoner's Rift only", () => {
    expect(ids(rec({ gameMode: "CLASSIC", cs: 270, durationSec: 1800 }))).toContain("farmer");
    expect(ids(rec({ gameMode: "CLASSIC", timeline: timeline([[1, 1], [1, 1]], 8.5) }))).toContain("farmer");
    expect(ids(rec({ gameMode: "CLASSIC", cs: 200, durationSec: 1800 }))).not.toContain("farmer");
    expect(ids(rec({ gameMode: "ARAM", cs: 270, durationSec: 1800 }))).not.toContain("farmer");
  });

  it("multi-kills from the client's stats: only the biggest", () => {
    expect(ids(rec({ stats: { largestMultiKill: 3 } }))).toEqual(["triple"]);
    expect(ids(rec({ stats: { largestMultiKill: 4 } }))).toEqual(["quadra"]);
    expect(ids(rec({ stats: { largestMultiKill: 5 } }))).toEqual(["penta"]);
    expect(ids(rec({ stats: { largestMultiKill: 2 } }))).toEqual([]);
  });

  it("personal best: most kills on the champion in that mode after 4 earlier games", () => {
    const at = (d: number) => `2026-10-0${d}T20:00:00.000Z`;
    const earlier = [1, 2, 3, 4].map((d) => rec({ date: at(d), kills: 6 + d }));
    const best = rec({ date: at(6), kills: 11 });
    expect(ids(best, [...earlier, best])).toEqual(["best"]);
    expect(ids(rec({ date: at(6), kills: 10 }), earlier)).toEqual([]);
    expect(ids(best, earlier.slice(1))).toEqual([]);
    // Another mode's games don't count.
    expect(ids(best, earlier.map((m) => ({ ...m, gameMode: "ARAM" })))).toEqual([]);
    // Later games don't count as earlier.
    expect(ids(rec({ date: at(5), kills: 20 }), [...earlier, rec({ date: at(9), kills: 30 })])).toEqual(["best"]);
  });
});

describe("end-of-game stats", () => {
  it("keeps only known numeric stats (booleans as 1/0)", () => {
    expect(pickStats({ goldEarned: 12000, visionScore: 9, firstBloodKill: false, win: true, bogus: 3, wardsPlaced: -1 })).toEqual({ goldEarned: 12000, visionScore: 9, firstBloodKill: 0 });
    expect(pickStats({ win: true })).toBeUndefined();
    expect(pickStats(undefined)).toBeUndefined();
  });

  it("groups only what was recorded", () => {
    const live = statGroups(rec({ kills: 7, deaths: 2, assists: 9, teamKills: 32 }));
    expect(live.map((g) => g.id)).toEqual(["combat", "game"]);
    expect(live[0].rows.map((r) => r.key)).toEqual(["kills", "deaths", "assists", "kp", "teamKills"]);
    expect(live[0].rows[3].value).toBeCloseTo(0.5);
    const imported = statGroups(rec({ cs: 200, durationSec: 1200, stats: { totalDamageDealtToChampions: 30000, goldEarned: 12000, totalMinionsKilled: 180, visionScore: 20, champLevel: 18 } }));
    expect(imported.map((g) => g.id)).toEqual(["combat", "damage", "income", "vision", "game"]);
    expect(imported.find((g) => g.id === "income")!.rows.map((r) => [r.key, r.value])).toEqual([
      ["goldEarned", 12000],
      ["totalMinionsKilled", 180],
      ["csMin", 10],
      ["gpm", 600],
    ]);
  });

  it("backups keep patch, team kills and stats", () => {
    const { records } = parseHistoryImport([{ ...rec(), patch: "16.23.1", teamKills: 40, stats: { goldEarned: 9000, junk: 4, visionScore: "x" } }]);
    expect(records[0]).toMatchObject({ patch: "16.23", teamKills: 40, stats: { goldEarned: 9000 } });
    const { records: plain } = parseHistoryImport([{ ...rec(), teamKills: 0 }]);
    expect(plain[0]).not.toHaveProperty("teamKills");
    expect(plain[0]).not.toHaveProperty("stats");
  });
});
