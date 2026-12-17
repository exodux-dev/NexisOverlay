import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "../app/store";
import { setLanguage, t } from "../i18n";
import { hudOf } from "./hudSettings";
import { OVERLAYS, OVERLAY_GROUPS, overlayDef, overlayOn, overlayPatch, overlayWarning, overlaysOnCount, validDiscordAppId, type OverlayId } from "./overlaysModel";

const base = (patch: Partial<Settings> = {}): Settings => ({ ...structuredClone(DEFAULT_SETTINGS), ...patch });
const apply = (s: Settings, patch: Partial<Settings>): Settings => ({ ...s, ...patch });

describe("overlays model", () => {
  afterEach(() => setLanguage("en"));

  it("lists nine overlays, each in a known group, in a stable order", () => {
    expect(OVERLAYS.map((o) => o.id)).toEqual(["hud", "augments", "stats", "picks", "shop", "levelup", "loadingtags", "champselect", "postgame", "discord"]);
    const groups = new Set(OVERLAY_GROUPS.map((g) => g.id));
    for (const o of OVERLAYS) expect(groups.has(o.group)).toBe(true);
    expect(new Set(OVERLAYS.map((o) => o.id)).size).toBe(OVERLAYS.length);
  });

  it("only the post-game summary has nothing to customize", () => {
    expect(OVERLAYS.filter((o) => !o.customize).map((o) => o.id)).toEqual(["postgame"]);
  });

  it("each toggle turns its own setting on and off and reads it back", () => {
    for (const o of OVERLAYS) {
      let s = base();
      s = apply(s, overlayPatch(o.id, false, s));
      expect(overlayOn(o.id, s), `${o.id} off`).toBe(false);
      s = apply(s, overlayPatch(o.id, true, s));
      expect(overlayOn(o.id, s), `${o.id} on`).toBe(true);
    }
  });

  it("is bound to the existing settings (no new ones)", () => {
    const s = base();
    const keys = (id: OverlayId) => Object.keys(overlayPatch(id, true, s));
    expect(keys("hud")).toEqual(["hudEnabled"]);
    expect(keys("augments")).toEqual(["autoDetectAugments"]);
    expect(keys("stats")).toEqual(["autoDetectAugments"]);
    expect(keys("picks")).toEqual(["detectPicks"]);
    expect(keys("shop")).toEqual(["shopDetect"]);
    expect(keys("levelup")).toEqual(["hud"]);
    expect(keys("loadingtags")).toEqual(["loadingTags"]);
    expect(keys("champselect")).toEqual(["autoShowChampSelect"]);
    expect(keys("postgame")).toEqual(["showPostGame"]);
    expect(keys("discord")).toEqual(["discord"]);
    for (const o of OVERLAYS) for (const k of keys(o.id)) expect(k in DEFAULT_SETTINGS, k).toBe(true);
  });

  it("Augment grades and Stat Anvil picks share one setting", () => {
    let s = base();
    s = apply(s, overlayPatch("stats", false, s));
    expect(overlayOn("augments", s)).toBe(false);
  });

  it("the level-up arrow keeps the rest of the HUD settings", () => {
    const s = base();
    const hud = { ...hudOf(s), scale: 1.3, barX: 0.41 };
    const withHud = apply(s, { hud });
    const next = apply(withHud, overlayPatch("levelup", false, withHud));
    expect(hudOf(next).levelArrows).toBe(false);
    expect(hudOf(next).scale).toBe(1.3);
    expect(hudOf(next).barX).toBe(0.41);
  });

  it("the pick bar keeps the pick bar / full overlay choice", () => {
    const s = base({ autoShowChampSelect: true, champSelectFull: true });
    const off = apply(s, overlayPatch("champselect", false, s));
    expect(off.champSelectFull).toBe(true);
    const on = apply(off, overlayPatch("champselect", true, off));
    expect(on.autoShowChampSelect).toBe(true);
    expect(on.champSelectFull).toBe(true);
  });

  it("Discord keeps its application ID", () => {
    const s = base({ discord: { enabled: false, appId: "123456789012345678" } });
    const on = apply(s, overlayPatch("discord", true, s));
    expect(on.discord).toEqual({ enabled: true, appId: "123456789012345678" });
  });

  it("warns when an overlay needs another one that's off", () => {
    expect(overlayWarning("shop", base({ hudEnabled: false }))?.text).toBe("Needs In-game HUD on");
    expect(overlayWarning("shop", base({ hudEnabled: false }))?.needs).toBe("hud");
    expect(overlayWarning("shop", base())).toBeNull();
    expect(overlayWarning("picks", base({ autoDetectAugments: false }))?.text).toBe("Needs Augment grades on");
    expect(overlayWarning("picks", base({ autoDetectAugments: false }))?.needs).toBe("augments");
    // The arrow's layer also shows while augment detection is on.
    expect(overlayWarning("levelup", base({ hudEnabled: false }))).toBeNull();
    expect(overlayWarning("levelup", base({ hudEnabled: false, autoDetectAugments: false }))?.text).toBe("Needs In-game HUD on");
    expect(overlayWarning("loadingtags", base())).toBeNull();
    expect(overlayWarning("loadingtags", base({ webStats: false }))?.text).toMatch(/web stats/);
    expect(overlayWarning("loadingtags", base({ hudEnabled: false, autoDetectAugments: false }))?.needs).toBe("hud");
  });

  it("no warning for an overlay that's off", () => {
    expect(overlayWarning("shop", base({ hudEnabled: false, shopDetect: false }))).toBeNull();
    expect(overlayWarning("picks", base({ autoDetectAugments: false, detectPicks: false }))).toBeNull();
    expect(overlayWarning("discord", base({ discord: { enabled: false, appId: "" } }))).toBeNull();
  });

  it("Discord on without a valid application ID asks for one", () => {
    expect(overlayWarning("discord", base({ discord: { enabled: true, appId: "" } }))?.text).toMatch(/application ID/);
    expect(overlayWarning("discord", base({ discord: { enabled: true, appId: "abc" } }))).not.toBeNull();
    expect(overlayWarning("discord", base({ discord: { enabled: true, appId: "123456789012345678" } }))).toBeNull();
    expect(validDiscordAppId(" 123456789012345678 ")).toBe(true);
    expect(validDiscordAppId("12345")).toBe(false);
  });

  it("counts the overlays that are on", () => {
    const all = base({ discord: { enabled: true, appId: "" }, autoShowChampSelect: true });
    expect(overlaysOnCount(all)).toBe(OVERLAYS.filter((o) => overlayOn(o.id, all)).length);
    const none = OVERLAYS.reduce((s, o) => apply(s, overlayPatch(o.id, false, s)), base());
    expect(overlaysOnCount(none)).toBe(0);
  });

  it("every title, description and warning has Spanish and Portuguese text", () => {
    const strings = [
      ...OVERLAYS.flatMap((o) => [o.title, o.desc]),
      ...OVERLAY_GROUPS.map((g) => g.label),
      "Needs In-game HUD on",
      "Needs Augment grades on",
      overlayWarning("discord", base({ discord: { enabled: true, appId: "" } }))!.text,
    ];
    for (const lang of ["es", "pt"] as const) {
      setLanguage(lang);
      for (const s of strings) expect(t(s), `${lang}: ${s}`).not.toBe(s);
    }
  });

  it("points each overlay at a Settings section", () => {
    expect(overlayDef("hud").section).toBe("overlay");
    expect(overlayDef("levelup").section).toBe("detection");
    expect(overlayDef("discord").section).toBe("general");
  });
});
