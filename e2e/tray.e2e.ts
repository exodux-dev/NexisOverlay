// Tray menu: its labels follow the app language (sent to the backend, which rebuilds the menu);
// its Overlays / Check for updates entries arrive as `navigate` / `check-updates` events.

import type { Page } from "@playwright/test";
import { act, emit, expect, test } from "./support";

const tab = (page: Page, t: string) => page.locator(`[data-tab="${t}"]`);

test("tray menu labels follow the language; its update check reports back", async ({ start }) => {
  const page = await start();
  const labels = () => page.evaluate(() => (window as unknown as { __NEXIS_TRAY__?: Record<string, string> }).__NEXIS_TRAY__);
  await expect.poll(async () => (await labels())?.quit).toBe("Quit Nexis");
  await act(page, "updateSettings", { language: "pt" });
  await expect.poll(async () => (await labels())?.settings).toBe("Configurações");
  expect((await labels())?.updates).not.toBe("Check for updates");
  await act(page, "updateSettings", { language: "en" });

  // Tray → Overlays / Check for updates (GitHub isn't reachable in the tests).
  await emit(page, "navigate", "overlays");
  await expect(tab(page, "overlays")).toHaveAttribute("aria-current", "page");
  await emit(page, "check-updates", null);
  await expect(page.locator(".toast", { hasText: "Couldn't reach GitHub" })).toBeVisible();
});
