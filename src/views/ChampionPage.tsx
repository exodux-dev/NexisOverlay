// The Champions tab: one champion's page. A header (portrait, tier, win / pick rate, patch, data age),
// its own mode tabs (like the Tiers tab: the app's mode stays as it is and is marked with a dot) and
// sections: Build, Augments (Mayhem / Arena), Counters (only with real matchup data) and Guide.

import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { tf, t as tx } from "../i18n";
import { te } from "../i18nText";
import {
  DerivedModeProvider,
  MODE_LABEL,
  actions,
  useApp,
  useChampionDetail,
  useChampionSpells,
  useDerived,
  webKey,
  type ChampSection,
  type Derived,
  type GameModeKind,
} from "../app/store";
import type { AugmentScore } from "../engine/augments";
import type { BuildPlan } from "../engine/build";
import { statRuns } from "../engine/statWords";
import { findTierRow } from "../engine/sources/tierlists";
import type { AugmentRarity } from "../engine/types";
import { AugmentIcon } from "../ui/AugmentIcon";
import { CoreOptions } from "../ui/BuildOptions";
import { Card, Empty, SkeletonCard, Spinner } from "../ui/controls";
import { DataSourceBar } from "../ui/DataSourceBar";
import { ARCHETYPE_LABEL, RARITY_LABEL, displayPatch, relativeDate } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon, type IconName } from "../ui/icons";
import { RunesSpells } from "../ui/RunesSpells";
import { Tip } from "../ui/Tip";
import { rateLabel, rateName } from "../ui/arenaText";
import { BuildOrder, Boots, ChampSelectPanel, ChampSwitcher, EnemyTeamPicker, MatchupBar, Prismatic, Situational, Starter, Swaps, chooser } from "./Build";
import { DuoCard } from "./DuoCard";
import { laneOpponent, resolveRows, type MatchupRow } from "./Matchups";
import { ShopCard } from "./ShopCard";
import { SkillOrder } from "./SkillOrder";
import { TIER_MODE_TABS, TIER_SOURCE, TierBadge, fmtPct, useMinuteTick, wrTone } from "./TierList";
import "./champion.css";

const GuideSection = lazy(() => import("./Guide"));

const SECTIONS: Array<{ id: ChampSection; label: string; icon: IconName }> = [
  { id: "build", label: "Build", icon: "build" },
  { id: "augments", label: "Augments", icon: "augments" },
  { id: "counters", label: "Counters", icon: "enemies" },
  { id: "guide", label: "Guide", icon: "book" },
];

const hasAugments = (mode: GameModeKind) => mode === "mayhem" || mode === "arena";

/** The Champions tab. The page shows the app's mode until another mode tab is picked. */
export function ChampionPage({ d }: { d: Derived }) {
  const appMode = d.gameMode;
  const mode = useApp((s) => (s.champView && s.champView.base === appMode ? s.champView.mode : appMode));
  if (mode === appMode) return <ChampionPageBody appMode={appMode} />;
  return (
    <DerivedModeProvider mode={mode}>
      <ChampionPageBody appMode={appMode} />
    </DerivedModeProvider>
  );
}

function ChampionPageBody({ appMode }: { appMode: GameModeKind }) {
  const d = useDerived();
  const mode = d.gameMode;
  const data = useApp((s) => s.data);
  const stored = useApp((s) => s.champSection ?? "build");
  const counters = useMemo(() => (data ? resolveRows(d.championStats?.counters, data) : []), [data, d.championStats?.counters]);
  const sections = SECTIONS.filter((x) => (x.id !== "augments" || hasAugments(mode)) && (x.id !== "counters" || counters.length > 0));
  // A section this mode / champion doesn't have shows Build, without forgetting the choice.
  const section = sections.some((x) => x.id === stored) ? stored : "build";
  useEffect(() => {
    void actions.loadTierList(mode);
  }, [mode]);
  const base = d.baseChampion;

  return (
    <div className="view view-build view-champ" data-section={section}>
      {d.mode === "champselect" && <ChampSelectPanel />}
      {(d.mode === "live" || d.mode === "demo") && d.game && <MatchupBar d={d} />}
      <ChampHeader d={d} />
      <div className="cp-tabs">
        {base && (
          <div className="cp-sections" role="tablist" aria-label={tx("Champion sections")}>
            {sections.map((x) => (
              <button
                key={x.id}
                type="button"
                role="tab"
                aria-selected={x.id === section}
                className={`cp-section ${x.id === section ? "active" : ""}`}
                data-section={x.id}
                onClick={() => actions.setChampSection(x.id)}
              >
                <Icon name={x.icon} size={14} />
                {tx(x.label)}
              </button>
            ))}
          </div>
        )}
        <div className="tl-modes cp-modes" role="tablist" aria-label={tx("Champion page mode")}>
          {TIER_MODE_TABS.map((m) => (
            <button
              key={m.mode}
              type="button"
              role="tab"
              aria-selected={m.mode === mode}
              className={`tl-mode-tab ${m.mode === mode ? "active" : ""}`}
              data-mode={m.mode}
              onClick={() => actions.setChampViewMode(m.mode)}
              title={m.mode === appMode ? tx("The mode the app is set to") : tx(MODE_LABEL[m.mode])}
            >
              {tx(m.mode === "sr" ? "Rift" : m.label)}
              {m.mode === appMode && <span className="tl-mode-dot" aria-hidden />}
            </button>
          ))}
        </div>
      </div>
      {!base ? (
        <Card>
          <Empty title="Pick a champion to see a build" icon="build">
            Choose your champion above, or turn on the demo game.
          </Empty>
        </Card>
      ) : section === "augments" ? (
        <AugmentsSection d={d} />
      ) : section === "counters" ? (
        <CountersSection d={d} rows={counters} />
      ) : section === "guide" ? (
        <Suspense fallback={<Spinner />}>
          <GuideSection embedded />
        </Suspense>
      ) : (
        <BuildSection d={d} />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ header

function HeadStat({ label, value, tone = "", title }: { label: string; value: string; tone?: string; title?: string }) {
  return (
    <span className="cp-stat" title={title}>
      <span className={`cp-stat-v tnum ${tone}`}>{value}</span>
      <span className="cp-stat-k">{label}</span>
    </span>
  );
}

function ChampHeader({ d }: { d: Derived }) {
  const base = d.baseChampion;
  const mode = d.gameMode;
  const tl = useApp((s) => s.tierLists[mode]);
  const version = useApp((s) => s.data?.version);
  const row = useMemo(() => findTierRow(tl?.rows, base?.id, mode === "sr" ? d.position : undefined), [tl?.rows, base?.id, mode, d.position]);
  const detail = useChampionDetail(base?.id);
  useMinuteTick();
  const stats = d.statsSource === "global" ? d.championStats : undefined;
  const wr = row?.winRate ?? (stats && stats.games > 0 ? stats.wins / stats.games : undefined);
  const pick = row?.pickRate ?? stats?.pickRate;
  const games = row?.games ?? stats?.games;
  const patch = displayPatch(tl?.patch ?? version);
  const src = TIER_SOURCE[mode];
  return (
    <header className="cp-head" aria-label={base ? tf("{name} champion page", { name: base.name }) : tx("Champions")}>
      {base ? (
        <div className="cp-id">
          <GameIcon src={base.icon} name={base.name} size={64} className="cp-portrait" />
          <div className="cp-id-text">
            <span className="eyebrow">
              {tx(MODE_LABEL[mode])}
              {patch && ` · ${tf("Patch {patch}", { patch })}`}
            </span>
            <h2 className="cp-name">
              {base.name}
              {detail?.title && <span className="cp-title">{detail.title}</span>}
            </h2>
            <span className="cp-meta">
              {row ? `${src.name} · ${tx(src.note)}` : stats ? tf("Source: {source}", { source: d.statsProvider === "hexmayhem" ? "HexMayhem" : d.statsProvider === "opgg" ? "OP.GG" : "Riot" }) : tx("No stats for this mode yet")}
              {tl?.fetchedAt && (
                <span className="cp-updated" title={new Date(tl.fetchedAt).toLocaleString()}>
                  {" · "}
                  {tf("Updated {t}", { t: relativeDate(new Date(tl.fetchedAt).toISOString()) })}
                </span>
              )}
            </span>
          </div>
          <div className="cp-stats" aria-label={tx("Tier list numbers")}>
            {row && (
              <span className="cp-stat cp-tier" title={tf("{source} tier for {mode}", { source: src.name, mode: tx(MODE_LABEL[mode]) })}>
                <TierBadge tier={row.tier} size="lg" />
                <span className="cp-stat-k">{tx("Tier")}</span>
              </span>
            )}
            {wr !== undefined && <HeadStat label={tx(rateLabel(mode, "Win rate"))} value={fmtPct(wr)} tone={wrTone(wr)} title={tx(rateName(mode))} />}
            {pick !== undefined && <HeadStat label={tx("Pick rate")} value={fmtPct(pick)} />}
            {games !== undefined && games > 0 && <HeadStat label={tx("Games")} value={games.toLocaleString("en-US")} />}
          </div>
        </div>
      ) : (
        <div className="cp-id cp-id-empty">
          <span className="cp-portrait cp-portrait-empty" aria-hidden>
            <Icon name="user" size={28} />
          </span>
          <div className="cp-id-text">
            <span className="eyebrow">{tx(MODE_LABEL[mode])}</span>
            <h2 className="cp-name">{tx("Champions")}</h2>
            <span className="cp-meta">{tx("Search a champion for its build, augments, counters and guide.")}</span>
          </div>
        </div>
      )}
      {d.mode === "explore" && (
        <div className="cp-switch">
          <ChampSwitcher d={d} />
        </div>
      )}
    </header>
  );
}

// ------------------------------------------------------------------ build

function BuildTypes({ d, plan }: { d: Derived; plan: BuildPlan }) {
  const base = d.baseChampion!;
  const v = d.variant;
  const rec = d.advice.find((a) => a.variantId && d.variants.some((x) => x.id === a.variantId));
  return (
    <Card title="Build types" icon="layers" className="cp-types-card">
      {d.variants.length >= 2 && (
        <>
          <div className="bo-subhead">
            <span className="bo-head-label">{tx("Build style")}</span>
          </div>
          <ul className="cp-styles" role="radiogroup" aria-label={tx("Build style")}>
            {d.variants.map((x) => {
              const on = x.id === v?.id;
              const isRec = rec?.variantId === x.id;
              return (
                <li key={x.id}>
                  <button type="button" role="radio" aria-checked={on} className={`cp-style ${on ? "is-on" : ""}`} onClick={() => void actions.setBuildStyle(base.id, x.id)}>
                    <span className="cp-style-top">
                      <b>{x.label}</b>
                      {isRec && (
                        <Tip content={<div className="tt"><strong>{te(rec.title)}</strong><span className="tt-note">{te(rec.text)}</span></div>}>
                          <span className="cp-style-rec">{tx("Recommended vs this comp")}</span>
                        </Tip>
                      )}
                      {on && <Icon name="check" size={13} strokeWidth={3} className="cp-style-check" />}
                    </span>
                    {(x.blurb ?? ARCHETYPE_LABEL[x.archetype]) !== x.label && <span className="cp-style-blurb">{x.blurb ?? tx(ARCHETYPE_LABEL[x.archetype])}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <CoreOptions plan={plan} onChoose={chooser(d)} top4={d.gameMode === "arena"} />
    </Card>
  );
}

function BuildSection({ d }: { d: Derived }) {
  const startGold = useApp((s) => s.settings.startGold);
  const data = useApp((s) => s.data);
  const plan = d.plan;
  const spells = useChampionSpells(d.baseChampion?.id);
  // While this champion's stats load (and nothing better is available yet), placeholders instead of a
  // baseline build that would visibly reshuffle a moment later.
  const statsLoading = useApp((s) => (d.baseChampion && s.settings.webStats ? s.web.champions[webKey(d.gameMode, d.baseChampion.id, d.position)] === "loading" : false));
  const showSkeleton = statsLoading && (d.statsProvider === "none" || d.statsProvider === "personal");
  const hasTypes = !!plan && (d.variants.length >= 2 || plan.coreOptions.length >= 2);
  return (
    <>
      <DataSourceBar d={d} />
      {d.mode === "explore" && (
        <div className="explore explore-v2 cp-enemies">
          <EnemyTeamPicker d={d} />
        </div>
      )}
      {!plan ? (
        <Card>
          <Empty title="Pick a champion to see a build" icon="build">
            Choose your champion above, or turn on the demo game.
          </Empty>
        </Card>
      ) : showSkeleton ? (
        <div className="build-skeleton" aria-busy="true">
          <SkeletonCard title="Shop now" icon="coin" rows={2} label={tf("Loading {name} stats…", { name: d.baseChampion?.name ?? "" })} />
          <SkeletonCard title="Build order" icon="build" rows={0} icons={6} label={tx("Fetching live data")} />
          <div className="build-bottom">
            <SkeletonCard title="Situational counters" icon="shield" rows={3} label="" />
            <SkeletonCard title="Runes" rows={2} label="" />
          </div>
        </div>
      ) : (
        <>
          <ShopCard d={d} />
          <div className="cp-build-wrap">
            <div className={`cp-build ${hasTypes ? "" : "cp-build-single"}`}>
              {hasTypes && (
                <aside className="cp-types" aria-label={tx("Build types")}>
                  <BuildTypes d={d} plan={plan} />
                </aside>
              )}
              <div className="cp-items">
                <Starter plan={plan} startGold={d.gameMode === "sr" ? 500 : startGold} d={d} />
                <BuildOrder plan={plan} showCore={false} />
                {plan.prismatic.length > 0 && <Prismatic plan={plan} />}
                <Boots plan={plan} d={d} />
                <Situational plan={plan} />
                <Swaps plan={plan} />
              </div>
            </div>
          </div>
          {data && (
            <div className="rs-wide">
              <RunesSpells stats={d.championStats} data={data} choice={d.choice} onChoose={chooser(d)} />
            </div>
          )}
          <SkillOrder d={d} spells={spells} />
          <DuoCard d={d} />
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ augments

const RARITIES: AugmentRarity[] = ["prismatic", "gold", "silver"];
const GRADE_RANK: Record<AugmentScore["grade"], number> = { S: 0, A: 1, B: 2, C: 3, D: 4 };
/** Augments per row (the first row shows until "Show all"). */
const PER_ROW = 6;
const WR_SOURCE: Record<string, string> = { champion: "this champion", global: "all champions", personal: "your games" };

const fmtGames = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

/** Augment description with its stat words coloured (Armor, Magic Resist, Ability Power…). */
export function StatText({ text }: { text: string }) {
  return (
    <>
      {statRuns(text).map((r, i) =>
        r.tone ? (
          <span key={i} className={`sw sw-${r.tone}`}>
            {r.t}
          </span>
        ) : (
          r.t
        ),
      )}
    </>
  );
}

function AugmentCard({ s }: { s: AugmentScore }) {
  const a = s.augment;
  const w = s.winRate;
  return (
    <div className="tt tt-wide cp-aug-tt">
      <div className="cp-aug-tt-head">
        <AugmentIcon name={a.name} rarity={a.rarity} size={40} />
        <div className="cp-aug-tt-title">
          <strong>{a.name}</strong>
          <span className={`cp-aug-rar cp-aug-rar-${a.rarity}`}>{tx(RARITY_LABEL[a.rarity])}</span>
        </div>
        <TierBadge tier={s.grade} size="sm" />
      </div>
      {a.desc ? (
        <p className="tt-desc cp-aug-desc">
          <StatText text={a.desc} />
        </p>
      ) : (
        <span className="dim">{tx("No description available.")}</span>
      )}
      {s.reasons.length > 0 && (
        <ul className="tt-list">
          {s.reasons.slice(0, 2).map((r, i) => (
            <li key={i}>{te(r)}</li>
          ))}
        </ul>
      )}
      {w && (
        <div className="tt-foot cp-aug-tt-foot">
          {(w.rate * 100).toFixed(1)}% {w.metric === "top4" ? tx("top 4") : tx("win||stats line")}
          {w.pickRate !== undefined && ` · ${(w.pickRate * 100).toFixed(1)}% ${tx("pick||stats line")}`} · {fmtGames(w.games)} {tx("games")} · {tx(WR_SOURCE[w.source])}
        </div>
      )}
    </div>
  );
}

function AugmentTile({ s }: { s: AugmentScore }) {
  const a = s.augment;
  return (
    <Tip block content={<AugmentCard s={s} />}>
      <div className={`cp-aug cp-aug-${a.rarity}`} tabIndex={0} data-augment={a.name}>
        <span className="cp-aug-icon">
          <AugmentIcon name={a.name} rarity={a.rarity} size={40} />
          <span className="cp-aug-grade">
            <TierBadge tier={s.grade} size="sm" />
          </span>
        </span>
        <span className="cp-aug-name">{a.name}</span>
        <span className={`cp-aug-wr tnum ${s.winRate ? wrTone(s.winRate.rate) : "dim"}`}>{s.winRate ? `${(s.winRate.rate * 100).toFixed(1)}%` : "–"}</span>
      </div>
    </Tip>
  );
}

function AugmentsSection({ d }: { d: Derived }) {
  const [all, setAll] = useState<AugmentRarity[]>([]);
  const statsLoading = useApp((s) => (d.baseChampion && s.settings.webStats ? s.web.champions[webKey(d.gameMode, d.baseChampion.id, d.position)] === "loading" : false));
  const groups = useMemo(
    () =>
      RARITIES.map((r) => ({
        r,
        items: d.allRanked.filter((s) => s.augment.rarity === r).sort((a, b) => GRADE_RANK[a.grade] - GRADE_RANK[b.grade] || b.score - a.score),
      })).filter((g) => g.items.length > 0),
    [d.allRanked],
  );
  const name = d.baseChampion?.name ?? "";
  if (statsLoading && d.statsProvider === "none") return <SkeletonCard title="Augments" icon="augments" rows={4} label={tf("Rating augments for {name}…", { name })} />;
  return (
    <div className="cp-augs">
      <div className="cp-augs-intro">
        <span className="dim small">{tf("Ranked for {name} in {mode}, best tier first. Hover an augment for its details.", { name, mode: tx(MODE_LABEL[d.gameMode]) })}</span>
        <button type="button" className="btn btn-sm" onClick={() => actions.setTab("augments")}>
          <Icon name="augments" size={13} />
          {tx("Augment picker")}
        </button>
      </div>
      {groups.map((g) => {
        const open = all.includes(g.r);
        const shown = open ? g.items : g.items.slice(0, PER_ROW);
        return (
          <Card
            key={g.r}
            title={RARITY_LABEL[g.r]}
            icon="spark"
            className={`cp-aug-group cp-aug-group-${g.r}`}
            extra={<span className="dim small tnum">{tf("{n} augments", { n: g.items.length })}</span>}
          >
            <ul className="cp-aug-grid" aria-label={tx(RARITY_LABEL[g.r])}>
              {shown.map((s) => (
                <li key={s.augment.name}>
                  <AugmentTile s={s} />
                </li>
              ))}
            </ul>
            {g.items.length > PER_ROW && (
              <button type="button" className="tier-more cp-aug-more" aria-expanded={open} onClick={() => setAll((x) => (open ? x.filter((r) => r !== g.r) : [...x, g.r]))}>
                {open ? tx("Show less") : `${tx("Show all")} (${g.items.length})`}
              </button>
            )}
          </Card>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ counters

/** "+2.3" / "−1.1" points. */
const fmtDiff = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}`;

function CounterTable({ title, rows, avg, laneId, tone }: { title: string; rows: MatchupRow[]; avg?: number; laneId?: string; tone: "good" | "bad" }) {
  return (
    <Card title={title} icon={tone === "good" ? "check" : "warning"} className={`cp-ctable-card cp-ctable-${tone}`}>
      {rows.length === 0 ? (
        <p className="dim small no-margin">{tx("None listed for this patch.")}</p>
      ) : (
        <table className="cp-ctable">
          <thead>
            <tr>
              <th scope="col">{tx("Champion")}</th>
              <th scope="col" className="num">
                {tx("Win rate")}
              </th>
              {avg !== undefined && (
                <th scope="col" className="num" title={tx("Win rate in this matchup minus the champion's overall win rate, in points")}>
                  {tx("vs avg")}
                </th>
              )}
              <th scope="col" className="num">
                {tx("Games")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.champion.id} className={r.champion.id === laneId ? "cp-crow-lane" : undefined}>
                <th scope="row">
                  <span className="cp-cchamp">
                    <GameIcon src={r.champion.icon} name={r.champion.name} size={28} round />
                    <span className="cp-cname">{r.champion.name}</span>
                    {r.champion.id === laneId && <span className="cp-clane">{tx("Lane opponent")}</span>}
                  </span>
                </th>
                <td className={`num tnum ${wrTone(r.winRate)}`}>{fmtPct(r.winRate)}</td>
                {avg !== undefined && <td className={`num tnum ${r.winRate - avg >= 0 ? "tl-up" : "tl-down"}`}>{fmtDiff(r.winRate - avg)}</td>}
                <td className="num tnum dim">{r.games.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function CountersSection({ d, rows }: { d: Derived; rows: MatchupRow[] }) {
  const me = d.baseChampion!;
  const tl = useApp((s) => s.tierLists[d.gameMode]);
  const row = useMemo(() => findTierRow(tl?.rows, me.id, d.gameMode === "sr" ? d.position : undefined), [tl?.rows, me.id, d.gameMode, d.position]);
  const stats = d.statsSource === "global" ? d.championStats : undefined;
  const avg = stats && stats.games > 0 ? stats.wins / stats.games : row?.winRate;
  const strong = rows.filter((r) => r.winRate >= 0.5).sort((a, b) => b.winRate - a.winRate).slice(0, 10);
  const weak = rows.filter((r) => r.winRate < 0.5).sort((a, b) => a.winRate - b.winRate).slice(0, 10);
  const lane = laneOpponent(d)?.id;
  return (
    <div className="cp-counters-wrap">
      <p className="dim small cp-counters-note">
        OP.GG · {tf("{name}'s win rate", { name: me.name })} · {tx("Lane matchups for this role")}
      </p>
      <div className="cp-counters">
        <CounterTable title="Strong against" rows={strong} avg={avg} laneId={lane} tone="good" />
        <CounterTable title="Weak against" rows={weak} avg={avg} laneId={lane} tone="bad" />
      </div>
    </div>
  );
}
