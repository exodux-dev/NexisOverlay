import {
  Children,
  Fragment,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { tf, t as tx } from "../i18n";
import { te } from "../i18nText";
import { yourBestPicks } from "../engine/yourPicks";
import { historyForMode } from "../engine/mode";
import { DataSourceBar } from "../ui/DataSourceBar";
import { ChampionSearch } from "../ui/ChampionSearch";
import { DuoCard } from "./DuoCard";
import { playstyleLabel } from "../ui/format";
import { ShareBuildButtons } from "../ui/ShareBuild";
import {
  actions,
  useApp,
  useChampionSpells,
  useDerived,
  webKey,
  type Derived,
} from "../app/store";
import { COUNTER_LABEL, type BuildPlan, type ItemRec } from "../engine/build";
import { findChampion } from "../engine/staticData";
import { threatLevel } from "../engine/threat";
import type { Champion, PlayerState } from "../engine/types";
import { ChampionPicker } from "../ui/ChampionPicker";
import { FavStar } from "../ui/FavStar";
import { RunesSpells } from "../ui/RunesSpells";
import { ImportToLeagueButton } from "../ui/ImportToLeague";
import { BootsOptions, CoreOptions, StarterOptions } from "../ui/BuildOptions";
import type { BuildChoice } from "../engine/options";
import { ChampSelectHelper } from "./ChampSelectHelper";
import { MatchupsCard } from "./Matchups";
import { ShopCard } from "./ShopCard";
import {
  Card,
  Empty,
  LEVEL_LABEL,
  LEVEL_TONE,
  Meter,
  Segmented,
  SkeletonCard,
} from "../ui/controls";
import { ARCHETYPE_LABEL, gold } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { AbilityTip } from "../ui/GameTips";
import { ItemTooltip, WinRate } from "../ui/ItemIcon";
import { Icon } from "../ui/icons";
import { Tip } from "../ui/Tip";
import { ArenaPlacement } from "../ui/arenaText";
import { AugmentTag, BuildNotes } from "../ui/AugmentNotes";

const KIND_LABEL: Record<ItemRec["kind"], string> = {
  core: "Core",
  situational: "Situational",
  flex: "Flex",
  boots: "Boots",
  owned: "Owned",
};
/** Hover text for the build's source line (the "Using …" chip above names the source). */
const SOURCE_TITLE: Record<BuildPlan["source"], string> = {
  stats: "Aggregated from the stats dataset (Riot API)",
  personal: "Tuned to your recorded games",
  template:
    "Curated baseline build — add a stats source in Settings for win rates",
};

// ------------------------------------------------------------------ build order

/** Stores a pick among the plan's options for the current champion + mode. */
export function chooser(
  d: Derived,
): ((patch: Partial<BuildChoice>) => void) | undefined {
  const key = d.choiceKey;
  return key ? (patch) => void actions.setBuildChoice(key, patch) : undefined;
}

/** `showCore`: the core build options under the order (the Champions page lists them under Build types instead). */
export function BuildOrder({
  plan,
  showCore = true,
  compact = false,
}: {
  plan: BuildPlan;
  showCore?: boolean;
  compact?: boolean;
}) {
  const nextId = plan.next?.rec.item.id;
  const d = useDerived();
  const provider = d.statsProvider;
  const arena = d.gameMode === "arena";
  const srcTitle =
    plan.source === "stats" && provider === "hexmayhem"
      ? "Public ARAM: Mayhem stats from hexmayhem.com"
      : plan.source === "stats" && provider === "opgg"
        ? arena
          ? "Public Arena stats from op.gg — rates are top-4 finishes"
          : "Public champion stats from op.gg"
        : SOURCE_TITLE[plan.source];
  return (
    <Card
      title="Build order"
      icon="build"
      className="order-card"
      extra={
        <>
          <ShareBuildButtons d={d} />
          <ImportToLeagueButton />
        </>
      }
    >
      <div className="order-source" title={tx(srcTitle)}>
        {te(plan.sourceLabel)}
      </div>
      {arena && (
        <ArenaPlacement
          stats={d.championStats}
          className="order-arena small"
          showTop4={false}
        />
      )}
      <ol className="order">
        {plan.order.map((rec, i) => {
          const isNext = rec.item.id === nextId && !rec.owned;
          return (
            <Fragment key={`${rec.item.id}-${i}`}>
              {i > 0 && (
                <li className="order-arrow" aria-hidden="true">
                  <Icon name="chevron" size={16} />
                </li>
              )}
              <li
                className={`slot ${rec.owned ? "slot-owned" : ""} ${isNext ? "slot-next" : ""}`}
              >
                <Tip content={<ItemTooltip item={rec.item} rec={rec} />}>
                  <div className="slot-icon" tabIndex={0}>
                    <GameIcon
                      src={rec.item.icon}
                      name={rec.item.name}
                      size={compact ? 44 : 56}
                    />
                    <span className="slot-num">{i + 1}</span>
                    {rec.owned && (
                      <span className="slot-check">
                        <Icon name="check" size={12} strokeWidth={3} />
                      </span>
                    )}
                    {rec.augment && (
                      <AugmentTag augment={rec.augment} label={false} />
                    )}
                  </div>
                </Tip>
                <span
                  className={`slot-name ${rec.item.name.split(" ").some((w) => w.length > 11) ? "slot-name-long" : ""}`}
                >
                  {rec.item.name}
                </span>
                <span
                  className={`kind-badge kind-${rec.augment && !isNext && !rec.owned ? "augment" : rec.kind}`}
                  title={
                    rec.kind === "owned"
                      ? tx("You built this")
                      : rec.augment
                        ? `${tx("Augment")}: ${rec.augment}`
                        : undefined
                  }
                >
                  {tx(
                    isNext
                      ? "Next"
                      : rec.augment && !rec.owned
                        ? "Augment"
                        : KIND_LABEL[rec.kind],
                  )}
                </span>
              </li>
            </Fragment>
          );
        })}
      </ol>
      <BuildNotes plan={plan} />
      {showCore && (
        <CoreOptions plan={plan} onChoose={chooser(d)} top4={arena} />
      )}
      <div className="order-foot">
        <span className="ps-chip">{tx(playstyleLabel(plan.playstyle))}</span>
        <span className="dim">{te(plan.playstyleReason)}</span>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ situational

export function Situational({ plan }: { plan: BuildPlan }) {
  return (
    <Card
      collapseId="build.counters"
      title="Situational counters"
      icon="shield"
      extra={<span className="dim small">{tx("Based on the enemy team")}</span>}
    >
      {plan.situational.length === 0 ? (
        <div className="sit-none">
          <Icon name="check" size={14} strokeWidth={3} className="ok" />
          <span>
            <b>{tx("No urgent counters")}</b>{" "}
            <span className="dim">
              {tx(
                "Their team doesn't force any specific answer — stick to the core build.",
              )}
            </span>
          </span>
        </div>
      ) : (
        <ul className="sit-list">
          {plan.situational.map((rec) => {
            const lvl = threatLevel(rec.urgency ?? 0);
            return (
              <li
                key={rec.item.id}
                className={`sit ${rec.owned ? "sit-owned" : ""}`}
              >
                <Tip content={<ItemTooltip item={rec.item} rec={rec} />}>
                  <div className="sit-icon">
                    <GameIcon
                      src={rec.item.icon}
                      name={rec.item.name}
                      size={44}
                    />
                    {rec.owned && (
                      <span className="slot-check">
                        <Icon name="check" size={11} strokeWidth={3} />
                      </span>
                    )}
                  </div>
                </Tip>
                <div className="sit-body">
                  <div className="sit-top">
                    <span className="sit-name">{rec.item.name}</span>
                    {rec.counter && (
                      <span className="counter-chip">
                        {te(COUNTER_LABEL[rec.counter])}
                      </span>
                    )}
                  </div>
                  {/* Stats on their own line so every row has the same shape, whatever the tag length. */}
                  {rec.winRate && (
                    <div className="sit-wr">
                      <WinRate wr={rec.winRate} />
                    </div>
                  )}
                  {rec.reasons.map((r, i) => (
                    <div key={i} className="sit-reason">
                      {te(r)}
                    </div>
                  ))}
                </div>
                <div className="sit-urgency">
                  <span className={`lvl lvl-${lvl}`}>
                    {tx(LEVEL_LABEL[lvl])}
                  </span>
                  <Meter value={rec.urgency ?? 0} tone={LEVEL_TONE[lvl]} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** `compact`: the boots in use are already shown above (Champions page), so only the lists. */
export function Boots({
  plan,
  d,
  compact = false,
}: {
  plan: BuildPlan;
  d: Derived;
  compact?: boolean;
}) {
  if (!plan.boots) return null;
  const b = plan.boots;
  // Boots already listed under "Most played" (with their numbers) aren't repeated as alternatives.
  const alts = plan.bootsAlternatives.filter(
    (a) =>
      !plan.bootsOptions.some((o) => o.item.id === a.item.id) ||
      a.reason.startsWith("Auto"),
  );
  return (
    <Card collapseId="build.boots" title="Boots" icon="boot">
      {!(compact && plan.bootsOptions.length > 0) && (
        <div className="boots-main">
          <Tip content={<ItemTooltip item={b.item} rec={b} />}>
            <GameIcon src={b.item.icon} name={b.item.name} size={44} />
          </Tip>
          <div>
            <div className="row-title">
              {b.item.name}
              {b.owned && <Icon name="check" size={14} className="ok" />}
            </div>
            <div className="dim small">{te(b.reasons[0])}</div>
          </div>
        </div>
      )}
      <BootsOptions
        plan={plan}
        onChoose={chooser(d)}
        top4={d.gameMode === "arena"}
      />
      {alts.length > 0 && (
        <>
          <div className="subhead">{tx("Alternatives")}</div>
          <ul className="alt-list">
            {alts.map((a) => (
              <li key={a.item.id}>
                <Tip content={<ItemTooltip item={a.item} note={a.reason} />}>
                  <GameIcon src={a.item.icon} name={a.item.name} size={28} />
                </Tip>
                <span className="alt-name">{a.item.name}</span>
                <span className="dim small alt-reason">{te(a.reason)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

export function Starter({
  plan,
  startGold,
  d,
}: {
  plan: BuildPlan;
  startGold: number;
  d: Derived;
}) {
  if (!plan.starter.length) return null;
  const total = plan.starter.reduce((s, i) => s + i.cost, 0);
  const fromStats = plan.starterSource === "stats";
  return (
    <Card
      collapseId="build.starter"
      title={
        fromStats && d.gameMode === "arena" ? "First shop" : "Starting items"
      }
      icon="play"
      extra={
        <span className="dim small tnum">
          {fromStats && d.gameMode === "arena"
            ? `${gold(total)}g · ${tx(plan.starterPicked ? "your pick" : "most played")}`
            : `${gold(total)} / ${gold(startGold)}g`}
        </span>
      }
    >
      <div className="starter">
        {plan.starter.map((it, i) => (
          <Tip key={`${it.id}-${i}`} content={<ItemTooltip item={it} />}>
            <div className="starter-item">
              <GameIcon src={it.icon} name={it.name} size={40} />
              <span className="starter-cost">{gold(it.cost)}</span>
            </div>
          </Tip>
        ))}
      </div>
      <StarterOptions
        plan={plan}
        onChoose={chooser(d)}
        top4={d.gameMode === "arena"}
      />
      <div className="dim small">
        {!fromStats
          ? tf("Components toward {item}.", {
              item: plan.order[0]?.item.name ?? tx("your first item"),
            })
          : tx(
              plan.starterPicked
                ? "Your pick — used for the shop advice and the item set."
                : d.gameMode === "arena"
                  ? "What most players buy in the first shop round."
                  : "What most players start with.",
            )}
      </div>
    </Card>
  );
}

/** Arena: Prismatic items (Prismatic anvils / augments only) ranked by top-4 rate. */
export function Prismatic({ plan }: { plan: BuildPlan }) {
  if (!plan.prismatic.length) return null;
  return (
    <Card
      collapseId="build.prismatic"
      title="Prismatic items"
      icon="spark"
      className="prism-card"
      extra={
        <span className="dim small">
          {tx("From Prismatic anvils & augments")}
        </span>
      }
    >
      <ul className="prism-list">
        {plan.prismatic.map((rec) => (
          <li
            key={rec.item.id}
            className={`prism ${rec.owned ? "sit-owned" : ""}`}
          >
            <Tip content={<ItemTooltip item={rec.item} rec={rec} />}>
              <div className="sit-icon">
                <GameIcon src={rec.item.icon} name={rec.item.name} size={40} />
                {rec.owned && (
                  <span className="slot-check">
                    <Icon name="check" size={11} strokeWidth={3} />
                  </span>
                )}
              </div>
            </Tip>
            <div className="prism-body">
              <span className="sit-name">{rec.item.name}</span>
              {rec.winRate ? (
                <WinRate wr={rec.winRate} />
              ) : (
                <span className="dim small">{tx("No data yet")}</span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function Swaps({ plan }: { plan: BuildPlan }) {
  if (!plan.swaps.length) return null;
  return (
    <Card collapseId="build.swaps" title="Late-game swaps" icon="swap">
      <ul className="swap-list">
        {plan.swaps.map((s) => (
          <li key={s.sell.id}>
            <Tip content={<ItemTooltip item={s.sell} note={tx("Sell")} />}>
              <GameIcon
                src={s.sell.icon}
                name={s.sell.name}
                size={32}
                className="swap-sell"
              />
            </Tip>
            <Icon name="chevron" size={14} className="dim" />
            <Tip content={<ItemTooltip item={s.buy.item} rec={s.buy} />}>
              <GameIcon
                src={s.buy.item.icon}
                name={s.buy.item.name}
                size={32}
              />
            </Tip>
            <div className="swap-text">
              <div>
                {tx("Sell")} <strong>{s.sell.name}</strong> {tx("for")}{" "}
                <strong>{s.buy.item.name}</strong>
              </div>
              <div className="dim small">{te(s.buy.reasons[0])}</div>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ------------------------------------------------------------------ context bars

function TeamIcons({
  players,
  me,
}: {
  players: PlayerState[];
  me?: PlayerState;
}) {
  const list = me ? [me, ...players] : players;
  return (
    <div className="team-icons">
      {list.map((p, i) => (
        <Tip
          key={`${p.championName}-${i}`}
          content={
            <span className="tt-plain">
              {p.isMe ? `${p.championName} (${tx("you")})` : p.championName}
            </span>
          }
        >
          <GameIcon
            src={p.champion?.icon}
            name={p.championName}
            size={34}
            round
            className={p.isMe ? "me-ring" : ""}
          />
        </Tip>
      ))}
    </div>
  );
}

export function MatchupBar({ d }: { d: Derived }) {
  const game = d.game!;
  return (
    <div className="context-bar matchup-bar">
      <div className="matchup-teams">
        <TeamIcons players={game.allies} me={game.me} />
        <span className="vs">VS</span>
        <TeamIcons players={game.enemies} />
      </div>
      {d.mode === "demo" && (
        <span className="demo-flag-pill">
          {tx("Demo game \u00b7 turn off in the menu bar")}
        </span>
      )}
    </div>
  );
}

/** Champion switcher: search, "All champions" (full picker) and the favourite star. */
export function ChampSwitcher({ d }: { d: Derived }) {
  const data = useApp((s) => s.data)!;
  const [picking, setPicking] = useState(false);
  const me = d.baseChampion;
  return (
    <div className="explore-pick">
      <ChampionSearch
        champions={data.champions}
        current={me}
        onPick={(c) => actions.setExploreChampion(c.id)}
        label={tx("Search champions for a build")}
        slashFocus
      />
      <button
        type="button"
        className="btn explore-all"
        onClick={() => setPicking(true)}
        title={tx("Browse every champion")}
      >
        <Icon name="grid" size={15} />
        {tx("All champions")}
      </button>
      {me && (
        <FavStar id={me.id} name={me.name} size={18} className="explore-fav" />
      )}
      {picking && (
        <ChampionPicker
          title={tx("Choose your champion")}
          champions={data.champions}
          onPick={(c) => {
            actions.setExploreChampion(c.id);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

/** The enemy team you plan against (explore): situational items and counters follow it. */
export function EnemyTeamPicker({ d }: { d: Derived }) {
  const data = useApp((s) => s.data)!;
  const explore = useApp((s) => s.explore);
  // Slot being changed (index into the list); null = picker closed.
  const [pick, setPick] = useState<number | null>(null);
  const me = d.baseChampion;
  const enemies = explore.enemies
    .map((id) => findChampion(data, id))
    .filter((c): c is Champion => !!c);

  const onPick = (c: Champion) => {
    if (pick === null) return;
    const ids = [...explore.enemies];
    ids[pick] = c.id;
    actions.setExploreEnemies(ids.filter(Boolean));
    setPick(null);
  };

  return (
    <div className="explore-block explore-enemies">
      <div className="eyebrow">
        {tx("Enemy team")} <span className="dim">({enemies.length}/5)</span>
      </div>
      <div className="enemy-slots">
        {Array.from({ length: 5 }, (_, i) => {
          const c = enemies[i];
          if (!c)
            return (
              <button
                key={i}
                type="button"
                className="enemy-slot empty-slot"
                onClick={() => setPick(enemies.length)}
                aria-label={tx("Add enemy")}
                title={tx("Add enemy")}
              >
                <Icon name="plus" size={16} />
              </button>
            );
          return (
            <div key={c.id} className="enemy-slot">
              <button
                type="button"
                className="enemy-slot-btn"
                onClick={() => setPick(i)}
                title={tf("Change {name}", { name: c.name })}
              >
                <GameIcon src={c.icon} name={c.name} size={44} />
              </button>
              <button
                type="button"
                className="enemy-remove"
                aria-label={tf("Remove {name}", { name: c.name })}
                onClick={() =>
                  actions.setExploreEnemies(
                    explore.enemies.filter((_, j) => j !== i),
                  )
                }
              >
                <Icon name="close" size={10} strokeWidth={3} />
              </button>
            </div>
          );
        })}
      </div>
      {enemies.length < 5 && (
        <ChampionSearch
          className="enemy-search"
          champions={data.champions}
          exclude={[...explore.enemies, ...(me ? [me.id] : [])]}
          onPick={(c) =>
            actions.setExploreEnemies([...explore.enemies, c.id].slice(0, 5))
          }
          placeholder="Add an enemy…"
          label={tx("Add an enemy champion")}
        />
      )}
      {pick !== null && (
        <ChampionPicker
          title={tx("Choose an enemy")}
          champions={data.champions}
          exclude={explore.enemies}
          onPick={onPick}
          onClose={() => setPick(null)}
        />
      )}
    </div>
  );
}

export function ChampSelectPanel() {
  const cs = useApp((s) => s.champSelect)!;
  const mine = cs.me?.id;
  return (
    <div className="cs-panel">
      <div className="cs-group">
        <div className="eyebrow">{tx("Your team")}</div>
        <div className="cs-row">
          {cs.team.map((c) => (
            <div
              key={c.id}
              className={`cs-champ ${c.id === mine ? "cs-me" : ""}`}
            >
              <GameIcon src={c.icon} name={c.name} size={44} round />
              <span>{c.id === mine ? tx("You") : c.name}</span>
            </div>
          ))}
        </div>
      </div>
      {cs.bench.length > 0 && (
        <div className="cs-group">
          <div className="eyebrow">{tx("Bench")}</div>
          <div className="cs-row">
            {cs.bench.map((c) => (
              <Tip
                key={c.id}
                content={<span className="tt-plain">{c.name}</span>}
              >
                <GameIcon
                  src={c.icon}
                  name={c.name}
                  size={34}
                  round
                  className="cs-bench"
                />
              </Tip>
            ))}
          </div>
        </div>
      )}
      <div className="cs-note">
        <Icon name="info" size={15} />
        {tx(
          "Enemy team appears once the game loads — counters update automatically.",
        )}
        <button
          type="button"
          className="btn btn-sm cs-to-helper"
          onClick={() => actions.setTab("live")}
        >
          <Icon name="user" size={13} /> {tx("Pick helper")}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ build style

export function StyleBar({ d }: { d: Derived }) {
  const base = d.baseChampion;
  const v = d.variant;
  if (!base || !v || d.variants.length < 2) return null;
  const rec = d.advice.find(
    (a) => a.variantId && d.variants.some((x) => x.id === a.variantId),
  );
  const recVariant = rec && d.variants.find((x) => x.id === rec.variantId);
  return (
    <div className="style-bar">
      <div className="style-label">
        <span className="eyebrow">{tx("Build style")}</span>
        <span className="style-sub">
          {base.name} · {tx(ARCHETYPE_LABEL[(d.champion ?? base).archetype])}
        </span>
      </div>
      <Segmented<string>
        label={tx("Build style")}
        value={v.id}
        onChange={(id) => void actions.setBuildStyle(base.id, id)}
        options={d.variants.map((x) => ({
          value: x.id,
          hint: x.blurb ?? ARCHETYPE_LABEL[x.archetype],
          label: (
            <>
              {x.label}
              {recVariant?.id === x.id && (
                <span className="rec-dot" aria-label={tx("recommended")} />
              )}
            </>
          ),
        }))}
      />
      {rec && recVariant ? (
        <Tip
          content={
            <div className="tt">
              <strong>{te(rec.title)}</strong>
              <span className="tt-note">{te(rec.text)}</span>
            </div>
          }
        >
          <button
            type="button"
            className={`style-rec ${recVariant.id === v.id ? "is-on" : ""}`}
            onClick={() => void actions.setBuildStyle(base.id, recVariant.id)}
          >
            <Icon name={recVariant.id === v.id ? "check" : "spark"} size={13} />
            {recVariant.id === v.id
              ? tx("Recommended vs this comp")
              : `${tx("Recommended vs this comp")}: ${recVariant.label}`}
          </button>
        </Tip>
      ) : (
        <span className="style-blurb">
          {v.blurb ??
            tf("Items and augments ranked for a {style} build.", {
              style: tx(ARCHETYPE_LABEL[v.archetype]).toLowerCase(),
            })}
        </span>
      )}
    </div>
  );
}

export function SkillStrip({ d }: { d: Derived }) {
  const sp = d.skillPlan;
  const spells = useChampionSpells(sp ? d.baseChampion?.id : undefined);
  if (!sp) return null;
  const byKey = new Map(spells.map((s) => [s.key, s]));
  const live = d.mode === "live" || d.mode === "demo";
  const rankOf = (k: string) =>
    live ? d.game?.skills?.[k as "Q" | "W" | "E" | "R"] : undefined;
  const key = (k: string, cls: string, i: number) => {
    const spell = byKey.get(k as "Q");
    return (
      <AbilityTip key={i} spell={spell} rank={rankOf(k)}>
        <span
          className={`skill-key ${cls} key-${k} ${spell ? "gt-focus" : ""}`}
          tabIndex={spell ? 0 : undefined}
          onClick={(e) => e.stopPropagation()}
        >
          {k}
        </span>
      </AbilityTip>
    );
  };
  return (
    // The whole strip opens the guide on click; the keys are focusable for their ability cards
    // and the "Guide" button is the keyboard route to the guide.
    <div
      className="skill-strip"
      onClick={() => actions.setTab("guide")}
      title={sp.note ? te(sp.note) : tx("Open the full skill guide")}
    >
      <span className="eyebrow">{tx("Skill order")}</span>
      <span className="skill-max">
        {sp.max.map((k: string, i: number) => (
          <span key={k} className="skill-max-item">
            {i > 0 && <Icon name="chevron" size={12} className="dim" />}
            {key(k, "", i)}
          </span>
        ))}
      </span>
      <span className="skill-start">
        <span className="dim small">{tx("Start||skill order")}</span>
        {sp.start
          .slice(0, 3)
          .map((k: string, i: number) => key(k, "skill-key-sm", i))}
      </span>
      <button
        type="button"
        className="skill-link"
        onClick={() => actions.setTab("guide")}
      >
        {tx("Guide")} <Icon name="chevron" size={13} />
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ view

/**
 * Cards in two columns without holes: each card goes to the currently shorter column (in order),
 * so neither column ends far above the other. Placement is written straight onto a 1px-row grid
 * (no re-render, cards never remount) and redone whenever a card or the container resizes.
 */
export function BalancedColumns({
  children,
  minCol = 320,
}: {
  children: ReactNode;
  minCol?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const layout = () => {
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      const cols = el.clientWidth >= minCol * 2 + gap ? 2 : 1;
      el.dataset.cols = String(cols);
      const tops = Array<number>(cols).fill(0);
      for (const it of Array.from(el.children) as HTMLElement[]) {
        const h = Math.ceil(it.getBoundingClientRect().height);
        if (!h) continue;
        const c = tops.indexOf(Math.min(...tops));
        const col = String(c + 1);
        const row = `${tops[c] + 1} / span ${h}`;
        // Only touch styles that change, so a layout pass doesn't trigger another one.
        if (it.style.gridColumn !== col) it.style.gridColumn = col;
        if (it.style.gridRow !== row) it.style.gridRow = row;
        tops[c] += h + gap;
      }
    };
    // Re-layout on the next frame (not inside the observer callback: no ResizeObserver loop).
    let frame = 0;
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          layout();
        });
    };
    const ro = new ResizeObserver(schedule);
    const watch = () => {
      ro.disconnect();
      ro.observe(el);
      for (const it of Array.from(el.children)) ro.observe(it);
      layout();
    };
    const mo = new MutationObserver(watch);
    mo.observe(el, { childList: true });
    watch();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
    };
  }, [minCol]);
  return (
    <div ref={ref} className="build-bottom build-flow">
      {Children.map(children, (child) => (
        <div className="flow-item">{child}</div>
      ))}
    </div>
  );
}

/** Pick helper + your best picks (the Champ select tab). */
export function ChampSelectHelperBox({ d }: { d: Derived }) {
  const cs = useApp((s) => s.champSelect);
  const rows = useApp((s) => s.tierLists[d.gameMode]?.rows);
  // Demo champ select: clicking an option hovers it (as you would in the client), until locked in.
  const demoHover = useApp(
    (s) => s.demoStage === "champselect" && !s.champSelect?.me,
  );
  if (!cs) return null;
  const pick = (id: string) => {
    if (!demoHover || !actions.demoHover(id)) actions.setExploreChampion(id);
  };
  return (
    <>
      <ChampSelectHelper
        mode={d.gameMode}
        me={cs.me}
        team={cs.team}
        bench={cs.bench}
        rows={rows}
        myPosition={cs.position}
        onPick={pick}
        meStats={d.championStats}
      />
      <YourBestPicks d={d} onPick={pick} />
    </>
  );
}

/** Champ select: the champions YOU play, ranked for this team (your record + tier + comp fit). */
function YourBestPicks({
  d,
  onPick,
}: {
  d: Derived;
  onPick: (id: string) => void;
}) {
  const cs = useApp((s) => s.champSelect);
  const rows = useApp((s) => s.tierLists[d.gameMode]?.rows);
  const history = useApp((s) => s.history);
  const data = useApp((s) => s.data);
  const picks = useMemo(() => {
    if (!cs || !data) return [];
    const team = cs.team.filter((c) => c.id !== cs.me?.id);
    const pickMode = d.gameMode === "sr" || d.gameMode === "arena";
    return yourBestPicks({
      data,
      history: historyForMode(history, d.gameMode),
      mode: d.gameMode,
      rows,
      position: d.position,
      team,
      me: cs.me,
      available: pickMode ? undefined : [...cs.bench, ...team],
    });
  }, [cs, data, history, rows, d.gameMode, d.position]);
  if (!picks.length) return null;
  return (
    <Card
      collapseId="build.bestPicks"
      title="Your best picks"
      icon="star"
      className="ybp-card"
      extra={
        <span className="dim small">
          {tx("From your games")}
          {d.gameMode === "sr" ? ` · ${tx("this role")}` : ""}
        </span>
      }
    >
      <ul className="ybp-list">
        {picks.map((p) => (
          <li key={p.champion.id}>
            <button
              type="button"
              className="ybp-item"
              onClick={() => onPick(p.champion.id)}
              title={tf("Show the {name} build", { name: p.champion.name })}
            >
              <GameIcon
                src={p.champion.icon}
                name={p.champion.name}
                size={36}
                round
              />
              <span className="ybp-text">
                <strong>{p.champion.name}</strong>
                <span>
                  {tf("You're {record}", {
                    record: `${p.wins}–${p.games - p.wins}`,
                  })}
                  {p.row
                    ? ` · ${tf("{wr}% WR this patch", { wr: (p.row.winRate * 100).toFixed(1) })}`
                    : ""}
                </span>
                {p.fit && <span className="ybp-fit">{p.fit}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * The build as one column of cards, inside the Live game page (which shows the teams itself).
 * The Champions tab is ChampionPage (header, mode tabs and sections).
 */
export function BuildView({
  d,
  embedded = false,
}: {
  d: Derived;
  embedded?: boolean;
}) {
  const startGold = useApp((s) => s.settings.startGold);
  const data = useApp((s) => s.data);
  const plan = d.plan;
  // While this champion's live stats load (and nothing better is available yet), show placeholders
  // instead of a baseline build that would visibly reshuffle a moment later.
  const statsLoading = useApp((s) =>
    d.baseChampion && s.settings.webStats
      ? s.web.champions[webKey(d.gameMode, d.baseChampion.id, d.position)] ===
        "loading"
      : false,
  );
  const showSkeleton =
    statsLoading &&
    (d.statsProvider === "none" || d.statsProvider === "personal");
  // In a game past the opening buy (you bought something, or the clock is past the start), the
  // starting items are history: the card goes. Champ select and the loading screen still show it.
  const g = d.game;
  const pastStart =
    embedded &&
    !!g &&
    !g.loading &&
    (g.source === "live" || d.mode === "demo") &&
    (g.gameTime > 90 || g.me.items.some((i) => i.id > 0));
  return (
    <div className={`view view-build ${embedded ? "view-build-embedded" : ""}`}>
      {d.baseChampion && (
        <div className="meta-row">
          <StyleBar d={d} />
          <SkillStrip d={d} />
        </div>
      )}
      {d.baseChampion && <DataSourceBar d={d} />}
      {!plan ? (
        <Card>
          <Empty title="Pick a champion to see a build" icon="build">
            Choose your champion above, or turn on the demo game.
          </Empty>
        </Card>
      ) : showSkeleton ? (
        <div className="build-skeleton" aria-busy="true">
          <SkeletonCard
            title="Shop now"
            icon="coin"
            rows={2}
            label={tf("Loading {name} stats…", {
              name: d.baseChampion?.name ?? "",
            })}
          />
          <SkeletonCard
            title="Build order"
            icon="build"
            rows={0}
            icons={6}
            label={tx("Fetching live data")}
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
          {/* In the live game page the build order leads (it's what you check most); the shop follows. */}
          {embedded && <BuildOrder plan={plan} compact />}
          <ShopCard d={d} />
          {!embedded && <BuildOrder plan={plan} />}
          {plan.prismatic.length > 0 && <Prismatic plan={plan} />}
          {/* Runes and spells get the full width: pages, the selected page and spells side by side. */}
          {data && (
            <div className="rs-wide">
              <RunesSpells
                stats={d.championStats}
                data={data}
                choice={d.choice}
                onChoose={chooser(d)}
                noRunes={d.gameMode === "mayhem"}
              />
            </div>
          )}
          <BalancedColumns>
            <Situational plan={plan} />
            <MatchupsCard d={d} />
            <DuoCard d={d} />
            <Boots plan={plan} d={d} />
            {!pastStart && (
              <Starter
                plan={plan}
                startGold={d.gameMode === "sr" ? 500 : startGold}
                d={d}
              />
            )}
            <Swaps plan={plan} />
          </BalancedColumns>
        </>
      )}
    </div>
  );
}
