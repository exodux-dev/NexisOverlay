// The HUD layer (?view=hud) draws only what the main window sends it (`hud-view`): it never loads
// game data or runs the engine itself.

import type { Page } from "@playwright/test";
import { MIGRATED, act, emit, expect, liveGame, storeValue, test } from "./support";

/** Every request the page makes (external hosts and dev-server modules). */
function recordRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  return urls;
}

const ENGINE = /\/src\/(app\/store|engine\/(staticData|augments|build|threat|ocrMatch|statPicks)|app\/demo)\.ts/;
const GAME_DATA = /ddragon\.leagueoflegends\.com|communitydragon\.org|hexmayhem\.com|op\.gg/;

test("HUD layer renders a pushed view without loading game data or the engine", async ({ start }) => {
  const page = await start({ path: "/?view=hud" });
  const urls = recordRequests(page);
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  const settings = await storeValue<Record<string, unknown>>(page, "(s) => s.settings");
  const model = {
    path: [],
    threats: [],
    augments: [],
    canShop: true,
    stats: [{ key: "kda", label: "KDA", mine: "3.0", avg: "2.0", diff: "+1.0", tone: "up" }],
    next: { item: { id: 3089, name: "Rabadon's Deathcap", icon: "" }, affordable: true, costLeft: 3600, missingGold: 0 },
    skill: { max: ["Q", "E", "W"], start: ["Q", "E", "W"], pending: 1, levelUp: "Q" },
  };
  const view = {
    settings,
    theme: null,
    live: { loading: false },
    game: { dead: false },
    demo: false,
    model,
    sample: model,
    wake: true,
    shopOpen: false,
    cards: ["Clown College"],
    cardsUp: true,
    augmentBadges: [{ name: "Clown College", x: 0.5, best: false, grade: "S", line: { k: "wr", rate: 0.55, games: 1200, source: "global" } }],
    statBadges: [],
    reroll: null,
    myAugments: [],
    loadingTags: [],
  };
  await emit(page, "hud-view", { full: true, view });
  await expect(page.locator(".nl-stats")).toContainText("KDA");
  await expect(page.locator(".nl-stats")).toContainText("Rabadon's Deathcap");
  await expect(page.locator(".nl-badges .nl-name")).toHaveText("Clown College");
  await expect(page.locator(".nl-badges .nl-stat")).toContainText("55.0% WR");
  await expect(page.locator(".nl-lvl-arrow")).toHaveCount(1);
  // Only what changed comes after that: you died.
  await emit(page, "hud-view", { full: false, view: { game: { dead: true, respawnIn: 20 } } });
  await expect(page.locator(".nl-dead")).toContainText("Dead");
  await expect(page.locator(".nl-badges .nl-name")).toHaveText("Clown College");

  expect(urls.filter((u) => GAME_DATA.test(u))).toEqual([]);
  expect(urls.filter((u) => ENGINE.test(u))).toEqual([]);
});

test("main window sends the HUD only what changed, from events alone (no timers or frames)", async ({ start, context }) => {
  const page = await start();
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string; view: unknown } } }).__nexis?.getState().view != null);
  // A hidden main window gets its timers throttled and no animation frames: take them away.
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.setTimeout = () => 0;
    w.setInterval = () => 0;
    w.requestAnimationFrame = () => 0;
  });
  await hud.evaluate(() => {
    const got: string[][] = [];
    (window as unknown as { __got: string[][] }).__got = got;
    new BroadcastChannel("nexis").addEventListener("message", (e) => {
      if (e.data?.event === "hud-view") got.push(Object.keys(e.data.payload.view));
    });
  });
  const game = liveGame() as ReturnType<typeof liveGame> & { activePlayer: Record<string, unknown> };
  game.activePlayer.abilities = { Q: { abilityLevel: 5 }, W: { abilityLevel: 1 }, E: { abilityLevel: 2 }, R: { abilityLevel: 2 } };
  await emit(page, "live-game", game);
  await expect(hud.locator(".nl-stats")).toContainText("KDA");
  await expect(hud.locator(".nl-lvl-arrow")).toHaveCount(1);
  // The same poll again: nothing to send.
  const before = await hud.evaluate(() => (window as unknown as { __got: string[][] }).__got.length);
  expect(before).toBeGreaterThan(0);
  await emit(page, "live-game", game);
  await emit(page, "shop-open", true);
  await expect(hud.locator(".nl-stats")).toContainText("BUY");
  const sent = await hud.evaluate(() => (window as unknown as { __got: string[][] }).__got);
  // Only the shop state (and what depends on it) changed: never the sample or the settings.
  const after = sent.slice(before).flat();
  expect(after).toContain("shopOpen");
  expect(after).not.toContain("sample");
  expect(after).not.toContain("settings");
  // Ability point spent (the fast ability watch): the arrow goes.
  game.activePlayer.abilities = { Q: { abilityLevel: 5 }, W: { abilityLevel: 2 }, E: { abilityLevel: 2 }, R: { abilityLevel: 2 } };
  await emit(page, "live-game", game);
  await expect(hud.locator(".nl-lvl-arrow")).toHaveCount(0);
});

test("a reloaded HUD layer asks for the whole view again", async ({ start, context }) => {
  const page = await start();
  await emit(page, "live-game", liveGame());
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await expect(hud.locator(".nl-stats")).toContainText("KDA");
  await hud.reload();
  await expect(hud.locator(".nl-stats")).toContainText("KDA");
});

test("stats box options: only the stats switched on are sent, in the chosen detail, labelled", async ({ start, context }) => {
  const hudSettings = { idleDim: false, bench: { mode: "detailed", gpm: false, vis: true, compare: "champion" } };
  const page = await start({ settings: { ...MIGRATED, hud: hudSettings } });
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await emit(page, "live-game", liveGame());
  const box = hud.locator(".nl-stats");
  await expect(box).toContainText("KDA");
  // Mayhem: no CS/min; gold/min switched off; vision on (your own number only: no games yet).
  await expect(box.locator("[data-stat]")).toHaveText([/KP/, /KDA/, /VIS/]);
  await expect(box.locator('[data-stat="kda"] .nl-stats-diff')).toHaveText(/^[+−±]/);
  await expect(box.locator('[data-stat="vis"] .nl-stats-avg')).toHaveText("–");
  // Too few games on Ahri: the game average, and the box says so.
  await expect(box.locator(".nl-stats-note")).toContainText("3+ games on Ahri needed");
  // The layer only got those rows (no level, no gold/min).
  expect(await storeValue<string[]>(hud, "(s) => s.view.model.stats.map((r) => r.key)")).toEqual(["kp", "kda", "vis"]);
  // Simple: your number and an arrow, no average column.
  await act(page, "updateSettings", { hud: { ...(await storeValue<Record<string, unknown>>(page, "(s) => s.settings.hud")), bench: { ...hudSettings.bench, mode: "simple", compare: "game" } } });
  await expect(box.locator(".nl-stats-arrow")).not.toHaveCount(0);
  await expect(box.locator(".nl-stats-avg")).toHaveCount(0);
  await expect(box.locator(".nl-stats-note")).toHaveCount(0);
  await expect(box.locator('[data-stat="kda"] .nl-stats-arrow')).toHaveText(/[▲▼•]/);
});
