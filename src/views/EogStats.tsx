// Everyone's end-of-game stats side by side (post-game summary → Stats, Profile → match → Stats):
// one column per player (your team first, you highlighted), one row per stat, best value in bold.
// The data is the League client's own end-of-game stats block, stored with the match.
//
//   <EogStatsTable players={record.players} data={data} />

import { useMemo } from "react";
import { t as tx } from "../i18n";
import { useApp } from "../app/store";
import { eogRows, teamsOf, type EogRow } from "../engine/eogStats";
import type { MatchPlayer, MatchRecord, StaticData } from "../engine/types";
import { clock } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { uiLocale } from "./profileParts";
import "./eogstats.css";

function cell(kind: EogRow["kind"], v: number | undefined): string {
  if (v === undefined) return "–";
  switch (kind) {
    case "kda":
      return v.toFixed(1);
    case "time":
      return clock(v);
    case "place":
      return `#${v}`;
    case "multi":
      return v <= 1 ? String(v) : `${v}×`;
    default:
      // Grouped from 1,000 up in every language (es / pt group with "." but skip 4-digit numbers).
      return Math.round(v).toLocaleString("en-US").replace(/,/g, uiLocale() === "en-US" ? "," : ".");
  }
}

/** "Your team" / "Enemy team", or in Arena "Your duo · #2" / "#1". */
function teamLabel(g: { mine: boolean; place?: number }, arena: boolean): string {
  if (!arena) return g.mine ? tx("Your team") : tx("Enemy team");
  const place = g.place !== undefined ? `#${g.place}` : "";
  if (g.mine) return place ? `${tx("Your duo")} · ${place}` : tx("Your duo");
  return place || tx("Other duo");
}

export function EogStatsTable({ players, data }: { players: MatchPlayer[]; data: StaticData | null | undefined }) {
  const streamer = useApp((s) => s.settings.streamerMode);
  const teams = useMemo(() => teamsOf(players), [players]);
  const cols = useMemo(() => teams.flatMap((g) => g.players.map((p, i) => ({ p, first: i === 0 }))), [teams]);
  const rows = useMemo(() => eogRows(cols.map((c) => c.p)), [cols]);
  const arena = players.some((p) => p.pl !== undefined) || teams.length > 2;

  return (
    <div className="eog">
      <div className="eog-wrap" role="region" aria-label={tx("Every player's end-of-game stats")} tabIndex={0}>
        <table className="eog-table">
          <thead>
            <tr className="eog-teams">
              <td className="eog-stick" />
              {teams.map((g) => (
                <th key={g.team} scope="colgroup" colSpan={g.players.length} className={`eog-team eog-start ${g.mine ? "eog-team-mine" : ""}`}>
                  <span>{teamLabel(g, arena)}</span>
                </th>
              ))}
            </tr>
            <tr className="eog-players">
              <td className="eog-stick" />
              {cols.map(({ p, first }, i) => {
                const champ = data?.championsById.get(p.ch);
                const champName = champ?.name ?? p.ch;
                const name = !streamer && p.n ? p.n : champName;
                return (
                  <th key={i} scope="col" className={`eog-player ${first ? "eog-start" : ""} ${p.me ? "eog-me" : ""}`} title={name === champName ? champName : `${name} · ${champName}`}>
                    <GameIcon src={champ?.icon} name={champName} size={30} />
                    <span className="eog-name">{p.me ? tx("You") : name}</span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} data-stat={r.key}>
                <th scope="row" className="eog-stick eog-label">
                  {tx(r.label)}
                </th>
                {r.values.map((v, i) => (
                  <td key={i} className={`tnum ${cols[i].first ? "eog-start" : ""} ${cols[i].p.me ? "eog-me" : ""} ${r.best.has(i) ? "eog-best" : ""}`}>
                    {cell(r.kind, v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="eog-note">{tx("Best of each row in bold. From the League client's end-of-game stats.")}</p>
    </div>
  );
}

/**
 * The Stats section for a match: the table, or why it's empty. Right after a game recorded live,
 * the client's stats can still be on their way.
 */
export function EogStatsSection({ record, data }: { record: MatchRecord; data: StaticData | null | undefined }) {
  if (record.players?.length) return <EogStatsTable players={record.players} data={data} />;
  const fresh = record.source !== "client" && Date.now() - Date.parse(record.date) < 10 * 60_000;
  return (
    <p className="eog-empty">
      {fresh
        ? tx("Waiting for the League client's end-of-game stats. They show here once the client has them.")
        : tx("Every player's stats come from the League client's end-of-game stats, which weren't saved for this game.")}
    </p>
  );
}
