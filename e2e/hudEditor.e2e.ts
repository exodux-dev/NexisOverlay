// The on-screen layout editor in the HUD layer (/?view=hud): edit mode is switched on the way the
// backend does it (`hud-edit` event), then pieces are dragged with the mouse like on the game screen.

import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { emit, expect, storeValue, test } from "./support";

const SHOTS = process.env.HUD_EDIT_SHOTS;

type Box = { x: number; y: number; width: number; height: number };

/** Switch edit mode on (again until the layer, which mounts once the data is ready, hears it). */
async function editOn(page: Page) {
  await expect(async () => {
    await emit(page, "hud-edit", true);
    await expect(page.locator(".nl-ed-overlay")).toBeVisible({ timeout: 500 });
  }).toPass();
}

async function openEditor(start: (o: { path: string }) => Promise<Page>) {
  const page = await start({ path: "/?view=hud" });
  // Measure with the final font: a late font swap changes the width of the centered pieces.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await editOn(page);
  for (const el of ["hud", "badges", "levelup", "notices"]) await expect(page.locator(`.nl-ed-frame[data-el="${el}"]`)).toBeVisible();
  return page;
}

const frame = (page: Page, el: string) => page.locator(`.nl-ed-frame[data-el="${el}"]`);
const boxOf = async (page: Page, el: string) => (await frame(page, el).boundingBox()) as Box;
const hudLayout = (page: Page) =>
  storeValue<{ x: number | null; y: number | null; scale: number; layout: { notices: { x: number; y: number }; badges: { dx: number; dy: number; scale: number } } }>(page, "(s) => s.settings.hud");
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("nexis:settings.json") ?? "{}")?.hud ?? null);

/** Press on a point of a frame away from its label / buttons, move in steps, optionally release. */
async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }, release = true) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2, { steps: 4 });
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 4 });
  if (release) await page.mouse.up();
}

test("layout editor: every piece has a frame, the toolbar and a backdrop", async ({ start }) => {
  const page = await openEditor(start);
  await expect(page.locator(".nl-ed-scrim")).toBeVisible();
  const bar = page.locator(".nl-ed-bar");
  await expect(bar).toContainText("Edit layout");
  await expect(bar.getByRole("button", { name: "Done" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Reset all" })).toBeVisible();
  await expect(bar.getByRole("button", { name: /Snapping/ })).toHaveAttribute("aria-pressed", "true");
  await expect(frame(page, "badges")).toContainText("Augment badges");
  await expect(frame(page, "levelup")).toContainText("Level-up arrow");
  await expect(frame(page, "notices")).toContainText("Notices");
  // sample placeholders for the pieces that only show sometimes
  await expect(page.locator(".nl-ed-content .nl-badge")).toHaveCount(3);
  await expect(page.locator(".nl-ed-content .nl-lvl-arrow")).toHaveCount(4);
  await expect(page.locator(".nl-ed-content .nl-pick-reminder")).toBeVisible();
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/edit-mode.png` });
  }
});

test("layout editor: drag a piece, Done saves and leaves edit mode", async ({ start }) => {
  const page = await openEditor(start);
  const before = await hudLayout(page);
  const b = await boxOf(page, "notices");
  // turn snapping off so the move is exact
  await page.getByRole("button", { name: /Snapping/ }).click();
  await drag(page, { x: b.x + b.width / 2, y: b.y + b.height - 4 }, { x: -236, y: 152 });
  const after = await hudLayout(page);
  expect(after.layout.notices.x).toBeCloseTo(before.layout.notices.x - 236 / 1180, 3);
  expect(after.layout.notices.y).toBeCloseTo(before.layout.notices.y + 152 / 760, 3);
  const moved = await boxOf(page, "notices");
  // Centers, not left edges: the notices piece is centered on its x.
  expect(moved.x + moved.width / 2 - (b.x + b.width / 2)).toBeCloseTo(-236, 0);
  expect(moved.y - b.y).toBeCloseTo(152, 0);

  // Badges: drag + resize from the corner
  const bb = await boxOf(page, "badges");
  await drag(page, { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }, { x: 0, y: 76 });
  expect((await hudLayout(page)).layout.badges.dy).toBeCloseTo(0.1, 2);
  const handle = (await frame(page, "badges").locator(".nl-ed-resize").boundingBox()) as Box;
  await drag(page, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, { x: 0.2 * bb.width, y: 0 });
  expect((await hudLayout(page)).layout.badges.scale).toBeCloseTo(1.2, 1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/edit-moved.png` });

  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".nl-ed-frame")).toHaveCount(0);
  await expect(page.locator(".nl-ed-scrim")).toHaveCount(0);
  const stored = await saved(page);
  expect(stored.layout.notices.x).toBeCloseTo(after.layout.notices.x, 4);
  expect(stored.layout.badges.dy).toBeCloseTo(0.1, 2);
  // the overlay is back to drawing the real (non-interactive) layer
  await expect(page.locator(".nl-root")).toHaveAttribute("aria-hidden", "true");
});

test("layout editor: snaps to the screen center with a guide, Alt moves freely", async ({ start }) => {
  const page = await openEditor(start);
  const h = await boxOf(page, "hud");
  const cx = h.x + h.width / 2;
  const grab = { x: cx, y: h.y + h.height / 2 };
  // bring the panel's center 6 px left of the screen center: it snaps onto it
  await drag(page, grab, { x: 1180 / 2 - 6 - cx, y: 0 }, false);
  await expect(page.locator(".nl-ed-guide-x.is-screen")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/edit-snapping.png` });
  await page.mouse.up();
  await expect(page.locator(".nl-ed-guide")).toHaveCount(0);
  expect((await hudLayout(page)).x).toBe(0.5);
  const snapped = await boxOf(page, "hud");
  expect(snapped.x + snapped.width / 2).toBeCloseTo(590, 0);

  // the same move holding Alt: no snapping
  const g2 = { x: snapped.x + snapped.width / 2, y: snapped.y + snapped.height / 2 };
  await page.keyboard.down("Alt");
  await drag(page, g2, { x: -60, y: 0 }, false);
  await drag(page, { x: g2.x - 60, y: g2.y }, { x: 54, y: 0 }, false);
  await expect(page.locator(".nl-ed-guide")).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up("Alt");
  expect((await hudLayout(page)).x).not.toBe(0.5);
});

test("layout editor: arrow keys nudge, reset puts pieces back", async ({ start }) => {
  const page = await openEditor(start);
  const n = await boxOf(page, "notices");
  // select the notices (a click without moving), then nudge 10 + 1 px right
  await page.mouse.click(n.x + n.width / 2, n.y + n.height - 4);
  await expect(frame(page, "notices")).toHaveClass(/is-selected/);
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => {
    const m = await boxOf(page, "notices");
    return m.x + m.width / 2 - (n.x + n.width / 2);
  }).toBeCloseTo(11, 0);
  await expect.poll(async () => (await saved(page))?.layout?.notices?.x ?? 0).toBeCloseTo(0.5 + 11 / 1180, 3);

  // move the badges too, then reset just the notices
  const bb = await boxOf(page, "badges");
  await drag(page, { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }, { x: 0, y: 40 });
  await frame(page, "notices").getByRole("button", { name: /Reset: Notices/ }).click();
  let h = await hudLayout(page);
  expect(h.layout.notices).toEqual({ x: 0.5, y: 0.005 });
  expect(h.layout.badges.dy).not.toBe(0);

  // reset all
  await page.getByRole("button", { name: "Reset all" }).click();
  h = await hudLayout(page);
  expect(h.layout.badges).toEqual({ dx: 0, dy: 0, scale: 1 });
  expect(h.x).toBeNull();
  // Esc leaves edit mode too
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-ed-frame")).toHaveCount(0);
});

test("layout editor: Spanish labels", async ({ start }) => {
  const page = await start({ path: "/?view=hud", settings: { language: "es" } });
  await editOn(page);
  await expect(frame(page, "badges")).toContainText("Insignias de aumentos");
  await expect(page.locator(".nl-ed-bar")).toContainText("Restablecer todo");
});
