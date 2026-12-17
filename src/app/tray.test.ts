import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { setLanguage } from "../i18n";
import { TRAY_ITEMS, trayLabels } from "./tray";

describe("tray menu labels", () => {
  it("match the backend's menu (same ids, same English text)", () => {
    const rust = readFileSync(new URL("../../src-tauri/src/tray_menu.rs", import.meta.url), "utf8");
    const menu = rust.slice(0, rust.indexOf("#[cfg(test)]"));
    const items = Object.fromEntries([...menu.matchAll(/Entry::Item\("([^"]+)", "([^"]+)"\)/g)].map((m) => [m[1], m[2]]));
    expect(items).toEqual(TRAY_ITEMS);
  });

  it("are translated in every language", () => {
    for (const lang of ["es", "pt"] as const) {
      setLanguage(lang);
      const labels = trayLabels();
      for (const [id, en] of Object.entries(TRAY_ITEMS)) {
        // "Overlays" is the same word in Spanish and Portuguese (the page's own name there too).
        if (en === "Overlays") continue;
        expect(labels[id], `${lang}: ${en}`).not.toBe(en);
      }
    }
    setLanguage("en");
    expect(trayLabels()).toEqual(TRAY_ITEMS);
  });
});
