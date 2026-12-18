import { describe, expect, it } from "vitest";
import { ago, buildReport, capturePrivacyStatus, clientEventsStatus, layerText, providerStatus, redact, scanLoopText, windowModeLevel } from "./diagnostics";

describe("diagnostics redaction", () => {
  it("strips Riot IDs, player names, user paths, ids and URL paths", () => {
    const text = [
      "player Faker#KR1 joined",
      "Someone Else is on the enemy team",
      String.raw`data C:\Users\Jane Doe\Nexis\data`,
      "/home/bob/nexis/data",
      "puuid 9f1c2b7e-1d2a-4c3b-8e9f-0a1b2c3d4e5f",
      "HTTP 404 for https://op.gg/summoners/euw/Some-One-EUW",
    ].join("\n");
    const out = redact(text, ["Someone Else"]);
    expect(out).not.toContain("Faker");
    expect(out).not.toContain("Someone Else");
    expect(out).not.toContain("Jane");
    expect(out).not.toContain("bob");
    expect(out).not.toContain("9f1c2b7e");
    expect(out).not.toContain("Some-One");
    expect(out).toContain(String.raw`C:\Users\<user>\Nexis\data`);
    expect(out).toContain("https://op.gg/…");
  });

  it("leaves ordinary text and hotkeys alone", () => {
    expect(redact("Ctrl+Shift+X registered; phase InProgress")).toBe("Ctrl+Shift+X registered; phase InProgress");
  });
});

describe("diagnostics status", () => {
  it("rates window modes", () => {
    expect(windowModeLevel("borderless")).toBe("ok");
    expect(windowModeLevel("windowed")).toBe("ok");
    expect(windowModeLevel("fullscreen")).toBe("bad");
    expect(windowModeLevel(null)).toBe("off");
  });

  it("shows the client event socket or the polling fallback", () => {
    const now = 1_000_000;
    const up = clientEventsStatus({ connected: true, socket: true, lastEvent: now - 3000, events: 42 }, now);
    expect(up.level).toBe("ok");
    expect(up.value).toBe("Live (push) · last event 3s ago · 42 events");
    const down = clientEventsStatus({ connected: true, socket: false, socketError: "connect timed out" }, now);
    expect(down.level).toBe("warn");
    expect(down.value).toContain("Fallback: polling · connect timed out");
    // Older backends don't send the socket fields.
    expect(clientEventsStatus({ connected: true }, now).value).toBe("Fallback: polling");
    expect(clientEventsStatus({ connected: false, socket: false }, now).level).toBe("off");
  });

  it("formats relative times", () => {
    expect(ago(null)).toBe("never");
    expect(ago(1000, 6000)).toBe("5s ago");
    expect(ago(0 + 1, 1 + 120_000)).toBe("2 min ago");
  });

  it("merges hosts into providers; a newer error wins, cached copies only warn", () => {
    const now = 1_000_000;
    const rows = providerStatus(
      {
        "www.hexmayhem.com": { okAt: now - 5000, fromCache: false, cacheAgeSecs: 0, count: 3 },
        "op.gg": { okAt: now - 50_000, errAt: now - 1000, error: "HTTP 403", fromCache: true, cacheAgeSecs: 7200, count: 2 },
        "www.op.gg": { errAt: now - 2000, error: "timeout", fromCache: false, count: 1 },
      },
      now,
    );
    const hex = rows.find((r) => r.id === "hexmayhem")!;
    const opgg = rows.find((r) => r.id === "opgg")!;
    expect(hex.level).toBe("ok");
    expect(opgg.level).toBe("warn");
    expect(opgg.value).toContain("HTTP 403");
    expect(rows.find((r) => r.id === "ddragon")!.level).toBe("off");
  });

  it("the optional GitHub dataset's 404 is not a warning", () => {
    const now = 1_000_000;
    const rows = providerStatus({ "raw.githubusercontent.com": { errAt: now - 1000, error: "HTTP 404 Not Found for https://raw…", fromCache: true, count: 1 } }, now);
    const gh = rows.find((r) => r.id === "github")!;
    expect(gh.level).toBe("off");
    expect(gh.value).toContain("not published yet");
  });

  it("builds a redacted plain-text report", () => {
    const report = buildReport({
      version: "0.1.0",
      sha: "abcdef0123456789",
      platform: "windows x86_64",
      rows: [{ id: "lcu", label: "League client", level: "ok", value: "connected · phase Lobby · EUW" }],
      providers: [],
      log: [{ t: 0, level: "warn", area: "fetch", msg: String.raw`C:\Users\Jane\x failed for Faker#KR1` }],
      names: [],
      now: 0,
    });
    expect(report).toContain("[OK  ] League client: connected");
    expect(report).toContain("build abcdef012345");
    expect(report).not.toContain("Jane");
    expect(report).not.toContain("Faker");
  });
});

describe("scanLoopText (scan back-off)", () => {
  it("says nothing while scans work, counts failures, then shows the pause", () => {
    const now = 1_000_000;
    expect(scanLoopText(undefined, now)).toBe("");
    expect(scanLoopText({ failures: 0, pausedUntil: null }, now)).toBe("");
    expect(scanLoopText({ failures: 3, pausedUntil: null }, now)).toBe("3 failed in a row");
    expect(scanLoopText({ failures: 6, pausedUntil: now + 9_500 }, now)).toBe("paused after 6 failures (retry in 10s)");
    // The pause is over: retrying.
    expect(scanLoopText({ failures: 6, pausedUntil: now - 1 }, now)).toBe("6 failed in a row");
  });
});

describe("layerText", () => {
  it("describes the game window the HUD follows", () => {
    const client = { x: 1920, y: 0, w: 1600, h: 900 };
    const monitor = { x: 1920, y: 0, w: 2560, h: 1440 };
    expect(layerText({ gameWindow: { client, monitor, dpi: 144, minimized: false, foreground: true }, layerArea: client })).toBe("game window 1600x900 at 1920,0 (in front, 150% scale)");
    expect(layerText({ gameWindow: { client, monitor, dpi: 96, minimized: true, foreground: false }, layerArea: { x: 0, y: 0, w: 1920, h: 1080 } })).toBe(
      "game window 1600x900 at 1920,0 (minimized, in the background, 100% scale)",
    );
  });
  it("falls back to the primary monitor without a game window", () => {
    expect(layerText({ gameWindow: null, layerArea: { x: 0, y: 0, w: 1920, h: 1080 } })).toBe("no game window, on the primary monitor (1920x1080 at 0,0)");
    expect(layerText({})).toBe("no game window");
  });
});

describe("hidden from screen captures", () => {
  it("shows off, on, and an unsupported Windows", () => {
    expect(capturePrivacyStatus(undefined).level).toBe("off");
    expect(capturePrivacyStatus({ requested: false, excluded: [] }).level).toBe("off");
    expect(capturePrivacyStatus({ requested: true, supported: true, excluded: ["hud", "main"] })).toMatchObject({ level: "ok", value: "On: the HUD and the Nexis window are left out" });
    const old = capturePrivacyStatus({ requested: true, supported: false, excluded: [], build: 18363, error: "needs Windows 10 2004 or newer (this is build 18363)" });
    expect(old).toMatchObject({ level: "warn", value: "Not available on this Windows version" });
  });
});
