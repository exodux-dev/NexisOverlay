import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../app/store";
import { HUD_DEFAULTS } from "./hudSettings";
import { augmentBadge } from "./layerParts";
import { LAYER_DEFAULTS, layerSettingsOf } from "./layerView";
import type { AugmentScore } from "../engine/augments";

describe("HUD layer view", () => {
  it("layer defaults match the app's settings defaults", () => {
    for (const [k, v] of Object.entries(LAYER_DEFAULTS)) expect(v, k).toEqual(DEFAULT_SETTINGS[k as keyof typeof DEFAULT_SETTINGS]);
    expect(layerSettingsOf({})).toEqual({ ...LAYER_DEFAULTS, hud: HUD_DEFAULTS });
  });

  it("reads stored settings and rejects bad values", () => {
    const s = layerSettingsOf({ language: "es", hotkeyToggle: "F1", hudEnabled: false, badgePlacement: "below", scanRegion: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, hud: { scale: 1.2 } });
    expect(s).toMatchObject({ language: "es", hotkeyToggle: "F1", hudEnabled: false, badgePlacement: "below", scanRegion: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 } });
    expect(s.hud.scale).toBe(1.2);
    const bad = layerSettingsOf({ language: "xx", hudEnabled: "yes", badgePlacement: "left", scanRegion: { x: "a" } });
    expect(bad).toMatchObject({ language: "en", hudEnabled: true, badgePlacement: "above", scanRegion: LAYER_DEFAULTS.scanRegion });
  });

  it("turns an augment rating into a small, serialisable badge", () => {
    const score = { grade: "A", score: 0.71, reasons: ["Strong on Ahri"], winRate: { rate: 0.548, games: 19300, pickRate: 0.011, source: "champion" }, augment: { name: "Back To Basics" } } as unknown as AugmentScore;
    expect(augmentBadge(score)).toEqual({ grade: "A", line: { k: "wr", rate: 0.548, games: 19300, pickRate: 0.011, source: "champion" }, reason: "Strong on Ahri" });
    expect(augmentBadge({ ...score, winRate: undefined, reasons: [] } as unknown as AugmentScore)).toEqual({ grade: "A", line: { k: "score", score: 0.71 } });
    expect(augmentBadge(undefined)).toEqual({ grade: "?", line: { k: "none" } });
  });
});
