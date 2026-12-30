// Smoke tests: one pass through every main surface of the app with network fixtures in place.
// Fast and deterministic — they assert structure (things render, flows connect), not numbers.

import type { Page } from "@playwright/test";
import { encodeBuild } from "../src/engine/shareCode";
import { MIGRATED, PLAYERS_FIRST, act, champSelect, emit, expect, liveGame, storeValue, test } from "./support";

const tab = (page: Page, t: string) => page.locator(`[data-tab="${t}"]`);
const MODE_NAMES: Record<string, string> = { auto: "Auto-detect", mayhem: "ARAM: Mayhem", aram: "ARAM", arena: "Arena", sr: "Summoner's Rift" };
/** Pick a game mode from the top-bar dropdown. */
const modeSelect = (page: Page) => ({
  selectOption: async (mode: string) => {
    await page.getByRole("button", { name: "Game mode" }).click();
    const label = page.locator(".dd-opt-label").getByText(MODE_NAMES[mode], { exact: true });
    await page.getByRole("listbox", { name: "Game mode" }).getByRole("option").filter({ has: label }).click();
  },
});

test("boots to Home without errors", async ({ start }) => {
  const page = await start();
  await expect(tab(page, "home")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("combobox", { name: "Search champions" })).toBeVisible();
  await expect(page.locator(".nav-version")).toHaveText("Patch 26.23");
});

test("champion search opens Build with the build strip and spells", async ({ start }) => {
  const page = await start();
  await page.getByRole("combobox", { name: "Search champions" }).fill("ahr");
  await page.getByRole("option", { name: /Ahri/ }).click();
  await expect(tab(page, "build")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".order-card .order .slot-icon").first()).toBeVisible();
  await expect(page.locator(".order-source")).toContainText("HexMayhem");
  // No game on: the build shows the starting items itself, so no shop card repeating them.
  await expect(page.locator(".cp-ov-start")).toBeVisible();
  await expect(page.locator(".shop-card")).toHaveCount(0);
  // ARAM: Mayhem shows summoner spells only, no runes.
  await expect(page.getByRole("region", { name: "Summoner spells" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Runes and summoner spells" })).toHaveCount(0);
});

test("mode switch changes the stats provider", async ({ start }) => {
  const page = await start();
  await act(page, "setExploreChampion", "Ahri");
  await act(page, "setTab", "build");
  // "Using <provider>" chip in the data source bar above the build.
  const source = page.locator(".view-build .data-source-bar");
  for (const [mode, label] of [
    ["mayhem", "Using HexMayhem"],
    ["aram", "Using OP.GG"],
    ["sr", "Using OP.GG"],
    ["arena", "Using OP.GG"],
  ] as const) {
    await modeSelect(page).selectOption(mode);
    await expect(source).toContainText(label);
    await expect(page.locator(".order-card .order .slot-icon").first()).toBeVisible();
    const status = await storeValue<string>(page, `(s) => { const v = Object.entries(s.web.champions).find(([k]) => k.startsWith("${mode}:"))?.[1]; return typeof v === "string" ? v : "ok"; }`);
    expect(status, `${mode} stats`).toBe("ok");
  }
});

/** Champ select before you lock in: your slot hovers `hover` (championPickIntent), or nothing. */
const hovering = (hover = 0) => ({ ...champSelect, myTeam: champSelect.myTeam.map((m, i) => (i === 0 ? { ...m, championId: 0, championPickIntent: hover } : m)) });

test("top menu bar: sections in one row, keyboard reachable, current one marked", async ({ start }) => {
  const page = await start();
  const bar = page.getByRole("navigation", { name: "Sections" });
  await expect(bar).toBeVisible();
  // Home · Champions · Augments · Guide · Tiers · Profile · Overlays, then Settings on the right.
  await expect(bar.locator(".mb-main > .mb-item")).toHaveText(["Home", "Champions", "Augments", "Guide", "Tiers", "Profile", "Overlays"]);
  await expect(tab(page, "settings")).toBeVisible();
  // One row: every section sits on the same line, under the title bar.
  const tops = await bar.locator(".mb-main > .mb-item, .mb-right .mb-item").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  // No Live game entry while nothing is on.
  await expect(tab(page, "live")).toHaveCount(0);
  await tab(page, "build").click();
  await expect(tab(page, "build")).toHaveAttribute("aria-current", "page");
  await expect(tab(page, "home")).not.toHaveAttribute("aria-current", "page");
  // Keyboard: Tab to a section, Enter opens it.
  await tab(page, "tiers").focus();
  await page.keyboard.press("Enter");
  await expect(tab(page, "tiers")).toHaveAttribute("aria-current", "page");
  await tab(page, "history").click();
  await expect(tab(page, "history")).toHaveAttribute("aria-current", "page");
});

test("top menu bar: a narrow window moves what doesn't fit into More", async ({ start, page: p }) => {
  // The minimum window size, with longer Portuguese labels and the largest UI scale.
  await p.setViewportSize({ width: 820, height: 560 });
  const page = await start({ settings: { language: "pt", theme: { preset: "nexis", accent: "", scale: 1.25, density: "comfortable", badgeScale: 1, radius: 2 } } });
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "champ-select", champSelect);
  const bar = page.getByRole("navigation", { name: "Seções" });
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  // Nothing spills out of the window: the bar fits, the rest is in the More menu if needed.
  const width = await bar.evaluate((el) => el.scrollWidth);
  expect(width).toBeLessThanOrEqual(820);
  const right = await bar.locator(".mb-right").evaluate((el) => el.getBoundingClientRect().right);
  expect(right).toBeLessThanOrEqual(820);
  const more = bar.getByRole("button", { name: /Mais/ });
  await expect(more).toBeVisible();
  {
    await more.focus();
    await page.keyboard.press("ArrowDown");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    const first = menu.getByRole("menuitem").first();
    await expect(first).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(more).toBeFocused();
    await more.click();
    const last = menu.getByRole("menuitem").last();
    const target = await last.getAttribute("data-tab");
    await last.click();
    expect(await storeValue<string>(page, "(s) => s.tab")).toBe(target);
    await expect(more).toHaveClass(/active/);
  }
  // Every section (Live game + seven) is reachable: shown in the bar or listed under More.
  const shown = await bar.locator(".mb-main > .mb-item[data-tab]").count();
  let listed = 0;
  if (await more.count()) {
    await more.click();
    listed = await page.getByRole("menu").getByRole("menuitem").count();
    await page.keyboard.press("Escape");
  }
  expect(shown + listed).toBe(8);
});

test("champ select opens the Live game page: your team, your build, pick options", async ({ start }) => {
  const page = await start();
  await expect(tab(page, "live")).toHaveCount(0);
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "champ-select", champSelect);
  // A "Live game" entry first in the menu bar, opened automatically, with a live dot.
  const live = tab(page, "live");
  await expect(live).toHaveAttribute("aria-current", "page");
  await expect(live).toContainText("Live game");
  await expect(live.locator(".mb-live-dot.is-on")).toBeVisible();
  await expect(page.locator(".mb-main > .mb-item").first()).toHaveAttribute("data-tab", "live");
  // Your team: five cards with a damage bar each, and the team's damage split.
  const view = page.locator(".view-live");
  await expect(view.locator(".lt-cs .lp-card")).toHaveCount(5);
  await expect(view.locator(".lt-cs .lp-me")).toContainText("Ahri");
  await expect(view.locator(".lt-cs .lt-split .tc-dmg")).toBeVisible();
  await expect(page.locator(".tb-champ-name")).toHaveText("Ahri");
  // Locked in: your build.
  const build = page.getByRole("region", { name: "Your build" });
  await expect(build).toContainText("Ahri");
  await expect(build.locator(".order-card")).toBeVisible();
  // Pick options: the pick helper with the team comp.
  await page.getByRole("tab", { name: "Pick options" }).click();
  const helper = page.getByRole("region", { name: "Pick helper" });
  await expect(helper).toBeVisible();
  await expect(helper.locator('[aria-label="Team composition"]')).toBeVisible();
  // The Champions (build) page keeps the build; its "Pick helper" button comes back here.
  await tab(page, "build").click();
  await expect(page.locator(".view-build .order-card")).toBeVisible();
  await expect(page.getByRole("region", { name: "Pick helper" })).toHaveCount(0);
  await page.locator(".cs-to-helper").click();
  await expect(live).toHaveAttribute("aria-current", "page");
});

test("champ select: suggested picks until you hover, then the hovered champion's build", async ({ start }) => {
  const page = await start();
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "champ-select", hovering(0));
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  // Nothing hovered: suggestions, and your slot is still picking.
  await expect(page.getByRole("region", { name: "Pick helper" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your build" })).toHaveCount(0);
  await expect(page.locator(".lt-cs .lp-me")).toContainText("Picking");
  // Hover Ahri (id 103): her build right away, the card marked as a hover.
  await emit(page, "champ-select", hovering(103));
  const build = page.getByRole("region", { name: "Your build" });
  await expect(build).toContainText("Hovering");
  await expect(build).toContainText("Ahri");
  await expect(build.locator(".order-card")).toBeVisible();
  await expect(page.locator(".lt-cs .lp-me")).toContainText("Hovering");
  await expect(page.locator(".tb-champ-name")).toHaveText("Ahri");
  // Another hover (Zed, 238) switches the build; locking Ahri in shows "Your build".
  await emit(page, "champ-select", hovering(238));
  await expect(build).toContainText("Zed");
  await expect(page.locator(".tb-champ-name")).toHaveText("Zed");
  await emit(page, "champ-select", champSelect);
  await expect(build).toContainText("Your build");
  await expect(build).toContainText("Ahri");
});

test("the Live game entry goes away when champ select ends, and stays for the game", async ({ start }) => {
  const page = await start({ settings: PLAYERS_FIRST });
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "champ-select", champSelect);
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  // Dodge: back Home, no Live game entry.
  await emit(page, "champ-select", null);
  await expect(tab(page, "live")).toHaveCount(0);
  await expect(tab(page, "home")).toHaveAttribute("aria-current", "page");
  // Back in champ select: the entry is back; the game loading keeps you on it.
  await emit(page, "champ-select", champSelect);
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await emit(page, "client-info", { phase: "GameStart", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "champ-select", null);
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".live-wait")).toContainText("The game is loading");
  const game = liveGame();
  game.gameData.gameTime = 0;
  await emit(page, "live-game", game);
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".view-live .lt-game")).toBeVisible();
  // Game over: the entry goes and the page gives way to Home.
  await emit(page, "client-info", { phase: "EndOfGame", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "live-game-ended", null);
  await expect(tab(page, "live")).toHaveCount(0);
  await expect(tab(page, "home")).toHaveAttribute("aria-current", "page");
});

test("pick helper: clicking another option previews its build until you go back", async ({ start }) => {
  const page = await start();
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "champ-select", champSelect);
  await page.getByRole("tab", { name: "Pick options" }).click();
  const helper = page.getByRole("region", { name: "Pick helper" });
  await helper.locator(".csh-src-bench").first().click();
  // Pick options stays open (picking doesn't pull you to the build); the Build tab has the preview.
  await expect(helper).toBeVisible();
  await expect(page.getByRole("tab", { name: "Pick options" })).toHaveAttribute("aria-selected", "true");
  await emit(page, "champ-select", champSelect);
  await expect(helper).toBeVisible();
  await page.getByRole("tab", { name: "Build" }).click();
  const build = page.getByRole("region", { name: "Your build" });
  await expect(build).toContainText("Previewing");
  // The next champ-select update (same pick) keeps the preview.
  await emit(page, "champ-select", champSelect);
  await expect(build).toContainText("Previewing");
  await build.getByRole("button", { name: "Back to Ahri" }).click();
  await expect(build).toContainText("Your build");
  await expect(page.locator(".tb-champ-name")).toHaveText("Ahri");
});

test("pick bar rates the champion cards you're offered before you choose", async ({ start }) => {
  const page = await start();
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
  // "Pick your champion": no champion yet, two cards offered (Zed, Lux), no bench yet.
  const cards = { ...champSelect, myTeam: champSelect.myTeam.map((p) => (p.cellId === 0 ? { ...p, championId: 0 } : p)), benchChampions: [], subsetChampionIds: [238, 99] };
  await emit(page, "champ-select", cards);
  await emit(page, "mini-mode", true);
  const bar = page.getByRole("region", { name: "Pick bar" });
  const chips = bar.locator(".csm-chip:not(.csm-chip-skel)");
  // The two cards first (the stronger one marked), then teammates you could trade with later.
  await expect(chips.first()).toContainText("Take this card");
  await expect(bar.locator(".csm-me")).toContainText("Pick a card");
  await expect(chips.nth(1)).toContainText(/Weaker card|About even/);
  await expect(bar.getByText("Card", { exact: false }).first()).toBeVisible();
  await expect(bar.locator(".csm-best-tag")).toHaveCount(1);
  // Once you've chosen, the cards make way for the bench.
  await emit(page, "champ-select", { ...champSelect, subsetChampionIds: [238, 99] });
  await expect(bar.locator(".csm-me")).toContainText("Ahri");
  await expect(bar.getByText("Take this card")).toHaveCount(0);
});

test("pick bar over the client lists the best options and opens one", async ({ start }) => {
  const page = await start();
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "champ-select", champSelect);
  await emit(page, "mini-mode", true);
  const bar = page.getByRole("region", { name: "Pick bar" });
  await expect(bar).toBeVisible();
  await expect(bar.locator(".csm-me")).toContainText("Ahri");
  const chips = bar.locator(".csm-chip:not(.csm-chip-skel)");
  await expect(chips.first()).toBeVisible();
  // Bench + teammates (you excluded), at most five.
  const n = await chips.count();
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(5);
  // A full-size window (Windows restored the overlay's old size) doesn't blow the bar up: it stays
  // bar-shaped and every option fits on screen.
  const vw = page.viewportSize()!.width;
  const box = (await bar.boundingBox())!;
  expect(box.height).toBeLessThanOrEqual(250);
  for (let i = 0; i < n; i++) expect((await chips.nth(i).boundingBox())!.x + 20).toBeLessThan(vw);
  await expect(bar.locator(".csm-verdict").first()).not.toBeEmpty();
  const name = (await chips.first().locator(".csm-chip-name").textContent()) ?? "";
  await chips.first().click();
  // Expands to the full overlay on that champion's build.
  await expect(page.getByRole("region", { name: "Pick bar" })).toHaveCount(0);
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Your build" })).toContainText("Previewing");
  await expect(page.locator(".tb-champ-name")).toHaveText(name);
  // The full overlay offers a way back to the pick bar while champ select runs.
  await page.getByRole("button", { name: "Pick bar" }).click();
  await expect(page.getByRole("region", { name: "Pick bar" })).toBeVisible();
  // Not offered once champ select is over.
  await emit(page, "mini-mode", false);
  await emit(page, "champ-select", null);
  await expect(page.getByRole("button", { name: "Pick bar" })).toHaveCount(0);
});

test("live game shows the HUD mini panel and team power", async ({ start, context }) => {
  const game = liveGame();
  const page = await start({ settings: { ...PLAYERS_FIRST, hud: { showPower: true, showFarm: true, showStats: true, showNextItem: true, compact: false, slim: false } } });
  await emit(page, "live-game", game);
  // The Live game page: players first (both teams, their damage split), team power, then your build.
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  const view = page.locator(".view-live");
  await expect(view.locator(".lt-game .lt-ally .lp-card")).toHaveCount(5);
  await expect(view.locator(".lt-game .lt-enemy .lp-card")).toHaveCount(5);
  await expect(view.locator(".lt-game .lt-split")).toHaveCount(2);
  await expect(view.locator(".lt-ally .lp-me")).toContainText("Ahri");
  // Section tabs, players first: one section shows at a time.
  const tabs = view.getByRole("tablist", { name: "Live game sections" }).getByRole("tab");
  await expect(tabs).toHaveText(["Players", "Build", "Threats & intel"]);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".tp-card")).toBeVisible();
  await expect(page.locator(".tp-card")).toContainText("Team power");
  await expect(view.locator("#live-build")).toHaveCount(0);
  await view.getByRole("tab", { name: "Build" }).click();
  await expect(view.locator("#live-build .order-card")).toBeVisible();
  await expect(view.locator(".lt-game")).toHaveCount(0);
  // Arrow keys move between the tabs.
  await page.keyboard.press("ArrowRight");
  await expect(view.getByRole("tab", { name: "Threats & intel" })).toHaveAttribute("aria-selected", "true");
  await expect(view.locator("#live-details")).toBeVisible();
  // The chosen tab is kept when you come back from another page during the game.
  await tab(page, "tiers").click();
  await tab(page, "live").click();
  await expect(view.getByRole("tab", { name: "Threats & intel" })).toHaveAttribute("aria-selected", "true");
  await view.getByRole("tab", { name: "Players" }).click();

  // The in-game HUD window (separate webview: ?view=hud) gets the same events.
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await emit(page, "live-game", game);
  await expect(hud.locator(".nl-hud")).toBeVisible();
  await expect(hud.locator(".nl-power")).toBeVisible();
  // Farming: 44 CS at 12:22 (Mayhem: no role target, so no color / goal).
  await expect(hud.locator(".nl-farm")).toContainText("3.6");
  await expect(hud.locator(".nl-farm")).toContainText("44 CS");
  await expect(hud.locator(".nl-farm-goal")).toHaveCount(0);
  // Stats table: you vs the game average.
  await expect(hud.locator(".nl-stats")).toContainText("KDA");
  // Level vs the lobby isn't shown, and BUY only appears when you can shop (dead / game start).
  await expect(hud.locator(".nl-stats")).not.toContainText("LVL");
  await expect(hud.locator(".nl-stats")).not.toContainText("BUY");
  // League's shop opens (read from the screen): what to buy shows, then hides again.
  await emit(page, "shop-open", true);
  await expect(hud.locator(".nl-stats")).toContainText("BUY");
  await emit(page, "shop-open", false);
  await expect(hud.locator(".nl-stats")).not.toContainText("BUY");
});

test("augment offer (Mayhem) shows ranked augments", async ({ start }) => {
  const page = await start();
  await emit(page, "live-game", liveGame());
  const offer = ["Back To Basics", "Clown College", "Draw Your Sword"];
  await emit(page, "augment-scan", {
    ok: true,
    scan: { millis: 40, lines: offer.map((text, i) => ({ text, x: 200 + i * 300, y: 300, w: 180, h: 24 })) },
  });
  // Shown at the top of the Live game page; no jump to another tab.
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".view-live > .live-offers")).toBeVisible();
  const cards = page.locator("article.offer");
  await expect(cards).toHaveCount(3);
  await expect(cards.locator(".grade-big")).toHaveCount(3);
  await expect(page.locator(".offer-best .ribbon")).toHaveText("#1 Pick");
  const names = await page.locator(".offer-name").allInnerTexts();
  expect([...names].sort()).toEqual([...offer].sort());
  // The offer sits above the players and the build.
  const order = await page.locator(".view-live > *").evaluateAll((els) => els.map((e) => e.className || e.id));
  expect(order.findIndex((c) => c.includes("live-offers"))).toBeLessThan(order.findIndex((c) => c.includes("live-sec")));
});

test("augment offers never switch tabs: the bar on other pages says cards are up", async ({ start }) => {
  const page = await start();
  await emit(page, "live-game", liveGame());
  await tab(page, "history").click();
  await emit(page, "augment-scan-started", null);
  await emit(page, "augment-scan", {
    ok: true,
    scan: { millis: 40, lines: ["Back To Basics", "Clown College", "Draw Your Sword"].map((text, i) => ({ text, x: 200 + i * 300, y: 300, w: 180, h: 24 })) },
  });
  await expect.poll(() => storeValue<string[]>(page, "(s) => s.offered")).toHaveLength(3);
  await expect(tab(page, "history")).toHaveAttribute("aria-current", "page");
  // The Live game entry carries a badge, and the return bar points at the offer.
  await expect(tab(page, "live").locator(".mb-badge")).toHaveText("3");
  const bar = page.locator(".live-banner");
  await expect(bar).toContainText("Augments offered");
  await bar.getByRole("button", { name: "Return to game" }).click();
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".live-offers article.offer")).toHaveCount(3);
  // The backend's "navigate to augments" after a hotkey scan lands on the Live game page in a game.
  await tab(page, "tiers").click();
  await emit(page, "navigate", "augments");
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
});

test("Live game order setting: build first (the default) puts your build above the players", async ({ start }) => {
  // An install still on the old default (players first) moves to build first once.
  const page = await start({ settings: { liveOrder: "players" } });
  await tab(page, "settings").click();
  const order = page.getByRole("radiogroup", { name: "Live game order" });
  await expect(order.getByRole("radio", { name: "Build first" })).toHaveAttribute("aria-checked", "true");
  await order.getByRole("radio", { name: "Players first" }).click();
  expect(await storeValue<string>(page, "(s) => s.settings.liveOrder")).toBe("players");
  await order.getByRole("radio", { name: "Build first" }).click();
  expect(await storeValue<string>(page, "(s) => s.settings.liveOrder")).toBe("build");
  await emit(page, "live-game", liveGame());
  await tab(page, "live").click();
  // Build first: the Build tab comes first and opens by default.
  const tabs = page.getByRole("tablist", { name: "Live game sections" }).getByRole("tab");
  await expect(tabs).toHaveText(["Build", "Players", "Threats & intel"]);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".view-live #live-build")).toBeVisible();
});

// Arena "Stat Anvil" cards (modelled on a real screenshot): "<Stat> Shard" titles, the grey
// "Stat Anvil" label and value lines whose icon glyph OCR reads as junk. Coordinates are 0..1.
const statAnvilScan = (auto: boolean) => {
  const at = (text: string, cx: number, cy: number, w = 0.2) => ({ text, x: cx - w / 2, y: cy - 0.015, w, h: 0.03 });
  return {
    ok: true,
    ...(auto ? { auto: true } : {}),
    scan: {
      millis: 40,
      lines: [
        at("Attack Damage Shard", 0.18, 0.46),
        at("Stat Anvil", 0.18, 0.5, 0.06),
        at("+@ 35 Attack Damage.", 0.18, 0.56, 0.13),
        at("Ability Power Shard", 0.49, 0.46),
        at("Stat Anvil", 0.49, 0.5, 0.06),
        at("+@ 50 Ability Power.", 0.49, 0.56, 0.13),
        at("Unbreakable Shard", 0.81, 0.46),
        at("Stat Anvil", 0.81, 0.5, 0.06),
        at("+O 30 Armor.", 0.81, 0.56, 0.08),
        at("+© 30 Magic Resist.", 0.81, 0.6, 0.11),
      ],
    },
  };
};

test("stat offer (Stat Anvil) shows the stat pick for your champion", async ({ start, context }) => {
  const page = await start();
  await emit(page, "live-game", liveGame()); // Ahri: ability power first
  await emit(page, "augment-scan", statAnvilScan(false));
  // On the Live game page first…
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  const live = page.locator(".live-offers .stat-pick-card");
  await expect(live.locator("article.stat-offer")).toHaveCount(3);
  await expect(live.locator(".offer-best .offer-name")).toHaveText("Ability Power Shard");
  // …and on the Augments page with the scan result and the priority list.
  await tab(page, "augments").click();
  const panel = page.locator(".stat-pick-card");
  await expect(panel.locator("article.stat-offer")).toHaveCount(3);
  await expect(panel.locator(".offer-best .offer-name")).toHaveText("Ability Power Shard");
  await expect(panel.locator(".stat-pick-best")).toContainText("Take Ability Power Shard");
  await expect(page.locator(".scan-ok")).toContainText("Found 3 stat options");
  // Priority list for the champion, and nothing recorded as an augment.
  await expect(page.locator(".stat-priority li").first()).toContainText("Ability Power");
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
  expect(await storeValue<string[]>(page, "(s) => s.offered")).toEqual([]);

  // HUD window: background detection draws a badge per stat card, the best one marked.
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await emit(page, "live-game", liveGame());
  await emit(page, "augment-scan", statAnvilScan(true));
  const badges = hud.locator(".nl-stat-badges .nl-badge");
  await expect(badges).toHaveCount(3);
  await expect(hud.locator(".nl-stat-badges .nl-best .nl-name")).toHaveText("Ability Power Shard");
  // The cards close: the badges go away.
  await emit(page, "augment-scan", { ok: true, auto: true, scan: { millis: 40, lines: [] } });
  await emit(page, "augment-scan", { ok: true, auto: true, scan: { millis: 40, lines: [] } });
  await expect(hud.locator(".nl-stat-badges")).toHaveCount(0);
});

test("game end shows the post-game summary with timeline", async ({ start }) => {
  const page = await start();
  await emit(page, "client-info", { phase: "InProgress", gameMode: "KIWI", queueId: 2400 });
  // Replay a short game through the Live Client API events: items bought over time, then GameEnd.
  await page.evaluate((base) => {
    const prog: Array<[number, number[]]> = [[0, [1056, 2003]], [240, [1056, 1052]], [540, [6655, 1001]], [690, [6655, 3020]], [930, [6655, 3020, 4645]], [1200, [6655, 3020, 4645, 3089]]];
    const end = 1300;
    const snap = (t: number, ended = false) => {
      const g = structuredClone(base) as unknown as { allPlayers: Array<{ items: unknown[]; level: number; scores: Record<string, number> }>; gameData: { gameTime: number }; events: unknown };
      g.gameData.gameTime = t;
      const me = g.allPlayers[0];
      me.items = prog.filter(([pt]) => pt <= t).at(-1)![1].map((itemID) => ({ itemID, displayName: String(itemID) }));
      me.level = Math.min(18, 1 + Math.floor(t / 95));
      me.scores = { kills: Math.floor(t / 180), deaths: Math.floor(t / 400), assists: Math.floor(t / 150), creepScore: Math.floor(t / 20), wardScore: 0 };
      g.events = { Events: ended ? [{ EventName: "GameEnd", Result: "Win" }] : [] };
      return g;
    };
    const fire = (d: unknown) => window.dispatchEvent(new CustomEvent("nexis:live-game", { detail: d }));
    for (let t = 1.5; t < end; t += 10) fire(snap(t));
    fire(snap(end, true));
  }, liveGame());
  const dialog = page.getByRole("dialog").filter({ has: page.locator("#pg-title") });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("#pg-title")).toBeVisible();
  await expect(dialog.locator(".gtl-plot svg[role=img]")).toBeVisible();
  const samples = await storeValue<number>(page, "(s) => s.history.at(-1)?.timeline?.samples.length ?? 0");
  expect(samples).toBeGreaterThan(5);
  // A lost poll, then the end screen answering again: the game isn't recorded twice.
  const count = await storeValue<number>(page, "(s) => s.history.length");
  await emit(page, "live-game-ended", null);
  await page.evaluate((base) => {
    const g = structuredClone(base) as unknown as { allPlayers: Array<{ items: unknown[]; level: number; scores: Record<string, number> }>; gameData: { gameTime: number }; events: unknown };
    g.gameData.gameTime = 1300;
    const me = g.allPlayers[0];
    me.items = [6655, 3020, 4645, 3089].map((itemID) => ({ itemID, displayName: String(itemID) }));
    me.level = 14;
    me.scores = { kills: Math.floor(1300 / 180), deaths: Math.floor(1300 / 400), assists: Math.floor(1300 / 150), creepScore: 65, wardScore: 0 };
    g.events = { Events: [{ EventName: "GameEnd", Result: "Win" }] };
    window.dispatchEvent(new CustomEvent("nexis:live-game", { detail: g }));
  }, liveGame());
  await page.waitForTimeout(500);
  expect(await storeValue<number>(page, "(s) => s.history.length")).toBe(count);
  // Shareable recap image (PNG).
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save image" }).click();
  const png = await download;
  expect(png.suggestedFilename()).toMatch(/^nexis-[a-z]+-\d{4}-\d\d-\d\d-[a-z0-9]+\.png$/);
  const bytes = await (await import("node:fs")).promises.readFile((await png.path())!);
  expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  if (process.env.SHOT) await (await import("node:fs")).promises.writeFile(process.env.SHOT, bytes);
  // Esc closes the summary (and doesn't hide the overlay).
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // History: CS/min from the recorded timeline (1 CS every 20 s → 3.0).
  await tab(page, "history").click();
  await expect(page.locator(".hi-sum-cs")).toContainText("3.0");
  await expect(page.locator(".hi-m-kda").first()).toContainText("3.0 CS/m");
});

test("settings sections render, including mocked diagnostics", async ({ start }) => {
  const page = await start();
  await tab(page, "settings").click();
  for (const s of ["general", "hotkeys", "appearance", "overlay", "detection", "data", "about"]) {
    await page.locator(`[data-section="${s}"]`).click();
    await expect(page.locator(`[data-section="${s}"]`)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(`.sx-page.settings-${s}`).locator(".sg-group, .card").first()).toBeVisible();
  }
  await page.locator('[data-section="diagnostics"]').click();
  await expect(page.locator(".diag-row").first()).toBeVisible();
  await expect(page.locator(".diag-log")).toContainText("Nexis started (e2e)");
  await expect(page.locator(".diag-row[data-diag=\"lcu\"]")).toContainText("Connected");
  await expect(page.locator(".diag-row", { hasText: "Hotkeys" })).toContainText("1/2 registered");
  await expect(page.locator('.diag-row[data-diag="hud"]')).toContainText("Hidden (suspended)");
  await expect(page.locator('.diag-row[data-diag="ocr"]')).toContainText("shop scans paused after 6 failures");
  await expect(page.locator('.diag-row[data-diag="ocr"]')).toContainText("they pause and retry");
});

test("tier list renders for each mode", async ({ start }) => {
  const page = await start();
  await tab(page, "tiers").click();
  for (const mode of ["mayhem", "aram", "sr", "arena"]) {
    await modeSelect(page).selectOption(mode);
    await expect(page.locator(".tl-row .tl-champ").first(), mode).toBeVisible();
    const status = await storeValue<string>(page, `(s) => s.tierLists["${mode}"]?.status`);
    expect(status, mode).toBe("ok");
  }
});

test("command palette (Ctrl+K) jumps to a champion build", async ({ start }) => {
  const page = await start();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await page.keyboard.type("ahri");
  await expect(palette.getByRole("option").first()).toContainText("Ahri");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(tab(page, "build")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".tb-champ-name")).toHaveText("Ahri");
});

test("Esc closes palette / clears search first, then hides the overlay", async ({ start }) => {
  const page = await start();
  // Count hide() calls (a no-op in the browser; the desktop app hides the window).
  await page.evaluate(() => {
    const w = window as unknown as { __hides: number; __nexis: { actions: { hide: () => void } } };
    w.__hides = 0;
    w.__nexis.actions.hide = () => void w.__hides++;
  });
  const hides = () => page.evaluate(() => (window as unknown as { __hides: number }).__hides);

  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeHidden();
  expect(await hides()).toBe(0);

  const search = page.getByRole("combobox", { name: "Search champions" });
  await search.fill("lux");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  expect(await hides()).toBe(0);

  await search.blur();
  await page.locator("body").press("Escape");
  await expect.poll(hides).toBe(1);
});

test("data source picker switches the recommendation and falls back", async ({ start }) => {
  const page = await start();
  await act(page, "setExploreChampion", "Ahri");
  await act(page, "setTab", "build");
  await modeSelect(page).selectOption("mayhem");
  const bar = page.locator(".view-build .data-source-bar");
  await expect(bar.getByRole("radio", { name: "Auto" })).toHaveAttribute("aria-checked", "true");
  await expect(bar).toContainText("Using HexMayhem");
  await bar.getByRole("radio", { name: "Baseline" }).click();
  await expect(bar).toContainText("Using Baseline");
  await expect(page.locator(".order-card .order .slot-icon").first()).toBeVisible();
  // No recorded games: "My games" falls back to Auto with a notice, never an empty build.
  await bar.getByRole("radio", { name: "My games" }).click();
  await expect(bar).toContainText("My games has no data for Ahri — using Auto");
  await expect(page.locator(".order-card .order .slot-icon").first()).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await bar.getByRole("radio", { name: "Auto" }).click();
  await expect(bar).toContainText("Using HexMayhem");
  // ARAM has no HexMayhem.
  await modeSelect(page).selectOption("aram");
  await expect(bar.getByRole("radio", { name: "HexMayhem" })).toHaveCount(0);
});

test("SR roles: click two teammates to swap, Team power follows, Reset restores", async ({ start }) => {
  const POS: Record<string, string> = {
    Ahri: "MIDDLE", Jinx: "BOTTOM", Leona: "UTILITY", Lux: "JUNGLE", Darius: "TOP",
    Soraka: "UTILITY", Aatrox: "TOP", Vladimir: "JUNGLE", Zed: "MIDDLE", Malphite: "BOTTOM",
  };
  const game = liveGame() as ReturnType<typeof liveGame> & { allPlayers: Array<{ championName: string; position?: string }> };
  game.gameData.gameMode = "CLASSIC";
  for (const p of game.allPlayers) p.position = POS[p.championName];
  const page = await start();
  await emit(page, "live-game", game);
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await page.getByRole("tab", { name: "Threats & intel" }).click();
  const roles = page.locator(".roles-card");
  const row = (lane: string) => roles.locator(".rb-row", { has: page.locator(".rb-lane", { hasText: new RegExp(`^${lane}$`) }) });
  const chip = (name: string) => roles.getByRole("button", { name: new RegExp(`^${name}`) });
  await expect(row("Jungle")).toContainText("Vladimir");
  // Vladimir then Zed: they swap (Vladimir Mid, Zed Jungle).
  await chip("Vladimir").click();
  await expect(chip("Ahri")).toBeDisabled(); // other team can't be swapped with
  await chip("Zed").click();
  await expect(row("Mid")).toContainText("Vladimir");
  await expect(row("Jungle")).toContainText("Zed");
  // Team power (Players tab) follows. Lane rows are in LANES order (Top, Jungle, Mid, ...): Mid is now Ahri vs Vladimir.
  await page.getByRole("tab", { name: "Players" }).click();
  await expect(page.locator(".tp-lanes > li").nth(2)).toContainText("Vladimir");
  await expect(page.locator(".tp-lanes > li").nth(1)).toContainText("Zed");
  await page.getByRole("tab", { name: "Threats & intel" }).click();
  expect(await storeValue<string>(page, "(s) => s.settings.roleOverrides.roles['CHAOS:Vladimir']")).toBe("MIDDLE");
  // Your own role: Darius ↔ you.
  await chip("Darius").click();
  await chip("Ahri").click();
  await expect(row("Top")).toContainText("Ahri");
  await roles.getByRole("button", { name: "Reset" }).click();
  await expect(row("Jungle")).toContainText("Vladimir");
  await expect(row("Mid")).toContainText("Ahri");
  expect(await storeValue<unknown>(page, "(s) => s.settings.roleOverrides")).toBeNull();
});

test("role editor is hidden outside Summoner's Rift", async ({ start }) => {
  const page = await start({ settings: PLAYERS_FIRST });
  await emit(page, "live-game", liveGame());
  await expect(page.locator(".view-live .lt-game")).toBeVisible();
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await page.getByRole("tab", { name: "Threats & intel" }).click();
  await expect(page.locator(".view-live #live-details")).toBeVisible();
  await expect(page.locator(".roles-card")).toHaveCount(0);
});

test("keys typed right after Ctrl+K land in the palette, even on a slow machine", async ({ start }) => {
  const page = await start();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 20 });
  await page.keyboard.press("Control+k");
  await page.keyboard.type("ahri");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette.getByRole("textbox", { name: "Search commands" })).toHaveValue("ahri");
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
});

test("HUD shows a pick reminder for ~8 s when augment cards are detected", async ({ start, context }) => {
  const page = await start();
  const hud = await context.newPage();
  await hud.clock.install();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await emit(page, "live-game", liveGame());
  const offer = ["Back To Basics", "Clown College", "Draw Your Sword"];
  const scan = { ok: true, auto: true, scan: { millis: 40, lines: offer.map((text, i) => ({ text, x: 200 + i * 300, y: 300, w: 180, h: 24 })) } };
  // Background detection needs the same cards twice in a row.
  await emit(page, "augment-scan", scan);
  await emit(page, "augment-scan", scan);
  const reminder = hud.locator(".nl-pick-reminder");
  await expect(reminder).toContainText("Mark your augment pick");
  await expect(reminder).toContainText("`");
  await hud.clock.fastForward(5000);
  await expect(reminder).toHaveClass(/nl-in/);
  await hud.clock.fastForward(4000);
  await expect(reminder).toHaveCount(0);
});

test("HUD Minimal / Standard / Full preset", async ({ start }) => {
  const page = await start();
  await tab(page, "settings").click();
  await page.locator('[data-section="overlay"]').click();
  const preset = page.getByRole("radiogroup", { name: "HUD preset" });
  // Minimal (the tiny stats table) is the default.
  await expect(preset.getByRole("radio", { name: "Minimal" })).toHaveAttribute("aria-checked", "true");
  await preset.getByRole("radio", { name: "Standard" }).click();
  await expect(preset.getByRole("radio", { name: "Standard" })).toHaveAttribute("aria-checked", "true");
  expect(await storeValue<Record<string, boolean>>(page, "(s) => s.settings.hud")).toMatchObject({ slim: true, showNextItem: true, showStats: false, compact: false });
  await preset.getByRole("radio", { name: "Minimal" }).click();
  await expect(preset.getByRole("radio", { name: "Minimal" })).toHaveAttribute("aria-checked", "true");
  expect(await storeValue<Record<string, boolean>>(page, "(s) => s.settings.hud")).toMatchObject({ compact: true, showStats: true, showBuildPath: false, showThreats: false, showNextItem: false, showSkillOrder: false });
  await preset.getByRole("radio", { name: "Full" }).click();
  expect(await storeValue<boolean>(page, "(s) => s.settings.hud.showBuildPath")).toBe(true);
  expect(await storeValue<boolean>(page, "(s) => s.settings.hud.showTips")).toBe(true);
});

test("detects the augment pick from the screen and shows it on the HUD", async ({ start, context }) => {
  const scanOf = (names: string[]) => ({ ok: true, auto: true, scan: { millis: 40, lines: names.map((text, i) => ({ text, x: 200 + i * 300, y: 300, w: 180, h: 24 })) } });
  const offer = ["Back To Basics", "Clown College", "Draw Your Sword"];
  // Main window: records the pick. The HUD window is open (the first seconds after it opens are
  // its initial sync, not a pick).
  const page = await start();
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await emit(page, "live-game", liveGame());
  await hud.waitForTimeout(3200);
  await emit(page, "augment-scan", scanOf(offer));
  // Mayhem: the picked card is read alone, then the screen closes and stays closed (~1 s).
  await emit(page, "augment-scan", scanOf(["Clown College"]));
  await emit(page, "augment-scan", scanOf([]));
  await page.waitForTimeout(1100);
  await emit(page, "augment-scan", scanOf([]));
  await expect.poll(() => storeValue<string[]>(page, "(s) => s.myAugments")).toContain("Clown College");
  // HUD window: the main window's view carries the list, and it shows "✓ Picked".
  await expect(hud.locator(".nl-picked")).toContainText("Picked Clown College");
});

test("share a build code and import one", async ({ start, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await start();
  await act(page, "setExploreChampion", "Ahri");
  await act(page, "setTab", "build");
  await page.getByRole("button", { name: "Share" }).click();
  const code = await page.evaluate(() => navigator.clipboard.readText());
  expect(code).toMatch(/^NX1-/);
  // Import a friend's Jinx ARAM code.
  const friend = encodeBuild({ champion: "Jinx", mode: "aram", choice: { core: "3031,3094,3036" } });
  await page.getByRole("button", { name: "Paste code" }).click();
  await page.getByRole("textbox", { name: "Build code" }).fill(friend);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect.poll(() => storeValue<unknown>(page, "(s) => s.settings.buildChoices['aram:Jinx']")).toEqual({ core: "3031,3094,3036" });
  expect(await storeValue<string>(page, "(s) => s.explore.champion")).toBe("Jinx");
});

test("streamer mode hides player names on the Live game page", async ({ start }) => {
  const page = await start({ settings: PLAYERS_FIRST });
  await emit(page, "live-game", liveGame());
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  const view = page.locator(".view-live");
  await expect(view).toContainText("Powder");
  await act(page, "updateSettings", { streamerMode: true });
  await expect(view).not.toContainText("Powder");
  await expect(view).not.toContainText("#NA1");
  await view.getByRole("tab", { name: "Threats & intel" }).click();
  await expect(view).not.toContainText("Powder");
  await expect(view).toContainText("Jinx player");
});

test("history exports as CSV and copies for a spreadsheet", async ({ start, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await start();
  const rec = { id: "e2e-1", date: "2026-11-20T21:05:00Z", champion: "Ahri", result: "Win", kills: 9, deaths: 2, assists: 11, durationSec: 1230, items: [], augments: ["Eureka"], enemies: ["Zed"], gameMode: "KIWI" };
  await act(page, "importHistory", [rec]);
  await tab(page, "history").click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Manage history" }).click();
  await page.getByRole("menuitem", { name: /Export CSV/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^nexis-history-\d{4}-\d\d-\d\d\.csv$/);
  const csv = await (await import("node:fs")).promises.readFile((await file.path())!, "utf8");
  expect(csv).toContain("Date,Mode,Champion,Result");
  expect(csv).toContain("ARAM: Mayhem,Ahri,Win,9,2,11");
  await page.getByRole("button", { name: "Manage history" }).click();
  await page.getByRole("menuitem", { name: /Copy for spreadsheet/ }).click();
  const tsv = await page.evaluate(() => navigator.clipboard.readText());
  expect(tsv.split("\n")[1].split("\t").slice(1, 4)).toEqual(["ARAM: Mayhem", "Ahri", "Win"]);
});

test("clearing history asks first and needs the checkbox", async ({ start }) => {
  const page = await start();
  const rec = { id: "e2e-c", date: "2026-11-20T21:05:00Z", champion: "Ahri", result: "Win", kills: 1, deaths: 1, assists: 1, durationSec: 900, items: [], augments: [], enemies: [], gameMode: "KIWI" };
  await act(page, "importHistory", [rec]);
  await tab(page, "history").click();
  await page.getByRole("button", { name: "Manage history" }).click();
  await page.getByRole("menuitem", { name: /Clear history/ }).click();
  const dialog = page.getByRole("alertdialog", { name: "Clear match history" });
  await expect(dialog).toContainText("can't be undone");
  const del = dialog.getByRole("button", { name: "Delete history" });
  await expect(del).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await del.click();
  await expect(dialog).toBeHidden();
  expect(await storeValue<number>(page, "(s) => s.history.length")).toBe(0);
});

test("history imports past games from the League client, and can hide them", async ({ start, context }) => {
  await context.addInitScript(() => {
    const g = (id: number, win: boolean, champ: number, mode: string) => ({ gameId: id, gameCreation: Date.parse("2026-11-20T20:00:00Z") + id * 3600_000, gameDuration: 1100, gameMode: mode, participants: [{ championId: champ, stats: { win, kills: 4, deaths: 3, assists: 9, item0: 3020, totalMinionsKilled: 30 } }] });
    (window as unknown as { __NEXIS_LCU__: unknown }).__NEXIS_LCU__ = {
      status: () => ({ connected: true }),
      matchHistory: ({ beg }: { beg: number }) => ({ games: { games: beg === 0 ? [g(1, true, 103, "KIWI"), g(2, false, 222, "ARAM")] : [] } }),
    };
  });
  const page = await start();
  await tab(page, "history").click();
  await page.getByRole("button", { name: "Import past games" }).click();
  await expect(page.locator(".hi-match")).toHaveCount(2);
  await expect(page.locator(".hi-src").first()).toHaveText("Imported");
  // Importing again adds nothing.
  await page.getByRole("button", { name: "Manage history" }).click();
  await page.getByRole("menuitem", { name: /Import past games/ }).click();
  await expect(page.getByText("No new games to import")).toBeVisible();
  expect(await storeValue<number>(page, "(s) => s.history.length")).toBe(2);
  // Champion filter.
  await page.getByRole("button", { name: "Champion", exact: true }).click();
  await page.getByRole("listbox", { name: "Champion" }).getByRole("option", { name: /^Ahri/ }).click();
  await expect(page.locator(".hi-match")).toHaveCount(1);
  // Hide imported games.
  await page.getByRole("checkbox", { name: /Imported games/ }).uncheck();
  await expect(page.getByText("No games match these filters")).toBeVisible();
  // Only imported games and they're hidden: Reset filters brings them back.
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(page.locator(".hi-match")).toHaveCount(2);
});

test("augments marked in one game don't carry into the next", async ({ start }) => {
  const page = await start();
  await emit(page, "live-game", liveGame());
  await act(page, "takeAugment", "Eureka");
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual(["Eureka"]);
  await emit(page, "live-game-ended", null);
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
  // Champ select for the next game starts clean too.
  await act(page, "takeAugment", "Draw Your Sword");
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "KIWI", queueId: 2400 });
  await emit(page, "champ-select", champSelect);
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
});

test("a game closed before the end screen (Alt+F4) is recovered from the client's match history", async ({ start, context }) => {
  await context.addInitScript(() => {
    (window as unknown as { __NEXIS_LCU__: unknown }).__NEXIS_LCU__ = {
      status: () => ({ connected: true }),
      matchHistory: () => ({
        games: { games: [{ gameId: 77, gameCreation: Date.now() - 16 * 60_000, gameDuration: 905, gameMode: "KIWI", participants: [{ championId: 103, stats: { win: true, kills: 7, deaths: 2, assists: 12, item0: 3020 } }] }] },
      }),
    };
  });
  const page = await start();
  const game = liveGame();
  game.gameData.gameTime = 900;
  await emit(page, "live-game", game);
  await act(page, "takeAugment", "Eureka");
  // No GameEnd event: the game just disappears.
  await emit(page, "live-game-ended", null);
  await expect.poll(() => storeValue<number>(page, "(s) => s.history.length"), { timeout: 12_000 }).toBe(1);
  const rec = await storeValue<{ result: string; kills: number; augments: string[]; source?: string }>(page, "(s) => s.history[0]");
  expect(rec).toMatchObject({ result: "Win", kills: 7, augments: ["Eureka"] });
  expect(rec.source).toBeUndefined();
  expect(await storeValue<boolean>(page, "(s) => !!s.postGame")).toBe(true);
});

test("What's new shows once after an update", async ({ start }) => {
  const page = await start({ settings: { __whatsNew: true } });
  const dialog = page.getByRole("dialog", { name: "What's new in Nexis" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Got it" }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await page.waitForTimeout(300);
  await expect(dialog).toHaveCount(0);
});

test("HUD layout per mode follows the mode switch", async ({ start }) => {
  const page = await start({ settings: { mode: "mayhem", hudPerMode: true } });
  const compact = () => storeValue<boolean>(page, "(s) => s.settings.hud.compact");
  await act(page, "updateSettings", { hud: { ...(await storeValue<Record<string, unknown>>(page, "(s) => s.settings.hud")), compact: true } });
  await modeSelect(page).selectOption("aram");
  await expect.poll(() => storeValue<boolean>(page, "(s) => !!s.settings.hudByMode.mayhem")).toBe(true);
  await act(page, "updateSettings", { hud: { ...(await storeValue<Record<string, unknown>>(page, "(s) => s.settings.hud")), compact: false } });
  await modeSelect(page).selectOption("mayhem");
  await expect.poll(compact).toBe(true);
  await modeSelect(page).selectOption("aram");
  await expect.poll(compact).toBe(false);
});

test("Summoner's Rift role picker loads that role's build", async ({ start }) => {
  const page = await start();
  await act(page, "setExploreChampion", "Ahri");
  await act(page, "setTab", "build");
  await modeSelect(page).selectOption("sr");
  const role = page.getByRole("radiogroup", { name: "Role" });
  await expect(role.getByRole("radio", { name: /^Auto/ })).toHaveAttribute("aria-checked", "true");
  await role.getByRole("radio", { name: "Top" }).click();
  await expect.poll(() => storeValue<string>(page, "(s) => s.settings.srRole")).toBe("top");
  await expect.poll(() => storeValue<boolean>(page, "(s) => typeof s.web.champions['sr:Ahri:top'] === 'object'")).toBe(true);
  await expect(page.locator(".order-card .order .slot-icon").first()).toBeVisible();
  // Other modes have no roles.
  await modeSelect(page).selectOption("aram");
  await expect(page.getByRole("radiogroup", { name: "Role" })).toHaveCount(0);
});

test("Guide: champion search and All champions", async ({ start }) => {
  const page = await start();
  await act(page, "setTab", "guide");
  // No champion yet: the big search is the starting point.
  const search = page.getByRole("combobox", { name: "Search champions for a guide" });
  await expect(search).toBeVisible();
  await search.fill("jinx");
  await page.keyboard.press("Enter");
  await expect(page.locator(".gd-hero-name")).toContainText("Jinx");
  // All champions opens the grid; closing it goes back to the search.
  await page.getByRole("button", { name: "All champions" }).click();
  const grid = page.getByRole("dialog", { name: "Show the guide for…" });
  await expect(grid).toBeVisible();
  await grid.getByRole("button", { name: "Close" }).click();
  await expect(grid).toBeHidden();
  await expect(search).toBeVisible();
  // Picking from the grid switches the guide.
  await page.getByRole("button", { name: "All champions" }).click();
  await page.keyboard.type("Ahri");
  await page.keyboard.press("Enter");
  await expect(page.locator(".gd-hero-name")).toContainText("Ahri");
});

test("Guide start page: full champion grid with class filter, typed filter and tiers", async ({ start }) => {
  const page = await start();
  await act(page, "setTab", "guide");
  const grid = page.getByRole("list", { name: "Champions" });
  const tiles = grid.getByRole("listitem");
  const total = await storeValue<number>(page, "(s) => s.data.champions.length");
  await expect(tiles).toHaveCount(total);
  // The mode's tier list puts tier badges on the tiles (HexMayhem fixture for ARAM: Mayhem).
  await expect(grid.locator(".tl-badge").first()).toBeVisible();
  // The class dropdown narrows the grid to Riot's class tag.
  await page.locator(".tl-class-filter .dd-trigger").click();
  await page.getByRole("option", { name: "Marksman", exact: true }).click();
  const marksmen = await storeValue<number>(page, "(s) => s.data.champions.filter((c) => c.tags.includes('Marksman')).length");
  await expect(tiles).toHaveCount(marksmen);
  await expect(grid.getByRole("listitem", { name: "Jinx guide" })).toBeVisible();
  await expect(grid.getByRole("listitem", { name: "Malphite guide" })).toHaveCount(0);
  // Typing in the search filters the grid too.
  await page.locator(".tl-class-filter .dd-trigger").click();
  await page.getByRole("option", { name: "All classes", exact: true }).click();
  await page.getByRole("combobox", { name: "Search champions for a guide" }).fill("jinx");
  await expect(tiles.first()).toHaveAccessibleName("Jinx guide");
  await expect.poll(() => tiles.count()).toBeLessThan(total);
  // Sorting by name puts the grid in alphabetical order.
  await page.getByRole("combobox", { name: "Search champions for a guide" }).fill("");
  await page.getByRole("radiogroup", { name: "Sort champions" }).getByRole("radio", { name: "Name" }).click();
  const names = await grid.locator(".gd-tile-name").allInnerTexts();
  expect(names.slice(0, 5)).toEqual([...names].sort((a, b) => a.localeCompare(b)).slice(0, 5));
  // A tile opens that champion's guide.
  await grid.getByRole("listitem", { name: "Ahri guide" }).click();
  await expect(page.locator(".gd-hero-name")).toContainText("Ahri");
});

test("Guide champion page: hero, abilities with Data Dragon text, Riot tips and side panels", async ({ start }) => {
  const page = await start();
  await act(page, "setExploreChampion", "Ahri");
  await act(page, "setTab", "guide");
  const hero = page.locator(".gd-hero");
  await expect(hero.locator(".gd-hero-name")).toContainText("the Nine-Tailed Fox");
  await expect(hero.locator(".tl-badge")).toBeVisible();
  const abilities = page.locator(".gd-abils-card");
  await expect(abilities.locator(".gd-abil")).toHaveCount(5);
  await expect(abilities).toContainText("Orb of Deception");
  await expect(abilities).toContainText("Cooldown");
  await expect(abilities.locator(".gd-abil-desc").first()).not.toBeEmpty();
  await expect(page.locator(".gd-rtips")).toContainText("Playing against Ahri");
  await expect(page.locator(".gd-glance")).toContainText("Magic damage");
  await expect(page.locator(".gd-profile")).toContainText("Strengths");
  // ARAM: Mayhem has augments: the best ones for the champion are listed with a grade.
  await expect(page.locator(".gd-augs .gd-aug").first()).toBeVisible();
  await page.locator(".gd-buildprev").getByRole("button", { name: "Full build" }).click();
  await expect(page.locator('[data-tab="build"]')).toHaveAttribute("aria-current", "page");
});

test("Augments: Look for next lists the best picks left per rarity", async ({ start }) => {
  const page = await start();
  await act(page, "setExploreChampion", "Ahri");
  await modeSelect(page).selectOption("mayhem");
  await act(page, "setTab", "augments");
  const card = page.locator(".lfn-card");
  await expect(card).toBeVisible();
  await expect(card.locator(".lfn-item").first()).toBeVisible();
  const first = (await card.locator(".lfn-name").first().innerText()).trim();
  // Taking it removes it from the list.
  await act(page, "takeAugment", first);
  await expect(card.locator(".lfn-name", { hasText: new RegExp(`^${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) })).toHaveCount(0);
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });
});

test("HUD opens a shop view while you're dead", async ({ start, context }) => {
  const page = await start({ settings: { ...MIGRATED, hud: { collapsed: true } } });
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  const game = liveGame() as ReturnType<typeof liveGame> & { allPlayers: Array<Record<string, unknown>> };
  await emit(page, "live-game", game);
  await expect(hud.locator(".nl-collapsed")).toBeVisible();
  game.allPlayers[0].isDead = true;
  game.allPlayers[0].respawnTimer = 12.4;
  await emit(page, "live-game", game);
  await expect(hud.locator(".nl-dead")).toHaveText("Dead · 13s · shop now");
  // The timer counts down on its own between the game's updates (which come every ~1.5 s).
  await expect(hud.locator(".nl-dead")).toHaveText("Dead · 11s · shop now", { timeout: 3500 });
  await expect(hud.locator(".nl-collapsed")).toHaveCount(0);
  await expect(hud.locator(".nl-sec").first()).toHaveClass(/nl-sec-shop/);
  game.allPlayers[0].isDead = false;
  await emit(page, "live-game", game);
  await expect(hud.locator(".nl-dead")).toHaveCount(0);
  await expect(hud.locator(".nl-collapsed")).toBeVisible();
});

test("hover text uses the styled tip, not the plain browser tooltip", async ({ start }) => {
  const page = await start();
  await act(page, "setExploreChampion", "Ahri");
  await act(page, "setTab", "build");
  // Stats loaded: the page doesn't reflow under the mouse any more.
  await expect(page.locator(".view-build .data-source-bar")).toContainText("Using HexMayhem");
  const share = page.getByRole("button", { name: "Share" });
  // Scrolled into view first: scrolling closes open tips.
  await share.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await share.hover();
  const tip = page.locator(".nx-tip");
  await expect(tip).toHaveText("Copy a code with this build's picks to share");
  await expect(share).not.toHaveAttribute("title", /.+/);
  await page.mouse.move(5, 700);
  await expect(tip).toHaveCount(0);
  // The title is given back when the mouse leaves (React keeps owning it).
  await expect(share).toHaveAttribute("title", "Copy a code with this build's picks to share");
  if (process.env.SHOT) {
    await share.hover();
    await expect(tip).toBeVisible();
    await page.screenshot({ path: process.env.SHOT, clip: { x: 500, y: 520, width: 680, height: 160 } });
  }
});

test("loading screen shows a game plan on the Live game page", async ({ start }) => {
  const page = await start({ settings: PLAYERS_FIRST });
  const game = liveGame();
  game.gameData.gameTime = 0;
  await emit(page, "live-game", game);
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  const card = page.locator(".gp-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Win condition");
  await expect(card).toContainText("First power spike");
  if (process.env.SHOT) await card.screenshot({ path: process.env.SHOT });
  // Later in the game it's gone.
  game.gameData.gameTime = 600;
  await emit(page, "live-game", game);
  await expect(card).toHaveCount(0);
});

test("champ select scouts teammates when their names are visible", async ({ start }) => {
  const page = await start({ settings: { champSelectFull: true } });
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "ARAM", queueId: 450, platformId: "NA1" });
  const named = {
    ...champSelect,
    myTeam: champSelect.myTeam.map((m, i) => ({ ...m, gameName: ["Me", "Powder", "Dawnbringer", "LadyOfLight", "Noxus Hand"][i], tagLine: "NA1", nameVisibilityType: "VISIBLE" })),
  };
  await emit(page, "champ-select", named);
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".view-live .sc-card")).toHaveCount(5);
  await expect(page.locator(".view-live")).toContainText("Powder");
  // Hidden names (ranked solo / duo): a short note instead.
  await emit(page, "champ-select", { ...named, myTeam: named.myTeam.map((m) => ({ ...m, nameVisibilityType: "HIDDEN" })) });
  await expect(page.locator(".cs-scout-hidden")).toContainText("hides teammate names");
});

test("scouting fills recent games from the League client's match history when OP.GG has none", async ({ start, context }) => {
  await context.addInitScript(() => {
    const ids: Record<string, string> = { "Powder#NA1": "00000000-0000-0000-0000-000000000001", "Dawnbringer#NA1": "00000000-0000-0000-0000-000000000002" };
    const game = (i: number) => ({
      gameId: 100 + i,
      gameCreation: Date.now() - (i + 1) * 3_600_000,
      gameDuration: 1100,
      gameMode: "ARAM",
      queueId: 450,
      participants: [{ championId: 222, stats: { win: i % 2 === 1, kills: 6, deaths: 5, assists: 9, firstBloodKill: i < 6 } }],
    });
    const calls: string[] = [];
    (window as unknown as { __lcuCalls: string[] }).__lcuCalls = calls;
    (window as unknown as { __NEXIS_LCU__: unknown }).__NEXIS_LCU__ = {
      puuid: ({ riotId }: { riotId: string }) => {
        calls.push(`puuid ${riotId}`);
        if (!ids[riotId]) throw new Error("player not found");
        return ids[riotId];
      },
      playerHistory: ({ puuid, count }: { puuid: string; count: number }) => {
        calls.push(`history ${puuid} ${count}`);
        // The second player's history is hidden.
        if (puuid.endsWith("2")) throw new Error("The League client refused the request (not authorised).");
        return { puuid, games: { games: Array.from({ length: 10 }, (_, i) => game(i)) } };
      },
    };
  });
  const page = await start({ settings: { champSelectFull: true } });
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "ARAM", queueId: 450, platformId: "NA1" });
  const named = {
    ...champSelect,
    myTeam: champSelect.myTeam.map((m, i) => ({ ...m, gameName: ["Me", "Powder", "Dawnbringer", "LadyOfLight", "Noxus Hand"][i], tagLine: "NA1", nameVisibilityType: "VISIBLE" })),
  };
  await emit(page, "champ-select", named);
  type P = { recent: Array<{ firstBlood?: boolean }>; recentSource?: string; source: string } | string;
  await expect.poll(() => storeValue<P>(page, '(s) => s.scout.profiles["Powder#NA1"]')).toMatchObject({ source: "lcu", recentSource: "lcu" });
  const powder = await storeValue<{ recent: Array<{ firstBlood?: boolean }> }>(page, '(s) => s.scout.profiles["Powder#NA1"]');
  expect(powder.recent).toHaveLength(10);
  // Hidden history / unknown player: no profile, no error shown.
  await expect.poll(() => storeValue<P>(page, '(s) => s.scout.profiles["Dawnbringer#NA1"]')).toBe("error");
  await expect.poll(() => storeValue<P>(page, '(s) => s.scout.profiles["LadyOfLight#NA1"]')).toBe("error");
  await expect(page.locator(".toast, [role=alert]").filter({ hasText: /League client|not found/ })).toHaveCount(0);
  // Rank unknown from the client's history (not "Unranked"); the first-blood tag shows.
  const card = page.locator(".view-live .sc-row, .view-live .sc-card").filter({ hasText: "Powder" }).first();
  await expect(card).toContainText("Usually gets first blood");
  await expect(card).not.toContainText("Unranked");
  const calls = await page.evaluate(() => (window as unknown as { __lcuCalls: string[] }).__lcuCalls);
  expect(calls).toContain("history 00000000-0000-0000-0000-000000000001 20");
});

test("champ select lists your best picks from your own games", async ({ start }) => {
  const page = await start({ settings: { champSelectFull: true } });
  const rec = (champion: string, result: string, i: number) => ({ id: `yp-${champion}-${i}`, date: "2026-11-20T21:05:00Z", champion, result, kills: 5, deaths: 3, assists: 9, durationSec: 1100, items: [], augments: [], enemies: [], gameMode: "ARAM" });
  await act(page, "importHistory", [rec("Jinx", "Win", 1), rec("Jinx", "Win", 2), rec("Jinx", "Lose", 3), rec("Lux", "Win", 4)]);
  await emit(page, "client-info", { phase: "ChampSelect", gameMode: "ARAM", queueId: 450, platformId: "NA1" });
  // Jinx is on the bench (id 222 is in the team list; use the bench for her).
  await emit(page, "champ-select", { ...champSelect, myTeam: champSelect.myTeam.filter((m) => m.championId !== 222), benchChampions: [{ championId: 222 }] });
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await page.getByRole("tab", { name: "Pick options" }).click();
  const card = page.locator(".ybp-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Jinx");
  await expect(card).toContainText("You're 2–1");
});

test("Duo partners: Arena partners from OP.GG synergies", async ({ start }) => {
  const page = await start();
  await act(page, "setExploreChampion", "Jinx");
  await modeSelect(page).selectOption("arena");
  await act(page, "setTab", "build");
  const card = page.locator(".duo-card");
  await expect(card).toBeVisible();
  await expect(card.locator(".duo-list li").first()).toBeVisible();
  await expect(card.locator(".duo-list li")).toHaveCount(5);
  // Rift: only for bot lane roles.
  await modeSelect(page).selectOption("sr");
  await page.getByRole("radiogroup", { name: "Role" }).getByRole("radio", { name: "ADC" }).click();
  await expect(card).toContainText("bot lane");
  await page.getByRole("radiogroup", { name: "Role" }).getByRole("radio", { name: "Mid" }).click();
  await expect(page.locator(".duo-card")).toHaveCount(0);
});

test("champion search guesses short names and typos", async ({ start }) => {
  const page = await start();
  const search = page.getByRole("combobox", { name: "Search champions" });
  for (const [q, name] of [["mf", "Miss Fortune"], ["tahm", "Tahm Kench"], ["yasou", "Yasuo"], ["shyv", "Shyvana"]] as const) {
    await search.fill(q);
    await expect(page.locator(".home-search-item").first()).toContainText(name);
  }
});

test("Build tab: type to pick a champion, or open the full list", async ({ start }) => {
  const page = await start();
  await act(page, "setTab", "build");
  const search = page.getByRole("combobox", { name: "Search champions for a build" });
  await search.fill("tahm");
  await page.keyboard.press("Enter");
  await expect.poll(() => storeValue<string>(page, "(s) => s.explore.champion")).toBe("TahmKench");
  await page.getByRole("button", { name: "All champions" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

/** Pick a stage from the menu bar's Demo menu ("Off" turns the demo off). */
async function demoStage(page: Page, name: string) {
  const pill = page.locator(".nav-demo");
  await pill.click();
  const menu = page.getByRole("menu", { name: "Demo stage" });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitemradio", { name, exact: true }).click();
  await expect(menu).toHaveCount(0);
}

test("Demo menu: each stage of a game, through the real paths, and Off leaves nothing behind", async ({ start }) => {
  const page = await start({ settings: PLAYERS_FIRST });
  const pill = page.locator(".nav-demo");
  await expect(pill).toHaveText("Demo");
  const view = page.locator(".view-live");
  const lastChampion = await storeValue<string>(page, "(s) => s.settings.lastChampion");

  // Champ select, picking: suggestions, your slot still picking, teammates scouted from sample profiles.
  await demoStage(page, "Champ select");
  await expect(pill).toContainText("Demo · Champ select");
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(view.locator(".lt-cs .lp-me")).toContainText("Picking");
  await expect(page.getByRole("region", { name: "Pick helper" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your build" })).toHaveCount(0);
  await expect(view.locator(".sc-card")).toHaveCount(5);
  expect(await storeValue<string>(page, "(s) => s.demoStage")).toBe("champselect");

  // The demo controls: hover a champion, lock it in, start over.
  const controls = page.getByRole("region", { name: "Demo controls" });
  await expect(controls).toContainText("Picking: nothing hovered");
  const lockIn = controls.getByRole("button", { name: "Lock in" });
  const reset = controls.getByRole("button", { name: "Reset" });
  await expect(lockIn).toBeDisabled();
  await expect(reset).toBeDisabled();
  const search = controls.getByRole("combobox", { name: "Hover a champion (demo)" });
  // Teammates' champions can't be hovered.
  await search.fill("jinx");
  await expect(controls.getByRole("option", { name: /Jinx/ })).toHaveCount(0);
  await search.fill("ahri");
  await page.keyboard.press("Enter");

  // Hovering Ahri: her build, marked as a hover.
  await expect(controls).toContainText("Hovering Ahri");
  const build = page.getByRole("region", { name: "Your build" });
  await expect(build).toContainText("Hovering");
  await expect(build).toContainText("Ahri");
  await expect(view.locator(".lt-cs .lp-me")).toContainText("Hovering");
  expect(await storeValue<unknown>(page, "(s) => ({ hover: s.champSelect.hover?.id, me: s.champSelect.me ?? null })")).toEqual({ hover: "Ahri", me: null });

  // Locked in: your build, your champion in the team (and its damage split).
  const teamBefore = await storeValue<number>(page, "(s) => s.champSelect.team.length");
  await lockIn.click();
  await expect(controls).toContainText("Locked in: Ahri");
  await expect(build).toContainText("Your build");
  await expect(view.locator(".lt-cs .lp-me")).toContainText("Ahri");
  expect(await storeValue<string>(page, "(s) => s.champSelect.me.id")).toBe("Ahri");
  expect(await storeValue<number>(page, "(s) => s.champSelect.team.length")).toBe(teamBefore + 1);
  await expect(lockIn).toBeDisabled();
  await expect(search).toHaveCount(0);

  // Reset: back to picking, nothing hovered.
  await reset.click();
  await expect(controls).toContainText("Picking: nothing hovered");
  await expect(view.locator(".lt-cs .lp-me")).toContainText("Picking");
  await expect(build).toHaveCount(0);
  expect(await storeValue<unknown>(page, "(s) => ({ hover: s.champSelect.hover ?? null, me: s.champSelect.me ?? null })")).toEqual({ hover: null, me: null });

  // Clicking a suggested pick hovers it in the demo.
  const option = page.getByRole("region", { name: "Pick helper" }).locator(".csh-opt").first();
  const optionName = (await option.locator(".csh-opt-title").textContent())!.trim();
  await option.click();
  await expect(controls).toContainText(`Hovering ${optionName}`);
  await expect(build).toContainText("Hovering");
  await lockIn.click();
  await expect(controls).toContainText(`Locked in: ${optionName}`);

  // Off from champ select: the sample session and its controls are gone, nothing saved.
  await demoStage(page, "Off");
  await expect(pill).toHaveText("Demo");
  await expect(controls).toHaveCount(0);
  expect(await storeValue<unknown>(page, "(s) => ({ stage: s.demoStage, cs: s.champSelect, history: s.history.length, last: s.settings.lastChampion, me: s.settings.myRiotId ?? null })")).toEqual({
    stage: null,
    cs: null,
    history: 0,
    last: lastChampion,
    me: null,
  });

  // Loading screen: both teams, a game plan, scouting tags from the sample profiles.
  await demoStage(page, "Loading screen");
  expect(await storeValue<unknown>(page, "(s) => s.champSelect")).toBeNull();
  await expect(view.locator(".lt-game .lt-ally .lp-card")).toHaveCount(5);
  await expect(view.locator(".lt-game .lt-enemy .lp-card")).toHaveCount(5);
  await expect(page.locator(".gp-card")).toBeVisible();
  await expect(view.locator(".lt-game .sc-tag").first()).toBeVisible();

  // In game: no offer up.
  await demoStage(page, "In game");
  await expect(pill).toContainText("Demo · In game");
  await expect(page.locator(".gp-card")).toHaveCount(0);
  await expect(view.locator(".live-offers")).toHaveCount(0);

  // Augment offer: three cards, the best one marked.
  await demoStage(page, "Augment offer");
  const offers = view.locator(".live-offers");
  await expect(offers.locator("article.offer:not(.stat-offer)")).toHaveCount(3);
  await expect(offers.locator(".offer-best")).toHaveCount(1);

  // Stat Anvil offer: three stat cards (Ahri: ability power), no augment cards.
  await demoStage(page, "Stat Anvil offer");
  await expect(offers.locator("article.stat-offer")).toHaveCount(3);
  await expect(offers.locator(".offer-best .offer-name")).toHaveText("Ability Power Shard");
  await expect(offers.locator("article.offer:not(.stat-offer)")).toHaveCount(0);
  expect(await storeValue<string[]>(page, "(s) => s.offered")).toEqual([]);

  // Dead: the sample game says so (the HUD shows the shop, see the HUD test).
  await demoStage(page, "Dead / shopping");
  await expect(pill).toContainText("Demo · Dead");
  expect(await storeValue<Record<string, unknown>>(page, "(s) => ({ demo: s.demo, stage: s.demoStage, stats: s.statCards.length, offered: s.offered.length })")).toEqual({ demo: true, stage: "dead", stats: 0, offered: 0 });

  // Post-game: the summary of a sample game, never added to History.
  await demoStage(page, "Post-game");
  const summary = page.getByRole("dialog");
  await expect(summary).toBeVisible();
  await expect(summary.locator(".pg-champ")).toHaveText("Ahri");
  await expect(summary).toContainText("Demo game: not saved to your match history.");
  expect(await storeValue<number>(page, "(s) => s.history.length")).toBe(0);
  await summary.getByRole("button", { name: "Close summary" }).click();
  await expect(summary).toHaveCount(0);
  // Closing the demo's summary ends the demo.
  await expect(pill).toHaveText("Demo");

  // Off from a game stage: everything the demo set is gone, nothing saved.
  await demoStage(page, "Augment offer");
  await demoStage(page, "Off");
  await expect(pill).toHaveText("Demo");
  await expect(tab(page, "home")).toHaveAttribute("aria-current", "page");
  const left = await storeValue<Record<string, unknown>>(
    page,
    "(s) => ({ demo: s.demo, stage: s.demoStage, cs: s.champSelect, offered: s.offered, stats: s.statCards, post: s.postGame, mine: s.myAugments, scout: Object.keys(s.scout.profiles).length, history: s.history.length, me: s.settings.myRiotId ?? null })",
  );
  expect(left).toEqual({ demo: false, stage: null, cs: null, offered: [], stats: [], post: null, mine: [], scout: 0, history: 0, me: null });
});

test("Demo menu works from the keyboard: arrows move, Enter picks, Esc closes", async ({ start }) => {
  const page = await start();
  const pill = page.locator(".nav-demo");
  await pill.focus();
  await page.keyboard.press("ArrowDown");
  const menu = page.getByRole("menu", { name: "Demo stage" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "Off", exact: true })).toBeFocused();
  await expect(menu.getByRole("menuitemradio", { name: "Off", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio", { name: "Champ select", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(pill).toBeFocused();
  // Enter on a stage picks it; reopening focuses (and checks) the current stage.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitemradio", { name: "Post-game" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(pill).toContainText("Demo · Dead");
  await pill.click();
  await expect(menu.getByRole("menuitemradio", { name: "Dead / shopping" })).toBeFocused();
  await expect(menu.getByRole("menuitemradio", { name: "Dead / shopping" })).toHaveAttribute("aria-checked", "true");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  expect(await storeValue<string>(page, "(s) => s.demoStage")).toBe("dead");
});

test("a real champ select or game ends the demo (and replaces its sample champ select)", async ({ start }) => {
  const page = await start({ settings: PLAYERS_FIRST });
  const pill = page.locator(".nav-demo");
  await demoStage(page, "In game");
  await expect(page.locator(".view-live .lt-game")).toBeVisible();
  await emit(page, "champ-select", champSelect);
  await expect.poll(() => storeValue<string | null>(page, "(s) => s.demoStage")).toBeNull();
  expect(await storeValue<boolean>(page, "(s) => s.demo")).toBe(false);
  await expect(pill).toHaveCount(0); // hidden during champ select
  await emit(page, "champ-select", null);
  await expect(pill).toBeVisible();

  // A demo champ select: a real one takes its place.
  await demoStage(page, "Champ select");
  await page.getByRole("combobox", { name: "Hover a champion (demo)" }).fill("ahri");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Demo controls" })).toContainText("Hovering Ahri");
  await emit(page, "champ-select", { ...champSelect, myTeam: champSelect.myTeam.map((m) => (m.cellId === 0 ? { ...m, championId: 238 } : m)) });
  await expect.poll(() => storeValue<string | null>(page, "(s) => s.demoStage")).toBeNull();
  expect(await storeValue<string>(page, "(s) => s.champSelect.me.id")).toBe("Zed");
  await expect(page.locator(".view-live .lt-cs .lp-me")).toContainText("Zed");
  await expect(page.getByRole("region", { name: "Demo controls" })).toHaveCount(0);
  await expect(pill).toHaveCount(0);
  await emit(page, "champ-select", null);

  // A real game ends a demo offer stage, and its sample offer goes with it.
  await demoStage(page, "Augment offer");
  await emit(page, "live-game", liveGame());
  await expect.poll(() => storeValue<string | null>(page, "(s) => s.demoStage")).toBeNull();
  expect(await storeValue<string[]>(page, "(s) => s.offered")).toEqual([]);
  await expect(pill).toHaveCount(0);
});

test("Demo: the HUD shows the dead / shopping stage", async ({ start, context }) => {
  const page = await start({ settings: { ...MIGRATED, hud: { collapsed: true } } });
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await expect(hud.locator(".nl-hud")).toHaveCount(0);
  // The main window's demo stage reaches the HUD window through its view.
  await act(page, "setDemoStage", "dead");
  await expect(hud.locator(".nl-dead")).toHaveText("Dead · 14s · shop now");
  await expect(hud.locator(".nl-sec").first()).toHaveClass(/nl-sec-shop/);
  if (process.env.SHOT) await hud.screenshot({ path: process.env.SHOT });
  await act(page, "setDemoStage", "game");
  await expect(hud.locator(".nl-dead")).toHaveCount(0);
  await act(page, "setDemoStage", null);
  await expect(hud.locator(".nl-collapsed")).toHaveCount(0);
  await expect(hud.locator(".nl-dead")).toHaveCount(0);
  expect(await storeValue<boolean>(hud, "(s) => s.view.demo")).toBe(false);
});

test("Home: Grow your pool suggests champions in your style", async ({ start }) => {
  const page = await start({ settings: { mode: "mayhem" } });
  const rec = (i: number, result: string) => ({ id: `pool-${i}`, date: "2026-11-20T21:05:00Z", champion: "Ahri", result, kills: 5, deaths: 3, assists: 9, durationSec: 1100, items: [], augments: ["Eureka"], enemies: [], gameMode: "KIWI" });
  await act(page, "importHistory", [rec(1, "Win"), rec(2, "Win"), rec(3, "Lose"), rec(4, "Win"), rec(5, "Win"), rec(6, "Lose")]);
  await act(page, "setTab", "home");
  const card = page.locator(".home-pool");
  await expect(card).toBeVisible();
  await expect(card.locator(".pool-item").first()).toBeVisible();
  await expect(card).not.toContainText(/^Ahri$/);
});

test("Home: Patch changes for you compares with the previous patch", async ({ start }) => {
  const page = await start({ settings: { favorites: ["Ahri"] } });
  const card = page.locator(".home-digest");
  await expect(card).toBeVisible();
  await expect(card).toContainText("26.23 vs 26.22");
  // The test copies of both patches are identical.
  await expect(card).toContainText("No changes to your favorites");
});

test("language: Spanish translates the menus and settings", async ({ start }) => {
  const page = await start();
  await tab(page, "settings").click();
  await page.getByRole("button", { name: "Language" }).click();
  await page.getByRole("option", { name: "Español" }).click();
  await expect(tab(page, "settings")).toContainText("Ajustes");
  await expect(tab(page, "home")).toContainText("Inicio");
  await expect(page.locator(".view-settings")).toContainText("Comportamiento del overlay");
  await expect(page.locator(".view-settings")).toContainText("Modo streamer");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.getByRole("button", { name: "Language" }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(tab(page, "settings")).toContainText("Settings");
});

test("Discord status settings: off by default, app ID validated", async ({ start }) => {
  const page = await start();
  await tab(page, "settings").click();
  const id = page.getByRole("textbox", { name: "Discord application ID" });
  await expect(id).toHaveValue("");
  expect(await storeValue<boolean>(page, "(s) => s.settings.discord.enabled")).toBe(false);
  await id.fill("abc");
  await expect(page.locator(".view-settings")).toContainText("doesn't look like an application ID");
  await id.fill("123456789012345678");
  await id.blur();
  await expect.poll(() => storeValue<string>(page, "(s) => s.settings.discord.appId")).toBe("123456789012345678");
});

test("About: check for updates reports a result", async ({ start }) => {
  const page = await start();
  await tab(page, "settings").click();
  await page.locator('[data-section="about"]').click();
  await page.getByRole("button", { name: "Check for updates" }).click();
  // Local dev builds skip the check; CI builds carry a real version and the test network blocks
  // GitHub, so either answer is a correct result here.
  await expect(page.locator(".view-settings")).toContainText(/Development build|Couldn't reach GitHub|newest build|newer build/);
});

test("in-game HUD follows the language", async ({ start, context }) => {
  const page = await start({ settings: { ...MIGRATED, language: "es", hud: { showStats: false, showNextItem: true, showSkillOrder: true, compact: false } } });
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await emit(page, "live-game", liveGame());
  await expect(hud.locator(".nl-hud")).toContainText(/COMPRAR YA|SIGUIENTE OBJETO/);
});

test("Build tab: '/' focuses the champion search", async ({ start }) => {
  const page = await start();
  await act(page, "setTab", "build");
  await page.locator("body").click({ position: { x: 5, y: 700 } });
  await page.keyboard.press("/");
  await expect(page.getByRole("combobox", { name: "Search champions for a build" })).toBeFocused();
});

test("a role picked by hand doesn't leak into the next champ select (same assigned role)", async ({ start }) => {
  const page = await start({ settings: { mode: "sr" } });
  const mid = { ...champSelect, myTeam: champSelect.myTeam.map((m, i) => (i === 0 ? { ...m, assignedPosition: "middle" } : m)) };
  await emit(page, "champ-select", mid);
  await emit(page, "champ-select", null);
  await act(page, "setSrRole", "support");
  await expect.poll(() => storeValue<string>(page, "(s) => s.settings.srRole")).toBe("support");
  await emit(page, "champ-select", mid);
  await expect.poll(() => storeValue<string>(page, "(s) => s.settings.srRole")).toBe("");
});

test("Build tab: type to add enemies", async ({ start }) => {
  const page = await start();
  await act(page, "setExploreChampion", "Ahri");
  await act(page, "setTab", "build");
  const add = page.getByRole("combobox", { name: "Add an enemy champion" });
  await add.fill("zed");
  await page.keyboard.press("Enter");
  await add.fill("mf");
  await page.keyboard.press("Enter");
  await expect.poll(() => storeValue<string[]>(page, "(s) => s.explore.enemies")).toEqual(["Zed", "MissFortune"]);
});

test("Settings search finds settings across tabs", async ({ start }) => {
  const page = await start();
  await tab(page, "settings").click();
  const search = page.getByRole("textbox", { name: "Search settings" });
  await search.fill("streamer");
  await expect(page.getByText("Streamer mode", { exact: true })).toBeVisible();
  await expect(page.getByText("Start hidden in the tray", { exact: true })).toBeHidden();
  await search.fill("badge position");
  await expect(page.getByText("Badge position", { exact: true })).toBeVisible();
  await search.fill("zzzzqq");
  await expect(page.locator(".view-settings")).toContainText("No settings match");
  await search.fill("");
  await expect(page.locator('[data-section="general"]')).toHaveAttribute("aria-selected", "true");
});

test("Detection & layout: screen reading, positions and calibration in one section", async ({ start }) => {
  const page = await start({ path: "/?settings=detection" });
  await tab(page, "settings").click();
  await expect(page.locator('[data-section="detection"]')).toHaveAttribute("aria-selected", "true");
  const body = page.locator(".sx-page.settings-detection");
  for (const label of ["Auto-detect augments", "Detect your pick", "Detect the shop", "Edit layout in game", "Badge position", "Preview on the game screen"])
    await expect(body.getByText(label, { exact: true }).first()).toBeVisible();
  await expect(body.getByRole("button", { name: "Test augment detection" })).toBeVisible();
  // Calibration numbers are folded away under Advanced.
  await expect(body.getByText("Region left", { exact: true })).toHaveCount(0);
  const adv = body.getByRole("button", { name: /Advanced/ });
  await expect(adv).toHaveAttribute("aria-expanded", "false");
  await adv.click();
  await expect(body.getByText("Region left", { exact: true })).toBeVisible();
  await expect(body.getByText("Ability bar: spacing", { exact: true })).toBeVisible();
  // Toggles save straight away.
  await body.getByRole("switch").first().click();
  expect(await storeValue<boolean>(page, "(s) => s.settings.autoDetectAugments")).toBe(false);
  // The HUD section links over here for positions.
  await page.locator('[data-section="overlay"]').click();
  await page.locator(".sx-page.settings-overlay").getByRole("button", { name: "Detection & layout" }).click();
  await expect(page.locator('[data-section="detection"]')).toHaveAttribute("aria-selected", "true");
});

test("Settings search opens Advanced rows and jumps to their section", async ({ start }) => {
  const page = await start();
  await tab(page, "settings").click();
  const search = page.getByRole("textbox", { name: "Search settings" });
  await search.fill("region left");
  const results = page.locator(".sx-results");
  await expect(results.getByText("Region left", { exact: true })).toBeVisible();
  await expect(results.getByText("Auto-detect augments", { exact: true })).toBeHidden();
  // Matches the longer explanation in the tooltip too.
  await search.fill("respawn time");
  await expect(results.getByText("Shop view while dead", { exact: true })).toBeVisible();
  await results.getByRole("button", { name: "In-game HUD" }).click();
  await expect(search).toHaveValue("");
  await expect(page.locator('[data-section="overlay"]')).toHaveAttribute("aria-selected", "true");
});

test("HUD fades during play and wakes when there's a reason to look", async ({ start, context }) => {
  const page = await start();
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  const game = liveGame() as ReturnType<typeof liveGame> & { activePlayer: Record<string, unknown> };
  game.gameData.gameTime = 600;
  game.activePlayer.currentGold = 0;
  delete game.activePlayer.abilities; // no live ability ranks: no "skill point waiting"
  await emit(page, "live-game", game);
  const wrap = hud.locator(".nl-hover");
  await expect(wrap).toHaveClass(/nl-idle/);
  // Enough gold for the next item: fully visible.
  game.activePlayer.currentGold = 5000;
  await emit(page, "live-game", game);
  await expect(wrap).not.toHaveClass(/nl-idle/);
});

test("HUD highlights the ability to level up next", async ({ start, context }) => {
  const page = await start({ settings: { ...MIGRATED, hud: { showStats: false, showNextItem: true, showSkillOrder: true, compact: false } } });
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  const game = liveGame() as ReturnType<typeof liveGame> & { activePlayer: Record<string, unknown> };
  // Level 11 with 10 points spent: one point waiting.
  game.activePlayer.abilities = { Q: { abilityLevel: 5 }, W: { abilityLevel: 1 }, E: { abilityLevel: 2 }, R: { abilityLevel: 2 } };
  await emit(page, "live-game", game);
  // Slim (default): just the key to level.
  const skill = hud.locator(".nl-skill");
  await expect(skill).toContainText("LEVEL UP");
  await expect(skill.locator(".nl-ab-hot")).toHaveCount(1);
  await expect(skill.locator(".nl-ab")).toHaveCount(1);
  // Point spent: the skill line goes away in the slim look.
  game.activePlayer.abilities = { Q: { abilityLevel: 5 }, W: { abilityLevel: 2 }, E: { abilityLevel: 2 }, R: { abilityLevel: 2 } };
  await emit(page, "live-game", game);
  await expect(hud.locator(".nl-skill")).toHaveCount(0);
});

test("HUD Full look shows Q W E R with the next one highlighted", async ({ start, context }) => {
  const page = await start({ settings: { ...MIGRATED, hud: { slim: false, showStats: false, showNextItem: true, showSkillOrder: true, compact: false } } });
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  const game = liveGame() as ReturnType<typeof liveGame> & { activePlayer: Record<string, unknown> };
  game.activePlayer.abilities = { Q: { abilityLevel: 5 }, W: { abilityLevel: 1 }, E: { abilityLevel: 2 }, R: { abilityLevel: 2 } };
  await emit(page, "live-game", game);
  const skill = hud.locator(".nl-skill");
  await expect(skill.locator(".nl-ab-hot")).toHaveCount(1);
  await expect(skill.locator(".nl-ab")).toHaveCount(4);
});

test("level-up arrow over League's ability bar when a point is waiting", async ({ start, context }) => {
  const page = await start();
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await hud.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  const game = liveGame() as ReturnType<typeof liveGame> & { activePlayer: Record<string, unknown> };
  game.activePlayer.abilities = { Q: { abilityLevel: 5 }, W: { abilityLevel: 1 }, E: { abilityLevel: 2 }, R: { abilityLevel: 2 } };
  await emit(page, "live-game", game);
  await expect(hud.locator(".nl-lvl-arrow")).toHaveCount(1);
  if (process.env.SHOT) await hud.screenshot({ path: process.env.SHOT });
  // The window can be small when the arrow first appears (the layer is still being sized): it must
  // follow the final size and sit on the ability bar, not float where the small window put it.
  for (const [w, h] of [[400, 240], [1600, 900]]) {
    await hud.setViewportSize({ width: w, height: h });
    const b = (await hud.locator(".nl-lvl-arrow").boundingBox())!;
    expect(b.y + b.height / 2).toBeGreaterThan(h * 0.9);
    expect(Math.abs(b.x + b.width / 2 - w * 0.463)).toBeLessThan(h * 0.06);
  }
  // Point spent: no arrow.
  game.activePlayer.abilities = { Q: { abilityLevel: 5 }, W: { abilityLevel: 2 }, E: { abilityLevel: 2 }, R: { abilityLevel: 2 } };
  await emit(page, "live-game", game);
  await expect(hud.locator(".nl-lvl-arrow")).toHaveCount(0);
});

test("update prompt: links to the latest release or skips, never in a game", async ({ start }) => {
  const page = await start();
  const offer = { date: "2026-12-01", message: "Nexis v9.9.9", url: "https://github.com/exodux-dev/NexisOverlay/releases/latest", changes: ["New thing"], version: "9.9.9" };
  await page.evaluate((u) => (window as unknown as { __nexis: { devHooks: { set(p: unknown): void } } }).__nexis.devHooks.set({ update: u }), offer);
  const prompt = page.getByRole("dialog", { name: "Nexis 9.9.9 is out" });
  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole("button", { name: "Download" })).toBeVisible();
  // The Update button in the top bar opens the release page link too.
  await page.locator(".update-pill").click();
  await expect(page.getByRole("dialog", { name: "Update available" }).getByRole("button", { name: "Open release page" })).toBeVisible();
  await page.locator(".update-pill").click();
  await prompt.getByRole("button", { name: "Skip this version" }).click();
  await expect(prompt).toBeHidden();
  expect(await storeValue<string>(page, "(s) => s.settings.skipUpdate")).toBe("9.9.9");
  // Not shown during a game.
  await emit(page, "live-game", liveGame());
  await page.evaluate((u) => (window as unknown as { __nexis: { devHooks: { set(p: unknown): void } } }).__nexis.devHooks.set({ update: { ...u, version: "9.9.10" } }), offer);
  await expect(page.getByRole("dialog", { name: "Nexis 9.9.10 is out" })).toHaveCount(0);
});

// ------------------------------------------------------------------ keyboard only

/** Count `hide()` calls (Esc on the page hides the overlay; it must not when Esc closes a popup). */
async function countHides(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __hides: number; __nexis: { actions: { hide: () => void } } };
    w.__hides = 0;
    w.__nexis.actions.hide = () => void w.__hides++;
  });
  return () => page.evaluate(() => (window as unknown as { __hides: number }).__hides);
}

const oneGame = (id: string) => ({ id, date: "2026-11-20T21:05:00Z", champion: "Ahri", result: "Win", kills: 1, deaths: 1, assists: 1, durationSec: 900, items: [], augments: [], enemies: [], gameMode: "KIWI" });

test("keyboard: top-bar dropdown opens with ↓, moves with arrows, Enter picks, Esc closes back to its button", async ({ start }) => {
  const page = await start();
  const hides = await countHides(page);
  const trigger = page.getByRole("button", { name: "Game mode" });
  const list = page.getByRole("listbox", { name: "Game mode" });
  const option = (name: string) => list.getByRole("option").filter({ has: page.locator(".dd-opt-label").getByText(name, { exact: true }) });

  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  await expect(list).toBeVisible();
  // Opens on the current choice; the menu animation is off with reduced motion.
  await expect(option("Auto-detect")).toBeFocused();
  expect(await list.evaluate((el) => parseFloat(getComputedStyle(el).animationDuration))).toBeLessThan(0.01);
  await page.keyboard.press("ArrowDown");
  await expect(option("ARAM: Mayhem")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await storeValue<string>(page, "(s) => s.settings.mode")).toBe("mayhem");

  await page.keyboard.press("Enter");
  await expect(option("ARAM: Mayhem")).toBeFocused();
  await page.keyboard.press("End");
  await expect(option("Summoner's Rift")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(option("Auto-detect")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await storeValue<string>(page, "(s) => s.settings.mode")).toBe("mayhem");
  expect(await hides()).toBe(0);
});

test("keyboard: Manage history menu moves focus in, arrows between items, Esc back to the button", async ({ start }) => {
  const page = await start();
  await act(page, "importHistory", [oneGame("e2e-k")]);
  await tab(page, "history").click();
  const hides = await countHides(page);
  const trigger = page.getByRole("button", { name: "Manage history" });
  const menu = page.getByRole("menu", { name: "Manage history" });
  const item = (name: RegExp) => menu.getByRole("menuitem", { name });

  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(item(/Export CSV/)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item(/Copy for spreadsheet/)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(item(/Clear history/)).toBeFocused(); // wraps around
  await page.keyboard.press("Home");
  await expect(item(/Export CSV/)).toBeFocused();
  await page.keyboard.press("End");
  await expect(item(/Clear history/)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");

  // ↑ on the button opens it on the last item.
  await page.keyboard.press("ArrowUp");
  await expect(item(/Clear history/)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  expect(await hides()).toBe(0);
});

test("keyboard: Clear history dialog takes focus, keeps it inside, gives it back on Esc", async ({ start }) => {
  const page = await start();
  await act(page, "importHistory", [oneGame("e2e-t")]);
  await tab(page, "history").click();
  const hides = await countHides(page);
  const trigger = page.getByRole("button", { name: "Manage history" });
  await trigger.focus();
  await page.keyboard.press("ArrowUp"); // opens on "Clear history"
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("alertdialog", { name: "Clear match history" });
  await expect(dialog).toBeVisible();
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  const check = dialog.getByRole("checkbox");
  const del = dialog.getByRole("button", { name: "Delete history" });
  await expect(cancel).toBeFocused();
  // Delete is disabled: Tab cycles checkbox ↔ Cancel without leaving the dialog.
  await page.keyboard.press("Tab");
  await expect(check).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(check).toBeFocused();
  await page.keyboard.press("Space");
  await expect(del).toBeEnabled();
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(del).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(check).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await storeValue<number>(page, "(s) => s.history.length")).toBe(1);
  expect(await hides()).toBe(0);
});

test("keyboard: What's new and the champion picker take focus, Esc closes only them", async ({ start }) => {
  const page = await start({ settings: { __whatsNew: true } });
  const hides = await countHides(page);
  const news = page.getByRole("dialog", { name: "What's new in Nexis" });
  await expect(news.getByRole("button", { name: "Got it" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(news.getByRole("button", { name: "Got it" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(news).toBeHidden();

  await tab(page, "build").click();
  const all = page.getByRole("button", { name: "All champions" });
  await all.focus();
  await page.keyboard.press("Enter");
  const picker = page.locator(".modal[role=dialog]");
  await expect(picker.getByRole("textbox", { name: "Search champion or role…" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(picker.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(picker.locator(".picker-cell").last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(all).toBeFocused();
  expect(await hides()).toBe(0);
});

test("return-to-game bar shows on other tabs during a live game and goes back", async ({ start }) => {
  const page = await start();
  await emit(page, "live-game", liveGame());
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".live-banner")).toHaveCount(0);
  await tab(page, "history").click();
  const bar = page.locator(".live-banner");
  await expect(bar).toContainText("Live game");
  await bar.getByRole("button", { name: "Return to game" }).click();
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(bar).toHaveCount(0);
  // Closing it keeps it hidden for the rest of this game.
  await tab(page, "tiers").click();
  await page.locator(".live-banner-close").click();
  await expect(bar).toHaveCount(0);
  await tab(page, "history").click();
  await expect(bar).toHaveCount(0);
});

test("History offers a link to your OP.GG profile once your Riot ID and region are known", async ({ start }) => {
  const page = await start();
  const rec = { id: "e2e-op", date: "2026-11-20T21:05:00Z", champion: "Ahri", result: "Win", kills: 9, deaths: 2, assists: 11, durationSec: 1230, items: [], augments: [], enemies: [], gameMode: "KIWI" };
  await act(page, "importHistory", [rec]);
  await tab(page, "history").click();
  await page.getByRole("button", { name: "Manage history" }).click();
  await expect(page.getByRole("menuitem", { name: /Copy OP\.GG link/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await emit(page, "client-info", { platformId: "NA1", phase: "InProgress" });
  await emit(page, "live-game", liveGame());
  await expect.poll(() => storeValue<string>(page, "(s) => s.settings.myRiotId")).toBe("You#NA1");
  await tab(page, "history").click();
  await page.getByRole("button", { name: "Manage history" }).click();
  await expect(page.getByRole("menuitem", { name: /Copy OP\.GG link/ })).toHaveCount(1);
});

test("loading screen: scouting tags show under players on the Live page", async ({ start }) => {
  const page = await start({ settings: PLAYERS_FIRST });
  await emit(page, "live-game", liveGame());
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  // A losing streak with lots of deaths on a champion the player hasn't played.
  const recent = Array.from({ length: 10 }, (_, i) => ({ result: i < 8 ? "LOSE" : "WIN", champion: "Lux", championKey: "Lux", kills: 2, deaths: 11, assists: 4, queue: "ARAM_MAYHEM" }));
  await page.evaluate((recentGames) => {
    const w = window as unknown as { __nexis: { devHooks: { set: (p: unknown) => void } } };
    const profile = { riotId: "Powder#EUW", ranks: [], recent: recentGames, topChampions: [], source: "json" };
    w.__nexis.devHooks.set({ scout: { region: "na", profiles: { "Powder#EUW": profile } } });
  }, recent);
  const card = page.locator(".lp-card", { has: page.locator(".lp-tags") });
  await expect(card).toHaveCount(1);
  await expect(card.locator(".sc-tag").first()).toBeVisible();
  if (process.env.SHOT) await page.locator(".lt-game").screenshot({ path: process.env.SHOT });
});

test("right-click shows no browser menu, except in text fields", async ({ start }) => {
  const page = await start();
  const prevented = (sel: string) =>
    page.locator(sel).first().evaluate((el) => {
      const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    });
  expect(await prevented(".nav, nav")).toBe(true);
  await tab(page, "guide").click();
  expect(await prevented("input")).toBe(false);
});

test("augments survive a gap in the game's data (same game comes back)", async ({ start }) => {
  const page = await start();
  const game = liveGame() as ReturnType<typeof liveGame> & { allPlayers: Array<Record<string, unknown>> };
  await emit(page, "live-game", game);
  await act(page, "takeAugment", "Eureka");
  // The data drops out for a while (looks like the game ended), then the same game is back,
  // this time with the players listed in another order.
  await emit(page, "live-game-ended", null);
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual([]);
  await emit(page, "live-game", { ...game, allPlayers: [...game.allPlayers].reverse() });
  await expect.poll(() => storeValue<string[]>(page, "(s) => s.myAugments")).toEqual(["Eureka"]);
  // A poll with no enemies listed doesn't count as a new game either.
  await emit(page, "live-game", { ...game, allPlayers: game.allPlayers.filter((p) => p.team === game.allPlayers[0].team) });
  expect(await storeValue<string[]>(page, "(s) => s.myAugments")).toEqual(["Eureka"]);
});

test("tier list: clicking an augment offers 'I picked this' right next to it", async ({ start }) => {
  const page = await start();
  await emit(page, "live-game", liveGame());
  await tab(page, "augments").click();
  const chip = page.locator(".tier-chips .aug-chip").first();
  const name = (await chip.innerText()).split("\n")[0].trim();
  await chip.click();
  const menu = page.locator(".aug-chip-menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "I picked this" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => storeValue<string[]>(page, "(s) => s.myAugments")).toHaveLength(1);
  await expect(page.locator(".my-aug")).toHaveCount(1);
  await expect(page.locator(".my-aug img.aug-icon, .my-aug .rar-dot")).toHaveCount(1);
  // Esc closes the menu without doing anything.
  await chip.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  expect(name.length).toBeGreaterThan(0);
});

test("back-to-top button appears after scrolling down and scrolls the page up", async ({ start }) => {
  const page = await start();
  await tab(page, "guide").click();
  const btn = page.getByRole("button", { name: "Back to top" });
  await expect(btn).toHaveCount(0);
  const content = page.locator(".content-col > .content");
  await expect(page.locator(".guide-grid, .gs-grid, [class*='grid']").first()).toBeVisible();
  await content.evaluate((el) => el.scrollTo({ top: 1200 }));
  await expect(btn).toBeVisible();
  await btn.click();
  await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(btn).toHaveCount(0);
});

test("augments survive a poll that gets your team wrong (same players)", async ({ start }) => {
  const page = await start();
  const game = liveGame() as ReturnType<typeof liveGame> & { allPlayers: Array<Record<string, unknown>> };
  await emit(page, "live-game", game);
  await act(page, "takeAugment", "Eureka");
  // Every player on the other team for one poll (allies and enemies swap), then back to normal.
  const flipped = { ...game, allPlayers: game.allPlayers.map((p) => ({ ...p, team: p.team === "ORDER" ? "CHAOS" : "ORDER" })) };
  await emit(page, "live-game", flipped);
  await emit(page, "live-game", game);
  await expect.poll(() => storeValue<string[]>(page, "(s) => s.myAugments")).toEqual(["Eureka"]);
});

test("shortcuts show the Windows key as Win, not Super", async ({ start }) => {
  const page = await start({ settings: { hotkeyHud: "Super+Shift+H" } });
  await act(page, "setTab", "settings");
  await page.locator('[data-section="hotkeys"]').click();
  await expect(page.locator("kbd.kbd", { hasText: /^Win$/ }).first()).toBeVisible();
  expect(await page.locator("kbd.kbd").allTextContents()).not.toContain("Super");
});
