// Records the app scenes of the README trailer (scripts/trailer.mjs puts the video together).
// Skipped unless TRAILER=<output dir> is set. Real champion / item / augment icons come from Data
// Dragon and CommunityDragon (needs network); everything else is the e2e fixtures. All player
// names are made up.
//
//   TRAILER=/tmp/trailer npx playwright test e2e/trailer.e2e.ts --trace off
//   node scripts/trailer.mjs /tmp/trailer
import { mkdirSync, writeFileSync } from "node:fs";
import type { BrowserContext, CDPSession, Page } from "@playwright/test";
import { champSelect, emit, expect, liveGame, storeValue, test } from "./support";

const OUT = process.env.TRAILER;
test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2, reducedMotion: "no-preference" });

/** Frames of one scene via the DevTools screencast (2560×1440 JPEGs with their timestamps). */
async function record(page: Page, name: string, play: () => Promise<void>) {
  const dir = `${OUT}/${name}`;
  mkdirSync(dir, { recursive: true });
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const frames: Array<{ file: string; t: number }> = [];
  cdp.on("Page.screencastFrame", (f) => {
    const file = `${dir}/${String(frames.length).padStart(5, "0")}.jpg`;
    writeFileSync(file, Buffer.from(f.data, "base64"));
    frames.push({ file, t: f.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 2560, maxHeight: 1440, everyNthFrame: 1 });
  await play();
  await cdp.send("Page.stopScreencast");
  await cdp.detach();
  writeFileSync(`${dir}/frames.json`, JSON.stringify(frames));
}

/** Smooth scroll of the page's content by `dy` px over `ms`. */
async function glide(page: Page, dy: number, ms: number) {
  const steps = Math.max(1, Math.round(ms / 40));
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, dy / steps);
    await page.waitForTimeout(40);
  }
}

/** Ease the mouse to an element's center. */
async function moveTo(page: Page, sel: ReturnType<Page["locator"]>, steps = 25) {
  const b = await sel.boundingBox();
  if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps });
}

async function boot(start: (o?: { settings?: Record<string, unknown> }) => Promise<Page>, context: BrowserContext) {
  const page = await start();
  // Real icons for the video (the tests use a blank pixel).
  await context.route(/^https:\/\/(ddragon\.leagueoflegends\.com|raw\.communitydragon\.org)\/.*\.(png|jpe?g|webp)$/i, (r) => r.continue());
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await page.mouse.move(1100, 650);
  return page;
}

test.describe("trailer", () => {
  test.skip(!OUT, "TRAILER not set");
  test.setTimeout(180_000);

  test("champ select: pick options", async ({ start, context }) => {
    const page = await boot(start, context);
    await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
    await emit(page, "champ-select", champSelect);
    await page.getByRole("tab", { name: "Pick options" }).click();
    const helper = page.getByRole("region", { name: "Pick helper" });
    await expect(helper).toBeVisible();
    await helper.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.querySelector(".content")?.scrollBy(0, -60));
    await page.waitForTimeout(1500); // icons in
    // Bench picks: hovering one previews how it changes your team comp (the panel below the list).
    const rows = helper.locator(".csh-opt.csh-src-bench");
    await record(page, "champselect", async () => {
      await page.waitForTimeout(700);
      const n = Math.min(await rows.count(), 3);
      for (let i = 0; i < n; i++) {
        await moveTo(page, rows.nth(i));
        await page.waitForTimeout(1300);
      }
      await page.waitForTimeout(400);
    });
  });

  test("in game: your build", async ({ start, context }) => {
    const page = await boot(start, context);
    await emit(page, "client-info", { phase: "InProgress", gameMode: "KIWI", queueId: 2400 });
    await emit(page, "live-game", liveGame());
    await expect(page.locator(".view-live .order-card")).toBeVisible();
    await page.waitForTimeout(1500);
    await record(page, "build", async () => {
      await page.waitForTimeout(600);
      await glide(page, 230, 1100);
      await page.waitForTimeout(500);
      await moveTo(page, page.locator(".order-card .slot-next .slot-icon").first(), 30);
      await page.waitForTimeout(1200);
      await glide(page, 300, 1100);
      await page.waitForTimeout(800);
    });
  });

  test("post-game: your stats", async ({ start, context }) => {
    const page = await boot(start, context);
    const NAMES = ["Player One", "Player Two", "Player Three", "Player Four", "Player Five", "Player Six", "Player Seven", "Player Eight", "Player Nine", "Player Ten"];
    const ids = [103, 222, 89, 99, 122, 16, 266, 8, 238, 54];
    const players = ids.map((championId, i) => ({
      championId,
      riotIdGameName: NAMES[i],
      riotIdTagLine: "TEST",
      puuid: `puuid-${i}`,
      teamId: i < 5 ? 100 : 200,
      stats: {
        CHAMPIONS_KILLED: [9, 6, 1, 3, 5, 0, 5, 4, 6, 1][i],
        NUM_DEATHS: [3, 3, 4, 3, 4, 3, 4, 3, 5, 4][i],
        ASSISTS: [14, 5, 14, 11, 6, 12, 4, 5, 2, 8][i],
        TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: [31_400, 24_800, 7_300, 15_900, 17_200, 5_100, 18_300, 19_600, 16_700, 9_900][i],
        TOTAL_DAMAGE_TAKEN: [14_200, 16_000, 24_500, 19_000, 15_500, 21_000, 18_500, 17_000, 13_500, 26_000][i],
        TOTAL_HEAL: [4_800, 2_300, 9_600, 2_900, 3_200, 11_000, 3_800, 4_100, 2_400, 3_600][i],
        GOLD_EARNED: [11_900, 10_400, 7_800, 9_100, 9_600, 7_200, 9_800, 9_900, 10_100, 8_300][i],
        MINIONS_KILLED: [61, 58, 22, 40, 47, 18, 44, 52, 49, 30][i],
        NEUTRAL_MINIONS_KILLED: 0,
        TIME_CCING_OTHERS: [24, 9, 38, 21, 12, 30, 15, 11, 8, 27][i],
        LARGEST_MULTI_KILL: i === 0 ? 3 : 1,
        LEVEL: 16,
      },
    }));
    const eog = {
      gameId: 4242,
      gameLength: 1124,
      gameMode: "KIWI",
      localPlayer: players[0],
      teams: [
        { teamId: 100, isPlayerTeam: true, players: players.slice(0, 5) },
        { teamId: 200, isPlayerTeam: false, players: players.slice(5) },
      ],
    };
    // An 18:44 game you carried (the end-of-game stats below match it).
    const g = liveGame() as unknown as { gameData: { gameTime: number }; allPlayers: Array<{ championName: string; scores: Record<string, number> }> };
    g.gameData.gameTime = 1124;
    g.allPlayers = g.allPlayers.map((p) => (p.championName === "Ahri" ? { ...p, scores: { ...p.scores, kills: 9, deaths: 3, assists: 14, creepScore: 61 } } : p));
    await emit(page, "live-game", { ...g, events: { Events: [{ EventName: "GameEnd", Result: "Win" }] } });
    await expect.poll(() => storeValue<number>(page, "(s) => s.history.length")).toBe(1);
    await emit(page, "eog-stats", eog);
    const dialog = page.getByRole("dialog").filter({ has: page.locator("#pg-title") });
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(1500);
    await record(page, "postgame", async () => {
      await page.waitForTimeout(900);
      const stats = dialog.getByRole("tab", { name: "Stats" });
      await moveTo(page, stats, 20);
      await stats.click();
      await page.waitForTimeout(1600);
      await dialog.locator(".pg-body, [role='tabpanel']").first().hover();
      await glide(page, 220, 1000);
      await page.waitForTimeout(1000);
    });
  });
});
