// Main window quality of life: the last page and sections come back after a restart (and a game
// starting still takes over), the app copes offline, "?" lists the shortcuts, and pages that need
// live stats say how to turn them on.

import type { Page } from "@playwright/test";
import { act, champSelect, emit, expect, liveGame, storeValue, test } from "./support";

const tab = (page: Page, t: string) => page.locator(`[data-tab="${t}"]`);
const champSections = (page: Page) => page.getByRole("tablist", { name: "Champion sections" });
/** Every external host fails as if the network were down (`keep` = still served from fixtures). */
const goOffline = (page: Page, keep?: RegExp) =>
  page.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => (keep?.test(route.request().url()) ? route.fallback() : route.abort("internetdisconnected")));
const ready = (page: Page) => page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");

test("the last page and sections come back after a restart", async ({ start }) => {
  const page = await start({ settings: { lastChampion: "Ahri" } });
  // Champions → Augments section.
  await tab(page, "build").click();
  await champSections(page).getByRole("tab", { name: "Augments" }).click();
  // Settings → Hotkeys.
  await tab(page, "settings").click();
  await page.locator('[data-section="hotkeys"]').click();
  // Profile → Form (no games recorded here, so the tab is set the way the palette does).
  await act(page, "setProfileTab", "form");
  // Last page: Tiers.
  await tab(page, "tiers").click();
  await expect(tab(page, "tiers")).toHaveAttribute("aria-current", "page");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("nexis:ui.json"))).toContain('"tab":"tiers"');

  await page.reload();
  await ready(page);
  await expect(tab(page, "tiers")).toHaveAttribute("aria-current", "page");
  expect(await storeValue<string>(page, "(s) => s.profileTab")).toBe("form");
  await tab(page, "build").click();
  await expect(champSections(page).getByRole("tab", { name: "Augments" })).toHaveAttribute("aria-selected", "true");
  await tab(page, "settings").click();
  await expect(page.locator('[data-section="hotkeys"]')).toHaveAttribute("aria-selected", "true");
});

test("a restored page gives way to champ select; one picked this session doesn't", async ({ start }) => {
  const page = await start();
  await tab(page, "settings").click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("nexis:ui.json"))).toContain('"tab":"settings"');
  await page.reload();
  await ready(page);
  await expect(tab(page, "settings")).toHaveAttribute("aria-current", "page");
  // Reopened from last time, not picked now: champ select opens the Live game page.
  await emit(page, "champ-select", champSelect);
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  // Settings opened by hand mid-champ-select stays put (unchanged behaviour).
  await emit(page, "champ-select", null);
  await tab(page, "settings").click();
  await emit(page, "champ-select", champSelect);
  await expect(tab(page, "settings")).toHaveAttribute("aria-current", "page");
});

test("offline at the first start: a clear message and a retry, no endless spinner", async ({ start, page }) => {
  await goOffline(page);
  await start({ waitReady: false });
  const card = page.locator("[data-failure]");
  await expect(card).toHaveAttribute("data-failure", "offline");
  await expect(card.getByRole("heading")).toHaveText("You're offline");
  await expect(card).not.toContainText("TypeError");
  await expect(card.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.locator(".loader")).toHaveCount(0);
});

test("offline with saved game data: the app starts, says it's offline, and recovers", async ({ start, page }) => {
  // Game data still comes from the (saved) Data Dragon copy; every stats site is unreachable.
  await goOffline(page, /ddragon\.leagueoflegends\.com/);
  await start({ settings: { lastChampion: "Ahri" } });
  const note = page.locator(".offline-note");
  await expect(note).toContainText("You're offline");
  // Tiers: a friendly error with a retry, not a raw exception or a skeleton forever.
  await tab(page, "tiers").click();
  const empty = page.locator(".tl-card .empty");
  await expect(empty).toContainText("Couldn't load the tier list");
  await expect(empty).toContainText("Check your internet connection");
  await expect(empty).not.toContainText("TypeError");
  await expect(page.locator(".tl-skel")).toHaveCount(0);
  // Every page still opens.
  for (const t of ["home", "build", "augments", "guide", "history", "overlays", "settings"]) {
    await tab(page, t).click();
    await expect(tab(page, t)).toHaveAttribute("aria-current", "page");
    await expect(page.locator("main .center-state .error-card")).toHaveCount(0);
  }
  // Back online: "Try again" fetches again and the note goes away.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await note.getByRole("button", { name: "Try again" }).click();
  await expect(note).toHaveCount(0);
  await tab(page, "tiers").click();
  await expect(page.locator(".tl-champ").first()).toBeVisible();
});

test("? lists the keyboard shortcuts; the palette reaches every page section", async ({ start }) => {
  const page = await start();
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Command palette");
  await expect(dialog).toContainText("Show / hide overlay");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  // Typing "?" into a search box types it.
  const search = page.getByRole("combobox", { name: "Search champions" });
  await search.fill("");
  await search.press("?");
  await expect(dialog).toHaveCount(0);
  await expect(search).toHaveValue("?");
  await search.fill("");
  await search.blur();

  // Ctrl+K: Champions sections, Settings sections and the shortcut list are all there.
  await page.keyboard.press("Control+k");
  const input = page.getByRole("textbox", { name: "Search commands" });
  await input.fill("champions guide");
  await page.keyboard.press("Enter");
  await expect(tab(page, "build")).toHaveAttribute("aria-current", "page");
  expect(await storeValue<string>(page, "(s) => s.champSection")).toBe("guide");
  await page.keyboard.press("Control+k");
  await input.fill("data & sources");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-section="data"]')).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Control+k");
  await input.fill("keyboard shortcuts");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  // "Change hotkeys" opens Settings → Hotkeys.
  await dialog.getByRole("button", { name: "Change hotkeys" }).click();
  await expect(page.locator('[data-section="hotkeys"]')).toHaveAttribute("aria-selected", "true");
});

test("Tiers with live stats off: says so, and turns them on in one click", async ({ start }) => {
  const page = await start({ settings: { webStats: false } });
  await tab(page, "tiers").click();
  await expect(page.getByRole("heading", { level: 1, name: "Tier list" })).toBeVisible();
  const empty = page.locator(".tl-card .empty");
  await expect(empty).toContainText("Live stats are off");
  await expect(page.locator(".tl-skel")).toHaveCount(0);
  await empty.getByRole("button", { name: "Turn on live stats" }).click();
  await expect(page.locator(".tl-champ").first()).toBeVisible();
  await expect(page.locator(".page-head .page-updated")).toContainText("Updated");
});

test("settings switches are named by their row", async ({ start }) => {
  const page = await start();
  await tab(page, "settings").click();
  await expect(page.getByRole("switch", { name: "Keep Nexis on top" })).toBeVisible();
});

test("section tabs cover the page behind them only while stuck at the top", async ({ start }) => {
  const page = await start();
  await page.setViewportSize({ width: 820, height: 560 });
  await emit(page, "live-game", liveGame());
  const tabs = page.locator(".live-game .sec-tabs");
  await expect(tabs).toBeVisible();
  await expect(tabs).not.toHaveClass(/is-stuck/);
  await page.evaluate(() => document.querySelector(".content")?.scrollBy(0, 500));
  await expect(tabs).toHaveClass(/is-stuck/);
  await page.evaluate(() => document.querySelector(".content")?.scrollTo(0, 0));
  await expect(tabs).not.toHaveClass(/is-stuck/);
});
