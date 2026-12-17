// Scouting tags on the loading screen: the main window builds them from the scouted profiles, the
// HUD layer draws them in the gap between the two rows of player cards.
import { act, emit, expect, liveGame, storeValue, test } from "./support";

const SHOTS = process.env.LOADING_TAG_SHOTS;

/** The sample game on its loading screen (gameTime 0, no champion stats yet). */
function loadingGame() {
  const g = liveGame() as ReturnType<typeof liveGame> & { activePlayer: Record<string, unknown> };
  g.gameData.gameTime = 0;
  delete g.activePlayer.championStats;
  return g;
}

test("main window builds the loading screen tags from the scouted players (demo loading screen)", async ({ start }) => {
  const page = await start();
  await act(page, "setDemoStage", "loading");
  await expect.poll(() => storeValue<number>(page, "(s) => s.loadingTags.length")).toBeGreaterThan(0);
  const tags = await storeValue<Array<{ row: string; col: number; tags: unknown[] }>>(page, "(s) => s.loadingTags");
  for (const p of tags) {
    expect(["top", "bottom"]).toContain(p.row);
    expect(p.col).toBeGreaterThanOrEqual(0);
    expect(p.col).toBeLessThanOrEqual(4);
    expect(p.tags.length).toBeLessThanOrEqual(2);
  }
  // Turned off in settings: nothing.
  await act(page, "updateSettings", { loadingTags: false });
  await expect.poll(() => storeValue<number>(page, "(s) => s.loadingTags.length")).toBe(0);
});

test("HUD layer draws the tags in the gap between the rows, and drops them once the game starts", async ({ start }) => {
  const page = await start({ path: "/?view=hud" });
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await emit(page, "live-game", loadingGame());
  await emit(page, "sync-loading-tags", [
    { row: "top", col: 0, tags: [{ label: "Loss streak", tone: "bad" }, { label: "One-trick", tone: "info" }] },
    { row: "top", col: 3, tags: [{ label: "Win streak", tone: "good" }] },
    { row: "bottom", col: 2, tags: [{ label: "First time", tone: "warn" }, { label: "Smurf?", tone: "warn" }] },
    { row: "bottom", col: 4, tags: [{ label: "Tilted", tone: "bad" }] },
  ]);
  const top = page.locator('.nl-lt[data-row="top"]');
  const bottom = page.locator('.nl-lt[data-row="bottom"]');
  await expect(top).toHaveCount(2);
  await expect(bottom).toHaveCount(2);
  await expect(top.first()).toContainText("Loss streak");
  // Inside the gap: the top row's tags start under the cards (48.7%), the bottom row's end above
  // its cards (54.9%), and the two don't overlap.
  for (const el of await top.all()) {
    const b = (await el.boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(0.485 * 900);
    expect(b.y + b.height).toBeLessThanOrEqual(0.515 * 900);
  }
  for (const el of await bottom.all()) {
    const b = (await el.boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(0.52 * 900);
    expect(b.y + b.height).toBeLessThanOrEqual(0.55 * 900);
  }
  if (SHOTS) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/loading-tags.png`, omitBackground: true });
  }
  // The game starts: the tags go.
  await emit(page, "live-game", liveGame());
  await expect(page.locator(".nl-lt")).toHaveCount(0);
});
