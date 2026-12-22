// Champ select pick helper: how good is your champion in this mode, and is there something better
// you can still get — the ARAM bench / a teammate trade, or (Summoner's Rift) a stronger pick in your role.

import { tf, t as tx } from "../i18n";
import { useMemo, useState } from "react";
import { useApp } from "../app/store";
import { POSITION_LABEL, type ChampionTierRow, type TierMode } from "../engine/sources/tierlists";
import { opggPosition } from "../engine/sources/opgg";
import { pickOptions, pickVerdict, signedPct, type PickOption } from "../engine/pickOptions";
import { AXIS_LABEL, pickImpact } from "../engine/comp";
import type { Champion, ChampionStats, StaticData } from "../engine/types";
import { ArenaPlacement, rateName } from "../ui/arenaText";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { Tip } from "../ui/Tip";
import { ChampTierTip, TIER_MODE_LABEL, TIER_SOURCE, TierBadge, fmtPct, wrTone } from "./TierList";
import "./tierlist.css";
import { TeamCompSection } from "./TeamComp";
import "./champselect-helper.css";

/** pickImpact's English note ("+Engage +Peel · adds magic damage · −Waveclear") in the UI language. */
const AXIS_RE = new RegExp(`([+−])(${Object.values(AXIS_LABEL).join("|")})`, "g");
const compNoteText = (s: string) =>
  s
    .split(" · ")
    .map((p) => (/^[+−]/.test(p) ? p.replace(AXIS_RE, (_, sign: string, label: string) => sign + tx(label)) : tx(p)))
    .join(" · ");

export interface ChampSelectHelperProps {
  mode: TierMode;
  me?: Champion;
  /** Your team's picks (may include you). */
  team: Champion[];
  /** ARAM bench. */
  bench: Champion[];
  /** Champions offered to you as cards, before you choose one. */
  offers?: Champion[];
  /** Tier list rows for `mode` (all roles on Summoner's Rift); undefined while loading. */
  rows: ChampionTierRow[] | undefined;
  /** Assigned role from champ select (top/jungle/middle/bottom/utility or OP.GG names). */
  myPosition?: string;
  /** Click on a champion (e.g. open its build). */
  onPick?: (championId: string) => void;
  data?: StaticData;
  /** Your champion's detailed stats for this mode (Arena: avg place / 1st-place rate under your pick). */
  meStats?: ChampionStats;
}

export function ChampSelectHelper({ mode, me, team, bench, offers, rows, myPosition, onPick, data: dataProp, meStats }: ChampSelectHelperProps) {
  const storeData = useApp((s) => s.data);
  const data = dataProp ?? storeData;
  const isSr = mode === "sr";
  const pos = isSr ? opggPosition(myPosition) : undefined;
  const loading = rows === undefined;

  const { mine, offRole, options, upgrade } = useMemo(
    () => pickOptions({ mode, me, team, bench, offers, rows, myPosition, championsById: data?.championsById }),
    [mode, me, team, bench, offers, rows, myPosition, data],
  );

  // Team comp: what each bench / pool option would add if it took your slot (an extra note only —
  // the list stays ranked by win rate). Teammate trades keep the same five champions.
  const compNotes = useMemo(() => {
    const out = new Map<string, { text: string; down: boolean }>();
    if (!team.length && !me) return out;
    for (const o of options) {
      if (!o.champ || (o.source !== "bench" && o.source !== "pool" && o.source !== "card")) continue;
      const imp = pickImpact(team, me, o.champ, mode);
      if (imp.summary) out.set(o.id, { text: imp.summary, down: !imp.deltas.some((d) => d.delta > 0) && !imp.fixes.length });
    }
    return out;
  }, [options, team, me, mode]);
  const [hoverId, setHoverId] = useState<string>();
  const hovered = options.find((o) => o.id === hoverId && o.champ && (o.source === "bench" || o.source === "pool" || o.source === "card"));
  const fallback = upgrade?.champ && upgrade.source !== "team" ? upgrade : undefined;
  const candidate = (hovered ?? fallback)?.champ;

  const src = TIER_SOURCE[mode];
  const posLabel = pos ? POSITION_LABEL[pos] : undefined;

  return (
    <section className={`csh ${isSr ? "csh-sr" : "csh-aram"}`} aria-label={tx("Pick helper")}>
      <header className="csh-head">
        <h3 className="card-title csh-title">
          <Icon name="user" size={15} />
          {tx("Pick helper")}
        </h3>
        <span className="csh-meta">
          {TIER_MODE_LABEL[mode]}
          {posLabel ? ` · ${tx(posLabel)}` : ""} · {src.name}
        </span>
      </header>

      <div className="csh-body">
        {/* ------------------------------------------------ your pick */}
        <div className="csh-mine">
          <div className="eyebrow">{tx("Your pick")}</div>
          {me ? (
            <div className="csh-me">
              <button type="button" className="csh-me-icon" onClick={() => onPick?.(me.id)} aria-label={tf("Open {name}", { name: me.name })}>
                <GameIcon src={me.icon} name={me.name} size={56} />
                {mine && <TierBadge tier={mine.tier} size="md" />}
              </button>
              <div className="csh-me-text">
                <span className="csh-me-name">{me.name}</span>
                {loading ? (
                  <span className="csh-me-stat dim">{tx("Loading tier data\u2026")}</span>
                ) : mine ? (
                  <>
                    <span className="csh-me-stat">
                      <b className={wrTone(mine.winRate)}>{fmtPct(mine.winRate)}</b> {mode === "arena" ? "top 4" : tx("win")}
                      {mine.pickRate !== undefined && <span className="dim"> · {fmtPct(mine.pickRate)} {tx("pick")}</span>}
                    </span>
                    {mode === "arena" && meStats && meStats.mode === "arena" && <ArenaPlacement stats={meStats} showTop4={false} className="csh-me-arena small" />}
                    <span className="csh-me-rank dim">
                      {mine.rank !== undefined ? `#${mine.rank}` : ""}
                      {mine.position ? ` ${tx(POSITION_LABEL[mine.position])}` : ""}
                      {mine.rank !== undefined || mine.position ? " · " : ""}Tier {mine.tier}
                    </span>
                  </>
                ) : (
                  <span className="csh-me-stat dim">{posLabel ? tf("No {mode} data in {role}", { mode: TIER_MODE_LABEL[mode], role: tx(posLabel) }) : tf("No {mode} data", { mode: TIER_MODE_LABEL[mode] })}</span>
                )}
              </div>
            </div>
          ) : (
            <div className="csh-me csh-me-empty">
              <span className="csh-ph" />
              <span className="dim small">{tx(isSr ? "Hover or lock a champion to compare." : "Waiting for your champion…")}</span>
            </div>
          )}
          {offRole && mine?.position && (
            <div className="csh-note csh-note-warn">
              <Icon name="warning" size={13} />
              {tf("{name} is rarely played {role}; showing {main} stats.", { name: me?.name ?? "", role: tx(posLabel ?? ""), main: tx(POSITION_LABEL[mine.position]) })}
            </div>
          )}
          <Recommendation upgrade={upgrade} me={me} mine={mine} isSr={isSr} loading={loading} hasOptions={options.some((o) => o.source !== "you")} rate={tx(rateName(mode)).toLowerCase()} />
        </div>

        {/* ------------------------------------------------ options */}
        <div className="csh-options">
          <div className="eyebrow csh-opt-head">
            <span>{isSr ? (posLabel ? tf("Best {role} picks available", { role: tx(posLabel) }) : tx("Best picks available")) : tx(mode === "arena" ? "Your duo" : "Bench & teammates")}</span>
            {!isSr && <span className="csh-legend">{tf("Ranked by {rate}", { rate: tx(rateName(mode)).toLowerCase() })}</span>}
          </div>
          {loading ? (
            <div className="csh-list">
              {Array.from({ length: isSr ? 5 : 4 }, (_, i) => (
                <div key={i} className="csh-opt csh-opt-skel">
                  <span className="csh-ph csh-ph-sm" />
                  <span className="csh-ph-line" />
                </div>
              ))}
            </div>
          ) : !options.length ? (
            <div className="csh-none dim small">
              {tx(isSr ? "No tier data for this role yet." : mode === "arena" ? "Your duo partner's pick shows up here." : "No bench champions yet — rerolls and bench picks show up here.")}
            </div>
          ) : (
            <div className="csh-list" onMouseLeave={() => setHoverId(undefined)}>
              {options.map((o) => {
                const v = pickVerdict(o, mode === "arena");
                const isBest = !!upgrade && o.id === upgrade.id;
                return (
                  <button
                    type="button"
                    key={`${o.source}-${o.id}`}
                    className={`csh-opt csh-src-${o.source} ${isBest ? "csh-best" : ""}`}
                    onClick={() => onPick?.(o.id)}
                    onMouseEnter={() => setHoverId(o.id)}
                    onFocus={() => setHoverId(o.id)}
                    onBlur={() => setHoverId(undefined)}
                  >
                    <GameIcon src={o.champ?.icon} name={o.name} size={34} />
                    <span className="csh-opt-name">
                      <span className="csh-opt-title">{o.name}</span>
                      <span className="csh-opt-src">
                        {o.source === "you" ? tx("You") : o.source === "card" ? tx("Card") : o.source === "bench" ? tx("Bench") : o.source === "team" ? tx("Teammate") : o.row?.rank !== undefined ? `#${o.row.rank} ${posLabel ? tx(posLabel) : ""}` : tx("Available")}
                        {isBest && (
                          <span className="csh-best-tag" title={tx("Best available")}>
                            {tx("Best||pick tag")}
                          </span>
                        )}
                      </span>
                    </span>
                    {o.row ? (
                      <Tip content={<ChampTierTip e={{ row: o.row, name: o.name }} mode={mode} />}>
                        <span className="csh-opt-tier">
                          <TierBadge tier={o.row.tier} size="sm" />
                          <span className={`csh-opt-wr ${wrTone(o.row.winRate)}`}>{fmtPct(o.row.winRate)}</span>
                        </span>
                      </Tip>
                    ) : (
                      <span className="csh-opt-tier dim small">{tx("No data")}</span>
                    )}
                    <span className={`csh-delta csh-tone-${o.delta === undefined ? "none" : v.tone}`}>{o.delta !== undefined ? signedPct(o.delta) : ""}</span>
                    <span className={`csh-verdict csh-tone-${v.tone}`}>{tx(v.text)}</span>
                    {compNotes.get(o.id) && (
                      <span className={`csh-opt-comp ${compNotes.get(o.id)!.down ? "csh-opt-comp-down" : ""}`} title={tx("What this pick changes in your team comp (win-rate ranking unchanged)")}>
                        <span className="csh-opt-comp-k">{tx("Comp")}</span>
                        {compNoteText(compNotes.get(o.id)!.text)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <TeamCompSection
        mode={mode}
        team={team}
        me={me}
        candidate={candidate}
        hovered={!!hovered}
        hint={compNotes.size ? tx(isSr ? "Hover a pick to preview how it changes your comp." : "Hover a bench champion to preview how it changes your comp.") : undefined}
      />
    </section>
  );
}

function Recommendation({
  upgrade,
  me,
  mine,
  isSr,
  loading,
  hasOptions,
  rate,
}: {
  upgrade?: PickOption;
  me?: Champion;
  mine?: ChampionTierRow;
  isSr: boolean;
  loading: boolean;
  hasOptions: boolean;
  /** "win rate" ("top-4 rate" in Arena). */
  rate: string;
}) {
  if (loading || !me || !mine) return null;
  if (upgrade && upgrade.delta !== undefined) {
    const how =
      upgrade.source === "team"
        ? tf("Ask {name}'s player to trade", { name: upgrade.name })
        : upgrade.source === "bench"
          ? tf("Grab {name} from the bench", { name: upgrade.name })
          : tf("Consider {name}", { name: upgrade.name });
    return (
      <div className="csh-rec csh-rec-up">
        <span className="csh-rec-icon">
          <Icon name="swap" size={14} />
        </span>
        <span>
          <b>
            {signedPct(upgrade.delta)} {rate}.
          </b>{" "}
          {how}
          {isSr ? "" : ` ${tx("if you can")}`}.
        </span>
      </div>
    );
  }
  if (!hasOptions) return null;
  return (
    <div className="csh-rec csh-rec-keep">
      <span className="csh-rec-icon">
        <Icon name="check" size={14} strokeWidth={2.6} />
      </span>
      <span>
        <b>{tf("Keep {name}.", { name: me.name })}</b> {tx(isSr ? "It's among the strongest picks for this role." : "Nothing available is clearly better.")}
      </span>
    </div>
  );
}
