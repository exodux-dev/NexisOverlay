// Champion tier list per game mode (HexMayhem for ARAM: Mayhem, OP.GG for ARAM, Arena and Summoner's Rift).
// `TierListView` is a pure view (the caller loads `rows`, see engine/sources/tierlists.ts, and
// handles picks / refresh); `TiersTab` wires it to the store for the Tiers tab.

import { tf, t as tx } from "../i18n";
import { displayPatch } from "../ui/format";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { actions, useApp, type Derived } from "../app/store";
import { useTierHistory } from "../app/tierHistory";
import { previousSnapshot } from "../engine/movers";
import { opggPosition } from "../engine/sources/opgg";
import {
  POSITION_LABEL,
  TIERS,
  TIER_POSITIONS,
  compareTierRows,
  rowsForPosition,
  type ChampionTierRow,
  type Tier,
  type TierMode,
  type TierPosition,
} from "../engine/sources/tierlists";
import {
  TIER_CLASSES,
  championRoles,
  filterTierEntries,
  nextSort,
  sortTierEntries,
  winRateDeltas,
  type TierClass,
  type TierEntry,
  type TierSort,
  type TierSortKey,
} from "../engine/tierView";
import type { Champion, StaticData } from "../engine/types";
import { Card, Empty, Spinner, friendlyError } from "../ui/controls";
import { Dropdown, type DropdownOption } from "../ui/Dropdown";
import { FavStar } from "../ui/FavStar";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { Tip } from "../ui/Tip";
import { PageHeader } from "../ui/PageHeader";
import { openSettingsSection } from "./settingsUi";
import { rateLabel, rateName } from "../ui/arenaText";
import { openBuild } from "./Home";
import "./tierlist.css";

export const TIER_MODE_LABEL: Record<TierMode, string> = { mayhem: "ARAM: Mayhem", aram: "ARAM", sr: "Summoner's Rift", arena: "Arena" };
/** Mode tabs on the Tiers tab, in this order. */
export const TIER_MODE_TABS: Array<{ mode: TierMode; label: string }> = [
  { mode: "mayhem", label: "Mayhem" },
  { mode: "aram", label: "ARAM" },
  { mode: "arena", label: "Arena" },
  { mode: "sr", label: "Summoner's Rift" },
];
export const TIER_SOURCE: Record<TierMode, { name: string; note: string }> = {
  mayhem: { name: "HexMayhem", note: "All ranks" },
  aram: { name: "OP.GG", note: "All ranks" },
  sr: { name: "OP.GG", note: "Emerald+" },
  arena: { name: "OP.GG", note: "All ranks · % = top-4 finishes" },
};
export const TIER_BLURB: Record<Tier, string> = { S: "Top picks", A: "Strong", B: "Solid", C: "Situational", D: "Weak" };

type Layout = "tiers" | "table";

export interface TierListViewProps {
  mode: TierMode;
  rows: ChampionTierRow[] | undefined;
  status: "loading" | "ok" | "error";
  /** Summoner's Rift role shown (ignored for ARAM modes). */
  position?: TierPosition;
  onPosition?: (p: TierPosition) => void;
  onPick?: (championId: string) => void;
  onRefresh?: () => void;
  error?: string;
  /** Patch the numbers are for, when known. */
  patch?: string;
  /** When the rows were loaded (epoch ms). */
  fetchedAt?: number;
  /** Win-rate change per `championId|position` since `prevPatch`. */
  deltas?: Map<string, number>;
  prevPatch?: string;
  /** Mode tabs: shown when given. `appMode` is the mode the rest of the app uses. */
  onMode?: (m: TierMode) => void;
  appMode?: TierMode;
  /** Champion ids to ring (e.g. your current champion). */
  highlight?: string[];
  /** Static data; defaults to the app store's. */
  data?: StaticData;
}

export const fmtPct = (x: number | undefined, digits = 1) => (x === undefined ? "–" : `${(x * 100).toFixed(digits)}%`);
const fmtGames = (n: number | undefined) =>
  n === undefined ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3).toLocaleString("en-US")}K` : String(n);
export const wrTone = (wr: number) => (wr >= 0.515 ? "tl-up" : wr <= 0.485 ? "tl-down" : "");
/** Win-rate change in points: +1.2 / −0.4 (one decimal). */
const fmtDelta = (d: number) => `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d * 100).toFixed(1)}`;
/** Changes under 0.1 pt read as "no change". */
const deltaDir = (d: number) => (d >= 0.0005 ? "up" : d <= -0.0005 ? "down" : "flat");

interface Entry extends TierEntry {
  champ?: Champion;
}

export function TierBadge({ tier, size = "md" }: { tier: Tier; size?: "sm" | "md" | "lg" }) {
  return <span className={`tl-badge tl-badge-${size} tl-t-${tier}`}>{tier}</span>;
}

function DeltaArrow({ d }: { d: number }) {
  const dir = deltaDir(d);
  return (
    <span className={`tl-delta tl-delta-${dir}`}>
      {dir !== "flat" && (
        <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden>
          <path d={dir === "up" ? "M4 1l3.5 5h-7z" : "M4 7L.5 2h7z"} fill="currentColor" />
        </svg>
      )}
      {fmtDelta(d)}
    </span>
  );
}

export function ChampTierTip({
  e,
  mode,
  roles,
  tags,
  wrDelta,
  prevPatch,
  hint,
}: {
  e: { row: ChampionTierRow; name: string };
  mode: TierMode;
  /** Summoner's Rift rows of this champion (every role it's listed in). */
  roles?: ChampionTierRow[];
  /** Riot class tags. */
  tags?: string[];
  wrDelta?: number;
  prevPatch?: string;
  /** Footer hint (e.g. what a click does). */
  hint?: string;
}) {
  const r = e.row;
  return (
    <div className="tt tl-tt">
      <div className="tt-head">
        <strong>{e.name}</strong>
        <TierBadge tier={r.tier} size="sm" />
      </div>
      {!!tags?.length && <div className="tl-tt-tags">{tags.map((t) => tx(t)).join(" · ")}</div>}
      <div className="tl-tt-grid">
        <span>{tx(rateName(mode))}</span>
        <b className={wrTone(r.winRate)}>{fmtPct(r.winRate, 2)}</b>
        {wrDelta !== undefined && (
          <>
            <span>{prevPatch ? tf("vs patch {p}", { p: displayPatch(prevPatch) ?? prevPatch }) : tx("vs last patch")}</span>
            <b>
              <DeltaArrow d={wrDelta} />
            </b>
          </>
        )}
        {r.pickRate !== undefined && (
          <>
            <span>{tx("Pick rate")}</span>
            <b>{fmtPct(r.pickRate)}</b>
          </>
        )}
        {r.banRate !== undefined && (
          <>
            <span>{tx("Ban rate")}</span>
            <b>{fmtPct(r.banRate)}</b>
          </>
        )}
        {r.games !== undefined && (
          <>
            <span>{tx("Games")}</span>
            <b>{r.games.toLocaleString("en-US")}</b>
          </>
        )}
        {r.rank !== undefined && (
          <>
            <span>{tx("Rank")}</span>
            <b>
              #{r.rank}
              {r.position ? ` ${tx(POSITION_LABEL[r.position])}` : ""}
            </b>
          </>
        )}
      </div>
      {roles && roles.length > 0 && (
        <div className="tl-tt-roles">
          <span className="tl-tt-roles-h">{tx("Roles")}</span>
          {roles.map((x) => (
            <span key={x.position} className={`tl-tt-role ${x.position === r.position ? "on" : ""}`}>
              {x.position && <RoleIcon p={x.position} />}
              {x.position ? tx(POSITION_LABEL[x.position]) : ""}
              <TierBadge tier={x.tier} size="sm" />
            </span>
          ))}
        </div>
      )}
      <span className="tt-note tl-tt-foot">
        {TIER_MODE_LABEL[mode]} · {TIER_SOURCE[mode].name}
        {hint ? ` · ${tx(hint)}` : ""}
      </span>
    </div>
  );
}

function RoleIcon({ p }: { p: TierPosition }) {
  // Minimal lane glyphs in the spirit of the client's position icons.
  const common = { width: 14, height: 14, viewBox: "0 0 16 16", fill: "currentColor", "aria-hidden": true } as const;
  switch (p) {
    case "top":
      return (
        <svg {...common}>
          <path d="M2 2h10l-3 3H5v4l-3 3z" />
          <path d="M7 7h2v2H7z" opacity=".55" />
          <path d="M14 4v10H4l3-3h4V7z" opacity=".3" />
        </svg>
      );
    case "jungle":
      return (
        <svg {...common}>
          <path d="M8 1c-.5 3-2.5 4.5-2.5 7.5 0 1.6.8 3 1.6 3.8L5 15h6l-2.1-2.7c.8-.8 1.6-2.2 1.6-3.8C10.5 5.5 8.5 4 8 1z" />
        </svg>
      );
    case "mid":
      return (
        <svg {...common}>
          <path d="M11 2h3v3L5 14H2v-3z" />
          <path d="M2 2h5L2 7zM14 14H9l5-5z" opacity=".3" />
        </svg>
      );
    case "adc":
      return (
        <svg {...common}>
          <path d="M14 14H4l3-3h4V7l3-3z" />
          <path d="M7 7h2v2H7z" opacity=".55" />
          <path d="M2 12V2h10L9 5H5v4z" opacity=".3" />
        </svg>
      );
    case "support":
      return (
        <svg {...common}>
          <path d="M6 2h4l1 2-3 3-3-3zM1 5h4.5L7 7l-1.5 2.5L4 8 1 7zM15 5h-4.5L9 7l1.5 2.5L12 8l3-1zM7 8.5h2l1 6.5H6z" />
        </svg>
      );
  }
}

/** Re-render every minute (for "updated X ago"). */
export function useMinuteTick() {
  const [, setN] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setN((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);
}

/** A number with a thin bar under it (`frac` 0..1 of the bar filled). */
function BarNum({ children, frac, tone = "" }: { children: ReactNode; frac: number; tone?: string }) {
  return (
    <span className="tl-num">
      <span className={`tl-num-v ${tone}`}>{children}</span>
      <span className="tl-nbar" aria-hidden>
        <span className={tone} style={{ width: `${Math.round(Math.max(0.04, Math.min(1, frac)) * 100)}%` }} />
      </span>
    </span>
  );
}

const CLASS_OPTIONS: DropdownOption<TierClass | "all">[] = [
  { value: "all", label: "All classes" },
  ...TIER_CLASSES.map((c) => ({ value: c, label: c })),
];

export function TierListView({
  mode,
  rows,
  status,
  position,
  onPosition,
  onPick,
  onRefresh,
  error,
  patch,
  fetchedAt,
  deltas,
  prevPatch,
  onMode,
  appMode,
  highlight = [],
  data: dataProp,
}: TierListViewProps) {
  const storeData = useApp((s) => s.data);
  const data = dataProp ?? storeData;
  const [layout, setLayout] = useState<Layout>("tiers");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState<TierClass | "all">("all");
  const [sort, setSort] = useState<TierSort>({ key: "tier", desc: false });
  useMinuteTick();
  const hasRoles = useMemo(() => !!rows?.some((r) => r.position), [rows]);
  const isSr = mode === "sr" && hasRoles;
  const pos: TierPosition = position ?? "mid";

  const entries = useMemo<Entry[]>(() => {
    const list = isSr ? rowsForPosition(rows ?? [], pos) : (rows ?? []);
    return list.map((row) => {
      const champ = data?.championsById.get(row.championKey);
      const d = deltas?.get(`${row.championKey}|${row.position ?? ""}`);
      return { row, champ, name: champ?.name ?? row.championKey, tags: champ?.tags ?? [], ...(d !== undefined ? { wrDelta: d } : {}) };
    });
  }, [rows, isSr, pos, data, deltas]);

  const filtered = useMemo(() => filterTierEntries(entries, { query: q, tag }), [entries, q, tag]);
  const sorted = useMemo(() => sortTierEntries(filtered, sort), [filtered, sort]);

  const has = useMemo(
    () => ({
      pick: entries.some((e) => e.row.pickRate !== undefined),
      ban: entries.some((e) => e.row.banRate !== undefined),
      games: entries.some((e) => e.row.games !== undefined),
      delta: entries.some((e) => e.wrDelta !== undefined),
    }),
    [entries],
  );

  const roleCounts = useMemo(() => {
    const c: Partial<Record<TierPosition, number>> = {};
    for (const r of rows ?? []) if (r.position) c[r.position] = (c[r.position] ?? 0) + 1;
    return c;
  }, [rows]);

  const filtering = !!q || tag !== "all";
  const clearFilters = () => {
    setQ("");
    setTag("all");
  };
  const pick = (id: string) => onPick?.(id);
  const src = TIER_SOURCE[mode];
  const tip = (e: Entry) => (
    <ChampTierTip
      e={e}
      mode={mode}
      roles={isSr ? championRoles(rows, e.row.championKey) : undefined}
      tags={e.tags}
      wrDelta={e.wrDelta}
      prevPatch={prevPatch}
      hint={onPick ? "Click for the build" : undefined}
    />
  );

  let body: ReactNode;
  if (status === "loading" && !rows?.length) {
    body = <TierSkeleton />;
  } else if (status === "error" && !rows?.length) {
    body = (
      <Empty
        icon="warning"
        tone="error"
        title={tx("Couldn't load the tier list")}
        action={
          onRefresh && (
            <button type="button" className="btn btn-sm" onClick={onRefresh}>
              <Icon name="refresh" size={13} />
              {tx("Try again")}
            </button>
          )
        }
      >
        {error ? tx(friendlyError(error)) : tf("{site} didn't answer or changed its page.", { site: src.name })}
      </Empty>
    );
  } else if (!entries.length) {
    body = <Empty icon="info" title="No tier data yet">{isSr ? tf("Nothing for {role} on this page.", { role: tx(POSITION_LABEL[pos]) }) : tx("The source page had no champion rows.")}</Empty>;
  } else if (!filtered.length) {
    body = (
      <Empty
        icon="search"
        title={q ? tf("No champion matches “{q}”", { q }) : tx("No champion matches these filters")}
        action={
          <button type="button" className="btn btn-sm" onClick={clearFilters}>
            {tx("Clear filters")}
          </button>
        }
      >
        {q ? tx("Check the spelling, or search by part of the name.") : tx("Try another class.")}
      </Empty>
    );
  } else if (layout === "tiers") {
    body = (
      <div className="tl-tiers">
        {TIERS.map((t) => {
          const list = filtered.filter((e) => e.row.tier === t).sort((a, b) => compareTierRows(a.row, b.row));
          if (!list.length) return null;
          return (
            <div key={t} className={`tl-row tl-row-${t}`}>
              <div className={`tl-label tl-t-${t}`}>
                <span className="tl-label-letter">{t}</span>
                <span className="tl-label-count">{list.length}</span>
              </div>
              <div className="tl-chips">
                {list.map((e) => (
                  <Tip key={`${e.row.championKey}-${e.row.position ?? ""}`} content={tip(e)} className="tl-chip-wrap">
                    <button
                      type="button"
                      className={`tl-champ ${highlight.includes(e.row.championKey) ? "tl-hl" : ""}`}
                      onClick={() => pick(e.row.championKey)}
                      aria-label={`${e.name}, tier ${t}, ${fmtPct(e.row.winRate)} ${tx(rateName(mode)).toLowerCase()}`}
                      data-champion={e.row.championKey}
                    >
                      <GameIcon src={e.champ?.icon} name={e.name} size={42} />
                      <span className={`tl-champ-wr ${wrTone(e.row.winRate)}`}>{fmtPct(e.row.winRate)}</span>
                    </button>
                    <FavStar id={e.row.championKey} name={e.name} size={11} className="tl-fav" />
                  </Tip>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  } else {
    const th = (key: TierSortKey, label: string, cls = "", title?: string) => (
      <th className={`${cls} ${sort.key === key ? "tl-sorted" : ""}`} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"}>
        <button type="button" onClick={() => setSort((s) => nextSort(s, key))} title={title}>
          {tx(label)}
          <span className={`tl-caret ${sort.key === key ? (sort.desc ? "down" : "up") : ""}`} />
        </button>
      </th>
    );
    const max = (f: (e: Entry) => number | undefined) => Math.max(1e-9, ...entries.map((e) => f(e) ?? 0));
    const maxPick = max((e) => e.row.pickRate);
    const maxBan = max((e) => e.row.banRate);
    const maxGames = max((e) => e.row.games);
    const wrs = entries.map((e) => e.row.winRate);
    const wrLo = Math.min(...wrs) - 0.005;
    const wrHi = Math.max(...wrs);
    const winHead = rateLabel(mode) === "Win" ? "Win||table header" : rateLabel(mode);
    body = (
      <div className="tl-table-wrap">
        <table className="tl-table" aria-label={tx("Champion tiers")}>
          <thead>
            <tr>
              <th className="tl-c-rank">#</th>
              {th("tier", "Tier", "tl-c-tier")}
              {th("champion", "Champion", "tl-c-champ")}
              {th("win", winHead, "tl-c-num")}
              {has.delta && th("delta", "Change||win rate", "tl-c-num tl-c-delta", prevPatch ? tf("Win rate change since patch {p}", { p: displayPatch(prevPatch) ?? prevPatch }) : undefined)}
              {has.pick && th("pick", "Pick", "tl-c-num tl-c-pick")}
              {has.ban && th("ban", "Ban||table header", "tl-c-num tl-c-ban")}
              {has.games && th("games", "Games", "tl-c-num tl-c-games")}
            </tr>
          </thead>
          <tbody>
            {sorted.map((e, i) => (
              <tr
                key={`${e.row.championKey}-${e.row.position ?? ""}`}
                className={highlight.includes(e.row.championKey) ? "tl-hl" : ""}
                onClick={() => pick(e.row.championKey)}
                tabIndex={0}
                aria-label={tf("{name}: open build", { name: e.name })}
                data-champion={e.row.championKey}
                onKeyDown={(ev) => {
                  if (ev.key !== "Enter" && ev.key !== " ") return;
                  ev.preventDefault();
                  pick(e.row.championKey);
                }}
              >
                <td className="tl-c-rank">{i + 1}</td>
                <td className="tl-c-tier">
                  <TierBadge tier={e.row.tier} size="sm" />
                </td>
                <td className="tl-c-champ">
                  <span className="tl-cell-champ">
                    <GameIcon src={e.champ?.icon} name={e.name} size={28} />
                    <span className="tl-cell-name">{e.name}</span>
                    <FavStar id={e.row.championKey} name={e.name} size={13} className="tl-row-fav" />
                  </span>
                </td>
                <td className="tl-c-num tl-wr">
                  <BarNum frac={(e.row.winRate - wrLo) / Math.max(1e-6, wrHi - wrLo)} tone={wrTone(e.row.winRate)}>
                    {fmtPct(e.row.winRate, 2)}
                  </BarNum>
                </td>
                {has.delta && <td className="tl-c-num tl-c-delta">{e.wrDelta !== undefined ? <DeltaArrow d={e.wrDelta} /> : <span className="tl-na">–</span>}</td>}
                {has.pick && (
                  <td className="tl-c-num tl-c-pick">
                    <BarNum frac={(e.row.pickRate ?? 0) / maxPick}>{fmtPct(e.row.pickRate)}</BarNum>
                  </td>
                )}
                {has.ban && (
                  <td className="tl-c-num tl-c-ban">
                    <BarNum frac={(e.row.banRate ?? 0) / maxBan} tone="tl-bar-ban">
                      {fmtPct(e.row.banRate)}
                    </BarNum>
                  </td>
                )}
                {has.games && (
                  <td className="tl-c-num tl-c-games">
                    <BarNum frac={(e.row.games ?? 0) / maxGames} tone="tl-bar-games">
                      {fmtGames(e.row.games)}
                    </BarNum>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const count = filtering ? tf("{n} of {total}", { n: filtered.length, total: entries.length }) : tf("{n} champions", { n: entries.length });

  return (
    <div className="view tl-view">
      <TiersHeader mode={mode} fetchedAt={fetchedAt} />
      {onMode && (
        <div className="tl-modes" role="tablist" aria-label={tx("Tier list mode")}>
          {TIER_MODE_TABS.map((m) => (
            <button
              key={m.mode}
              type="button"
              role="tab"
              aria-selected={m.mode === mode}
              className={`tl-mode-tab ${m.mode === mode ? "active" : ""}`}
              onClick={() => onMode(m.mode)}
              title={m.mode === appMode ? tx("The mode the app is set to") : undefined}
            >
              {tx(m.label)}
              {m.mode === appMode && <span className="tl-mode-dot" aria-hidden />}
            </button>
          ))}
        </div>
      )}
      <Card title="Champion tiers" icon="spark" className="tl-card">
        <div className="tl-bar">
          <div className="tl-bar-row">
            <label className="search search-sm tl-search">
              <Icon name="search" size={14} />
              <input value={q} placeholder={tx("Search champions…")} onChange={(e) => setQ(e.target.value)} aria-label={tx("Search champions")} />
              {q && (
                <button type="button" className="tl-clear" onClick={() => setQ("")} aria-label={tx("Clear search")}>
                  <Icon name="close" size={12} />
                </button>
              )}
            </label>
            <Dropdown<TierClass | "all">
              label={tx("Class")}
              className="tl-class-filter"
              value={tag}
              options={CLASS_OPTIONS.map((o) => ({ ...o, label: tx(o.label) }))}
              onChange={setTag}
              trigger={
                <span className="tl-class-trigger">
                  <span className="tl-class-k">{tx("Class")}:</span> {tag === "all" ? tx("All||class") : tx(tag)}
                </span>
              }
            />
            <div className="tl-bar-end">
              <div className="seg seg-sm tl-layout" role="group" aria-label={tx("Layout")}>
                {(
                  [
                    { value: "tiers", label: "Tiers", hint: "Grouped by tier", icon: "grid" },
                    { value: "table", label: "Table", hint: "Sortable table", icon: "tiers" },
                  ] as const
                ).map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={layout === o.value}
                    className={`seg-btn ${layout === o.value ? "active" : ""}`}
                    onClick={() => setLayout(o.value)}
                    title={tx(o.hint)}
                  >
                    <Icon name={o.icon} size={12} />
                    {tx(o.label)}
                  </button>
                ))}
              </div>
              {onRefresh && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost tl-refresh"
                  onClick={onRefresh}
                  disabled={status === "loading"}
                  title={tx("Refresh from source")}
                  aria-label={tx("Refresh from source")}
                >
                  {status === "loading" ? <Spinner size={13} /> : <RefreshGlyph />}
                </button>
              )}
            </div>
          </div>
          {isSr && (
            <div className="tl-bar-row tl-filters">
              <div className="tl-chipset" role="group" aria-label={tx("Role")}>
                {TIER_POSITIONS.map((p) => (
                  <button key={p} type="button" aria-pressed={p === pos} className={`tl-fchip tl-role ${p === pos ? "on" : ""}`} onClick={() => onPosition?.(p)}>
                    <RoleIcon p={p} />
                    {tx(POSITION_LABEL[p])}
                    {roleCounts[p] !== undefined && <span className="tl-role-n">{roleCounts[p]}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="tl-sub">
            <span className="tl-src">
              {src.name} · {tx(src.note)}
            </span>
            {patch && (
              <>
                <span className="tl-dot" />
                <span>
                  {tx("Patch")} {displayPatch(patch)}
                </span>
              </>
            )}
            {!!rows?.length && (
              <>
                <span className="tl-dot" />
                <span className="tl-count">{count}</span>
              </>
            )}
            {status === "error" && !!rows?.length && <span className="tl-stale">{tx("Showing cached data")}</span>}
          </div>
        </div>
        {body}
      </Card>
    </div>
  );
}

/** The Tiers page's header: what the list is, from where, and how fresh it is. */
function TiersHeader({ mode, fetchedAt }: { mode: TierMode; fetchedAt?: number }) {
  return <PageHeader title="Tier list" sub={tf("The strongest champions in {mode} this patch, from {site}.", { mode: tx(TIER_MODE_LABEL[mode]), site: TIER_SOURCE[mode].name })} updatedAt={fetchedAt} />;
}

/** Live stats are off: the tier list has no source. Say so, with a way to turn them on. */
function TiersOff({ mode }: { mode: TierMode }) {
  return (
    <div className="view tl-view">
      <TiersHeader mode={mode} />
      <Card className="tl-card">
        <Empty
          icon="power"
          title="Live stats are off"
          action={
            <div className="empty-actions">
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void actions.updateSettings({ webStats: true })}>
                {tx("Turn on live stats")}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  openSettingsSection("data");
                  actions.setTab("settings");
                }}
              >
                {tx("Open Settings → Data")}
              </button>
            </div>
          }
        >
          {tx("Tier lists come from HexMayhem and OP.GG. Turn live stats on to see this patch's tiers.")}
        </Empty>
      </Card>
    </div>
  );
}

/** The Tiers tab: the app's mode by default, any mode from the tabs without changing the app's mode. */
export function TiersTab({ d }: { d: Derived }) {
  const appMode = d.gameMode;
  const mode = useApp((s) => (s.tierView && s.tierView.base === appMode ? s.tierView.mode : appMode));
  const tl = useApp((s) => s.tierLists[mode]);
  const pos = useApp((s) => s.tierPosition ?? opggPosition(s.lastPosition) ?? "mid");
  const history = useTierHistory();
  const prev = useMemo(() => previousSnapshot(history, mode, tl?.patch), [history, mode, tl?.patch]);
  const deltas = useMemo(() => winRateDeltas(prev, tl?.rows), [prev, tl?.rows]);
  const webOn = useApp((s) => s.settings.webStats);
  useEffect(() => {
    void actions.loadTierList(mode);
  }, [mode, webOn]);
  if (!webOn) return <TiersOff mode={mode} />;
  return (
    <TierListView
      mode={mode}
      appMode={appMode}
      onMode={actions.setTierViewMode}
      rows={tl?.rows}
      status={tl?.status ?? "loading"}
      error={tl?.error}
      patch={tl?.patch}
      fetchedAt={tl?.fetchedAt}
      deltas={deltas}
      prevPatch={prev?.patch}
      position={pos}
      onPosition={actions.setTierPosition}
      onPick={(id) => openBuild(id, mode)}
      onRefresh={() => void actions.loadTierList(mode, true)}
      highlight={d.baseChampion ? [d.baseChampion.id] : []}
    />
  );
}

function RefreshGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 4v7h-7" />
    </svg>
  );
}

function TierSkeleton() {
  return (
    <div className="tl-tiers tl-skel" aria-busy="true" aria-label={tx("Loading tier list")}>
      {TIERS.slice(0, 4).map((t, i) => (
        <div key={t} className="tl-row">
          <div className={`tl-label tl-t-${t}`}>
            <span className="tl-label-letter">{t}</span>
          </div>
          <div className="tl-chips">
            {Array.from({ length: [9, 14, 16, 10][i] }, (_, k) => (
              <span key={k} className="tl-skel-icon" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
