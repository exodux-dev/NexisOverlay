// Overlays page: a card per overlay with a preview, an on/off switch bound to the existing
// setting, warnings, and the Customize drawer (focus kept inside, Esc closes just the drawer).

import { act, champSelect, emit, expect, storeValue, test } from "./support";
import type { Page } from "@playwright/test";

const tab = (page: Page, t: string) => page.locator(`[data-tab="${t}"]`);
const card = (page: Page, id: string) => page.locator(`.ov-card[data-overlay="${id}"]`);
const setting = <T>(page: Page, fn: string) => storeValue<T>(page, `(s) => ${fn}`);

test("Overlays page: in the menu, nine cards with previews, toggles bound to the settings", async ({ start }) => {
  const page = await start();
  await tab(page, "overlays").click();
  await expect(tab(page, "overlays")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Overlays", level: 1 })).toBeVisible();
  await expect(page.locator(".ov-card")).toHaveCount(10);
  // Every card has a preview drawn with the real pieces (inert: nothing in it is focusable).
  await expect(card(page, "hud").locator(".ov-stage .nl-hud")).toHaveCount(1);
  await expect(card(page, "augments").locator(".ov-stage .nl-badge").first()).toBeVisible();
  await expect(card(page, "levelup").locator(".ov-stage .nl-lvl-arrow")).toHaveCount(1);
  await expect(card(page, "champselect").locator(".ov-stage .csm")).toHaveCount(1);
  for (const stage of await page.locator(".ov-stage").all()) await expect(stage).toHaveAttribute("inert", "");

  const sw = (id: string) => card(page, id).getByRole("switch");
  await expect(sw("hud")).toHaveAttribute("aria-checked", "true");
  await sw("hud").click();
  await expect(sw("hud")).toHaveAttribute("aria-checked", "false");
  expect(await setting<boolean>(page, "s.settings.hudEnabled")).toBe(false);
  // Shop advice is drawn on the HUD: the card says so and can turn it back on.
  const warn = card(page, "shop").locator(".ov-warn");
  await expect(warn).toContainText("Needs In-game HUD on");
  await warn.getByRole("button", { name: "Turn on In-game HUD" }).click();
  await expect(warn).toHaveCount(0);
  expect(await setting<boolean>(page, "s.settings.hudEnabled")).toBe(true);

  // Augment grades and Stat Anvil picks share the scan; pick detection needs it.
  await sw("augments").click();
  expect(await setting<boolean>(page, "s.settings.autoDetectAugments")).toBe(false);
  await expect(sw("stats")).toHaveAttribute("aria-checked", "false");
  await expect(card(page, "picks").locator(".ov-warn")).toContainText("Needs Augment grades on");
  await sw("stats").click();
  await expect(sw("augments")).toHaveAttribute("aria-checked", "true");

  await sw("levelup").click();
  expect(await setting<boolean>(page, "s.settings.hud.levelArrows")).toBe(false);
  await sw("shop").click();
  expect(await setting<boolean>(page, "s.settings.shopDetect")).toBe(false);
  await sw("picks").click();
  expect(await setting<boolean>(page, "s.settings.detectPicks")).toBe(false);
  await sw("postgame").click();
  expect(await setting<boolean>(page, "s.settings.showPostGame")).toBe(false);
  // The post-game summary has nothing to customize.
  await expect(card(page, "postgame").getByRole("button", { name: /Customize/ })).toHaveCount(0);

  // The pick bar keeps the pick bar / full overlay choice.
  await act(page, "updateSettings", { autoShowChampSelect: true, champSelectFull: true });
  await sw("champselect").click();
  expect(await setting<boolean>(page, "s.settings.autoShowChampSelect")).toBe(false);
  await sw("champselect").click();
  expect(await setting<boolean[]>(page, "[s.settings.autoShowChampSelect, s.settings.champSelectFull]")).toEqual([true, true]);

  // Discord without an application ID warns.
  await sw("discord").click();
  expect(await setting<boolean>(page, "s.settings.discord.enabled")).toBe(true);
  await expect(card(page, "discord").locator(".ov-warn")).toContainText("application ID");
  await expect(page.locator(".ov-count")).toContainText("of 10 on");
});

test("Customize drawer: the overlay's options, focus kept inside, Esc closes only the drawer", async ({ start }) => {
  const page = await start();
  await tab(page, "overlays").click();
  const open = card(page, "hud").getByRole("button", { name: "Customize In-game HUD" });
  await open.click();
  const drawer = page.getByRole("dialog", { name: "In-game HUD" });
  await expect(drawer).toBeVisible();
  // The same rows as Settings: changing one here changes the setting.
  await drawer.getByRole("radiogroup", { name: "HUD preset" }).getByRole("radio", { name: "Full" }).click();
  expect(await setting<boolean>(page, "s.settings.hud.showBuildPath")).toBe(true);
  // Tab stays inside the drawer.
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    expect(await drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  expect(await drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  // Esc: the drawer closes, the window stays, focus goes back to Customize.
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(tab(page, "overlays")).toHaveAttribute("aria-current", "page");
  await expect(open).toBeFocused();

  // Discord: the application ID lives in the drawer.
  await card(page, "discord").getByRole("button", { name: /Customize/ }).click();
  const dc = page.getByRole("dialog", { name: "Discord status" });
  await dc.getByLabel("Discord application ID").fill("123456789012345678");
  await dc.getByLabel("Discord application ID").blur();
  expect(await setting<string>(page, "s.settings.discord.appId")).toBe("123456789012345678");
  // Clicking outside closes it.
  await page.mouse.click(20, 400);
  await expect(dc).toHaveCount(0);

  // "All options in Settings" opens the matching Settings section.
  await card(page, "levelup").getByRole("button", { name: /Customize/ }).click();
  const lv = page.getByRole("dialog", { name: "Level-up arrow" });
  await expect(lv.getByText("Ability bar: spacing")).toBeVisible();
  await expect(lv.getByRole("button", { name: "Edit positions in game" })).toBeVisible();
  await lv.getByRole("button", { name: "All options in Settings" }).click();
  await expect(tab(page, "settings")).toHaveAttribute("aria-current", "page");
  await expect(page.locator('.sx-nav-btn[data-section="detection"]')).toHaveAttribute("aria-selected", "true");
  // Settings points back at the Overlays page.
  await expect(page.locator(".sg-also")).toContainText("Also on the Overlays page");
  await page.getByRole("button", { name: "Open Overlays" }).click();
  await expect(tab(page, "overlays")).toHaveAttribute("aria-current", "page");
});

test("Overlays page isn't left for the Live game page when champ select starts; Ctrl+K finds it", async ({ start }) => {
  const page = await start();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("overlays");
  await page.keyboard.press("Enter");
  await expect(tab(page, "overlays")).toHaveAttribute("aria-current", "page");
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "champ-select", champSelect);
  await expect(tab(page, "live")).toBeVisible();
  await page.waitForTimeout(300);
  await expect(tab(page, "overlays")).toHaveAttribute("aria-current", "page");
});

test("Overlays page in Portuguese at the minimum window size: translated, nothing spills sideways", async ({ start, page: p }) => {
  await p.setViewportSize({ width: 820, height: 560 });
  const page = await start({ settings: { language: "pt" } });
  await act(page, "setTab", "overlays");
  await expect(page.getByRole("heading", { name: "Overlays", level: 1 })).toBeVisible();
  await expect(card(page, "hud").getByRole("button", { name: "Personalizar HUD na partida" })).toBeVisible();
  await expect(card(page, "augments").getByRole("switch")).toHaveText("Ativado");
  const overflow = await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await card(page, "hud").getByRole("button", { name: "Personalizar HUD na partida" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("button", { name: "Todas as opções em Configurações" })).toBeVisible();
  const box = await drawer.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(820);
});
