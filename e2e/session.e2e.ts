// Crash recovery: the running game's picks are saved as you play; Nexis starting again in the
// SAME game brings them back (with a toast), any other game leaves them behind. The game ending
// clears the save.

import type { Page } from "@playwright/test";
import { act, emit, expect, liveGame, storeValue, test } from "./support";

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("nexis:session.json") ?? "null") as { myAugments?: string[] } | null);

/** Play the fixture game, pick two augments and wait for the session to be on disk. */
async function playAndPick(page: Page) {
  await emit(page, "live-game", liveGame());
  await expect.poll(() => storeValue<boolean>(page, "(s) => !!s.live")).toBe(true);
  await act(page, "takeAugment", "Typhoon");
  await act(page, "takeAugment", "Ethereal Weapon");
  await expect.poll(async () => (await saved(page))?.myAugments, { timeout: 8000 }).toEqual(["Typhoon", "Ethereal Weapon"]);
  // No Riot IDs in the file: the players are a hash.
  expect(await page.evaluate(() => localStorage.getItem("nexis:session.json"))).not.toContain("#NA1");
}

test("restarting in the same game brings this game's augments back", async ({ start }) => {
  const page = await start();
  await playAndPick(page);
  // Nexis restarts (crash) while the game goes on: a few seconds later in the same game.
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
  const g = liveGame();
  await emit(page, "live-game", { ...g, gameData: { ...g.gameData, gameTime: g.gameData.gameTime + 5 } });
  await expect.poll(() => storeValue<string[]>(page, "(s) => s.myAugments")).toEqual(["Typhoon", "Ethereal Weapon"]);
  await expect(page.locator(".toast", { hasText: "Restored this game's augments and picks" })).toBeVisible();
});

test("restarting into a different game leaves the old picks behind", async ({ start }) => {
  const page = await start();
  await playAndPick(page);
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  // Same players, but a game that started 10 minutes later (a new game in the same lobby).
  const g = liveGame();
  await emit(page, "live-game", { ...g, gameData: { ...g.gameData, gameTime: g.gameData.gameTime - 600 } });
  await expect.poll(() => storeValue<boolean>(page, "(s) => !!s.live")).toBe(true);
  await page.waitForTimeout(400);
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
  await expect(page.locator(".toast", { hasText: "Restored this game's augments" })).toHaveCount(0);
  // The other game's picks are gone from disk too.
  expect((await saved(page))?.myAugments ?? []).toEqual([]);
});

test("restarting with other players in the game restores nothing", async ({ start }) => {
  const page = await start();
  await playAndPick(page);
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  const g = liveGame() as unknown as { allPlayers: Array<{ riotId: string }> };
  const other = { ...g, allPlayers: g.allPlayers.map((p, i) => (i === 3 ? { ...p, riotId: "Player Four#TEST" } : p)) };
  await emit(page, "live-game", other);
  await expect.poll(() => storeValue<boolean>(page, "(s) => !!s.live")).toBe(true);
  await page.waitForTimeout(400);
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
});

test("the game ending clears the save", async ({ start }) => {
  const page = await start();
  await playAndPick(page);
  await emit(page, "live-game", { ...liveGame(), events: { Events: [{ EventName: "GameEnd", Result: "Win" }] } });
  await expect.poll(() => storeValue<number>(page, "(s) => s.history.length")).toBe(1);
  expect(await storeValue<string[]>(page, "(s) => s.history[0].augments")).toEqual(["Typhoon", "Ethereal Weapon"]);
  await expect.poll(() => saved(page)).toBeNull();
});
