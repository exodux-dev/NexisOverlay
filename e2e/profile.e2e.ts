// Profile tab: header totals, matches by day with awards, the match page (Back keeps your place),
// champion pool, form, streamer mode and "View in Profile" from the post-game summary.

import type { Page } from "@playwright/test";
import { act, emit, expect, liveGame, storeValue, test } from "./support";

const tab = (page: Page, t: string) => page.locator(`[data-tab="${t}"]`);

type Rec = Record<string, unknown> & { id: string };

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/**
 * "Now" for these tests: today at noon local time, with the page's clock pinned to it. Games a few
 * minutes or a day ago then always land on the same days, whatever time the tests run (just after
 * midnight they used to fall into an extra day group).
 */
const NOW = (() => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d.getTime();
})();
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
});

/** A recorded game `ago` ms before now. */
function rec(id: string, ago: number, o: Partial<Rec> = {}): Rec {
  return {
    id,
    date: new Date(NOW - ago).toISOString(),
    champion: "Ahri",
    result: "Win",
    kills: 6,
    deaths: 3,
    assists: 12,
    durationSec: 1100,
    items: [6655, 3020, 4645],
    augments: ["Eureka", "Draw Your Sword"],
    enemies: ["Zed", "Lux"],
    gameMode: "KIWI",
    teamKills: 40,
    patch: "16.23",
    ...o,
  };
}

/** Three games today (one perfect), two yesterday, two older imported ones (patch 16.22, Rift). */
const sample = (): Rec[] => [
  rec("g1", 2 * MIN, { kills: 9, deaths: 0, assists: 21, champion: "Ahri" }),
  rec("g2", 3 * MIN, { result: "Lose", kills: 2, deaths: 7, assists: 9, champion: "Lux" }),
  rec("g3", 4 * MIN, { kills: 5, deaths: 2, assists: 8 }),
  rec("g4", DAY + 30 * MIN, { result: "Lose", champion: "Jinx", gameMode: "ARAM", augments: [] }),
  rec("g5", DAY + 60 * MIN, { champion: "Lux" }),
  rec("g6", 9 * DAY, { champion: "Jinx", gameMode: "CLASSIC", augments: [], enemies: [], source: "client", cs: 260, durationSec: 1800, patch: "16.22", teamKills: undefined, stats: { totalDamageDealtToChampions: 28400, goldEarned: 13100, visionScore: 31, largestMultiKill: 3, totalMinionsKilled: 230 } }),
  rec("g7", 10 * DAY, { result: "Lose", champion: "Jinx", gameMode: "CLASSIC", augments: [], enemies: [], source: "client", patch: "16.22", teamKills: undefined }),
];

async function openProfile(page: Page, records: Rec[] = sample()) {
  await act(page, "importHistory", records);
  await tab(page, "history").click();
}

const me = { myRiotId: "You#NA1", myRegion: "na" };

test("Profile header: your name, region and totals; streamer mode hides the name", async ({ start }) => {
  const page = await start({ settings: me });
  await openProfile(page);
  const head = page.locator(".pf-head");
  await expect(head.locator(".pf-name")).toHaveText(/^You#NA1\s*NA$/);
  const totals = head.locator(".pf-totals");
  await expect(totals).toContainText("Games7");
  await expect(totals).toContainText("W-L4-3");
  await expect(totals).toContainText("57.1%");
  await expect(totals).toContainText("ARAM: Mayhem");
  await expect(head.getByRole("button", { name: "Copy OP.GG link" })).toBeVisible();
  await expect(head.getByRole("button", { name: "Manage history" })).toBeVisible();
  await act(page, "updateSettings", { streamerMode: true });
  await expect(head.locator(".pf-name")).toContainText("Name hidden");
  await expect(head).not.toContainText("You#NA1");
});

test("Copy OP.GG link: the toast leaves the link out in streamer mode", async ({ start, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await start({ settings: { ...me, streamerMode: true } });
  await openProfile(page);
  await page.locator(".pf-head").getByRole("button", { name: "Copy OP.GG link" }).click();
  const toast = page.locator(".toast").filter({ hasText: "OP.GG link copied" });
  await expect(toast).toBeVisible();
  await expect(toast).not.toContainText("op.gg/");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("op.gg/lol/summoners/na/You-NA1");
});

test("Overview: matches grouped by day with the day's record, awards and augment icons", async ({ start }) => {
  const page = await start({ settings: me });
  await openProfile(page);
  const days = page.locator(".pf-day");
  await expect(days).toHaveCount(4);
  // Today: 2W 1L, KDA (16 + 38) / 9 = 6.0.
  await expect(days.first().locator(".pf-day-head")).toHaveText("Today · 2W 1L (67%) · 6.0 KDA");
  await expect(days.nth(1).locator(".pf-day-head")).toHaveText(/^Yesterday · 1W 1L \(50%\)/);
  await expect(days.first().locator(".hi-match")).toHaveCount(3);
  const first = days.first().locator(".hi-match").first();
  await expect(first).toHaveClass(/hi-match-win/);
  await expect(first.locator(".pf-award-perfect")).toHaveText("Perfect game");
  await expect(first.locator(".pf-award-teamPlayer")).toBeVisible();
  await expect(first.locator(".pf-aug-icon")).toHaveCount(2);
  await expect(first.locator(".hi-m-kda")).toContainText("Perfect KDA");
  await expect(days.first().locator(".hi-match").nth(1)).toHaveClass(/hi-match-loss/);
  // The imported Rift game: CS/min and its multi-kill.
  const rift = days.nth(2).locator(".hi-match").first();
  await expect(rift.locator(".hi-m-kda")).toContainText("8.7 CS/min");
  await expect(rift.locator(".pf-award-triple")).toHaveText("Triple kill");
  await expect(rift.locator(".pf-award-farmer")).toHaveText("Farmer");
  await expect(rift.locator(".hi-src")).toHaveText("Imported");
});

test("Overview filters: mode, result, champion and imported games", async ({ start }) => {
  const page = await start({ settings: me });
  await openProfile(page);
  const cards = page.locator(".hi-match");
  await expect(cards).toHaveCount(7);
  await page.getByRole("radiogroup", { name: "Game mode" }).getByRole("radio", { name: "Rift" }).click();
  await expect(cards).toHaveCount(2);
  await page.getByRole("radiogroup", { name: "Result" }).getByRole("radio", { name: "Wins" }).click();
  await expect(cards).toHaveCount(1);
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(cards).toHaveCount(7);
  await page.getByRole("button", { name: "Champion", exact: true }).click();
  await page.getByRole("listbox", { name: "Champion" }).getByRole("option", { name: /^Lux/ }).click();
  await expect(cards).toHaveCount(2);
  await page.getByRole("button", { name: "Reset filters" }).click();
  await page.getByRole("checkbox", { name: /Imported games/ }).uncheck();
  await expect(cards).toHaveCount(5);
});

test("Overview shows 30 games, then Show more", async ({ start }) => {
  const page = await start();
  await openProfile(page, Array.from({ length: 34 }, (_, i) => rec(`m${i}`, i * 3 * 60 * MIN, { result: i % 2 ? "Lose" : "Win" })));
  await expect(page.locator(".hi-match")).toHaveCount(30);
  await page.getByRole("button", { name: "Show more · 4 older games" }).click();
  await expect(page.locator(".hi-match")).toHaveCount(34);
});

test("Match page: overview and stats; Back returns to the same place with focus on the match", async ({ start, page: p }) => {
  await p.setViewportSize({ width: 1180, height: 600 });
  const page = await start({ settings: me });
  await openProfile(page, [...sample(), ...Array.from({ length: 12 }, (_, i) => rec(`old${i}`, (20 + i) * DAY))]);
  const scroller = page.locator("main.content");
  const target = page.locator('[data-match="g6"]');
  await target.scrollIntoViewIfNeeded();
  await scroller.evaluate((el) => el.scrollBy(0, 40));
  const before = await scroller.evaluate((el) => el.scrollTop);
  expect(before).toBeGreaterThan(100);
  await target.click();
  const match = page.locator(".pf-match");
  await expect(match.locator(".pf-mh-champ")).toHaveText("Jinx");
  await expect(match).toContainText("Patch 26.22");
  await expect(match.locator(".pf-award-triple")).toBeVisible();
  await expect(match.getByRole("heading", { name: "Final build" })).toBeVisible();
  await expect(match.getByRole("heading", { name: "Compared with your usual" })).toBeVisible();
  // Stats: only what the client recorded, grouped.
  await match.getByRole("tab", { name: "Stats" }).click();
  await expect(match.locator(".pf-stat-card .card-title")).toHaveText(["Combat", "Damage", "Income", "Vision", "Game"]);
  await expect(match.locator(".pf-stat-damage")).toContainText("Damage to champions28,400");
  await expect(match.locator(".pf-stat-vision")).toContainText("Vision score31");
  await expect(match).not.toContainText("Wards placed");
  await match.getByRole("button", { name: "Back to matches" }).click();
  await expect(target).toBeFocused();
  expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - before)).toBeLessThan(4);
});

test("Match page opens the post-game summary", async ({ start }) => {
  const page = await start();
  await openProfile(page);
  await page.locator('[data-match="g1"]').click();
  await page.getByRole("button", { name: "Open game summary" }).click();
  const dialog = page.getByRole("dialog").filter({ has: page.locator("#pg-title") });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".pf-award-perfect")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".pf-match")).toBeVisible();
});

test("Champion pool: grouped by mode, sorted by games; a tile filters the overview", async ({ start }) => {
  const page = await start();
  await openProfile(page);
  await page.getByRole("tab", { name: "Champion pool" }).click();
  const cards = page.locator(".pf-pool-card");
  await expect(cards.locator(".card-title")).toHaveText(["ARAM: Mayhem", "ARAM", "Summoner's Rift"]);
  await expect(cards.first().locator(".pf-tile .hi-champ-name")).toHaveText(["Ahri", "Lux"]);
  await expect(page.getByRole("heading", { name: "Your best augments" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your best items" })).toBeVisible();
  await page.getByRole("radiogroup", { name: "Game mode" }).getByRole("radio", { name: "Rift" }).click();
  await expect(cards).toHaveCount(1);
  await cards.locator(".pf-tile").first().click();
  await expect(page.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".hi-champ-filter .tb-style-value")).toHaveText("Jinx");
  await expect(page.locator(".hi-match")).toHaveCount(2);
});

test("Form: win rate or KDA chart with patch marks, and a by-patch table", async ({ start }) => {
  const page = await start();
  await openProfile(page);
  await page.getByRole("tab", { name: "Form" }).click();
  const chart = page.locator(".pf-form-card svg[role=img]");
  await expect(chart).toHaveAttribute("aria-label", /Rolling win rate/);
  await expect(page.locator(".pf-patch-mark")).toHaveCount(1);
  await chart.hover();
  const tip = page.locator(".hi-chart-tip");
  await expect(tip).toBeVisible();
  // The tooltip stays inside the chart, below the card's title line, at both ends of the chart.
  const head = await page.locator(".pf-form-card .card-title").first().boundingBox();
  const box = (await chart.boundingBox())!;
  for (const fx of [0.05, 0.95]) {
    await page.mouse.move(box.x + box.width * fx, box.y + box.height / 2);
    const t = (await tip.boundingBox())!;
    expect(t.y).toBeGreaterThanOrEqual(head!.y + head!.height);
    expect(t.x).toBeGreaterThanOrEqual(box.x - 1);
    expect(t.x + t.width).toBeLessThanOrEqual(box.x + box.width + 1);
    if (process.env.PROFILE_SHOTS) await page.screenshot({ path: `${process.env.PROFILE_SHOTS}/form-tip-${fx}.png` });
  }
  await page.getByRole("radio", { name: "KDA" }).click();
  await expect(chart).toHaveAttribute("aria-label", /KDA per game/);
  await expect(page.locator(".pf-patch-table tbody tr")).toHaveCount(2);
  await expect(page.locator(".pf-patch-table tbody tr").first()).toContainText("26.23");
});

test("post-game summary shows awards, and View in Profile opens that match", async ({ start }) => {
  const page = await start();
  await act(page, "importHistory", sample());
  const g1 = await storeValue<Rec>(page, "(s) => s.history.find((m) => m.id === 'g1')");
  await page.evaluate((r) => (window as unknown as { __nexis: { devHooks: { set: (p: unknown) => void } } }).__nexis.devHooks.set({ postGame: r }), g1);
  const dialog = page.getByRole("dialog").filter({ has: page.locator("#pg-title") });
  await expect(dialog.locator(".pf-award-perfect")).toHaveText("Perfect game");
  await dialog.getByRole("button", { name: "View in Profile" }).click();
  await expect(dialog).toBeHidden();
  await expect(tab(page, "history")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".pf-match .pf-mh-champ")).toHaveText("Ahri");
  await page.getByRole("button", { name: "Back to matches" }).click();
  await expect(page.locator('[data-match="g1"]')).toBeFocused();
});

test("a live game is recorded with your team's kills and the patch", async ({ start }) => {
  const page = await start();
  await emit(page, "live-game", { ...liveGame(), events: { Events: [{ EventName: "GameEnd", Result: "Win" }] } });
  await expect.poll(() => storeValue<number>(page, "(s) => s.history.length")).toBe(1);
  const r = await storeValue<{ teamKills?: number; patch?: string }>(page, "(s) => s.history[0]");
  expect(r.teamKills).toBeGreaterThan(0);
  expect(r.patch).toMatch(/^\d+\.\d+$/);
});

test("Profile in Spanish and Portuguese", async ({ start }) => {
  const page = await start({ settings: { ...me, language: "es" } });
  await openProfile(page);
  await expect(page.getByRole("tab", { name: "Pool de campeones" })).toBeVisible();
  await expect(page.locator(".pf-day-head").first()).toHaveText(/^Hoy · 2V 1D/);
  await expect(page.locator(".pf-award-perfect").first()).toHaveText("Partida perfecta");
  await act(page, "updateSettings", { language: "pt" });
  await tab(page, "history").click();
  await expect(page.locator(".pf-day-head").first()).toHaveText(/^Hoje · /);
  await expect(page.getByRole("tab", { name: "Forma" })).toBeVisible();
});

test("empty Profile offers importing past games or a backup", async ({ start }) => {
  const page = await start();
  await tab(page, "history").click();
  await expect(page.getByText("No games recorded yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Import past games" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Import a backup" })).toBeVisible();
});
