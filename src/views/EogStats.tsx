// End-of-game stats (post-game summary → Stats, Profile → match → Stats). Your own stats first and
// big, each against your team's and the enemies' average and your rank in the game; "Show all
// players" (remembered) adds everyone's stats side by side: one column per player (your team
// first, you highlighted), one row per stat, best value in bold. The data is the League client's
// own end-of-game stats block, stored with the match.
//
//   <EogStatsSection record={record} data={data} />

import { useMemo } from "react";
import { getLanguage, tf, t as tx } from "../i18n";
import { actions, useApp } from "../app/store";
import { eogRows, myFocus, teamsOf, type EogRow, type FocusStat, type MyFocus } from "../engine/eogStats";
import type { MatchPlayer, MatchRecord, StaticData } from "../engine/types";
import { clock } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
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

/** 1st, 2nd… (1.º in Spanish, 1º in Portuguese). */
export function ordinal(n: number): string {
  const lang = getLanguage();
  if (lang === "es") return `${n}.º`;
  if (lang === "pt") return `${n}º`;
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suffix}`;
}

/** +34% (whole percent), +4.5% under 10%; `undefined` when there's nothing to compare with. */
export function pctText(f: number | undefined): string | undefined {
  if (f === undefined || !Number.isFinite(f)) return undefined;
  const p = f * 100;
  if (Math.abs(p) < 0.5) return "±0%";
  const v = Math.abs(p) < 10 ? p.toFixed(1) : Math.round(p).toString();
  const sep = uiLocale() === "en-US" ? "." : ",";
  return `${p > 0 ? "+" : "−"}${v.replace("-", "").replace(".", sep)}%`;
}

function FocusCard({ s, arena, kda }: { s: FocusStat; arena: boolean; kda?: string }) {
  const max = Math.max(s.value, s.team ?? 0, s.enemy ?? 0) || 1;
  const bars: Array<{ k: string; label: string; v: number | undefined; me?: boolean }> = [
    { k: "me", label: tx("You"), v: s.value, me: true },
    { k: "team", label: arena ? tx("Your duo") : tx("Your team"), v: s.team },
    { k: "enemy", label: arena ? tx("Other duos") : tx("Enemies"), v: s.enemy },
  ];
  // Above the average reads green, below red (damage taken: plain, more isn't better or worse).
  const diff = (f: number | undefined) => (s.tone === "neutral" ? "plain" : f === undefined || Math.abs(f) < 0.005 ? "even" : f > 0 ? "up" : "down");
  const vsTeam = pctText(s.vsTeam);
  const vsEnemy = pctText(s.vsEnemy);
  return (
    <li className={`eogf-card eogf-${s.tone}`} data-focus={s.key}>
      <div className="eogf-top">
        <span className="eogf-label">{tx(s.label)}</span>
        <span className="eogf-rank tnum" title={tx("Your rank among everyone in the game")}>
          {tf("{rank} of {n}", { rank: ordinal(s.rank), n: s.of })}
        </span>
      </div>
      <div className="eogf-value tnum">
        {cell(s.kind, s.value)}
        {kda && <span className="eogf-sub">{kda}</span>}
      </div>
      {(vsTeam || vsEnemy) && (
        <div className="eogf-vs">
          {vsTeam && <span className={`eogf-diff eogf-${diff(s.vsTeam)}`}>{tf(arena ? "{pct} vs your duo" : "{pct} vs your team", { pct: vsTeam })}</span>}
          {vsEnemy && <span className={`eogf-diff eogf-${diff(s.vsEnemy)}`}>{tf(arena ? "{pct} vs other duos" : "{pct} vs enemies", { pct: vsEnemy })}</span>}
        </div>
      )}
      <div className="eogf-bars" aria-hidden="true">
        {bars.map((b) =>
          b.v === undefined ? null : (
            <div key={b.k} className={`eogf-bar-row ${b.me ? "eogf-bar-me" : ""}`}>
              <span className="eogf-bar-label">{b.label}</span>
              <span className="eogf-bar">
                <i style={{ width: `${Math.max(2, (b.v / max) * 100)}%` }} />
              </span>
              <span className="eogf-bar-val tnum">{cell(s.kind, b.v)}</span>
            </div>
          ),
        )}
      </div>
    </li>
  );
}

/** Your stats, big, compared with your team, the enemies and everyone in the game. */
export function EogFocus({ focus, data }: { focus: MyFocus; data: StaticData | null | undefined }) {
  const champ = data?.championsById.get(focus.me.ch);
  const champName = champ?.name ?? focus.me.ch;
  const { me } = focus;
  const kda = me.k !== undefined && me.d !== undefined && me.a !== undefined ? `${me.k} / ${me.d} / ${me.a}` : undefined;
  const good = focus.stats.filter((s) => s.tone === "good").length;
  return (
    <section className="eogf" aria-label={tx("Your stats")}>
      <header className="eogf-head">
        <GameIcon src={champ?.icon} name={champName} size={36} />
        <span className="eogf-who">
          <strong>{tx("Your stats")}</strong>
          <span className="eogf-hint">
            {focus.arena ? tx("Compared with your duo partner, the other duos and everyone in the game") : tx("Compared with your team, the enemies and everyone in the game")}
          </span>
        </span>
        {focus.place !== undefined && (
          <span className="eogf-place" data-focus="place">
            <span className="eogf-place-label">{tx("Placement")}</span>
            <span className="eogf-place-val tnum">{focus.teams ? tf("{rank} of {n}", { rank: ordinal(focus.place), n: focus.teams }) : ordinal(focus.place)}</span>
          </span>
        )}
        {focus.place === undefined && focus.stats.length > 1 && (
          <span className="eogf-place">
            <span className="eogf-place-label">{tx("Top third of the game")}</span>
            <span className="eogf-place-val tnum">{tf("{n} of {total} stats", { n: good, total: focus.stats.filter((s) => s.tone !== "neutral").length })}</span>
          </span>
        )}
      </header>
      <ul className="eogf-grid">
        {focus.stats.map((s) => (
          <FocusCard key={s.key} s={s} arena={focus.arena} kda={s.key === "kda" ? kda : undefined} />
        ))}
      </ul>
    </section>
  );
}

/** Your stats first; everyone's table behind "Show all players" (the choice is remembered). */
function EogStatsView({ players, data }: { players: MatchPlayer[]; data: StaticData | null | undefined }) {
  const focus = useMemo(() => myFocus(players), [players]);
  const showAll = useApp((s) => s.eogShowAll);
  if (!focus || focus.stats.length === 0) return <EogStatsTable players={players} data={data} />;
  return (
    <div className="eog-view">
      <EogFocus focus={focus} data={data} />
      <button type="button" className="btn btn-ghost btn-sm eog-toggle" aria-expanded={showAll} onClick={() => actions.setEogShowAll(!showAll)}>
        <Icon name={showAll ? "chevronUp" : "chevronDown"} size={14} />
        {showAll ? tx("Hide all players") : tx("Show all players")}
      </button>
      {showAll && <EogStatsTable players={players} data={data} />}
    </div>
  );
}

/**
 * The Stats section for a match: your stats and everyone's, or why it's empty. Right after a game recorded live,
 * the client's stats can still be on their way.
 */
export function EogStatsSection({ record, data }: { record: MatchRecord; data: StaticData | null | undefined }) {
  if (record.players?.length) return <EogStatsView players={record.players} data={data} />;
  const fresh = record.source !== "client" && Date.now() - Date.parse(record.date) < 10 * 60_000;
  return (
    <p className="eog-empty">
      {fresh
        ? tx("Waiting for the League client's end-of-game stats. They show here once the client has them.")
        : tx("Every player's stats come from the League client's end-of-game stats, which weren't saved for this game.")}
    </p>
  );
}
