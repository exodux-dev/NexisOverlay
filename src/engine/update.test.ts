import { describe, expect, it } from "vitest";
import { pickUpdate } from "./update";

const run = { head_sha: "new", html_url: "https://github.com/exodux-dev/NexisOverlay/actions/runs/1", created_at: "2026-11-25T10:00:00Z", head_commit: { message: "Add thing\n\nbody" } };

describe("update check", () => {
  it("offers the newest successful build with its changes", () => {
    const u = pickUpdate({ buildSha: "old", buildDate: "2026-11-24T10:00:00Z", run, changes: ["Fix a\nmore", "Add b"] });
    expect(u).toEqual({ sha: "new", date: run.created_at, message: "Add thing", url: run.html_url, kind: "build", changes: ["Fix a", "Add b"] });
  });
  it("prefers a newer release zip (downloads without logging in)", () => {
    const release = { html_url: "x", published_at: "2026-11-25T11:00:00Z", assets: [{ name: "NexisOverlay-portable.zip", browser_download_url: "https://github.com/exodux-dev/NexisOverlay/releases/download/v1/NexisOverlay-portable.zip" }] };
    expect(pickUpdate({ buildSha: "old", buildDate: "2026-11-24T10:00:00Z", run, release })?.kind).toBe("release");
  });
  it("nothing when up to date, older, or a dev build", () => {
    expect(pickUpdate({ buildSha: "new", buildDate: "2026-11-24T10:00:00Z", run })).toBeUndefined();
    expect(pickUpdate({ buildSha: "old", buildDate: "2026-11-26T10:00:00Z", run })).toBeUndefined();
    expect(pickUpdate({ buildSha: "dev", buildDate: "", run })).toBeUndefined();
    expect(pickUpdate({ buildSha: "old", buildDate: "2026-11-24T10:00:00Z" })).toBeUndefined();
  });
});

describe("in-place updates from releases", () => {
  it("compares versions", async () => {
    const { isNewerVersion } = await import("./update");
    expect(isNewerVersion("v1.2.0", "1.1.0")).toBe(true);
    expect(isNewerVersion("v1.10.0", "1.9.9")).toBe(true);
    expect(isNewerVersion("v1.1.0", "1.1.0")).toBe(false);
    expect(isNewerVersion("v1.0.9", "1.1.0")).toBe(false);
    expect(isNewerVersion(undefined, "1.1.0")).toBe(false);
  });
  it("offers the release zip when the release is newer than this app", async () => {
    const { pickUpdate } = await import("./update");
    const release = { html_url: "https://github.com/x/releases/tag/v1.2.0", published_at: "2026-12-01T00:00:00Z", tag_name: "v1.2.0", assets: [{ name: "NexisOverlay-portable.zip", browser_download_url: "https://github.com/x/z.zip" }, { name: "NexisOverlay.exe", browser_download_url: "https://github.com/x/n.exe" }] };
    const offer = pickUpdate({ buildSha: "abc", buildDate: "2026-11-30T00:00:00Z", release, appVersion: "1.1.0" });
    expect(offer).toMatchObject({ kind: "release", version: "1.2.0", exeUrl: "https://github.com/x/z.zip" });
    const zipOnly = { ...release, assets: release.assets.slice(0, 1) };
    expect(pickUpdate({ buildSha: "abc", buildDate: "2026-11-30T00:00:00Z", release: zipOnly, appVersion: "1.1.0" })?.exeUrl).toBe("https://github.com/x/z.zip");
    expect(pickUpdate({ buildSha: "abc", buildDate: "2026-11-30T00:00:00Z", release, appVersion: "1.2.0" })?.exeUrl).toBeUndefined();
  });
});
