// Every player's end-of-game stats: the League client's stats block (the `eog-stats` event) is
// added to the game just recorded, shown in the post-game summary's Stats tab and on the match page
// in Profile; the demo's post-game sample has them too; Arena lists every duo by placement.
// All player names here are made up.

import type { Page } from "@playwright/test";
import { act, emit, expect, liveGame, storeValue, test } from "./support";

const dialogOf = (page: Page) => page.getByRole("dialog").filter({ has: page.locator("#pg-title") });

const NAMES = ["Player One", "Player Two", "Player Three", "Player Four", "Player Five", "Player Six", "Player Seven", "Player Eight", "Player Nine", "Player Ten"];

/** The client's end-of-game stats block for the live-game fixture (you: Ahri, 12:22 long). */
function eogBlock() {
  const ids = [103, 222, 89, 99, 122, 16, 266, 8, 238, 54];
  const players = ids.map((championId, i) => ({
    championId,
    riotIdGameName: NAMES[i],
    riotIdTagLine: "TEST",
    puuid: `puuid-${i}`,
    teamId: i < 5 ? 100 : 200,
    stats: {
      CHAMPIONS_KILLED: [4, 6, 1, 3, 5, 0, 5, 4, 6, 1][i],
      NUM_DEATHS: [2, 3, 4, 3, 4, 3, 4, 3, 5, 4][i],
      ASSISTS: [9, 5, 14, 11, 6, 12, 4, 5, 2, 8][i],
      TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: [21_400, 24_800, 7_300, 15_900, 17_200, 5_100, 18_300, 19_600, 16_700, 9_900][i],
      TOTAL_DAMAGE_TAKEN: 12_000 + i * 1500,
      TOTAL_HEAL: 2000 + i * 300,
      GOLD_EARNED: 8000 + i * 150,
      MINIONS_KILLED: 40 + i,
      NEUTRAL_MINIONS_KILLED: 0,
      TIME_CCING_OTHERS: 10 + i,
      LARGEST_MULTI_KILL: i === 1 ? 3 : 1,
      LEVEL: 14,
    },
  }));
  return {
    gameId: 4242,
    gameLength: 745,
    gameMode: "KIWI",
    localPlayer: players[0],
    teams: [
      { teamId: 100, isPlayerTeam: true, players: players.slice(0, 5) },
      { teamId: 200, isPlayerTeam: false, players: players.slice(5) },
    ],
  };
}

test("a recorded game gets everyone's end-of-game stats: post-game Stats tab and the match page", async ({ start }) => {
  const page = await start();
  await emit(page, "live-game", { ...liveGame(), events: { Events: [{ EventName: "GameEnd", Result: "Win" }] } });
  await expect.poll(() => storeValue<number>(page, "(s) => s.history.length")).toBe(1);
  const dialog = dialogOf(page);
  await expect(dialog.getByRole("tab", { name: "Summary" })).toHaveAttribute("aria-selected", "true");
  await dialog.getByRole("tab", { name: "Stats" }).click();
  // The client's stats come a little after the game: the tab says so until then.
  await expect(dialog.locator(".eog-empty")).toContainText("Waiting for the League client's end-of-game stats");

  await emit(page, "eog-stats", eogBlock());
  // Your own stats come first, big, against your team, the enemies and everyone.
  const dmg = dialog.locator('.eogf-card[data-focus="dmg"]');
  await expect(dmg.locator(".eogf-value")).toHaveText("21,400");
  // 2nd of 10 in damage (Jinx did more); teammates average 16,300, enemies 13,920.
  await expect(dmg.locator(".eogf-rank")).toHaveText("2nd of 10");
  await expect(dmg.locator(".eogf-vs")).toContainText("+31% vs your team");
  await expect(dmg.locator(".eogf-vs")).toContainText("+54% vs enemies");
  await expect(dmg).toHaveClass(/eogf-good/);
  await expect(dialog.locator('.eogf-card[data-focus="kda"] .eogf-value')).toContainText("6.5");
  await expect(dialog.locator('.eogf-card[data-focus="kda"] .eogf-sub')).toHaveText("4 / 2 / 9");
  // Everyone's table stays out of the way until asked for (and that's remembered).
  const cols = dialog.locator(".eog-player");
  await expect(cols).toHaveCount(0);
  const toggle = dialog.getByRole("button", { name: "Show all players" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(cols).toHaveCount(10);
  await expect(dialog.getByRole("button", { name: "Hide all players" })).toHaveAttribute("aria-expanded", "true");
  const rec = await storeValue<{ players: Array<{ me?: number; n?: string }>; stats?: Record<string, number> }>(page, "(s) => s.history[0]");
  expect(rec.players).toHaveLength(10);
  expect(rec.players[0]).toMatchObject({ me: 1, n: "Player One" });
  // Your own stats fill the match page's personal Stats too.
  expect(rec.stats?.totalDamageDealtToChampions).toBe(21_400);

  // You first (highlighted), your team, then the enemy team; the best of a row in bold.
  await expect(cols.first()).toHaveClass(/eog-me/);
  await expect(cols.first()).toHaveText("You");
  await expect(cols.nth(1)).toHaveText("Player Two");
  await expect(dialog.locator(".eog-team")).toHaveText(["Your team", "Enemy team"]);
  await expect(dialog.locator('[data-stat="dmg"] .eog-best')).toHaveText("24,800");
  await expect(dialog.locator('[data-stat="multi"] .eog-best')).toHaveText("3×");
  await expect(dialog.locator('[data-stat="d"] .eog-best')).toHaveText(["2"]);
  // No shielding or vision in the block: no such rows. No placement outside Arena.
  await expect(dialog.locator('[data-stat="shield"], [data-stat="vision"], [data-stat="place"]')).toHaveCount(0);

  // Streamer mode: players show as their champion.
  await act(page, "updateSettings", { streamerMode: true });
  await expect(cols.nth(1)).toHaveText("Jinx");
  await act(page, "updateSettings", { streamerMode: false });

  await dialog.getByRole("button", { name: "View in Profile" }).click();
  await expect(dialog).toBeHidden();
  const match = page.locator(".pf-match");
  await match.getByRole("tab", { name: "Stats" }).click();
  const table = match.locator(".pf-stat-players");
  // The match page leads with your stats too; the table is still shown (choice remembered).
  await expect(table.locator('.eogf-card[data-focus="dmg"] .eogf-rank')).toHaveText("2nd of 10");
  await expect(table.locator(".eog-player")).toHaveCount(10);
  await expect(table.locator('[data-stat="cs"] td').first()).toHaveText("40");
  await expect(match.getByText("Damage to champions").last()).toBeVisible();
  // A repeat of the same event (the client re-sends it) changes nothing.
  await emit(page, "eog-stats", eogBlock());
  expect(await storeValue<number>(page, "(s) => s.history.length")).toBe(1);
});

test("a remake's stats block, or one for another game, isn't added", async ({ start }) => {
  const page = await start();
  await emit(page, "live-game", { ...liveGame(), events: { Events: [{ EventName: "GameEnd", Result: "Win" }] } });
  await expect.poll(() => storeValue<number>(page, "(s) => s.history.length")).toBe(1);
  await emit(page, "eog-stats", { ...eogBlock(), gameEndedInEarlySurrender: true });
  await emit(page, "eog-stats", { ...eogBlock(), gameLength: 1900 });
  await page.waitForTimeout(200);
  expect(await storeValue<boolean>(page, "(s) => !!s.history[0].players")).toBe(false);
});

test("demo post-game: Stats tab at 820px wide scrolls inside its frame, stat names stay put", async ({ start }) => {
  const page = await start();
  await page.setViewportSize({ width: 820, height: 700 });
  await act(page, "setDemoStage", "postgame");
  const dialog = dialogOf(page);
  await dialog.getByRole("tab", { name: "Stats" }).click();
  await expect(dialog.locator(".eogf-card").first()).toBeVisible();
  // Your stats fit the dialog: no card spills sideways.
  const body0 = dialog.locator(".pg-body-stats");
  expect(await body0.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await dialog.getByRole("button", { name: "Show all players" }).click();
  await expect(dialog.locator(".eog-player")).toHaveCount(10);
  await expect(dialog.locator(".eog-team-mine")).toHaveText("Your team");
  await expect(dialog.locator('[data-stat="shield"]')).toHaveCount(1);
  // Nothing spills out of the dialog sideways; the table scrolls inside its own frame.
  const body = dialog.locator(".pg-body-stats");
  expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const wrap = dialog.locator(".eog-wrap");
  const label = dialog.locator('[data-stat="kda"] th');
  const before = (await label.boundingBox())!;
  await wrap.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  const after = (await label.boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(820);
});

/** An Arena game: 8 duos, yours placed 3rd. */
function arenaRecord() {
  const champs = ["Ahri", "Jinx", "Lux", "Leona", "Darius", "Soraka", "Aatrox", "Vladimir", "Zed", "Malphite", "Caitlyn", "Morgana", "Garen", "MasterYi", "MissFortune", "Annie"];
  const place = [3, 3, 1, 1, 2, 2, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8];
  return {
    id: "arena-1",
    date: new Date(Date.now() - 2 * 3600_000).toISOString(),
    champion: "Ahri",
    result: "Win",
    kills: 8,
    deaths: 4,
    assists: 5,
    durationSec: 1210,
    items: [],
    augments: [],
    enemies: [],
    gameMode: "CHERRY",
    players: champs.map((ch, i) => ({ ch, n: `Player ${i + 1}`, t: Math.floor(i / 2) + 1, pl: place[i], ...(i === 0 ? { me: 1 } : {}), k: 8 - (i % 8), d: 4, a: 5, dmg: 20_000 + i * 700, gold: 9000, level: 16 + (i % 2) })),
  };
}

test("Arena: every duo by placement, yours first; in Spanish", async ({ start }) => {
  const page = await start({ settings: { language: "es" } });
  await page.evaluate((r) => (window as unknown as { __nexis: { devHooks: { set: (p: unknown) => void } } }).__nexis.devHooks.set({ postGame: r }), arenaRecord());
  const dialog = dialogOf(page);
  await dialog.getByRole("tab", { name: "Estadísticas" }).click();
  // Your duo's placement up top; your damage against your duo partner and the other duos.
  await expect(dialog.locator(".eogf-place-val")).toHaveText("3.º de 8");
  const dmg = dialog.locator('.eogf-card[data-focus="dmg"]');
  await expect(dmg.locator(".eogf-rank")).toHaveText("16.º de 16");
  await expect(dmg.locator(".eogf-vs")).toContainText("vs tu dúo");
  await expect(dmg).toHaveClass(/eogf-bad/);
  await dialog.getByRole("button", { name: "Mostrar todos los jugadores" }).click();
  await expect(dialog.locator(".eog-player")).toHaveCount(16);
  await expect(dialog.locator(".eog-team")).toHaveText(["Tu dúo · #3", "#1", "#2", "#4", "#5", "#6", "#7", "#8"]);
  await expect(dialog.locator('[data-stat="place"] th')).toHaveText("Posición");
  await expect(dialog.locator('[data-stat="place"] .eog-best')).toHaveText(["#1", "#1"]);
  // Everyone has the same gold: the row shows, nothing in bold.
  await expect(dialog.locator('[data-stat="gold"] .eog-best')).toHaveCount(0);
  await expect(dialog.getByText("Lo mejor de cada fila, en negrita.", { exact: false })).toBeVisible();
});

test("a game without the client's stats says so on the match page", async ({ start }) => {
  const page = await start();
  const old = { ...arenaRecord(), id: "old-1", gameMode: "KIWI", players: undefined, date: new Date(Date.now() - 86_400_000).toISOString() };
  await act(page, "importHistory", [old]);
  await page.evaluate((r) => (window as unknown as { __nexis: { devHooks: { set: (p: unknown) => void } } }).__nexis.devHooks.set({ postGame: r }), old);
  const dialog = dialogOf(page);
  await dialog.getByRole("tab", { name: "Stats" }).click();
  await expect(dialog.locator(".eog-empty")).toContainText("weren't saved for this game");
  await dialog.getByRole("button", { name: "View in Profile" }).click();
  await page.locator(".pf-match").getByRole("tab", { name: "Stats" }).click();
  await expect(page.locator(".pf-stat-players .eog-empty")).toContainText("weren't saved for this game");
});
