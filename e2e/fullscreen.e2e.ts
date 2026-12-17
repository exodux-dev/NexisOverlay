// League in exclusive fullscreen: the backend's `fullscreen-exclusive` event shows a notice on every
// page (the Live game page included) with how to switch to Borderless; it can be hidden for now or
// turned off for good.

import type { Page } from "@playwright/test";
import { act, emit, expect, liveGame, storeValue, test } from "./support";

const notice = (page: Page) => page.getByTestId("fullscreen-notice");
const tab = (page: Page, t: string) => page.locator(`[data-tab="${t}"]`);

test("fullscreen notice shows on Home and the Live game page, and Hide closes it until next time", async ({ start }) => {
  const page = await start();
  await expect(notice(page)).toHaveCount(0);
  await emit(page, "fullscreen-exclusive", true);
  await expect(notice(page)).toContainText("League is in fullscreen, so Nexis can't draw over it.");
  await expect(notice(page)).toContainText("Esc → Video → Window Mode → Borderless");

  // A game starts: the Live game page shows it too.
  await emit(page, "live-game", liveGame());
  await expect(tab(page, "live")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".view-live")).toBeVisible();
  await expect(notice(page)).toBeVisible();

  // Hide: gone, also after a page switch...
  await notice(page).getByRole("button", { name: "Hide" }).click();
  await expect(notice(page)).toHaveCount(0);
  await act(page, "setTab", "tiers");
  await expect(notice(page)).toHaveCount(0);
  // ...until League leaves fullscreen and goes back to it.
  await emit(page, "fullscreen-exclusive", false);
  await emit(page, "fullscreen-exclusive", true);
  await expect(notice(page)).toBeVisible();
  // Borderless: no notice.
  await emit(page, "fullscreen-exclusive", false);
  await expect(notice(page)).toHaveCount(0);
});

test("fullscreen notice: Don't show again is saved, and the Settings switch brings it back", async ({ start }) => {
  const page = await start();
  await emit(page, "fullscreen-exclusive", true);
  await notice(page).getByRole("button", { name: "Don't show again" }).click();
  await expect(notice(page)).toHaveCount(0);
  expect(await storeValue<boolean>(page, "(s) => s.settings.fullscreenNoticeOff")).toBe(true);
  // Saved: still off after a restart, in and out of fullscreen.
  await page.reload();
  await page.waitForFunction(() => (window as unknown as { __nexis?: { getState(): { status: string } } }).__nexis?.getState().status === "ready");
  await emit(page, "fullscreen-exclusive", false);
  await emit(page, "fullscreen-exclusive", true);
  await expect(page.locator(".view-home")).toBeVisible();
  await expect(notice(page)).toHaveCount(0);

  await tab(page, "settings").click();
  await page.locator('[data-section="appearance"]').click();
  const sw = page.locator(".toggle-row", { hasText: "Warn when League is in fullscreen" }).getByRole("switch");
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(notice(page)).toBeVisible();
});

test("fullscreen notice is translated and the state at startup is read from the backend", async ({ start, context }) => {
  await context.addInitScript(() => ((window as unknown as { __NEXIS_FULLSCREEN__: boolean }).__NEXIS_FULLSCREEN__ = true));
  const page = await start({ settings: { language: "es" } });
  await expect(notice(page)).toContainText("League está en pantalla completa");
  await expect(notice(page)).toContainText("Esc → Video → Modo de ventana → Sin bordes");
  await expect(notice(page).getByRole("button", { name: "No volver a mostrar" })).toBeVisible();
});

test("diagnostics report exclusive fullscreen", async ({ start, context }) => {
  // Wrap the harness's diagnostics stand-in (installed after this script) with the fullscreen verdict.
  await context.addInitScript(() => {
    let base: () => Record<string, unknown> = () => ({});
    Object.defineProperty(window, "__NEXIS_DIAG__", {
      configurable: true,
      get: () => () => ({ ...base(), fullscreen: { exclusive: true, signal: "game minimizes on Alt+Tab" } }),
      set: (f: () => Record<string, unknown>) => (base = f),
    });
  });
  const page = await start();
  await tab(page, "settings").click();
  await page.locator('[data-section="diagnostics"]').click();
  const row = page.locator('.diag-row[data-diag="fullscreen"]');
  await expect(row).toContainText("League is in exclusive fullscreen (game minimizes on Alt+Tab)");
  await expect(row).toContainText("Esc → Video → Window Mode → Borderless");
});
