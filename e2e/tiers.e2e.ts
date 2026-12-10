// The Tiers tab: its own mode tabs (the app's mode stays), class filter, Tiers / Table layouts,
// sortable table and opening a champion's build. TIER_SHOTS=<dir> also saves screenshots.

import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { act, expect, storeValue, test } from "./support";

const SHOTS = process.env.TIER_SHOTS;
const tab = (page: Page, t: string) => page.locator(`[data-tab="${t}"]`);
const modeTabs = (page: Page) => page.getByRole("tablist", { name: "Tier list mode" });
const pct = (s: string) => Number(s.replace(/[^\d.]/g, ""));

async function openTiers(page: Page) {
  await tab(page, "tiers").click();
  await expect(page.locator(".tl-row .tl-champ").first()).toBeVisible();
}

test("Tiers tab: mode tabs, class filter, sortable table and opening a champion", async ({ start }) => {
  const page = await start();
  await openTiers(page);
  const appMode = await storeValue<string>(page, "(s) => s.settings.mode");
  const tabs = modeTabs(page);
  await expect(tabs.getByRole("tab")).toHaveText(["Mayhem", "ARAM", "Arena", "Summoner's Rift"]);
  await expect(tabs.getByRole("tab", { name: "Mayhem" })).toHaveAttribute("aria-selected", "true");

  // A mode tab shows that mode's list without touching the app's mode setting.
  await tabs.getByRole("tab", { name: "ARAM", exact: true }).click();
  await expect(tabs.getByRole("tab", { name: "ARAM", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => storeValue<string>(page, `(s) => s.tierLists.aram?.status`)).toBe("ok");
  await expect(page.locator(".tl-sub")).toContainText("OP.GG");
  expect(await storeValue<string>(page, "(s) => s.settings.mode")).toBe(appMode);
  await expect(page.locator(".tl-row .tl-champ").first()).toBeVisible();

  // Summoner's Rift adds role chips; the others don't have them.
  await expect(page.getByRole("group", { name: "Role" })).toHaveCount(0);
  await tabs.getByRole("tab", { name: "Summoner's Rift" }).click();
  await expect(page.getByRole("group", { name: "Role" }).getByRole("button", { name: /Jungle/ })).toBeVisible();
  await page.getByRole("group", { name: "Role" }).getByRole("button", { name: /Jungle/ }).click();
  expect(await storeValue<string>(page, "(s) => s.tierPosition")).toBe("jungle");
  await tabs.getByRole("tab", { name: "ARAM", exact: true }).click();

  // Class chips narrow the list to Riot's class tag.
  const all = await page.locator(".tl-row .tl-champ").count();
  const classes = page.getByRole("group", { name: "Class" });
  await classes.getByRole("button", { name: "Marksman" }).click();
  await expect(classes.getByRole("button", { name: "Marksman" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.locator(".tl-row .tl-champ").count()).toBeLessThan(all);
  const shown = await page.locator(".tl-row .tl-champ").evaluateAll((els) => els.map((e) => e.getAttribute("data-champion")));
  const marksmen = await storeValue<string[]>(page, "(s) => s.data.champions.filter((c) => c.tags.includes('Marksman')).map((c) => c.id)");
  expect(shown.length).toBeGreaterThan(0);
  for (const id of shown) expect(marksmen).toContain(id);
  await expect(page.locator(".tl-sub")).toContainText(`${shown.length} of`);

  // Table layout (a plain button named "Table"), sorted by win rate.
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(page.getByRole("button", { name: "Table", exact: true })).toHaveAttribute("aria-pressed", "true");
  const table = page.getByRole("table", { name: "Champion tiers" });
  await expect(table).toBeVisible();
  await table.getByRole("columnheader", { name: "Win" }).getByRole("button").click();
  await expect(table.getByRole("columnheader", { name: "Win" })).toHaveAttribute("aria-sort", "descending");
  const wrs = (await table.locator("tbody .tl-wr .tl-num-v").allInnerTexts()).map(pct);
  expect(wrs.length).toBe(shown.length);
  expect(wrs).toEqual([...wrs].sort((a, b) => b - a));
  await table.getByRole("columnheader", { name: "Win" }).getByRole("button").click();
  await expect(table.getByRole("columnheader", { name: "Win" })).toHaveAttribute("aria-sort", "ascending");
  const asc = (await table.locator("tbody .tl-wr .tl-num-v").allInnerTexts()).map(pct);
  expect(asc).toEqual([...asc].sort((a, b) => a - b));
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/table-marksman-sorted.png` });
  }

  // Clicking a row opens that champion on the Champions tab.
  const first = table.locator("tbody tr").first();
  const id = await first.getAttribute("data-champion");
  await first.click();
  await expect(tab(page, "build")).toHaveAttribute("aria-current", "page");
  expect(await storeValue<string>(page, "(s) => s.explore.champion")).toBe(id);
  const name = await storeValue<string>(page, `(s) => s.data.championsById.get("${id}").name`);
  await expect(page.locator(".tb-champ-name")).toHaveText(name);

  // Coming back keeps the picked mode tab; the app's own mode still hasn't changed.
  await tab(page, "tiers").click();
  await expect(modeTabs(page).getByRole("tab", { name: "ARAM", exact: true })).toHaveAttribute("aria-selected", "true");
  expect(await storeValue<string>(page, "(s) => s.settings.mode")).toBe(appMode);
});

test("Tiers tab: a champion tile opens its build, the star still favorites, hover shows the card", async ({ start }) => {
  const page = await start();
  await openTiers(page);
  const tile = page.locator(".tl-row .tl-champ").first();
  const id = await tile.getAttribute("data-champion");
  // Hover card: tier, win rate, games.
  await tile.hover();
  const card = page.locator(".tl-tt");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Win rate");
  await expect(card).toContainText("Games");
  await expect(card.locator(".tl-badge")).toBeVisible();
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/hover-card.png` });
  }
  // The star toggles the favorite and doesn't open the build.
  const wrap = page.locator(".tl-chip-wrap").first();
  await wrap.hover();
  await wrap.locator(".tl-fav").click();
  await expect.poll(() => storeValue<string[]>(page, "(s) => s.settings.favorites ?? []")).toContain(id);
  await expect(tab(page, "tiers")).toHaveAttribute("aria-current", "page");
  // The tile opens the build.
  await tile.click();
  await expect(tab(page, "build")).toHaveAttribute("aria-current", "page");
  expect(await storeValue<string>(page, "(s) => s.explore.champion")).toBe(id);
});

test("Tiers tab: the mode tab follows a change of the app's mode", async ({ start }) => {
  const page = await start();
  await openTiers(page);
  await modeTabs(page).getByRole("tab", { name: "Arena" }).click();
  await expect(modeTabs(page).getByRole("tab", { name: "Arena" })).toHaveAttribute("aria-selected", "true");
  await act(page, "setMode", "sr");
  await expect(modeTabs(page).getByRole("tab", { name: "Summoner's Rift" })).toHaveAttribute("aria-selected", "true");
});

/**
 * Store a fake previous-patch snapshot of a mode's tier list (win rates nudged up / down), then
 * reload so the app reads it like a tierHistory.json kept from an earlier patch.
 */
async function seedPreviousPatch(page: Page, mode: string) {
  await act(page, "loadTierList", mode);
  await expect.poll(() => storeValue<string>(page, `(s) => s.tierLists.${mode}?.status`)).toBe("ok");
  await page.evaluate((m) => {
    type Row = { championKey: string; tier: string; winRate: number; position?: string };
    const s = (window as unknown as { __nexis: { getState: () => { tierLists: Record<string, { rows: Row[]; patch?: string }> } } }).__nexis.getState();
    const tl = s.tierLists[m];
    const [maj, min] = (tl.patch ?? "16.23").split(".").map(Number);
    const nudge = (i: number) => (i % 3 === 0 ? -0.021 : i % 3 === 1 ? 0.013 : 0);
    const rows = tl.rows.map((r, i) => ({ id: r.championKey, tier: r.tier, wr: Math.round((r.winRate + nudge(i)) * 1e4) / 1e4, ...(r.position ? { pos: r.position } : {}) }));
    localStorage.setItem("nexis:tierHistory.json", JSON.stringify({ v: 1, modes: { [m]: [{ patch: `${maj}.${min - 1}`, at: Date.now() - 864e5 * 14, rows }] } }));
  }, mode);
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
}

test("Tiers tab: table shows the win-rate change since the previous patch", async ({ start }) => {
  const page = await start();
  await seedPreviousPatch(page, "mayhem");
  await openTiers(page);
  await page.getByRole("button", { name: "Table", exact: true }).click();
  const table = page.getByRole("table", { name: "Champion tiers" });
  const change = table.getByRole("columnheader", { name: "Change" });
  await expect(change).toBeVisible();
  await expect(table.locator("tbody .tl-delta-up").first()).toBeVisible();
  await expect(table.locator("tbody .tl-delta-down").first()).toBeVisible();
  await change.getByRole("button").click();
  await expect(change).toHaveAttribute("aria-sort", "descending");
  await expect(table.locator("tbody tr").first().locator(".tl-delta")).toHaveClass(/tl-delta-up/);
});

test("Tiers tab screenshots", async ({ start }) => {
  test.skip(!SHOTS, "TIER_SHOTS not set");
  test.setTimeout(120_000);
  mkdirSync(SHOTS!, { recursive: true });
  const page = await start();
  await seedPreviousPatch(page, "sr");
  for (const [theme, size] of [
    ["nexis", { width: 820, height: 560 }],
    ["nexis", { width: 1400, height: 900 }],
    ["light", { width: 820, height: 560 }],
    ["light", { width: 1400, height: 900 }],
  ] as const) {
    await act(page, "updateTheme", { preset: theme });
    await page.setViewportSize(size);
    await act(page, "setTab", "home");
    await openTiers(page);
    await modeTabs(page).getByRole("tab", { name: "Mayhem" }).click();
    await page.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Tiers", exact: true }).click();
    await page.getByRole("group", { name: "Class" }).getByRole("button", { name: "All classes" }).click();
    await expect(page.locator(".tl-row .tl-champ").first()).toBeVisible();
    const tag = `${theme}-${size.width}`;
    await page.screenshot({ path: `${SHOTS}/tiers-${tag}.png` });
    await modeTabs(page).getByRole("tab", { name: "Summoner's Rift" }).click();
    await expect(page.getByRole("group", { name: "Role" })).toBeVisible();
    await expect(page.locator(".tl-row .tl-champ").first()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/sr-tiers-${tag}.png` });
    await page.getByRole("button", { name: "Table", exact: true }).click();
    await page.getByRole("table", { name: "Champion tiers" }).getByRole("columnheader", { name: "Win" }).getByRole("button").click();
    await page.screenshot({ path: `${SHOTS}/sr-table-${tag}.png` });
    await page.getByRole("group", { name: "Class" }).getByRole("button", { name: "Mage" }).click();
    await page.screenshot({ path: `${SHOTS}/sr-table-mage-${tag}.png` });
  }
});
