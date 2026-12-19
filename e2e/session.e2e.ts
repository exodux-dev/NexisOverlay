// Crash recovery: the running game's picks are saved as you play; Nexis starting again in the
// SAME game asks whether to recover them (nothing comes back on its own), any other game leaves
// them behind without asking. The game ending clears the save.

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

async function restartSameGame(page: Page) {
  // Nexis restarts (crash) while the game goes on: a few seconds later in the same game.
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
  const g = liveGame();
  await emit(page, "live-game", { ...g, gameData: { ...g.gameData, gameTime: g.gameData.gameTime + 5 } });
}

test("restarting in the same game asks, and Recover game brings the augments back", async ({ start }) => {
  const page = await start();
  await playAndPick(page);
  await restartSameGame(page);
  const prompt = page.getByRole("dialog", { name: "Recover your game?" });
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("Ahri");
  await expect(prompt).toContainText("2 augments");
  await expect(prompt).toContainText("Typhoon");
  // Nothing comes back before you answer.
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
  await prompt.getByRole("button", { name: "Recover game" }).click();
  await expect(prompt).toHaveCount(0);
  await expect.poll(() => storeValue<string[]>(page, "(s) => s.myAugments")).toEqual(["Typhoon", "Ethereal Weapon"]);
  await expect(page.locator(".toast", { hasText: "Recovered this game's augments and picks" })).toBeVisible();
});

test("Start fresh drops the saved game and saves this one from now on", async ({ start }) => {
  const page = await start();
  await playAndPick(page);
  await restartSameGame(page);
  const prompt = page.getByRole("dialog", { name: "Recover your game?" });
  await prompt.getByRole("button", { name: "Start fresh" }).click();
  await expect(prompt).toHaveCount(0);
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
  await act(page, "takeAugment", "Typhoon");
  await expect.poll(async () => (await saved(page))?.myAugments, { timeout: 8000 }).toEqual(["Typhoon"]);
});

test("restarting on another champion (same lobby) doesn't ask", async ({ start }) => {
  const page = await start();
  await playAndPick(page);
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  const g = liveGame() as unknown as { gameData: { gameTime: number }; activePlayer: { riotId?: string }; allPlayers: Array<{ riotId: string; championName: string; rawChampionName?: string }> };
  const meIdx = g.allPlayers.findIndex((p) => p.riotId === g.activePlayer.riotId);
  const swapped = { ...g, gameData: { ...g.gameData, gameTime: g.gameData.gameTime + 5 }, allPlayers: g.allPlayers.map((p, i) => (i === meIdx ? { ...p, championName: "Lux", rawChampionName: "game_character_displayname_Lux" } : p)) };
  await emit(page, "live-game", swapped);
  await expect.poll(() => storeValue<boolean>(page, "(s) => !!s.live")).toBe(true);
  await page.waitForTimeout(400);
  await expect(page.getByRole("dialog", { name: "Recover your game?" })).toHaveCount(0);
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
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
  await expect(page.getByRole("dialog", { name: "Recover your game?" })).toHaveCount(0);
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
