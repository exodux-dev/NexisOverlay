// The Champions page: header, its own mode tabs (the app's mode stays), section tabs (Build ·
// Augments · Counters · Guide) and deep links from the Tiers tab. CHAMP_SHOTS=<dir> saves screenshots.

import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { act, expect, storeValue, test } from "./support";

const SHOTS = process.env.CHAMP_SHOTS;
const tab = (page: Page, t: string) => page.locator(`[data-tab="${t}"]`);
const modeTabs = (page: Page) => page.getByRole("tablist", { name: "Champion page mode" });
const sections = (page: Page) => page.getByRole("tablist", { name: "Champion sections" });

async function openChampion(page: Page, id: string) {
  await act(page, "setExploreChampion", id);
  await act(page, "setTab", "build");
  await expect(page.locator(".cp-head .cp-name")).toContainText(id);
}

test("Champions page: header, section tabs and a mode of its own", async ({ start }) => {
  const page = await start();
  await openChampion(page, "Ahri");
  const appMode = await storeValue<string>(page, "(s) => s.settings.mode");
  // Header: tier badge and win rate from the Mayhem tier list, patch and data age.
  const head = page.locator(".cp-head");
  await expect(head.locator(".tl-badge")).toBeVisible();
  await expect(head).toContainText("Win rate");
  await expect(head).toContainText("Patch");
  await expect(head).toContainText("Updated");
  // Mayhem: Build, Augments and Guide (no matchup data there).
  await expect(sections(page).getByRole("tab")).toHaveText(["Build", "Augments", "Guide"]);
  await expect(sections(page).getByRole("tab", { name: "Build" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".cp-types-card, .order-card").first()).toBeVisible();
  await expect(page.getByRole("table", { name: "Ability level order" })).toBeVisible();

  // Augments: grouped by rarity, six per row until "Show all".
  await sections(page).getByRole("tab", { name: "Augments" }).click();
  const prismatic = page.locator(".cp-aug-group-prismatic");
  await expect(prismatic.locator(".cp-aug")).toHaveCount(6);
  await prismatic.getByRole("button", { name: /Show all/ }).click();
  expect(await prismatic.locator(".cp-aug").count()).toBeGreaterThan(6);
  await prismatic.locator(".cp-aug").first().hover();
  await expect(page.locator(".cp-aug-tt")).toBeVisible();
  await expect(page.locator(".cp-aug-tt .cp-aug-desc")).not.toBeEmpty();

  // The section is remembered when coming back.
  await tab(page, "home").click();
  await tab(page, "build").click();
  await expect(sections(page).getByRole("tab", { name: "Augments" })).toHaveAttribute("aria-selected", "true");

  // ARAM has no augments: the page falls back to Build; the app's mode doesn't change.
  await modeTabs(page).getByRole("tab", { name: "ARAM", exact: true }).click();
  await expect(modeTabs(page).getByRole("tab", { name: "ARAM", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(sections(page).getByRole("tab")).toHaveText(["Build", "Guide"]);
  await expect(page.locator(".view-build .data-source-bar")).toContainText("Using OP.GG");
  expect(await storeValue<string>(page, "(s) => s.settings.mode")).toBe(appMode);
  // The app's mode keeps its dot.
  await expect(modeTabs(page).getByRole("tab", { name: "Mayhem" }).locator(".tl-mode-dot")).toHaveCount(1);

  // Guide: the champion guide without its own header.
  await sections(page).getByRole("tab", { name: "Guide" }).click();
  await expect(page.locator(".view-guide-embedded")).toBeVisible();
  await expect(page.locator(".view-guide-embedded .gd-hero")).toHaveCount(0);
});

test("Champions page: counters only with real matchup data", async ({ start }) => {
  const page = await start();
  await openChampion(page, "Ahri");
  await modeTabs(page).getByRole("tab", { name: "Rift" }).click();
  await expect(page.locator(".view-build .data-source-bar")).toContainText("Using OP.GG");
  const rows = await storeValue<number>(page, `(s) => { const v = Object.entries(s.web.champions).find(([k]) => k.startsWith("sr:Ahri"))?.[1]; return typeof v === "object" && v ? (v.counters?.length ?? 0) : -1; }`);
  if (rows > 0) {
    await sections(page).getByRole("tab", { name: "Counters" }).click();
    await expect(page.locator(".cp-ctable-card")).toHaveCount(2);
    await expect(page.getByText("Strong against")).toBeVisible();
    await expect(page.getByText("Weak against")).toBeVisible();
  } else {
    await expect(sections(page).getByRole("tab", { name: "Counters" })).toHaveCount(0);
  }
});

test("Champions page: a Tiers tab click lands on Build in the Tiers tab's mode", async ({ start }) => {
  const page = await start();
  await openChampion(page, "Ahri");
  await sections(page).getByRole("tab", { name: "Guide" }).click();
  await tab(page, "tiers").click();
  await page.getByRole("tablist", { name: "Tier list mode" }).getByRole("tab", { name: "Arena" }).click();
  const chip = page.locator(".tl-row .tl-champ").first();
  await expect(chip).toBeVisible();
  const id = await chip.getAttribute("data-champion");
  await chip.click();
  await expect(tab(page, "build")).toHaveAttribute("aria-current", "page");
  expect(await storeValue<string>(page, "(s) => s.explore.champion")).toBe(id);
  await expect(sections(page).getByRole("tab", { name: "Build" })).toHaveAttribute("aria-selected", "true");
  await expect(modeTabs(page).getByRole("tab", { name: "Arena" })).toHaveAttribute("aria-selected", "true");
  // Arena has augments.
  await expect(sections(page).getByRole("tab", { name: "Augments" })).toBeVisible();
});

test("Champions page screenshots", async ({ start }) => {
  test.skip(!SHOTS, "CHAMP_SHOTS not set");
  test.setTimeout(300_000);
  mkdirSync(SHOTS!, { recursive: true });
  const shoot = async (page: Page, tag: string) => {
    await openChampion(page, "Ahri");
    for (const mode of ["mayhem", "sr"] as const) {
      await page.locator(`.cp-modes [data-mode="${mode}"]`).click();
      await page.locator('.cp-sections [data-section="build"]').click();
      await expect(page.locator(".view-build .data-source-bar")).toBeVisible();
      await page.waitForTimeout(600);
      const ids = await page.locator(".cp-sections [data-section]").evaluateAll((els) => els.map((e) => e.getAttribute("data-section")!));
      for (const id of ids) {
        await page.locator(`.cp-sections [data-section="${id}"]`).click();
        await page.waitForTimeout(500);
        const file = `${SHOTS}/${tag}-${mode}-${id}`;
        const scroller = page.locator("main.content");
        await scroller.evaluate((el) => el.scrollTo(0, 0));
        await page.screenshot({ path: `${file}.png` });
        // Further down: half a page, then the end.
        await scroller.evaluate((el) => el.scrollTo(0, el.clientHeight * 0.85));
        await page.screenshot({ path: `${file}-2.png` });
        await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
        await page.screenshot({ path: `${file}-end.png` });
        if (id === "augments") {
          await scroller.evaluate((el) => el.scrollTo(0, 0));
          await page.locator('.cp-aug[data-augment="Eureka"]').hover();
          await page.screenshot({ path: `${file}-hover.png` });
        }
      }
    }
  };
  const page = await start();
  for (const [theme, size] of [
    ["nexis", { width: 820, height: 560 }],
    ["nexis", { width: 1180, height: 760 }],
    ["nexis", { width: 1600, height: 900 }],
    ["light", { width: 820, height: 560 }],
    ["light", { width: 1180, height: 760 }],
    ["light", { width: 1600, height: 900 }],
  ] as const) {
    await act(page, "updateTheme", { preset: theme });
    await page.setViewportSize(size);
    await shoot(page, `${theme === "nexis" ? "dark" : "light"}-${size.width}`);
  }
  await act(page, "updateTheme", { preset: "nexis" });
  await page.setViewportSize({ width: 820, height: 560 });
  for (const lang of ["es", "pt"] as const) {
    await act(page, "updateSettings", { language: lang });
    await shoot(page, `${lang}-820`);
  }
});
