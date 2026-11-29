import { describe, expect, it } from "vitest";
import { RELEASES_URL, isNewerVersion, pickUpdate, shownUpdate } from "./update";

const release = { html_url: "https://github.com/x/releases/tag/v1.3.0", published_at: "2026-12-01T00:00:00Z", tag_name: "v1.3.0", assets: [{ name: "NexisOverlay-portable.zip", browser_download_url: "https://github.com/x/z.zip" }] };

describe("update check", () => {
  it("compares versions", () => {
    expect(isNewerVersion("v1.2.0", "1.1.0")).toBe(true);
    expect(isNewerVersion("v1.10.0", "1.9.9")).toBe(true);
    expect(isNewerVersion("v1.1.0", "1.1.0")).toBe(false);
    expect(isNewerVersion("v1.0.9", "1.1.0")).toBe(false);
    expect(isNewerVersion(undefined, "1.1.0")).toBe(false);
  });
  it("offers a newer release, linking to the latest release page", () => {
    const u = pickUpdate({ release, appVersion: "1.2.0", changes: ["Fix a\nmore", "Add b"] });
    expect(u).toEqual({ version: "1.3.0", date: release.published_at, message: "Nexis v1.3.0", url: RELEASES_URL, changes: ["Fix a", "Add b"] });
    expect(RELEASES_URL).toBe("https://github.com/exodux-dev/NexisOverlay/releases/latest");
  });
  it("hides a skipped version, unless you check by hand", () => {
    const u = pickUpdate({ release, appVersion: "1.2.0" });
    expect(shownUpdate(u, "1.3.0", false)).toBeNull();
    expect(shownUpdate(u, "1.2.5", false)).toBe(u);
    // "Check for updates" reports a new version: the Update button must show it.
    expect(shownUpdate(u, "1.3.0", true)).toBe(u);
    expect(shownUpdate(undefined, "", true)).toBeNull();
  });
  it("nothing when up to date or there's no release", () => {
    expect(pickUpdate({ release, appVersion: "1.3.0" })).toBeUndefined();
    expect(pickUpdate({ release, appVersion: "1.4.0" })).toBeUndefined();
    expect(pickUpdate({ appVersion: "1.2.0" })).toBeUndefined();
  });
});
