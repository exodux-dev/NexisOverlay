// The build as one compact strip: starting items · core items · boots · after the core, each item with
// its name, and win rates where the source has them. Used by the Champions page and the live game's
// Build tab; in ARAM: Mayhem (no runes) the summoner spells sit beside it.

import { Fragment, type ReactNode } from "react";
import { t as tx } from "../i18n";
import { te } from "../i18nText";
import { useApp, type Derived } from "../app/store";
import type { BuildPlan, ItemRec, WinInfo } from "../engine/build";
import { winRateOf } from "../engine/options";
import type { WinStat } from "../engine/types";
import { AugmentTag, BuildNotes } from "../ui/AugmentNotes";
import { ArenaPlacement } from "../ui/arenaText";
import { Card } from "../ui/controls";
import { gold, playstyleLabel } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { ImportToLeagueButton } from "../ui/ImportToLeague";
import { ItemTooltip } from "../ui/ItemIcon";
import { RunesSpells, gamesText, wrTone } from "../ui/RunesSpells";
import { ShareBuildButtons } from "../ui/ShareBuild";
import { Tip } from "../ui/Tip";
import { chooser } from "./Build";
import "./buildStrip.css";

const KIND_LABEL: Record<ItemRec["kind"], string> = { core: "Core", situational: "Situational", flex: "Flex", boots: "Boots", owned: "Owned" };

/** One item: icon and name. A short tag on the icon only for your next buy or an augment item;
 *  owned items are dimmed with a check, situational ones get a dashed frame (both explained on hover). */
function Slot({ rec, n, isNext }: { rec: ItemRec; n: number; isNext: boolean }) {
  const augment = rec.augment && !isNext && !rec.owned;
  const badge = isNext ? "Next" : augment ? "Augment" : undefined;
  const situational = rec.kind === "situational" && !rec.owned && !isNext;
  return (
    <li
      className={`slot ${rec.owned ? "slot-owned" : ""} ${isNext ? "slot-next" : ""} ${situational ? "slot-situational" : ""}`}
      title={rec.owned ? tx("You built this") : situational ? tx(KIND_LABEL.situational) : undefined}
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
          {rec.augment && <AugmentTag augment={rec.augment} label={false} />}
          {badge && (
            <span
              className={`kind-badge kind-${rec.owned ? "owned" : augment ? "augment" : rec.kind}`}
              title={rec.owned ? tx("You built this") : rec.augment ? `${tx("Augment")}: ${rec.augment}` : undefined}
            >
              {tx(badge)}
            </span>
          )}
        </div>
      </Tip>
      <span className="slot-name">{rec.item.name}</span>
    </li>
  );
}

/** Win rate and games on one short line (the option cards have the full numbers). */
function ColRates({ stat, wr, top4 }: { stat?: WinStat; wr?: WinInfo; top4: boolean }) {
  const rate = stat ? winRateOf(stat) : wr?.rate;
  const games = stat ? stat.games : wr?.games;
  if (rate === undefined) return null;
  return (
    <span className="bo-rates cp-ov-rates">
      <span className={`bo-wr ${wrTone(rate)}`}>
        <b>{(rate * 100).toFixed(1)}%</b> {top4 ? "Top 4" : "WR"}
      </span>
      {games !== undefined && <span className="bo-pr">· {gamesText(games)}</span>}
    </span>
  );
}

/** `hideStart`: past the opening buy in a game the starting items are history. */
export function BuildStrip({ d, plan, hideStart = false, source }: { d: Derived; plan: BuildPlan; hideStart?: boolean; /** Shown in place of the source line (the live tab's data source picker). */ source?: ReactNode }) {
  const arena = d.gameMode === "arena";
  const nextId = plan.next?.rec.item.id;
  const numbered = plan.order.map((rec, i) => ({ rec, n: i + 1 }));
  const items = numbered.filter((x) => x.rec.kind !== "boots");
  const core = items.slice(0, 3);
  const later = items.slice(3);
  const boots = numbered.find((x) => x.rec.kind === "boots");
  const coreStat = plan.coreOptions[plan.coreIndex]?.stat;
  const starterStat = plan.starterIndex >= 0 ? plan.starterOptions[plan.starterIndex]?.stat : undefined;
  const bootsStat = boots ? plan.bootsOptions.find((o) => o.item.id === boots.rec.item.id)?.stat : undefined;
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
      {source ?? <div className="order-source">{te(plan.sourceLabel)}</div>}
      {arena && <ArenaPlacement stats={d.championStats} className="order-arena small" showTop4={false} />}
      <div className="cp-ov">
        {!hideStart && plan.starter.length > 0 && (
          <section className="cp-ov-col cp-ov-start" aria-label={tx("Starting items")}>
            <div className="cp-ov-head">
              <h4>{tx(arena && plan.starterSource === "stats" ? "First shop" : "Starting items")}</h4>
              {starterStat ? <ColRates stat={starterStat} top4={arena} /> : <span className="bo-pr tnum">{gold(starterTotal)}g</span>}
            </div>
            <div className="cp-ov-starter">
              {plan.starter.map((it, i) => (
                <Tip key={`${it.id}-${i}`} content={<ItemTooltip item={it} />}>
                  <span className="cp-ov-sicon" tabIndex={0}>
                    <GameIcon src={it.icon} name={it.name} size={36} />
                  </span>
                </Tip>
              ))}
            </div>
            <span className="cp-ov-names">{plan.starter.map((it) => it.name).join(" + ")}</span>
          </section>
        )}
        <section className="cp-ov-col cp-ov-core" aria-label={tx("Core items")}>
          <div className="cp-ov-head">
            <h4>{tx("Core items")}</h4>
            <ColRates stat={coreStat} top4={arena} />
          </div>
          {slots(core, true)}
        </section>
        {boots && (
          <section className="cp-ov-col cp-ov-boots" aria-label={tx("Boots")}>
            <div className="cp-ov-head">
              <h4>{tx("Boots")}</h4>
              <ColRates stat={bootsStat} wr={boots.rec.winRate} top4={arena} />
            </div>
            {slots([boots], false)}
          </section>
        )}
        {later.length > 0 && (
          <section className="cp-ov-col cp-ov-later" aria-label={tx("After the core")}>
            <div className="cp-ov-head">
              <h4>{tx("After the core")}</h4>
            </div>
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

/**
 * The strip plus, in ARAM: Mayhem (no runes), the summoner spells beside it so the two fill the row.
 * With runes the strip has the row to itself and runes + spells come separately.
 */
export function BuildTop({ d, plan, hideStart = false, source }: { d: Derived; plan: BuildPlan; hideStart?: boolean; source?: ReactNode }) {
  const data = useApp((s) => s.data);
  const split = d.gameMode === "mayhem" && !!data;
  return (
    <div className={`cp-top ${split ? "cp-top-split" : ""}`}>
      <BuildStrip d={d} plan={plan} hideStart={hideStart} source={source} />
      {split && (
        <div className="rs-wide cp-top-spells">
          <RunesSpells stats={d.championStats} data={data} choice={d.choice} onChoose={chooser(d)} noRunes />
        </div>
      )}
    </div>
  );
}
