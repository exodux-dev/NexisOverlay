// Geometry for the on-screen layout editor (LayoutEditor.tsx): snapping a dragged piece to the
// screen edges, the screen center lines and the other pieces' edges, keeping it on screen, and
// turning a dragged pixel rect back into the screen fractions stored in settings.

import { BADGE_SCALE, BADGE_SHIFT, BAR, HUD_SCALE, type HudElementId, type HudSettings } from "./hudSettings";

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** A guide line to draw: a vertical line at x = `at` (axis "x") or a horizontal one at y = `at`. */
export interface Guide {
  axis: "x" | "y";
  at: number;
  /** What it lines up with: the screen (edge / center) or another piece. */
  kind: "screen" | "element";
}

export interface SnapResult {
  /** Correction to add to the dragged rect's position. */
  dx: number;
  dy: number;
  guides: Guide[];
}

/** Distance (px) within which a piece snaps. */
export const SNAP_PX = 10;
/** Screen-edge inset the pieces snap to (the HUD panel's own margin). */
export const EDGE_MARGIN = 14;
const TIE_PX = 0.5;

const round = (v: number, digits = 4) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Target {
  at: number;
  kind: Guide["kind"];
  /** Which of the dragged rect's points may snap to it (0 = start edge, 1 = center, 2 = end edge). */
  points: number[];
}

function snapAxis(start: number, size: number, targets: Target[], threshold: number): { d: number; at?: number; kind?: Guide["kind"] } {
  const pts = [start, start + size / 2, start + size];
  let best: { d: number; at: number; kind: Guide["kind"] } | undefined;
  for (const t of targets)
    for (const p of t.points) {
      const d = t.at - pts[p]!;
      if (Math.abs(d) > threshold) continue;
      // Within half a pixel counts as a tie (pieces are laid out in fractional px): the screen wins.
      const closer = !best || Math.abs(d) < Math.abs(best.d) - TIE_PX;
      const tie = !!best && Math.abs(Math.abs(d) - Math.abs(best.d)) <= TIE_PX && t.kind === "screen" && best.kind !== "screen";
      if (closer || tie) best = { d, at: t.at, kind: t.kind };
    }
  return best ?? { d: 0 };
}

/**
 * Snaps a dragged rect: its left / right edges to the screen edges (inset by `margin`), its center
 * to the screen center lines, and any of its edges / center to the same of every other piece.
 * The nearest candidate within `threshold` px wins on each axis (the screen on a tie).
 */
export function snapRect(rect: Rect, screen: Size, others: Rect[], threshold = SNAP_PX, margin = EDGE_MARGIN): SnapResult {
  const axisTargets = (total: number, pick: (r: Rect) => [number, number]): Target[] => [
    { at: margin, kind: "screen", points: [0] },
    { at: total / 2, kind: "screen", points: [1] },
    { at: total - margin, kind: "screen", points: [2] },
    ...others.flatMap((o) => {
      const [s, len] = pick(o);
      return [s, s + len / 2, s + len].map((at) => ({ at, kind: "element" as const, points: [0, 1, 2] }));
    }),
  ];
  const x = snapAxis(rect.left, rect.width, axisTargets(screen.width, (o) => [o.left, o.width]), threshold);
  const y = snapAxis(rect.top, rect.height, axisTargets(screen.height, (o) => [o.top, o.height]), threshold);
  const guides: Guide[] = [];
  if (x.at !== undefined) guides.push({ axis: "x", at: x.at, kind: x.kind! });
  if (y.at !== undefined) guides.push({ axis: "y", at: y.at, kind: y.kind! });
  return { dx: x.d, dy: y.d, guides };
}

/** Correction that keeps a rect fully on screen (a rect bigger than the screen is pinned to 0). */
export function keepOnScreen(rect: Rect, screen: Size): { dx: number; dy: number } {
  const fit = (start: number, size: number, total: number) => {
    if (start + size > total) return total - size - start;
    if (start < 0) return -start;
    return 0;
  };
  return { dx: fit(rect.left, rect.width, screen.width), dy: fit(rect.top, rect.height, screen.height) };
}

/** Moves `rect` by (dx, dy), then snaps (unless `free`) and keeps it on screen. Returns the final shift. */
export function dragRect(rect: Rect, dx: number, dy: number, screen: Size, others: Rect[], free: boolean): SnapResult {
  const moved = { ...rect, left: rect.left + dx, top: rect.top + dy };
  const snap = free ? { dx: 0, dy: 0, guides: [] } : snapRect(moved, screen, others);
  const snapped = { ...moved, left: moved.left + snap.dx, top: moved.top + snap.dy };
  const keep = keepOnScreen(snapped, screen);
  // A guide only means something if the piece really sits on it.
  const guides = snap.guides.filter((g) => (g.axis === "x" ? keep.dx === 0 : keep.dy === 0));
  return { dx: dx + snap.dx + keep.dx, dy: dy + snap.dy + keep.dy, guides };
}

/** HUD panel free-space fraction (hudSettings.ts) for a panel whose top-left is at `start`. */
export function toFreeFrac(start: number, size: number, total: number, margin = EDGE_MARGIN): number {
  const free = total - 2 * margin - size;
  if (free <= 0) return 0.5;
  return round(clamp((start - margin) / free, 0, 1));
}

/**
 * The settings of one piece after it was moved by (dx, dy) px from where it was at `base`
 * (`rect`: its rect at `base`). Values stay in their valid ranges.
 */
export function moveElement(id: HudElementId, base: HudSettings, rect: Rect, dx: number, dy: number, screen: Size): HudSettings {
  const fx = dx / Math.max(1, screen.width);
  const fy = dy / Math.max(1, screen.height);
  switch (id) {
    case "hud":
      return { ...base, x: toFreeFrac(rect.left + dx, rect.width, screen.width), y: toFreeFrac(rect.top + dy, rect.height, screen.height) };
    case "levelup":
      return { ...base, barX: round(clamp(base.barX + fx, BAR.x.min, BAR.x.max)), barY: round(clamp(base.barY + fy, BAR.y.min, BAR.y.max)) };
    case "badges": {
      const b = base.layout.badges;
      const badges = { ...b, dx: round(clamp(b.dx + fx, BADGE_SHIFT.min, BADGE_SHIFT.max)), dy: round(clamp(b.dy + fy, BADGE_SHIFT.min, BADGE_SHIFT.max)) };
      return { ...base, layout: { ...base.layout, badges } };
    }
    case "notices": {
      const n = base.layout.notices;
      return { ...base, layout: { ...base.layout, notices: { x: round(clamp(n.x + fx, 0, 1)), y: round(clamp(n.y + fy, 0, 1)) } } };
    }
  }
}

/** Whether a piece can be resized (the top notices can't). */
export const resizable = (id: HudElementId) => id !== "notices";

/** The settings of one piece resized by `factor` (new width / width at `base`). */
export function resizeElement(id: HudElementId, base: HudSettings, factor: number): HudSettings {
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  switch (id) {
    case "hud":
      return { ...base, scale: round(clamp(base.scale * f, HUD_SCALE.min, HUD_SCALE.max), 2) };
    case "levelup":
      return { ...base, barGap: round(clamp(base.barGap * f, BAR.gap.min, BAR.gap.max)) };
    case "badges": {
      const scale = round(clamp(base.layout.badges.scale * f, BADGE_SCALE.min, BADGE_SCALE.max), 2);
      return { ...base, layout: { ...base.layout, badges: { ...base.layout.badges, scale } } };
    }
    case "notices":
      return base;
  }
}

/** Arrow-key nudge: 1 px, 10 px with Shift. */
export function nudgeStep(key: string, shift: boolean): { dx: number; dy: number } | null {
  const n = shift ? 10 : 1;
  switch (key) {
    case "ArrowLeft":
      return { dx: -n, dy: 0 };
    case "ArrowRight":
      return { dx: n, dy: 0 };
    case "ArrowUp":
      return { dx: 0, dy: -n };
    case "ArrowDown":
      return { dx: 0, dy: n };
    default:
      return null;
  }
}

/** Union of rects (null when there are none). */
export function unionRect(rects: Rect[]): Rect | null {
  const ok = rects.filter((r) => r.width > 0 || r.height > 0);
  if (!ok.length) return null;
  const left = Math.min(...ok.map((r) => r.left));
  const top = Math.min(...ok.map((r) => r.top));
  const right = Math.max(...ok.map((r) => r.left + r.width));
  const bottom = Math.max(...ok.map((r) => r.top + r.height));
  return { left, top, width: right - left, height: bottom - top };
}
