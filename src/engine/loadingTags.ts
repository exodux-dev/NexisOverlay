// Scouting tags for the loading screen: what the HUD layer draws in the gap between the two rows
// of player cards. The main window (which scouts the players) builds this and sends it to the HUD.
import type { GameSnapshot, PlayerState } from "./types";
import { scoutTags, type PlayerProfile, type ScoutTone } from "./sources/opggProfile";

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

/** Tags shown per player (the strongest first). */
export const LOADING_TAGS_PER_PLAYER = 2;

/**
 * The loading screen's tags, or [] when there's nothing to draw: not on the loading screen, not
 * a 5v5 layout (Arena lays its cards out differently), or no scouted profile has a tag yet.
 */
export function loadingTags(game: GameSnapshot | null | undefined, profiles: Record<string, PlayerProfile | string>): LoadingPlayerTags[] {
  if (!game?.loading || game.gameMode === "CHERRY") return [];
  const players: PlayerState[] = [game.me, ...game.allies, ...game.enemies];
  const order = players.filter((p) => p.team === "ORDER");
  const chaos = players.filter((p) => p.team === "CHAOS");
  if (order.length !== 5 || chaos.length !== 5) return [];
  const queue = game.gameMode === "CLASSIC" ? "SOLORANKED" : game.gameMode;
  const out: LoadingPlayerTags[] = [];
  for (const p of players) {
    const prof = p.riotId ? profiles[p.riotId] : undefined;
    if (typeof prof !== "object" || p.slot === undefined || p.slot > 4) continue;
    const tags = scoutTags(prof, { id: p.champion?.id ?? p.championName, name: p.champion?.name ?? p.championName }, queue, { position: p.position })
      .slice(0, LOADING_TAGS_PER_PLAYER)
      .map((t) => ({ label: t.label, tone: t.tone }));
    if (tags.length) out.push({ row: p.team === "ORDER" ? "top" : "bottom", col: p.slot, tags });
  }
  return out.sort((a, b) => (a.row === b.row ? a.col - b.col : a.row === "top" ? -1 : 1));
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
