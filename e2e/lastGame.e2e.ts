// The post-game summary's automatic popup can be turned off; the top bar's Last game button opens
// the most recent game's summary any time.

import type { Page } from "@playwright/test";
import { act, emit, expect, liveGame, storeValue, test } from "./support";

const dialogOf = (page: Page) => page.getByRole("dialog").filter({ has: page.locator("#pg-title") });
const ended = () => ({ ...liveGame(), events: { Events: [{ EventName: "GameEnd", Result: "Win" }] } });

test("popup off: a finished game is recorded without opening; Last game opens it", async ({ start }) => {
  const page = await start({ settings: { showPostGame: false } });
  const button = page.locator(".topbar").getByRole("button", { name: "Last game stats" });
  // No recorded game yet: no button.
  await expect(button).toHaveCount(0);
  await emit(page, "live-game", ended());
  await expect.poll(() => storeValue<number>(page, "(s) => s.history.length")).toBe(1);
  await page.waitForTimeout(300);
  await expect(dialogOf(page)).toHaveCount(0);
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("title", "Last game stats");
  await expect(button).toContainText("Last game");
  await button.click();
  const dialog = dialogOf(page);
  await expect(dialog.locator("#pg-title")).toHaveText("Victory");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
});

test("the popup setting lives in Settings → General too, and turning it off sticks", async ({ start }) => {
  const page = await start();
  await act(page, "setTab", "settings");
  await act(page, "setSettingsSection", "general");
  const row = page.locator(".sg-row", { hasText: "Open the post-game summary automatically" }).getByRole("switch");
  await expect(row).toBeVisible();
  await expect(row).toBeChecked();
  await row.click();
  await expect.poll(() => storeValue<boolean>(page, "(s) => s.settings.showPostGame")).toBe(false);
  await emit(page, "live-game", ended());
  await expect.poll(() => storeValue<number>(page, "(s) => s.history.length")).toBe(1);
  await page.waitForTimeout(300);
  await expect(dialogOf(page)).toHaveCount(0);
});

test("Last game shows the newest game, and is icon-only on a narrow window", async ({ start }) => {
  const page = await start();
  const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
  const rec = (id: string, date: string, result: "Win" | "Lose") => ({ id, date, champion: "Ahri", result, kills: 1, deaths: 1, assists: 1, durationSec: 900, items: [], augments: [], enemies: [], gameMode: "KIWI" });
  // Imported games can be older than ones already in the list: the newest by date wins.
  await act(page, "importHistory", [rec("b", day(1), "Lose"), rec("a", day(3), "Win")]);
  await page.locator(".topbar").getByRole("button", { name: "Last game stats" }).click();
  await expect(dialogOf(page).locator("#pg-title")).toHaveText("Defeat");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 820, height: 700 });
  const label = page.locator(".tb-lastgame-label");
  await expect(label).toBeHidden();
  const box = (await page.locator(".tb-lastgame").boundingBox())!;
  expect(box.width).toBeLessThan(40);
  // Everything in the top bar still fits.
  const bar = page.locator(".topbar");
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});
