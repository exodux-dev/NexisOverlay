// Scouting tags for the loading screen: what the HUD layer draws in the gap between the two rows
// of player cards. The main window (which scouts the players) builds this and sends it to the HUD.
import type { GameSnapshot, PlayerState } from "./types";
import { scoutTags, type PlayerProfile } from "./sources/opggProfile";
import type { LoadingPlayerTags } from "../views/loadingTagSpot";

export { loadingTagSpot, CARD_WIDTH, type LoadingTag, type LoadingPlayerTags } from "../views/loadingTagSpot";

/** Tags shown per player (the strongest first). */
export const LOADING_TAGS_PER_PLAYER = 2;

/**
 * The loading screen's tags, or [] when there's nothing to draw: not on the loading screen, not
 * a 5v5 layout (Arena lays its cards out differently), or no scouted profile has a tag yet.
 * `teamOrder`: your team's champions in champ select's order. The loading screen lays your
 * teammates' cards out in that order (which isn't always the game's player list order), with yours
 * always in the middle.
 */
export function loadingTags(game: GameSnapshot | null | undefined, profiles: Record<string, PlayerProfile | string>, teamOrder: string[] = []): LoadingPlayerTags[] {
  if (!game?.loading || game.gameMode === "CHERRY") return [];
  const players: PlayerState[] = [game.me, ...game.allies, ...game.enemies];
  const order = players.filter((p) => p.team === "ORDER");
  const chaos = players.filter((p) => p.team === "CHAOS");
  if (order.length !== 5 || chaos.length !== 5) return [];
  const queue = game.gameMode === "CLASSIC" ? "SOLORANKED" : game.gameMode;
  const mine = players.filter((p) => p.team === game.me.team);
  const idOf = (p: PlayerState) => p.champion?.id ?? p.championName;
  const ordered = teamOrder.length === 5 && mine.every((p) => teamOrder.filter((id) => id === idOf(p)).length === 1);
  // Your own card is always the middle one of your row; your teammates keep their order around it
  // (champ select's order when known, else the game's).
  const rank = (p: PlayerState) => (ordered ? teamOrder.indexOf(idOf(p)) : (p.slot ?? 0));
  const myRow = [...mine.filter((p) => p !== game.me).sort((a, b) => rank(a) - rank(b))];
  myRow.splice(2, 0, game.me);
  const colOf = (p: PlayerState) => (p.team === game.me.team ? myRow.indexOf(p) : p.slot);
  const out: LoadingPlayerTags[] = [];
  for (const p of players) {
    const prof = p.riotId ? profiles[p.riotId] : undefined;
    const col = colOf(p);
    if (typeof prof !== "object" || col === undefined || col < 0 || col > 4) continue;
    const tags = scoutTags(prof, { id: p.champion?.id ?? p.championName, name: p.champion?.name ?? p.championName }, queue, { position: p.position })
      .slice(0, LOADING_TAGS_PER_PLAYER)
      .map((t) => ({ label: t.label, tone: t.tone }));
    if (tags.length) out.push({ row: p.team === "ORDER" ? "top" : "bottom", col, tags });
  }
  return out.sort((a, b) => (a.row === b.row ? a.col - b.col : a.row === "top" ? -1 : 1));
}

