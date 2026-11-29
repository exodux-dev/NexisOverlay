import { act, test } from "./support";
test("shot", async ({ start }) => {
  const page = await start();
  await page.setViewportSize({ width: 1240, height: 900 });
  const recs = [
    { id: "a", date: "2026-11-28T21:05:00Z", champion: "Xayah", result: "Lose", kills: 5, deaths: 8, assists: 13, durationSec: 964, items: [3031, 3046, 3006, 3036], augments: ["Veil of Warding", "Firebrand"], enemies: ["Zed"], gameMode: "KIWI", timeline: { samples: [{ t: 900, level: 14, cs: 10, kills: 0, deaths: 0, assists: 0, itemGold: 0, teamItemGold: 0, enemyItemGold: 0 }], items: [], levels: [] } },
    { id: "lcu-9", source: "client", cs: 150, date: "2026-11-26T21:05:00Z", champion: "Jinx", result: "Win", kills: 12, deaths: 4, assists: 8, durationSec: 1700, items: [3031, 3006], augments: [], enemies: [], gameMode: "CLASSIC" },
    { id: "b", date: "2026-11-27T21:05:00Z", champion: "Ahri", result: "Win", kills: 9, deaths: 2, assists: 11, durationSec: 1230, items: [6655, 3020], augments: ["Eureka"], enemies: ["Zed"], gameMode: "ARAM" },
  ];
  await act(page, "importHistory", recs);
  await page.locator('[data-tab="history"]').click();
  await page.waitForTimeout(500);
  for (const w of [760, 900, 1000, 1100, 1240, 1400]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(150);
    const r = await page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible" && getComputedStyle(e).overflowX !== "hidden").map((e) => (e.className || e.tagName) + " " + e.scrollWidth + "/" + e.clientWidth));
    console.log(w, JSON.stringify(r));
  }
  await page.setViewportSize({ width: 1240, height: 900 });
  await page.screenshot({ path: "/tmp/claude-0/-home-user-NexisOverlay/c4937ef5-4043-53b0-ab48-b06a8ba84292/scratchpad/hist.png", fullPage: true });
  await page.getByRole("button", { name: "Champion" }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: "/tmp/claude-0/-home-user-NexisOverlay/c4937ef5-4043-53b0-ab48-b06a8ba84292/scratchpad/filters.png", clip: { x: 80, y: 60, width: 900, height: 280 } });
  await page.keyboard.press("Escape");
  await page.screenshot({ path: "/tmp/claude-0/-home-user-NexisOverlay/c4937ef5-4043-53b0-ab48-b06a8ba84292/scratchpad/matches.png", clip: { x: 80, y: 560, width: 1160, height: 340 } });
  await page.getByRole("button", { name: "Manage history" }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: "/tmp/claude-0/-home-user-NexisOverlay/c4937ef5-4043-53b0-ab48-b06a8ba84292/scratchpad/menu.png", clip: { x: 740, y: 60, width: 500, height: 420 } });
  await page.getByRole("menuitem", { name: /Clear history/ }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: "/tmp/claude-0/-home-user-NexisOverlay/c4937ef5-4043-53b0-ab48-b06a8ba84292/scratchpad/clear.png", clip: { x: 300, y: 200, width: 640, height: 500 } });
});
