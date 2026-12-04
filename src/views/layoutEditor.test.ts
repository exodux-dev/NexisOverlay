import { describe, expect, it } from "vitest";
import { normalizeSettings } from "../app/store";
import { BAR, HUD_DEFAULTS, LAYOUT_DEFAULTS, abilitySlot, migrateBadgeLayout, normalizeHud, normalizeLayout, sameLayout, withLayoutOf, withReset } from "./hudSettings";
import { dragRect, keepOnScreen, moveElement, nudgeStep, resizeElement, snapRect, toFreeFrac, unionRect, type Rect } from "./layoutMath";
import { badgeStyle } from "./layerParts";

const SCREEN = { width: 1920, height: 1080 };
const box = (left: number, top: number, width = 100, height = 50): Rect => ({ left, top, width, height });

describe("layout editor snapping", () => {
  it("snaps the center to the screen center lines", () => {
    // center at x 955 / y 545: 5 px off both center lines
    const r = snapRect(box(905, 520), SCREEN, []);
    expect(r.dx).toBe(5);
    expect(r.dy).toBe(-5);
    expect(r.guides).toEqual([
      { axis: "x", at: 960, kind: "screen" },
      { axis: "y", at: 540, kind: "screen" },
    ]);
  });

  it("snaps edges to the screen edges (inset by the margin)", () => {
    expect(snapRect(box(20, 300), SCREEN, []).dx).toBe(-6); // left edge → 14
    expect(snapRect(box(1810, 300), SCREEN, []).dx).toBe(-4); // right edge 1910 → 1906
    expect(snapRect(box(300, 1020), SCREEN, []).dy).toBe(-4); // bottom 1070 → 1066
  });

  it("does nothing out of range", () => {
    const r = snapRect(box(400, 300), SCREEN, []);
    expect(r).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  it("lines up with other pieces' edges and centers, nearest wins", () => {
    const other = box(600, 100, 200, 80); // left 600, center 700, right 800; top 100, bottom 180
    // left edge 3 px right of the other's right edge
    const a = snapRect(box(803, 400), SCREEN, [other]);
    expect(a.dx).toBe(-3);
    expect(a.guides).toContainEqual({ axis: "x", at: 800, kind: "element" });
    // top 2 px below the other's bottom; left 4 px from its left: both axes snap
    const b = snapRect(box(604, 182), SCREEN, [other]);
    expect(b.dx).toBe(-4);
    expect(b.dy).toBe(-2);
    // centers: 652 + 50 = 702 → 700
    expect(snapRect(box(652, 500), SCREEN, [other]).dx).toBe(-2);
  });

  it("prefers the screen guide on a tie", () => {
    const other = box(955, 0, 10, 10); // its left edge at 955, 5 px left of the center line
    const r = snapRect(box(905, 600), SCREEN, [other]); // center 955: 0 to the other's left, 5 to the screen center
    expect(r.dx).toBe(0);
    expect(r.guides[0]).toMatchObject({ axis: "x", at: 955, kind: "element" });
    const tie = snapRect(box(907.5, 600), SCREEN, [box(962.5, 0, 0, 0)]); // center 957.5: 2.5 to both
    expect(tie.guides[0]).toMatchObject({ at: 960, kind: "screen" });
    // a piece centered a fraction of a pixel off the center line still gives the screen guide
    const near = snapRect(box(904, 600), SCREEN, [box(959.7, 0, 0.6, 0)]); // center 954: 5.7 to the other's center, 6 to the screen's
    expect(near).toMatchObject({ dx: 6, guides: [{ axis: "x", at: 960, kind: "screen" }] });
  });

  it("keeps pieces on screen", () => {
    expect(keepOnScreen(box(-20, 10), SCREEN)).toEqual({ dx: 20, dy: 0 });
    expect(keepOnScreen(box(1900, 1060), SCREEN)).toEqual({ dx: -80, dy: -30 });
  });

  it("dragRect: snaps unless free, then keeps on screen", () => {
    const start = box(100, 100);
    // drag so the center lands 4 px left of the screen center
    const snapped = dragRect(start, 806, 0, SCREEN, [], false);
    expect(snapped.dx).toBe(810);
    expect(snapped.guides).toHaveLength(1);
    const free = dragRect(start, 806, 0, SCREEN, [], true);
    expect(free).toEqual({ dx: 806, dy: 0, guides: [] });
    const off = dragRect(start, -500, 0, SCREEN, [], true);
    expect(off.dx).toBe(-100);
  });

  it("arrow key nudges", () => {
    expect(nudgeStep("ArrowLeft", false)).toEqual({ dx: -1, dy: 0 });
    expect(nudgeStep("ArrowDown", true)).toEqual({ dx: 0, dy: 10 });
    expect(nudgeStep("a", false)).toBeNull();
  });

  it("unions rects", () => {
    expect(unionRect([box(10, 10, 10, 10), box(40, 5, 10, 10)])).toEqual({ left: 10, top: 5, width: 40, height: 15 });
    expect(unionRect([])).toBeNull();
  });
});

describe("layout editor → settings", () => {
  it("HUD panel: free-space fractions; centered panel is 0.5", () => {
    const w = 300;
    expect(toFreeFrac((1920 - w) / 2, w, 1920)).toBe(0.5);
    expect(toFreeFrac(14, w, 1920)).toBe(0);
    expect(toFreeFrac(1920 - 14 - w, w, 1920)).toBe(1);
    const h = moveElement("hud", HUD_DEFAULTS, box(1606, 300, 300, 200), -796, 0, SCREEN);
    expect(h.x).toBe(0.5);
  });

  it("level-up arrow moves the ability bar calibration, resize changes the spacing", () => {
    const h = moveElement("levelup", HUD_DEFAULTS, box(0, 0), 192, -108, SCREEN);
    expect(h.barX).toBeCloseTo(HUD_DEFAULTS.barX + 0.1);
    expect(h.barY).toBeCloseTo(HUD_DEFAULTS.barY - 0.1);
    expect(moveElement("levelup", HUD_DEFAULTS, box(0, 0), 5000, 0, SCREEN).barX).toBe(BAR.x.max);
    expect(resizeElement("levelup", HUD_DEFAULTS, 1.2).barGap).toBeCloseTo(HUD_DEFAULTS.barGap * 1.2);
  });

  it("badges move by a screen-fraction shift and resize their scale", () => {
    const h = moveElement("badges", HUD_DEFAULTS, box(0, 0), 96, 54, SCREEN);
    expect(h.layout.badges).toEqual({ dx: 0.05, dy: 0.05, scale: 1 });
    expect(resizeElement("badges", h, 1.3).layout.badges.scale).toBe(1.3);
    expect(resizeElement("badges", h, 9).layout.badges.scale).toBe(1.5);
    // the default layout object is not mutated
    expect(LAYOUT_DEFAULTS.badges).toEqual({ dx: 0, dy: 0, scale: 1 });
  });

  it("notices move their top-center point", () => {
    const h = moveElement("notices", HUD_DEFAULTS, box(0, 0), -192, 108, SCREEN);
    expect(h.layout.notices).toEqual({ x: 0.4, y: 0.105 });
    expect(resizeElement("notices", h, 2)).toBe(h);
  });

  it("HUD resize scales and clamps", () => {
    expect(resizeElement("hud", HUD_DEFAULTS, 1.25).scale).toBe(1.25);
    expect(resizeElement("hud", HUD_DEFAULTS, 0.1).scale).toBe(0.7);
  });

  it("reset puts one piece (or all) back", () => {
    const moved = { ...HUD_DEFAULTS, x: 0.2, y: 0.3, scale: 1.3, barX: 0.5, layout: { badges: { dx: 0.1, dy: 0.1, scale: 1.2 }, notices: { x: 0.2, y: 0.2 } } };
    const hudOnly = withReset(moved, "hud");
    expect(hudOnly).toMatchObject({ x: null, y: null, scale: 1, barX: 0.5 });
    expect(hudOnly.layout.badges.dx).toBe(0.1);
    const all = withReset(moved, "all");
    expect(sameLayout(all, HUD_DEFAULTS)).toBe(true);
  });

  it("withLayoutOf keeps everything but the layout fields", () => {
    const mine = { ...HUD_DEFAULTS, showFarm: true, opacity: 0.8 };
    const out = withLayoutOf(mine, { ...HUD_DEFAULTS, x: 0.3, y: 0.4, layout: { ...LAYOUT_DEFAULTS, notices: { x: 0.1, y: 0.1 } } });
    expect(out).toMatchObject({ showFarm: true, opacity: 0.8, x: 0.3, y: 0.4 });
    expect(out.layout.notices).toEqual({ x: 0.1, y: 0.1 });
  });
});

describe("layout settings migration", () => {
  it("normalizes a missing / partial / invalid layout", () => {
    expect(normalizeHud({}).layout).toEqual(LAYOUT_DEFAULTS);
    expect(normalizeLayout({ badges: { dy: 0.04 }, notices: { x: 7 } })).toEqual({ badges: { dx: 0, dy: 0.04, scale: 1 }, notices: { x: 1, y: 0.005 } });
    expect(normalizeLayout("junk")).toEqual(LAYOUT_DEFAULTS);
  });

  it("takes the old global badge offset / size over, once", () => {
    const h = normalizeHud({});
    expect(migrateBadgeLayout(h, {}, { badgeOffset: -0.03, badgeScale: 1.25 }).layout.badges).toEqual({ dx: 0, dy: -0.03, scale: 1.25 });
    // a HUD that already has its own badge layout keeps it
    const own = normalizeHud({ layout: { badges: { dx: 0.1, dy: 0.02, scale: 0.9 } } });
    expect(migrateBadgeLayout(own, { layout: { badges: { dx: 0.1, dy: 0.02, scale: 0.9 } } }, { badgeOffset: -0.03, badgeScale: 1.25 })).toBe(own);
  });

  it("settings: badges stay where they were (active and per-mode layouts)", () => {
    const s = normalizeSettings({ badgeOffset: 0.02, theme: { badgeScale: 1.2 }, hud: { scale: 1.1 }, hudByMode: { arena: { scale: 0.9 } } } as never, true);
    expect(s.hud.layout.badges).toEqual({ dx: 0, dy: 0.02, scale: 1.2 });
    expect(s.hud.scale).toBe(1.1);
    expect(s.hudByMode.arena?.layout.badges).toEqual({ dx: 0, dy: 0.02, scale: 1.2 });
    expect(s.hudByMode.arena?.scale).toBe(0.9);
    // the level-up arrow keeps its calibration (it is already stored as screen fractions)
    const cal = normalizeSettings({ hud: { barX: 0.48, barY: 0.94, barGap: 0.05 } } as never);
    expect(cal.hud).toMatchObject({ barX: 0.48, barY: 0.94, barGap: 0.05 });
    // and a saved layout is not overwritten by the old values on the next load
    const again = normalizeSettings({ ...s, badgeOffset: 0.09 } as never, true);
    expect(again.hud.layout.badges).toEqual({ dx: 0, dy: 0.02, scale: 1.2 });
  });

  it("fresh install: default layout", () => {
    expect(normalizeSettings({}).hud.layout).toEqual(LAYOUT_DEFAULTS);
  });

  it("migrated badges render exactly where the old offset put them", () => {
    const region = { x: 0.14, y: 0.16, w: 0.72, h: 0.46 };
    const s = normalizeSettings({ badgeOffset: 0.02 } as never);
    const style = badgeStyle(region, 0.5, s.hud.layout.badges, "above") as Record<string, string>;
    // old: top calc((y + offset) * 100vh - 8px), left (x + cardX * w) * 100vw
    expect(style.top).toBe("calc(18vh - 8px)");
    expect(style.left).toBe("50vw");
    expect(style["--nl-shift"]).toBe("-100%");
    expect((badgeStyle(region, 0.5, s.hud.layout.badges, "below") as Record<string, string>).top).toBe("calc(64vh + 8px)");
  });

  it("ability slots follow the moved bar", () => {
    const h = moveElement("levelup", HUD_DEFAULTS, box(0, 0), 96, 0, SCREEN);
    expect(abilitySlot(h, "Q", 1920, 1080).x - abilitySlot(HUD_DEFAULTS, "Q", 1920, 1080).x).toBeCloseTo(96, 0);
  });
});
