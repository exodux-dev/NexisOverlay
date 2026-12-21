// The Champions tab: one champion's page. A header (portrait, tier, win / pick rate, patch, data age),
// its own mode tabs (like the Tiers tab: the app's mode stays as it is and is marked with a dot) and
// sections: Build, Augments (Mayhem / Arena), Counters (only with real matchup data) and Guide.

import { Fragment, Suspense, lazy, useEffect, useMemo, useState } from "react";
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
import type { BuildPlan, ItemRec, WinInfo } from "../engine/build";
import { statRuns } from "../engine/statWords";
import { findTierRow } from "../engine/sources/tierlists";
import type { AugmentRarity, WinStat } from "../engine/types";
import { AugmentIcon } from "../ui/AugmentIcon";
import { CoreOptions } from "../ui/BuildOptions";
import { winRateOf } from "../engine/options";
import { BuildNotes } from "../ui/AugmentNotes";
import { ArenaPlacement } from "../ui/arenaText";
import { ItemTooltip } from "../ui/ItemIcon";
import { ImportToLeagueButton } from "../ui/ImportToLeague";
import { ShareBuildButtons } from "../ui/ShareBuild";
import { gamesText, wrTone as rsTone } from "../ui/RunesSpells";
import { Card, Empty, SkeletonCard, Spinner } from "../ui/controls";
import { DataSourceBar } from "../ui/DataSourceBar";
import {
  ARCHETYPE_LABEL,
  RARITY_LABEL,
  displayPatch,
  gold,
  playstyleLabel,
  relativeDate,
} from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon, type IconName } from "../ui/icons";
import { RunesSpells } from "../ui/RunesSpells";
import { SectionTabs } from "../ui/SectionTabs";
import { Tip } from "../ui/Tip";
import { rateLabel, rateName } from "../ui/arenaText";
import {
  BalancedColumns,
  Boots,
  ChampSelectPanel,
  ChampSwitcher,
  EnemyTeamPicker,
  MatchupBar,
  Prismatic,
  Situational,
  Starter,
  Swaps,
  chooser,
} from "./Build";
import { DuoCard } from "./DuoCard";
import { laneOpponent, resolveRows, type MatchupRow } from "./Matchups";
import { ShopCard } from "./ShopCard";
import { SkillOrder } from "./SkillOrder";
import {
  TIER_MODE_TABS,
  TIER_SOURCE,
  TierBadge,
  fmtPct,
  useMinuteTick,
  wrTone,
} from "./TierList";
import "./champion.css";

const GuideSection = lazy(() => import("./Guide"));

const SECTIONS: Array<{ id: ChampSection; label: string; icon: IconName }> = [
  { id: "build", label: "Build", icon: "build" },
  { id: "augments", label: "Augments", icon: "augments" },
  { id: "counters", label: "Counters", icon: "enemies" },
  { id: "guide", label: "Guide", icon: "book" },
];

const hasAugments = (mode: GameModeKind) =>
  mode === "mayhem" || mode === "arena";

/** The Champions tab. The page shows the app's mode until another mode tab is picked. */
export function ChampionPage({ d }: { d: Derived }) {
  const appMode = d.gameMode;
  const mode = useApp((s) =>
    s.champView && s.champView.base === appMode ? s.champView.mode : appMode,
  );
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
  const counters = useMemo(
    () => (data ? resolveRows(d.championStats?.counters, data) : []),
    [data, d.championStats?.counters],
  );
  const sections = SECTIONS.filter(
    (x) =>
      (x.id !== "augments" || hasAugments(mode)) &&
      (x.id !== "counters" || counters.length > 0),
  );
  // A section this mode / champion doesn't have shows Build, without forgetting the choice.
  const section = sections.some((x) => x.id === stored) ? stored : "build";
  useEffect(() => {
    void actions.loadTierList(mode);
  }, [mode]);
  const base = d.baseChampion;

  return (
    <div className="view view-build view-champ" data-section={section}>
      {d.mode === "champselect" && <ChampSelectPanel />}
      {(d.mode === "live" || d.mode === "demo") && d.game && (
        <MatchupBar d={d} />
      )}
      <ChampHeader d={d} />
      <div className="cp-tabs">
        <div
          className="tl-modes cp-modes"
          role="tablist"
          aria-label={tx("Champion page mode")}
        >
          {TIER_MODE_TABS.map((m) => (
            <button
              key={m.mode}
              type="button"
              role="tab"
              aria-selected={m.mode === mode}
              className={`tl-mode-tab ${m.mode === mode ? "active" : ""}`}
              data-mode={m.mode}
              onClick={() => actions.setChampViewMode(m.mode)}
              title={
                m.mode === appMode
                  ? tx("The mode the app is set to")
                  : tx(MODE_LABEL[m.mode])
              }
            >
              {tx(m.mode === "sr" ? "Rift" : m.label)}
              {m.mode === appMode && (
                <span className="tl-mode-dot" aria-hidden />
              )}
            </button>
          ))}
        </div>
        {base && (
          <SectionTabs
            className="cp-sections"
            idPrefix="cp"
            label="Champion sections"
            sections={sections}
            value={section}
            onChange={(id) => actions.setChampSection(id)}
          />
        )}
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

function HeadStat({
  label,
  value,
  tone = "",
  title,
}: {
  label: string;
  value: string;
  tone?: string;
  title?: string;
}) {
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
  const row = useMemo(
    () =>
      findTierRow(tl?.rows, base?.id, mode === "sr" ? d.position : undefined),
    [tl?.rows, base?.id, mode, d.position],
  );
  const detail = useChampionDetail(base?.id);
  useMinuteTick();
  const stats = d.statsSource === "global" ? d.championStats : undefined;
  const wr =
    row?.winRate ??
    (stats && stats.games > 0 ? stats.wins / stats.games : undefined);
  const pick = row?.pickRate ?? stats?.pickRate;
  const games = row?.games ?? stats?.games;
  const patch = displayPatch(tl?.patch ?? version);
  const src = TIER_SOURCE[mode];
  return (
    <header
      className="cp-head"
      aria-label={
        base ? tf("{name} champion page", { name: base.name }) : tx("Champions")
      }
    >
      {base ? (
        <div className="cp-id">
          <GameIcon
            src={base.icon}
            name={base.name}
            size={64}
            className="cp-portrait"
          />
          <div className="cp-id-text">
            <span className="eyebrow">
              {tx(MODE_LABEL[mode])}
              {patch && ` · ${tf("Patch {patch}", { patch })}`}
            </span>
            <h2 className="cp-name">
              {base.name}
              {detail?.title && (
                <span className="cp-title">{detail.title}</span>
              )}
            </h2>
            <span className="cp-meta">
              {row
                ? `${src.name} · ${tx(src.note)}`
                : stats
                  ? tf("Source: {source}", {
                      source:
                        d.statsProvider === "hexmayhem"
                          ? "HexMayhem"
                          : d.statsProvider === "opgg"
                            ? "OP.GG"
                            : "Riot",
                    })
                  : tx("No stats for this mode yet")}
              {tl?.fetchedAt && (
                <span
                  className="cp-updated"
                  title={new Date(tl.fetchedAt).toLocaleString()}
                >
                  {" · "}
                  {tf("Updated {t}", {
                    t: relativeDate(new Date(tl.fetchedAt).toISOString()),
                  })}
                </span>
              )}
            </span>
          </div>
          <div className="cp-stats" aria-label={tx("Tier list numbers")}>
            {row && (
              <span
                className="cp-stat cp-tier"
                title={tf("{source} tier for {mode}", {
                  source: src.name,
                  mode: tx(MODE_LABEL[mode]),
                })}
              >
                <TierBadge tier={row.tier} size="lg" />
                <span className="cp-stat-k">{tx("Tier")}</span>
              </span>
            )}
            {wr !== undefined && (
              <HeadStat
                label={tx(rateLabel(mode, "Win rate"))}
                value={fmtPct(wr)}
                tone={wrTone(wr)}
                title={tx(rateName(mode))}
              />
            )}
            {pick !== undefined && (
              <HeadStat label={tx("Pick rate")} value={fmtPct(pick)} />
            )}
            {games !== undefined && games > 0 && (
              <HeadStat
                label={tx("Games")}
                value={games.toLocaleString("en-US")}
              />
            )}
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
            <span className="cp-meta">
              {tx(
                "Search a champion for its build, augments, counters and guide.",
              )}
            </span>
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

/** Build styles as a row of tabs over the build (the recommended one vs this comp is marked). */
function StyleTabs({ d }: { d: Derived }) {
  const base = d.baseChampion!;
  const v = d.variant;
  const rec = d.advice.find(
    (a) => a.variantId && d.variants.some((x) => x.id === a.variantId),
  );
  if (d.variants.length < 2) return null;
  return (
    <div className="cp-stylebar">
      <span className="cp-stylebar-label">{tx("Build style")}</span>
      <ul
        className="cp-styles"
        role="radiogroup"
        aria-label={tx("Build style")}
      >
        {d.variants.map((x) => {
          const on = x.id === v?.id;
          const isRec = rec?.variantId === x.id;
          const blurb =
            (x.blurb ?? ARCHETYPE_LABEL[x.archetype]) !== x.label
              ? (x.blurb ?? tx(ARCHETYPE_LABEL[x.archetype]))
              : undefined;
          return (
            <li key={x.id}>
              <button
                type="button"
                role="radio"
                aria-checked={on}
                className={`cp-style ${on ? "is-on" : ""}`}
                title={blurb}
                onClick={() => void actions.setBuildStyle(base.id, x.id)}
              >
                <b>{x.label}</b>
                {isRec && (
                  <Tip
                    content={
                      <div className="tt">
                        <strong>{te(rec.title)}</strong>
                        <span className="tt-note">{te(rec.text)}</span>
                      </div>
                    }
                  >
                    <span className="cp-style-rec">
                      {tx("Recommended vs this comp")}
                    </span>
                  </Tip>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const KIND_LABEL: Record<ItemRec["kind"], string> = {
  core: "Core",
  situational: "Situational",
  flex: "Flex",
  boots: "Boots",
  owned: "Owned",
};

/** One item of the build overview: icon, name and what it is (Core, Boots, Flex…). */
function Slot({
  rec,
  n,
  isNext,
}: {
  rec: ItemRec;
  n: number;
  isNext: boolean;
}) {
  return (
    <li
      className={`slot ${rec.owned ? "slot-owned" : ""} ${isNext ? "slot-next" : ""}`}
    >
      <Tip content={<ItemTooltip item={rec.item} rec={rec} />}>
        <div className="slot-icon" tabIndex={0}>
          <GameIcon src={rec.item.icon} name={rec.item.name} size={44} />
          <span className="slot-num">{n}</span>
          {rec.owned && (
            <span className="slot-check">
              <Icon name="check" size={12} strokeWidth={3} />
            </span>
          )}
        </div>
      </Tip>
      <span className="slot-name">{rec.item.name}</span>
      {/* The column already says Core / Boots / After the core: only badges that add something. */}
      {(isNext || rec.owned || rec.kind === "situational") && (
        <span className={`kind-badge kind-${rec.owned ? "owned" : rec.kind}`}>
          {tx(isNext ? "Next" : rec.owned ? "Owned" : KIND_LABEL[rec.kind])}
        </span>
      )}
    </li>
  );
}

/** Win rate and games on one short line (the option cards below have the full numbers). */
function ColRates({
  stat,
  wr,
  top4,
}: {
  stat?: WinStat;
  wr?: WinInfo;
  top4: boolean;
}) {
  const rate = stat ? winRateOf(stat) : wr?.rate;
  const games = stat ? stat.games : wr?.games;
  if (rate === undefined) return null;
  return (
    <span className="bo-rates cp-ov-rates">
      <span className={`bo-wr ${rsTone(rate)}`}>
        <b>{(rate * 100).toFixed(1)}%</b> {top4 ? "Top 4" : "WR"}
      </span>
      {games !== undefined && (
        <span className="bo-pr">
          {gamesText(games)} {tx("games")}
        </span>
      )}
    </span>
  );
}

/**
 * The whole build at a glance, in columns: starting items, the core items in order, boots and the
 * items after the core, each with its win rate. The option lists (other cores, boots, starters) are
 * in the cards below.
 */
function BuildOverview({ d, plan }: { d: Derived; plan: BuildPlan }) {
  const arena = d.gameMode === "arena";
  const nextId = plan.next?.rec.item.id;
  const numbered = plan.order.map((rec, i) => ({ rec, n: i + 1 }));
  const items = numbered.filter((x) => x.rec.kind !== "boots");
  const core = items.slice(0, 3);
  const later = items.slice(3);
  const boots = numbered.find((x) => x.rec.kind === "boots");
  const coreStat = plan.coreOptions[plan.coreIndex]?.stat;
  const starterStat =
    plan.starterIndex >= 0
      ? plan.starterOptions[plan.starterIndex]?.stat
      : undefined;
  const bootsStat = boots
    ? plan.bootsOptions.find((o) => o.item.id === boots.rec.item.id)?.stat
    : undefined;
  const starterTotal = plan.starter.reduce((s, i) => s + i.cost, 0);
  const slots = (list: typeof items, arrows: boolean) => (
    <ol className="order cp-ov-items">
      {list.map(({ rec, n }, i) => (
        <Fragment key={`${rec.item.id}-${n}`}>
          {arrows && i > 0 && (
            <li className="order-arrow" aria-hidden="true">
              <Icon name="chevron" size={14} />
            </li>
          )}
          <Slot rec={rec} n={n} isNext={rec.item.id === nextId && !rec.owned} />
        </Fragment>
      ))}
    </ol>
  );
  return (
    <Card
      title="Build"
      icon="build"
      className="order-card cp-overview"
      extra={
        <>
          <ShareBuildButtons d={d} />
          <ImportToLeagueButton />
        </>
      }
    >
      <div className="order-source">{te(plan.sourceLabel)}</div>
      {arena && (
        <ArenaPlacement
          stats={d.championStats}
          className="order-arena small"
          showTop4={false}
        />
      )}
      <div className="cp-ov">
        {plan.starter.length > 0 && (
          <section
            className="cp-ov-col cp-ov-start"
            aria-label={tx("Starting items")}
          >
            <h4>
              {tx(
                arena && plan.starterSource === "stats"
                  ? "First shop"
                  : "Starting items",
              )}
            </h4>
            <div className="cp-ov-starter">
              {plan.starter.map((it, i) => (
                <Tip key={`${it.id}-${i}`} content={<ItemTooltip item={it} />}>
                  <span className="cp-ov-sicon" tabIndex={0}>
                    <GameIcon src={it.icon} name={it.name} size={36} />
                  </span>
                </Tip>
              ))}
            </div>
            <span className="cp-ov-names">
              {plan.starter.map((it) => it.name).join(" + ")}
            </span>
            {starterStat ? (
              <ColRates stat={starterStat} top4={arena} />
            ) : (
              <span className="bo-pr tnum">{gold(starterTotal)}g</span>
            )}
          </section>
        )}
        <section className="cp-ov-col cp-ov-core" aria-label={tx("Core items")}>
          <h4>{tx("Core items")}</h4>
          {slots(core, true)}
          <ColRates stat={coreStat} top4={arena} />
        </section>
        {boots && (
          <section className="cp-ov-col cp-ov-boots" aria-label={tx("Boots")}>
            <h4>{tx("Boots")}</h4>
            {slots([boots], false)}
            <ColRates stat={bootsStat} wr={boots.rec.winRate} top4={arena} />
          </section>
        )}
        {later.length > 0 && (
          <section
            className="cp-ov-col cp-ov-later"
            aria-label={tx("After the core")}
          >
            <h4>{tx("After the core")}</h4>
            {slots(later, false)}
          </section>
        )}
      </div>
      <BuildNotes plan={plan} />
      <div className="order-foot">
        <span className="ps-chip">{tx(playstyleLabel(plan.playstyle))}</span>
        <span className="dim">{te(plan.playstyleReason)}</span>
      </div>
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
  const statsLoading = useApp((s) =>
    d.baseChampion && s.settings.webStats
      ? s.web.champions[webKey(d.gameMode, d.baseChampion.id, d.position)] ===
        "loading"
      : false,
  );
  const showSkeleton =
    statsLoading &&
    (d.statsProvider === "none" || d.statsProvider === "personal");
  const noRunes = d.gameMode === "mayhem";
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
          <SkeletonCard
            title="Build"
            icon="build"
            rows={0}
            icons={6}
            label={tf("Loading {name} stats…", {
              name: d.baseChampion?.name ?? "",
            })}
          />
          <div className="build-bottom">
            <SkeletonCard
              title="Situational counters"
              icon="shield"
              rows={3}
              label=""
            />
            <SkeletonCard title="Runes" rows={2} label="" />
          </div>
        </div>
      ) : (
        <>
          {/* The shop only means something with a game on (champ select, in game, the demo). */}
          {d.mode !== "explore" && <ShopCard d={d} />}
          <StyleTabs d={d} />
          {/* Mayhem has no runes: the spells sit beside the build and together they fill the row.
              With runes, the build gets the row and runes + spells the next. */}
          <div className={`cp-top ${noRunes ? "cp-top-split" : ""}`}>
            <BuildOverview d={d} plan={plan} />
            {data && noRunes && (
              <div className="rs-wide cp-top-spells">
                <RunesSpells
                  stats={d.championStats}
                  data={data}
                  choice={d.choice}
                  onChoose={chooser(d)}
                  noRunes
                />
              </div>
            )}
          </div>
          {data && !noRunes && (
            <div className="rs-wide">
              <RunesSpells
                stats={d.championStats}
                data={data}
                choice={d.choice}
                onChoose={chooser(d)}
              />
            </div>
          )}
          <SkillOrder d={d} spells={spells} />
          <BalancedColumns>
            {plan.coreOptions.length >= 2 && (
              <Card title="Core builds" icon="layers" className="cp-cores-card">
                <CoreOptions
                  plan={plan}
                  onChoose={chooser(d)}
                  top4={d.gameMode === "arena"}
                />
              </Card>
            )}
            <Boots plan={plan} d={d} compact />
            {plan.starterOptions.length > 1 && (
              <Starter
                plan={plan}
                startGold={d.gameMode === "sr" ? 500 : startGold}
                d={d}
              />
            )}
            {plan.prismatic.length > 0 && <Prismatic plan={plan} />}
            <Situational plan={plan} />
            <Swaps plan={plan} />
            <DuoCard d={d} />
          </BalancedColumns>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ augments

const RARITIES: AugmentRarity[] = ["prismatic", "gold", "silver"];
const GRADE_RANK: Record<AugmentScore["grade"], number> = {
  S: 0,
  A: 1,
  B: 2,
  C: 3,
  D: 4,
};
/** Augments per row (the first row shows until "Show all"). */
const PER_ROW = 6;
const WR_SOURCE: Record<string, string> = {
  champion: "this champion",
  global: "all champions",
  personal: "your games",
};

const fmtGames = (n: number) =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(1)}M`
    : n >= 1e3
      ? `${(n / 1e3).toFixed(1)}k`
      : String(n);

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
          <span className={`cp-aug-rar cp-aug-rar-${a.rarity}`}>
            {tx(RARITY_LABEL[a.rarity])}
          </span>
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
          {(w.rate * 100).toFixed(1)}%{" "}
          {w.metric === "top4" ? tx("top 4") : tx("win||stats line")}
          {w.pickRate !== undefined &&
            ` · ${(w.pickRate * 100).toFixed(1)}% ${tx("pick||stats line")}`}{" "}
          · {fmtGames(w.games)} {tx("games")} · {tx(WR_SOURCE[w.source])}
        </div>
      )}
    </div>
  );
}

function AugmentTile({ s }: { s: AugmentScore }) {
  const a = s.augment;
  return (
    <Tip block content={<AugmentCard s={s} />}>
      <div
        className={`cp-aug cp-aug-${a.rarity}`}
        tabIndex={0}
        data-augment={a.name}
      >
        <span className="cp-aug-icon">
          <AugmentIcon name={a.name} rarity={a.rarity} size={40} />
          <span className="cp-aug-grade">
            <TierBadge tier={s.grade} size="sm" />
          </span>
        </span>
        <span className="cp-aug-name">{a.name}</span>
        <span
          className={`cp-aug-wr tnum ${s.winRate ? wrTone(s.winRate.rate) : "dim"}`}
        >
          {s.winRate ? `${(s.winRate.rate * 100).toFixed(1)}%` : "–"}
        </span>
      </div>
    </Tip>
  );
}

function AugmentsSection({ d }: { d: Derived }) {
  const [all, setAll] = useState<AugmentRarity[]>([]);
  const statsLoading = useApp((s) =>
    d.baseChampion && s.settings.webStats
      ? s.web.champions[webKey(d.gameMode, d.baseChampion.id, d.position)] ===
        "loading"
      : false,
  );
  const groups = useMemo(
    () =>
      RARITIES.map((r) => ({
        r,
        items: d.allRanked
          .filter((s) => s.augment.rarity === r)
          .sort(
            (a, b) =>
              GRADE_RANK[a.grade] - GRADE_RANK[b.grade] || b.score - a.score,
          ),
      })).filter((g) => g.items.length > 0),
    [d.allRanked],
  );
  const name = d.baseChampion?.name ?? "";
  if (statsLoading && d.statsProvider === "none")
    return (
      <SkeletonCard
        title="Augments"
        icon="augments"
        rows={4}
        label={tf("Rating augments for {name}…", { name })}
      />
    );
  return (
    <div className="cp-augs">
      <div className="cp-augs-intro">
        <span className="dim small">
          {tf(
            "Ranked for {name} in {mode}, best tier first. Hover an augment for its details.",
            { name, mode: tx(MODE_LABEL[d.gameMode]) },
          )}
        </span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => actions.setTab("augments")}
        >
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
            extra={
              <span className="dim small tnum">
                {tf("{n} augments", { n: g.items.length })}
              </span>
            }
          >
            <ul className="cp-aug-grid" aria-label={tx(RARITY_LABEL[g.r])}>
              {shown.map((s) => (
                <li key={s.augment.name}>
                  <AugmentTile s={s} />
                </li>
              ))}
            </ul>
            {g.items.length > PER_ROW && (
              <button
                type="button"
                className="tier-more cp-aug-more"
                aria-expanded={open}
                onClick={() =>
                  setAll((x) =>
                    open ? x.filter((r) => r !== g.r) : [...x, g.r],
                  )
                }
              >
                {open
                  ? tx("Show less")
                  : `${tx("Show all")} (${g.items.length})`}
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
const fmtDiff = (x: number) =>
  `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}`;

function CounterTable({
  title,
  rows,
  avg,
  laneId,
  tone,
}: {
  title: string;
  rows: MatchupRow[];
  avg?: number;
  laneId?: string;
  tone: "good" | "bad";
}) {
  return (
    <Card
      title={title}
      icon={tone === "good" ? "check" : "warning"}
      className={`cp-ctable-card cp-ctable-${tone}`}
    >
      {rows.length === 0 ? (
        <p className="dim small no-margin">
          {tx("None listed for this patch.")}
        </p>
      ) : (
        <table className="cp-ctable">
          <thead>
            <tr>
              <th scope="col">{tx("Champion")}</th>
              <th scope="col" className="num">
                {tx("Win rate")}
              </th>
              {avg !== undefined && (
                <th
                  scope="col"
                  className="num"
                  title={tx(
                    "Win rate in this matchup minus the champion's overall win rate, in points",
                  )}
                >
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
              <tr
                key={r.champion.id}
                className={
                  r.champion.id === laneId ? "cp-crow-lane" : undefined
                }
              >
                <th scope="row">
                  <span className="cp-cchamp">
                    <GameIcon
                      src={r.champion.icon}
                      name={r.champion.name}
                      size={28}
                      round
                    />
                    <span className="cp-cname">{r.champion.name}</span>
                    {r.champion.id === laneId && (
                      <span className="cp-clane">{tx("Lane opponent")}</span>
                    )}
                  </span>
                </th>
                <td className={`num tnum ${wrTone(r.winRate)}`}>
                  {fmtPct(r.winRate)}
                </td>
                {avg !== undefined && (
                  <td
                    className={`num tnum ${r.winRate - avg >= 0 ? "tl-up" : "tl-down"}`}
                  >
                    {fmtDiff(r.winRate - avg)}
                  </td>
                )}
                <td className="num tnum dim">
                  {r.games.toLocaleString("en-US")}
                </td>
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
  const row = useMemo(
    () =>
      findTierRow(
        tl?.rows,
        me.id,
        d.gameMode === "sr" ? d.position : undefined,
      ),
    [tl?.rows, me.id, d.gameMode, d.position],
  );
  const stats = d.statsSource === "global" ? d.championStats : undefined;
  const avg =
    stats && stats.games > 0 ? stats.wins / stats.games : row?.winRate;
  const strong = rows
    .filter((r) => r.winRate >= 0.5)
    .sort((a, b) => b.winRate - a.winRate)
    .slice(0, 10);
  const weak = rows
    .filter((r) => r.winRate < 0.5)
    .sort((a, b) => a.winRate - b.winRate)
    .slice(0, 10);
  const lane = laneOpponent(d)?.id;
  return (
    <div className="cp-counters-wrap">
      <p className="dim small cp-counters-note">
        OP.GG · {tf("{name}'s win rate", { name: me.name })} ·{" "}
        {tx("Lane matchups for this role")}
      </p>
      <div className="cp-counters">
        <CounterTable
          title="Strong against"
          rows={strong}
          avg={avg}
          laneId={lane}
          tone="good"
        />
        <CounterTable
          title="Weak against"
          rows={weak}
          avg={avg}
          laneId={lane}
          tone="bad"
        />
      </div>
    </div>
  );
}
