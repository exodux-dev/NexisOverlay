// What a "Wrapped"-style game recap says: a title for how the game went, a few big stat tiles and
// one highlight against your own usual. Pure (no canvas), so it's unit-tested.
import { compareToUsual } from "../engine/gameReport";
import { gameCsPerMin } from "../engine/farm";
import { matchMode } from "../engine/mode";
import { firstItemAt } from "../engine/gameReport";
import type { MatchRecord, StaticData } from "../engine/types";

export interface WrappedTile {
  value: string;
  label: string;
}

export interface WrappedFacts {
  win: boolean;
  /** Big headline, e.g. "The Carry". */
  title: string;
  /** One line under it. */
  subtitle: string;
  kda: string;
  ratio: string;
  tiles: WrappedTile[];
  /** One line about this game vs your usual on the champion (or your record on it). */
  highlight?: string;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export function wrappedFacts(rec: MatchRecord, history: MatchRecord[], data?: StaticData | null): WrappedFacts {
  const win = rec.result === "Win";
  const ratioN = (rec.kills + rec.assists) / Math.max(1, rec.deaths);
  const mode = matchMode(rec);
  const farmMode = mode === "sr" || mode === "aram";
  const csMin = farmMode ? gameCsPerMin(rec) : undefined;
  const ta = rec.kills + rec.assists;

  let title: string;
  let subtitle: string;
  if (rec.deaths === 0 && ta >= 3) [title, subtitle] = ["Untouchable", "Not a single death. Not one."];
  else if (rec.kills >= 15) [title, subtitle] = ["Kill Collector", `${rec.kills} kills. They'll remember you.`];
  else if (ratioN >= 5) [title, subtitle] = ["The Carry", `A ${ratioN.toFixed(1)} KDA. You were everywhere.`];
  else if (rec.assists >= 20) [title, subtitle] = ["Team Player", `${rec.assists} assists. Everyone's favorite teammate.`];
  else if (csMin !== undefined && csMin >= 8) [title, subtitle] = ["The Farmer", `${csMin.toFixed(1)} CS a minute. Every last minion.`];
  else if (win) [title, subtitle] = ["Victory Lap", "GG. Another one in the books."];
  else if (ratioN >= 3) [title, subtitle] = ["Played Well", "You did your part. Next one's yours."];
  else [title, subtitle] = ["Tough One", "Shake it off. Queue again."];

  const tiles: WrappedTile[] = [{ value: ratioN.toFixed(2), label: "KDA ratio" }];
  if (csMin !== undefined) tiles.push({ value: csMin.toFixed(1), label: "CS per minute" });
  const first = firstItemAt(rec, data);
  if (first !== undefined) tiles.push({ value: clock(first), label: "First item" });
  tiles.push({ value: String(ta), label: "Kills + assists" });
  if (rec.durationSec > 0) tiles.push({ value: clock(rec.durationSec), label: "Game length" });

  let highlight: string | undefined;
  const best = compareToUsual(rec, history, data).find((r) => r.better && (farmMode || (r.key !== "csMin" && r.key !== "cs10")));
  if (best) highlight = `${best.label}: ${best.value} — ${best.diff} vs your usual`;
  else {
    // Your record on the champion up to this game, in this mode (History can show old games).
    const games = history.filter((m) => m.champion === rec.champion && m.date <= rec.date && matchMode(m) === mode);
    if (!games.some((m) => m.id === rec.id)) games.push(rec);
    const wins = games.filter((m) => m.result === "Win").length;
    if (games.length > 1) highlight = `Game ${games.length} on this champion · ${wins}W ${games.length - wins}L`;
  }

  return { win, title, subtitle, kda: `${rec.kills} / ${rec.deaths} / ${rec.assists}`, ratio: ratioN.toFixed(2), tiles: tiles.slice(0, 4), highlight };
}
