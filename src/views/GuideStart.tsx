// Guide start page (no champion yet): a big search, your champions / favorites / this patch's
// strongest picks, and every champion in a filterable grid with the mode's tier and win rate.

import { useEffect, useMemo, useState } from "react";
import { tf, t as tx } from "../i18n";
import { MODE_LABEL, actions, useApp, type Derived } from "../app/store";
import { CLASS_TAGS, guideGrid, yourChampions, type ClassTag, type GridSort } from "../engine/guideFacts";
import { recentChampions, topPicks } from "../engine/home";
import { POSITION_LABEL, TIER_POSITIONS, findTierRow, type ChampionTierRow, type TierPosition } from "../engine/sources/tierlists";
import { findChampion } from "../engine/staticData";
import type { Champion } from "../engine/types";
import { ChampionPicker } from "../ui/ChampionPicker";
import { ChampionSearch } from "../ui/ChampionSearch";
import { Segmented } from "../ui/controls";
import { Dropdown } from "../ui/Dropdown";
import { GameIcon } from "../ui/GameIcon";
import { Icon, type IconName } from "../ui/icons";
import { rateLabel } from "../ui/arenaText";
import { CLASS_LABEL } from "./GuidePanels";
import { TIER_SOURCE, TierBadge, fmtPct, wrTone } from "./TierList";

/** Champion picker dialog for the guide. */
function GuidePicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const champions = useApp((s) => s.data?.champions ?? []);
  if (!open) return null;
  return (
    <ChampionPicker
      title={tx("Show the guide for…")}
      champions={champions}
      onPick={(c) => {
        actions.setExploreChampion(c.id);
        onClose();
      }}
      onClose={onClose}
    />
  );
}

/** Search box + "All champions" (also above a champion's guide in explore mode). */
export function GuideSearchBox({ current, onQuery }: { current?: Champion; onQuery?: (q: string) => void }) {
  const champions = useApp((s) => s.data?.champions ?? []);
  const [picking, setPicking] = useState(false);
  return (
    <div className="explore-pick">
      <ChampionSearch champions={champions} current={current} onPick={(c) => actions.setExploreChampion(c.id)} label={tx("Search champions for a guide")} slashFocus onQuery={onQuery} />
      <button type="button" className="btn explore-all" onClick={() => setPicking(true)} title={tx("Browse every champion")}>
        <Icon name="grid" size={15} />
        {tx("All champions")}
      </button>
      <GuidePicker open={picking} onClose={() => setPicking(false)} />
    </div>
  );
}

interface QuickChamp {
  champion: Champion;
  sub?: string;
  row?: ChampionTierRow;
}

/** One labelled row of champion chips; a click opens that champion's guide. */
function QuickRow({ title, icon, items, note }: { title: string; icon: IconName; items: QuickChamp[]; note?: string }) {
  if (!items.length) return null;
  return (
    <section className="gd-start-row" aria-label={title}>
      <h3 className="gd-start-title">
        <Icon name={icon} size={13} />
        {title}
        {note && <span className="gd-start-note">{note}</span>}
      </h3>
      <div className="gd-start-chips">
        {items.map(({ champion: c, sub, row }) => (
          <button key={c.id} type="button" className="gd-start-chip" onClick={() => actions.setExploreChampion(c.id)} title={tf("{name} guide", { name: c.name })}>
            <GameIcon src={c.icon} name={c.name} size={34} />
            <span className="gd-chip-text">
              <span className="gd-chip-name">{c.name}</span>
              {(sub || row) && (
                <span className="gd-chip-sub">
                  {row && <TierBadge tier={row.tier} size="sm" />}
                  {row && <span className={`tnum ${wrTone(row.winRate)}`}>{fmtPct(row.winRate)}</span>}
                  {sub && <span>{sub}</span>}
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

type RoleFilter = "all" | TierPosition;

/** Empty state of the guide: search, quick rows and the full champion grid. */
export function GuideStart({ d }: { d: Derived }) {
  const data = useApp((s) => s.data);
  const history = useApp((s) => s.history);
  const picks = useApp((s) => s.recentPicks);
  const favorites = useApp((s) => s.settings.favorites);
  const mode = d.gameMode;
  const list = useApp((s) => s.tierLists[mode]);
  const rows = list?.rows;
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<ClassTag | "all">("all");
  const [role, setRole] = useState<RoleFilter>("all");
  const [sortPick, setSort] = useState<GridSort>("tier");
  const hasRows = !!rows?.length;
  const sort: GridSort = hasRows ? sortPick : "name";
  const roles = mode === "sr" && !!rows?.some((r) => r.position);
  const rate = rateLabel(mode, "WR");

  const quick = useMemo(() => {
    if (!data) return { mine: [] as QuickChamp[], favs: [] as QuickChamp[], top: [] as QuickChamp[] };
    const known = (id: string) => !!findChampion(data, id);
    const champ = (id: string) => findChampion(data, id);
    const games = yourChampions(history, known, 8);
    const mine: QuickChamp[] = games.length
      ? games.map((g) => ({ champion: champ(g.id)!, sub: tf("{n} games · {wr} won", { n: g.games, wr: fmtPct(g.wins / g.games, 0) }) }))
      : recentChampions([], picks, { limit: 8, known }).map((r) => ({ champion: champ(r.id)!, sub: tx("Recently picked") }));
    const seen = new Set(mine.map((x) => x.champion.id));
    const favs = (favorites ?? [])
      .map(champ)
      .filter((c): c is Champion => !!c && !seen.has(c.id))
      .slice(0, 8)
      .map((c) => ({ champion: c, row: findTierRow(rows, c.id) }));
    const top = topPicks(rows, 8, mode === "sr" ? "mid" : undefined)
      .map((r) => ({ c: champ(r.championKey), r }))
      .filter((x): x is { c: Champion; r: ChampionTierRow } => !!x.c)
      .map(({ c, r }) => ({ champion: c, row: r }));
    return { mine, favs, top };
  }, [data, history, picks, favorites, rows, mode]);

  const grid = useMemo(
    () => guideGrid(data?.champions ?? [], rows, { query, tag: tag === "all" ? undefined : tag, position: roles && role !== "all" ? role : undefined, sort }),
    [data, rows, query, tag, role, roles, sort],
  );
  // Reset a role filter that doesn't apply to the new mode.
  useEffect(() => {
    if (!roles) setRole("all");
  }, [roles]);

  const src = TIER_SOURCE[mode];
  const total = data?.champions.length ?? 0;
  return (
    <>
      <section className="gd-start-hero" aria-label={tx("Champion guides")}>
        <div className="gd-start-head">
          <span className="eyebrow">
            {tx("Champion guides")} · {tx(MODE_LABEL[mode])}
          </span>
          <h2 className="gd-start-h">{tx("Which champion are you playing?")}</h2>
          <p className="gd-start-sub dim">{tx("Abilities, skill order, combos, core build and matchup tips for every champion.")}</p>
        </div>
        <GuideSearchBox onQuery={setQuery} />
      </section>

      {(quick.mine.length > 0 || quick.favs.length > 0 || quick.top.length > 0) && (
        <div className="gd-start">
          <QuickRow title={tx("Your champions")} icon="history" items={quick.mine} note={history.length ? tx("from your games") : undefined} />
          <QuickRow title={tx("Favorites")} icon="star" items={quick.favs} />
          <QuickRow title={tx("Strong this patch")} icon="tiers" items={quick.top} note={`${src.name} · ${tx(src.note)}`} />
        </div>
      )}

      <section className="card gd-all" aria-label={tx("All champions")}>
        <header className="gd-all-head">
          <h3 className="card-title">
            <Icon name="grid" size={15} />
            {tx("All champions")}
            <span className="gd-all-count tnum">{query || tag !== "all" || role !== "all" ? `${grid.length} / ${total}` : total}</span>
          </h3>
          {hasRows && (
            <Segmented<GridSort>
              size="sm"
              label={tx("Sort champions")}
              value={sort}
              onChange={setSort}
              options={[
                { value: "tier", label: tx("Tier") },
                { value: "winrate", label: tx(rate) },
                { value: "name", label: tx("Name") },
              ]}
            />
          )}
        </header>
        <div className="gd-filters">
          <Dropdown<ClassTag | "all">
            label={tx("Class")}
            className="tl-class-filter gd-class-filter"
            value={tag}
            options={[{ value: "all", label: tx("All classes") }, ...CLASS_TAGS.map((c) => ({ value: c, label: tx(CLASS_LABEL[c]) }))]}
            onChange={setTag}
            trigger={
              <span className="tl-class-trigger">
                <span className="tl-class-k">{tx("Class")}:</span> {tag === "all" ? tx("All||class") : tx(CLASS_LABEL[tag])}
              </span>
            }
          />
          {roles && (
            <div className="gd-chips" role="group" aria-label={tx("Role")}>
              {(["all", ...TIER_POSITIONS] as const).map((p) => (
                <button key={p} type="button" className={`gd-chip ${role === p ? "on" : ""}`} aria-pressed={role === p} onClick={() => setRole(p)}>
                  {p === "all" ? tx("All roles") : tx(POSITION_LABEL[p])}
                </button>
              ))}
            </div>
          )}
        </div>
        {grid.length ? (
          <div className="gd-grid-champs" role="list" aria-label={tx("Champions")}>
            {grid.map(({ champion: c, row }) => (
              <button
                key={c.id}
                type="button"
                role="listitem"
                className="gd-tile"
                onClick={() => actions.setExploreChampion(c.id)}
                aria-label={tf("{name} guide", { name: c.name })}
                title={row ? `${c.name} · ${tx("Tier")} ${row.tier} · ${fmtPct(row.winRate)} ${tx(rate)}` : c.name}
              >
                <span className="gd-tile-art">
                  <GameIcon src={c.icon} name={c.name} size={56} />
                  {row && <TierBadge tier={row.tier} size="sm" />}
                </span>
                <span className="gd-tile-name">{c.name}</span>
                <span className={`gd-tile-wr tnum ${row ? wrTone(row.winRate) : "dim"}`}>{row ? fmtPct(row.winRate) : "—"}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="gd-grid-empty dim">{query ? tf("No champion matches “{q}”.", { q: query }) : tx("No champion matches these filters.")}</p>
        )}
        <p className="gd-src-note">
          {hasRows
            ? tf("Tier and {rate} for {mode}: {source} · {note}. Champions without a tier aren't in that list.", { rate: tx(rate), mode: tx(MODE_LABEL[mode]), source: src.name, note: tx(src.note) })
            : list?.status === "loading"
              ? tx("Loading the tier list…")
              : tx("Tier data isn't available right now (turn on web stats in Settings to see tiers and win rates).")}
        </p>
      </section>
    </>
  );
}
