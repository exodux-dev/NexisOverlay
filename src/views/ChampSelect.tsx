// Champ select tab (only while champ select is on): the pick helper first, no scrolling — then a
// summary of the build you'd take in (shop + build order) and your teammates' profiles.

import { tf, t as tx } from "../i18n";
import { actions, useApp, webKey, type Derived } from "../app/store";
import { Card, Empty, SkeletonCard } from "../ui/controls";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { BuildOrder, BuildView, ChampSelectHelperBox, SkillStrip } from "./Build";
import { ChampSelectScout } from "./ChampSelectScout";
import { ShopCard } from "./ShopCard";
import "./champselect-tab.css";

export function ChampSelectView({ d }: { d: Derived }) {
  const cs = useApp((s) => s.champSelect);
  const statsLoading = useApp((s) => (d.baseChampion && s.settings.webStats ? s.web.champions[webKey(d.gameMode, d.baseChampion.id, d.position)] === "loading" : false));
  // The tab is only offered during champ select; a stale switch to it shows the Build tab.
  if (!cs) return <BuildView d={d} />;
  const champ = d.baseChampion;
  // Clicked another option in the pick helper: its build is shown until you go back.
  const previewing = !!champ && !!cs.me && champ.id !== cs.me.id;
  const plan = d.plan;
  const showSkeleton = statsLoading && (d.statsProvider === "none" || d.statsProvider === "personal");
  return (
    <div className="view view-cs">
      <ChampSelectHelperBox d={d} />

      <section className="cs-build" aria-label={tx("Your build")}>
        <header className="cs-build-head">
          {champ && <GameIcon src={champ.icon} name={champ.name} size={28} round />}
          <div className="cs-build-title">
            <span className="eyebrow">{tx(previewing ? "Previewing" : "Your build")}</span>
            <strong>{champ?.name ?? tx("Pick a champion")}</strong>
          </div>
          {previewing && cs.me && (
            <button type="button" className="btn btn-sm" onClick={() => actions.setExploreChampion(cs.me!.id)}>
              <Icon name="swap" size={13} /> {tf("Back to {name}", { name: cs.me.name })}
            </button>
          )}
          <span className="cs-build-spacer" />
          {plan && (
            <button type="button" className="btn btn-sm cs-build-full" onClick={() => actions.setTab("build")}>
              {tx("Full build")} <Icon name="chevron" size={13} />
            </button>
          )}
        </header>
        {champ && d.skillPlan && <SkillStrip d={d} />}
        {!plan ? (
          <Card>
            <Empty title="Pick a champion to see a build" icon="build">
              {tx(cs.me ? "Loading…" : "Hover or lock a champion to compare.")}
            </Empty>
          </Card>
        ) : showSkeleton ? (
          <div className="build-skeleton" aria-busy="true">
            <SkeletonCard title="Shop now" icon="coin" rows={2} label={tf("Loading {name} stats…", { name: champ?.name ?? "" })} />
            <SkeletonCard title="Build order" icon="build" rows={0} icons={6} label={tx("Fetching live data")} />
          </div>
        ) : (
          <>
            <ShopCard d={d} />
            <BuildOrder plan={plan} />
          </>
        )}
      </section>

      <ChampSelectScout />
    </div>
  );
}
