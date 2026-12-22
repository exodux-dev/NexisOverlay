// Items you built off the plan and item-related augments, in the Live game Build tab, the shop card
// and the HUD's next buy (the HUD layer only draws what the main window sends).

import { act, emit, expect, liveGame, storeValue, test } from "./support";

type Game = ReturnType<typeof liveGame> & { allPlayers: Array<{ championName: string; items: Array<{ itemID: number; displayName: string; slot: number }> }> };

/** The fixture game with Ahri holding Luden's Echo, boots, Lich Bane (off the plan), Zhonya's and a potion. */
function game(): Game {
  const g = liveGame() as Game;
  const ahri = g.allPlayers.find((p) => p.championName === "Ahri")!;
  ahri.items = [
    { itemID: 6655, displayName: "Luden's Echo", slot: 0 },
    { itemID: 3020, displayName: "Sorcerer's Shoes", slot: 1 },
    { itemID: 3100, displayName: "Lich Bane", slot: 2 },
    { itemID: 3157, displayName: "Zhonya's Hourglass", slot: 3 },
    { itemID: 2003, displayName: "Health Potion", slot: 4 },
  ];
  return g;
}

test("Build tab: items you built take their slot, a quest augment shows its progress and tags its items", async ({ start, context }) => {
  const page = await start();
  const hud = await context.newPage();
  await hud.goto("/?view=hud");
  await emit(page, "live-game", game());
  await act(page, "takeAugment", "Wooglet's Witchcap");
  await act(page, "setTab", "live");
  const view = page.locator(".view-live");
  await view.locator('[role="tab"][aria-controls="live-build"]').click();
  const order = view.locator("#live-build .order-card");
  await expect(order).toBeVisible();

  // Lich Bane isn't in Ahri's plan: it keeps its slot as an item you built.
  const lich = order.locator(".slot", { hasText: "Lich Bane" });
  // Owned: dimmed with a check (the hover text says so); no tag covering the icon.
  await expect(lich).toHaveClass(/slot-owned/);
  await expect(lich).toHaveAttribute("title", "You built this");
  await expect(lich.locator(".slot-check")).toBeVisible();
  // The potion never takes a slot; six slots in all.
  await expect(order.locator(".order .slot")).toHaveCount(6);
  await expect(order.locator(".order .slot", { hasText: "Health Potion" })).toHaveCount(0);
  // The quest: Zhonya's owned, Rabadon's Deathcap next, Wooglet's Witchcap as the reward.
  const quest = order.locator(".aug-quest");
  await expect(quest).toContainText("Wooglet's Witchcap");
  await expect(quest.locator(".aug-q.is-owned")).toContainText("Zhonya's Hourglass");
  await expect(quest.locator(".aug-q.is-next")).toContainText("Rabadon's Deathcap");
  const cap = order.locator(".slot", { hasText: "Rabadon's Deathcap" });
  await expect(cap.locator(".aug-tag")).toHaveAttribute("title", "Augment: Wooglet's Witchcap");

  // The shop card saves for the quest item and repeats the quest line.
  const shop = page.locator(".shop-card");
  await expect(shop.locator(".aug-quest")).toContainText("Wooglet's Witchcap");

  // The HUD's next buy is the quest item, marked with its augment and the quest's progress.
  await expect.poll(() => storeValue<{ augment?: string; item: { name: string } } | undefined>(hud, "(s) => s.view?.model?.next")).toMatchObject({
    augment: "Wooglet's Witchcap",
    item: { name: "Rabadon's Deathcap" },
  });
  expect(await storeValue(hud, "(s) => s.view.model.quest")).toMatchObject({ augment: "Wooglet's Witchcap", have: 1, total: 2, done: false });
  const path = await storeValue<Array<{ item: { name: string }; built?: boolean; augment?: boolean }>>(hud, "(s) => s.view.model.path");
  expect(path.find((p) => p.item.name === "Lich Bane")?.built).toBe(true);
  expect(path.find((p) => p.item.name === "Rabadon's Deathcap")?.augment).toBe(true);
  // Shopping: the HUD shows the next buy, with the quest it belongs to.
  await emit(page, "shop-open", true);
  await expect(hud.locator(".nl-stats-buy-wrap.nl-aug-mark")).toHaveAttribute("title", "Wooglet's Witchcap");
  await expect(hud.locator(".nl-stats-quest")).toContainText("Wooglet's Witchcap");
  await expect(hud.locator(".nl-stats-quest")).toContainText("1/2");
});

test("Build tab in Spanish: quest and owned labels are translated", async ({ start }) => {
  const page = await start({ settings: { language: "es" } });
  await emit(page, "live-game", game());
  await act(page, "takeAugment", "Wooglet's Witchcap");
  await act(page, "setTab", "live");
  const view = page.locator(".view-live");
  await view.locator('[role="tab"][aria-controls="live-build"]').click();
  const order = view.locator("#live-build .order-card");
  await expect(order.locator(".slot", { hasText: "Lich Bane" })).toHaveAttribute("title", "Lo compraste tú");
  await expect(order.locator(".aug-quest .aug-chip")).toHaveText("Misión");
  await expect(order.locator(".aug-quest .aug-q.is-next")).toContainText("(siguiente)");
});
