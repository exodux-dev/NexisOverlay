import { describe, expect, it } from "vitest";
import { cleanUiPlace } from "./store";

describe("saved place (ui.json)", () => {
  it("keeps known pages and sections", () => {
    expect(cleanUiPlace({ tab: "tiers", champSection: "guide", profileTab: "form", settingsSection: "hotkeys" })).toEqual({
      tab: "tiers",
      champSection: "guide",
      profileTab: "form",
      settingsSection: "hotkeys",
    });
  });
  it("never reopens the Live game page or unknown values", () => {
    expect(cleanUiPlace({ tab: "live" })).toEqual({});
    expect(cleanUiPlace({ tab: "champselect", champSection: "nope", profileTab: 3 })).toEqual({});
    expect(cleanUiPlace(null)).toEqual({});
    expect(cleanUiPlace("tiers")).toEqual({});
  });
});
