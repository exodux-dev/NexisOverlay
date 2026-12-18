// In-game mini HUD layout options (settings.hud). Read defensively so older settings files
// (and a store that doesn't type `hud` yet) still get a complete, valid object.

import type { BenchCompare, BenchKey } from "../engine/benchmark";

export type HudPosition = "top-right" | "top-left" | "right-middle" | "bottom-left";

/** HUD widgets, drawn top to bottom in `order`. */
export type HudWidget = "shop" | "path" | "skill" | "threats" | "augments" | "power" | "farm" | "stats";

export interface HudSettings {
  /** Preset anchor (v1). Used when no free position (`x`/`y`) has been saved yet. */
  position: HudPosition;
  /**
   * Free position from the layout editor, as fractions (0..1) of the *free space* around the
   * panel: 0 = flush with the left/top margin, 1 = flush with the right/bottom margin. So a panel
   * docked right stays docked right whatever its size or the screen resolution. null = use `position`.
   */
  x: number | null;
  y: number | null;
  /** Size multiplier, 0.7..1.6. */
  scale: number;
  /** Panel background opacity, 0.15..1 (text stays fully opaque). */
  opacity: number;
  /** Widget toggles (key names kept from v1 so stored settings keep working). */
  showNextItem: boolean;
  showThreats: boolean;
  showSkillOrder: boolean;
  showBuildPath: boolean;
  showAugments: boolean;
  /** Team power line (team item-gold diff + your lane). Off by default. */
  showPower: boolean;
  /** CS per minute (your scoreboard), with a role target on Summoner's Rift. Off by default. */
  showFarm: boolean;
  /** Compact stats table (CS/min, KP, KDA, level, item gold vs the game average) — the Minimal look. */
  showStats: boolean;
  /** "Ctrl+Shift+Space for full view" footer. */
  showHint: boolean;
  /** Mostly see-through during normal play; fully visible when it matters (see hudWakeReason). */
  idleDim: boolean;
  /** Panel opacity while faded, 0.05..0.6. */
  idleOpacity: number;
  /** While faded: pointing at the panel shows it in full (off by default: it stays see-through). */
  hoverWake: boolean;
  /** Glowing arrow over League's own ability bar on the ability to level next. */
  levelArrows: boolean;
  /** Where League's Q W E R sit: horizontal center (fraction of width), vertical center (fraction
   *  of height) and the distance between two abilities (fraction of height; League's HUD scales with height). */
  barX: number;
  barY: number;
  barGap: number;
  /** Extra text: shop tips, why an item is suggested, the game phase label. Off by default. */
  showTips: boolean;
  /** While you're dead: expand the HUD with the shop first ("shop now"). */
  deathShop: boolean;
  /** ~8 s reminder to mark your augment pick in Nexis when an offer is detected. */
  pickReminder: boolean;
  /** Draw order of the widgets. */
  order: HudWidget[];
  /** Icons only, no labels. */
  compact: boolean;
  /** Lean panel: no header row, no section titles, small icons, skills only when a point is waiting. */
  slim: boolean;
  /** Collapsed to a tiny pill (next buy only). */
  collapsed: boolean;
  /** When the mouse is over the panel in game: keep it, fade it, or hide it. */
  hoverMode: HudHoverMode;
  /** Panel opacity while the mouse is over it ("fade"), 0.05..0.9. */
  hoverOpacity: number;
  /** Where the other overlay pieces sit (set in the on-screen layout editor). */
  layout: HudLayout;
  /** The stats box: which stats, how much detail, and what they're compared with. */
  bench: HudBench;
}

/**
 * Stats box options. `mode`: "simple" = your number with an up / down arrow, "standard" = you / avg
 * (the original look), "detailed" = you / avg / difference. `compare`: the other players in this
 * game, or your own average on this champion (falls back to the game when you have too few games).
 */
export type BenchMode = "simple" | "standard" | "detailed";
export type HudBench = Record<BenchKey, boolean> & { mode: BenchMode; compare: BenchCompare };
export const BENCH_DEFAULTS: HudBench = { csm: true, gpm: true, kp: true, kda: true, vis: false, mode: "standard", compare: "game" };

/** Stored (possibly missing / partial) `hud.bench` with defaults applied (keeps the original look). */
export function normalizeBench(raw: unknown): HudBench {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const D = BENCH_DEFAULTS;
  const b = (k: BenchKey) => (typeof r[k] === "boolean" ? (r[k] as boolean) : D[k]);
  return {
    csm: b("csm"),
    gpm: b("gpm"),
    kp: b("kp"),
    kda: b("kda"),
    vis: b("vis"),
    mode: r.mode === "simple" || r.mode === "detailed" ? r.mode : "standard",
    compare: r.compare === "champion" ? "champion" : "game",
  };
}

/**
 * Positions of the overlay pieces besides the HUD panel (which keeps `x` / `y` / `scale`) and the
 * level-up arrow (which keeps `barX` / `barY` / `barGap`: League's ability bar). All screen fractions.
 */
export interface HudLayout {
  /** Augment / stat tier badges: shift from their spot at the cards (fractions of width / height) + size. */
  badges: { dx: number; dy: number; scale: number };
  /** Top notices (pick reminder, reroll hint, "Picked"): top-center point of the row. */
  notices: { x: number; y: number };
}

/** The pieces the layout editor can move. */
export type HudElementId = "hud" | "badges" | "levelup" | "notices";
export const HUD_ELEMENTS: HudElementId[] = ["hud", "badges", "levelup", "notices"];

export const BADGE_SCALE = { min: 0.75, max: 1.5 } as const;
export const BADGE_SHIFT = { min: -0.5, max: 0.5 } as const;
export const LAYOUT_DEFAULTS: HudLayout = { badges: { dx: 0, dy: 0, scale: 1 }, notices: { x: 0.5, y: 0.005 } };

export type HudHoverMode = "off" | "fade" | "hide";
export const HUD_HOVER_OPACITY = { min: 0.05, max: 0.9 } as const;
export const HUD_IDLE_OPACITY = { min: 0.05, max: 0.6 } as const;
export const BAR = { x: { min: 0.2, max: 0.8 }, y: { min: 0.6, max: 0.995 }, gap: { min: 0.025, max: 0.09 } } as const;

/** Screen position (px) of League's Q / W / E / R from the calibration (`barX` / `barY` / `barGap`). */
export function abilitySlot(h: Pick<HudSettings, "barX" | "barY" | "barGap">, key: "Q" | "W" | "E" | "R", width: number, height: number): { x: number; y: number; size: number } {
  const i = ["Q", "W", "E", "R"].indexOf(key);
  const gap = h.barGap * height;
  return { x: h.barX * width + (i - 1.5) * gap, y: h.barY * height, size: gap * 0.85 };
}

/**
 * The same slot as CSS lengths in viewport units, so it always follows the layer window's real
 * size (a pixel size measured once can be stale if the window was still small when measured).
 */
export function abilitySlotCss(h: Pick<HudSettings, "barX" | "barY" | "barGap">, key: "Q" | "W" | "E" | "R"): { left: string; top: string; size: string } {
  const i = ["Q", "W", "E", "R"].indexOf(key);
  const r = (n: number) => +n.toFixed(4);
  return {
    left: `calc(${r(h.barX * 100)}vw + ${r((i - 1.5) * h.barGap * 100)}vh)`,
    top: `${r(h.barY * 100)}vh`,
    size: `${r(h.barGap * 85)}vh`,
  };
}

export const HUD_WIDGETS: HudWidget[] = ["shop", "path", "skill", "threats", "augments", "power", "farm", "stats"];

export const HUD_DEFAULTS: HudSettings = {
  position: "right-middle",
  x: null,
  y: null,
  scale: 1,
  opacity: 0.55,
  showNextItem: false,
  showThreats: false,
  showSkillOrder: false,
  showBuildPath: false,
  showAugments: false,
  showPower: false,
  showFarm: false,
  showStats: true,
  showHint: false,
  pickReminder: true,
  deathShop: true,
  showTips: false,
  levelArrows: true,
  barX: 0.463,
  barY: 0.932,
  barGap: 0.0435,
  idleDim: true,
  idleOpacity: 0.2,
  hoverWake: false,
  order: [...HUD_WIDGETS],
  compact: true,
  slim: true,
  collapsed: false,
  hoverMode: "off",
  hoverOpacity: 0.25,
  layout: LAYOUT_DEFAULTS,
  bench: BENCH_DEFAULTS,
};

export const HUD_SCALE = { min: 0.7, max: 1.6 } as const;
export const HUD_OPACITY = { min: 0.15, max: 1 } as const;

export const HUD_POSITIONS: Array<{ value: HudPosition; label: string }> = [
  { value: "top-left", label: "Top left" },
  { value: "top-right", label: "Top right" },
  { value: "right-middle", label: "Right middle" },
  { value: "bottom-left", label: "Bottom left" },
];

/** The settings toggle that switches a widget on. */
export const WIDGET_FLAG: Record<HudWidget, keyof Pick<HudSettings, "showNextItem" | "showBuildPath" | "showSkillOrder" | "showThreats" | "showAugments" | "showPower" | "showFarm" | "showStats">> = {
  shop: "showNextItem",
  path: "showBuildPath",
  skill: "showSkillOrder",
  threats: "showThreats",
  augments: "showAugments",
  power: "showPower",
  farm: "showFarm",
  stats: "showStats",
};

/** The HUD while you're dead: full size, shop first and on (other widgets as you set them). */
export function deathView(h: HudSettings): HudSettings {
  return { ...h, collapsed: false, compact: false, showNextItem: true, order: ["shop", ...h.order.filter((w) => w !== "shop")] };
}

export type HudPreset = "minimal" | "standard" | "full";

/** The widget set the HUD used to show by default (before the leaner "standard"). */
export const HUD_FULL_WIDGETS = { showNextItem: true, showSkillOrder: true, showBuildPath: true, showThreats: true, showAugments: true, showPower: false, showHint: true } as const;

/**
 * Widget / look settings a preset sets (position, size, opacity and hover mode are kept).
 * Minimal (default): the small stats table. Standard: a slim panel with the next buy, what you're
 * saving for and the skill to level when a point is waiting. Full: every widget, tips and titles.
 */
export function hudPreset(p: HudPreset): Partial<HudSettings> {
  if (p === "minimal")
    return { showNextItem: false, showSkillOrder: false, showBuildPath: false, showThreats: false, showAugments: false, showPower: false, showFarm: false, showStats: true, showHint: false, showTips: false, compact: true, slim: true, collapsed: false };
  if (p === "standard")
    return { showNextItem: true, showSkillOrder: true, showBuildPath: false, showThreats: false, showAugments: false, showPower: false, showFarm: false, showStats: false, showHint: false, showTips: false, compact: false, slim: true, collapsed: false };
  return { ...HUD_FULL_WIDGETS, showFarm: true, showStats: false, showTips: true, compact: false, slim: false, collapsed: false };
}

/** The preset the current settings match exactly, if any. */
export function activeHudPreset(h: HudSettings): HudPreset | undefined {
  const same = (p: HudPreset) => Object.entries(hudPreset(p)).every(([k, v]) => h[k as keyof HudSettings] === v);
  return same("minimal") ? "minimal" : same("standard") ? "standard" : same("full") ? "full" : undefined;
}

/**
 * Free-position equivalent of a v1 preset (keeps clear of League's own HUD: scoreboard/FPS at the
 * top right edge, team frames, chat lower left, minimap bottom right, ability bar bottom center).
 */
export function presetFrac(p: HudPosition): { x: number; y: number } {
  switch (p) {
    case "top-left":
      return { x: 0, y: 0.1 };
    case "right-middle":
      // Right edge, a little above center: clear of the scoreboard / FPS and of the team frames.
      return { x: 1, y: 0.45 };
    case "bottom-left":
      return { x: 0, y: 0.6 };
    default:
      return { x: 1, y: 0.1 };
  }
}

/** Where the panel is drawn: the saved free position, else the preset's equivalent. */
export function hudFrac(h: Pick<HudSettings, "x" | "y" | "position">): { x: number; y: number } {
  if (h.x !== null && h.y !== null) return { x: h.x, y: h.y };
  return presetFrac(h.position);
}

const clampNum = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

const fracOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null);

/** Valid, de-duplicated widget order; widgets missing from a stored order are appended. */
export function normalizeOrder(raw: unknown): HudWidget[] {
  const seen = new Set<HudWidget>();
  if (Array.isArray(raw)) for (const w of raw) if (HUD_WIDGETS.includes(w as HudWidget)) seen.add(w as HudWidget);
  for (const w of HUD_WIDGETS) seen.add(w);
  return [...seen];
}

/** Merge a stored (possibly partial / invalid / v1) `hud` object with the defaults. */
export function normalizeHud(raw: unknown): HudSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof HudSettings, unknown>>;
  const bool = (k: keyof HudSettings) => (typeof r[k] === "boolean" ? (r[k] as boolean) : (HUD_DEFAULTS[k] as boolean));
  let x = fracOrNull(r.x);
  let y = fracOrNull(r.y);
  if (x === null || y === null) x = y = null;
  return {
    position: HUD_POSITIONS.some((p) => p.value === r.position) ? (r.position as HudPosition) : HUD_DEFAULTS.position,
    x,
    y,
    scale: clampNum(r.scale, HUD_SCALE.min, HUD_SCALE.max, HUD_DEFAULTS.scale),
    opacity: clampNum(r.opacity, HUD_OPACITY.min, HUD_OPACITY.max, HUD_DEFAULTS.opacity),
    showNextItem: bool("showNextItem"),
    showThreats: bool("showThreats"),
    showSkillOrder: bool("showSkillOrder"),
    showBuildPath: bool("showBuildPath"),
    showAugments: bool("showAugments"),
    showPower: bool("showPower"),
    showFarm: bool("showFarm"),
    showStats: bool("showStats"),
    showHint: bool("showHint"),
    pickReminder: bool("pickReminder"),
    deathShop: bool("deathShop"),
    showTips: bool("showTips"),
    levelArrows: bool("levelArrows"),
    // The first default (0.497 / 0.935 / 0.05) was a guess; League's standard HUD measures as the
    // new default. Settings still on the old guess move over; a calibrated bar is kept.
    ...(r.barX === 0.497 && r.barY === 0.935 && r.barGap === 0.05
      ? { barX: HUD_DEFAULTS.barX, barY: HUD_DEFAULTS.barY, barGap: HUD_DEFAULTS.barGap }
      : {
          barX: clampNum(r.barX, BAR.x.min, BAR.x.max, HUD_DEFAULTS.barX),
          barY: clampNum(r.barY, BAR.y.min, BAR.y.max, HUD_DEFAULTS.barY),
          barGap: clampNum(r.barGap, BAR.gap.min, BAR.gap.max, HUD_DEFAULTS.barGap),
        }),
    idleDim: bool("idleDim"),
    idleOpacity: clampNum(r.idleOpacity, HUD_IDLE_OPACITY.min, HUD_IDLE_OPACITY.max, HUD_DEFAULTS.idleOpacity),
    hoverWake: bool("hoverWake"),
    order: normalizeOrder(r.order),
    compact: bool("compact"),
    slim: bool("slim"),
    collapsed: bool("collapsed"),
    hoverMode: r.hoverMode === "fade" || r.hoverMode === "hide" ? r.hoverMode : "off",
    hoverOpacity: clampNum(r.hoverOpacity, HUD_HOVER_OPACITY.min, HUD_HOVER_OPACITY.max, HUD_DEFAULTS.hoverOpacity),
    layout: normalizeLayout(r.layout),
    bench: normalizeBench(r.bench),
  };
}

/** Stored (possibly missing / partial) `hud.layout` with defaults applied and values clamped. */
export function normalizeLayout(raw: unknown): HudLayout {
  const r = (raw && typeof raw === "object" ? raw : {}) as { badges?: unknown; notices?: unknown };
  const b = (r.badges && typeof r.badges === "object" ? r.badges : {}) as Record<string, unknown>;
  const n = (r.notices && typeof r.notices === "object" ? r.notices : {}) as Record<string, unknown>;
  const D = LAYOUT_DEFAULTS;
  return {
    badges: {
      dx: clampNum(b.dx, BADGE_SHIFT.min, BADGE_SHIFT.max, D.badges.dx),
      dy: clampNum(b.dy, BADGE_SHIFT.min, BADGE_SHIFT.max, D.badges.dy),
      scale: clampNum(b.scale, BADGE_SCALE.min, BADGE_SCALE.max, D.badges.scale),
    },
    notices: { x: clampNum(n.x, 0, 1, D.notices.x), y: clampNum(n.y, 0, 1, D.notices.y) },
  };
}

/**
 * Badge position / size used to be global settings (`badgeOffset`, `theme.badgeScale`). A stored
 * HUD without its own badge layout takes them over, so the badges stay exactly where they were.
 * `rawHud` is the HUD as stored (before defaults were applied).
 */
export function migrateBadgeLayout(h: HudSettings, rawHud: unknown, legacy: { badgeOffset?: unknown; badgeScale?: unknown }): HudSettings {
  const stored = (rawHud as { layout?: { badges?: unknown } } | null | undefined)?.layout?.badges;
  if (stored && typeof stored === "object") return h;
  const badges = normalizeLayout({ badges: { dx: 0, dy: legacy.badgeOffset, scale: legacy.badgeScale } }).badges;
  return { ...h, layout: { ...h.layout, badges } };
}

/** The layout fields of the HUD settings (what the layout editor changes). */
export type HudLayoutFields = Pick<HudSettings, "position" | "x" | "y" | "scale" | "barX" | "barY" | "barGap" | "layout">;

/** `h` with one piece (or every piece) back at its default place and size. */
export function withReset(h: HudSettings, id: HudElementId | "all"): HudSettings {
  const D = HUD_DEFAULTS;
  switch (id) {
    case "all":
      return HUD_ELEMENTS.reduce((acc, e) => withReset(acc, e), h);
    case "hud":
      return { ...h, x: null, y: null, position: D.position, scale: D.scale };
    case "levelup":
      return { ...h, barX: D.barX, barY: D.barY, barGap: D.barGap };
    case "badges":
      return { ...h, layout: { ...h.layout, badges: { ...LAYOUT_DEFAULTS.badges } } };
    case "notices":
      return { ...h, layout: { ...h.layout, notices: { ...LAYOUT_DEFAULTS.notices } } };
  }
}

/** `to` with the layout fields of `from` (everything else in `to`, e.g. widget toggles, is kept). */
export function withLayoutOf(to: HudSettings, from: HudLayoutFields): HudSettings {
  return { ...to, position: from.position, x: from.x, y: from.y, scale: from.scale, barX: from.barX, barY: from.barY, barGap: from.barGap, layout: from.layout };
}

export function sameLayout(a: HudLayoutFields, b: HudLayoutFields): boolean {
  return (
    a.position === b.position &&
    a.x === b.x &&
    a.y === b.y &&
    a.scale === b.scale &&
    a.barX === b.barX &&
    a.barY === b.barY &&
    a.barGap === b.barGap &&
    JSON.stringify(a.layout) === JSON.stringify(b.layout)
  );
}

/** `settings.hud` with defaults applied, for any settings object (typed or not). */
export function hudOf(settings: unknown): HudSettings {
  return normalizeHud((settings as { hud?: Partial<HudSettings> } | null)?.hud);
}

/** Move a widget one step up (-1) or down (+1) in the order. */
export function moveWidget(order: HudWidget[], w: HudWidget, dir: -1 | 1): HudWidget[] {
  const i = order.indexOf(w);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

// ------------------------------------------------------------------ position math (layout editor)

export interface DragResult {
  x: number;
  y: number;
  /** Which guide the panel snapped to on each axis (for drawing guide lines). */
  snapX?: "start" | "center" | "end";
  snapY?: "start" | "center" | "end";
}

/**
 * Converts a panel's dragged pixel rect into free-space fractions, snapping to the screen edges
 * (inside `margin`) and center lines when within `snap` px. The panel is kept fully on screen.
 */
export function dragToFrac(
  rect: { left: number; top: number; width: number; height: number },
  screen: { width: number; height: number },
  margin: number,
  snap: number,
): DragResult {
  const axis = (pos: number, size: number, total: number): { f: number; s?: "start" | "center" | "end" } => {
    const free = total - 2 * margin - size;
    if (free <= 0) return { f: 0.5, s: "center" };
    const f = Math.min(1, Math.max(0, (pos - margin) / free));
    const px = f * free; // distance from the start margin
    if (px <= snap) return { f: 0, s: "start" };
    if (free - px <= snap) return { f: 1, s: "end" };
    if (Math.abs(px - free / 2) <= snap) return { f: 0.5, s: "center" };
    return { f };
  };
  const ax = axis(rect.left, rect.width, screen.width);
  const ay = axis(rect.top, rect.height, screen.height);
  const out: DragResult = { x: round4(ax.f), y: round4(ay.f) };
  if (ax.s) out.snapX = ax.s;
  if (ay.s) out.snapY = ay.s;
  return out;
}

/** Top-left pixel position of a panel at free-space fractions (inverse of dragToFrac). */
export function fracToPx(frac: { x: number; y: number }, size: { width: number; height: number }, screen: { width: number; height: number }, margin: number) {
  return {
    left: margin + frac.x * Math.max(0, screen.width - 2 * margin - size.width),
    top: margin + frac.y * Math.max(0, screen.height - 2 * margin - size.height),
  };
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;
