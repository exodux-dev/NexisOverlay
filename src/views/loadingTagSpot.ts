// The loading screen tags' shape and where they go on screen. Kept light (no engine or game data):
// the HUD layer imports it; engine/loadingTags.ts builds the tags in the main window.
import type { ScoutTone } from "../engine/sources/opggProfile";

export interface LoadingTag {
  label: string;
  tone: ScoutTone;
}

export interface LoadingPlayerTags {
  /** Row on the loading screen: ORDER (blue side) on top, CHAOS below. */
  row: "top" | "bottom";
  /** Card from the left (0..4). */
  col: number;
  tags: LoadingTag[];
}

/**
 * Where a card's tags go, in px inside the game window (w × h). The loading screen is laid out
 * for 16:9 and centered: card centers sit at these fractions of that 16:9 width; the gap between
 * the rows runs from about 48.7% to 54.9% of the height, with the tip line in its middle.
 */
const COL_CENTER = [0.189, 0.343, 0.497, 0.651, 0.806];
export const CARD_WIDTH = 0.1325;
export function loadingTagSpot(row: "top" | "bottom", col: number, w: number, h: number): { x: number; y: number; cardWidth: number } {
  const content = Math.min(w, (h * 16) / 9);
  const left = (w - content) / 2;
  return {
    x: left + COL_CENTER[Math.max(0, Math.min(4, col))] * content,
    // Top row: hang under the cards. Bottom row: sit on top of the cards (y is the tag's bottom).
    y: row === "top" ? 0.489 * h : 0.54 * h,
    cardWidth: CARD_WIDTH * content,
  };
}
