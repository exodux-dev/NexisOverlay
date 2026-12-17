// Shared pieces of the Profile tab (History.tsx, ProfileMatch.tsx, ProfileForm.tsx): formatting
// helpers, augment chips, item slots, award badges, the champion pool and best augments / items.

import { useMemo, useState } from "react";
import { getLanguage, tf, t as tx } from "../i18n";
import { MODE_LABEL, type GameModeKind } from "../app/store";
import { findAugment } from "../engine/augments";
import { augmentStats, itemStats } from "../engine/history";
import { matchMode } from "../engine/mode";
import { championPool, MODE_ORDER, type Award } from "../engine/profile";
import type { Item, MatchRecord, StaticData } from "../engine/types";
import { AugmentIcon } from "../ui/AugmentIcon";
import { Card, Segmented } from "../ui/controls";
import { kda, winRate } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon, type IconName } from "../ui/icons";
import { ItemIcon } from "../ui/ItemIcon";
import { Tip } from "../ui/Tip";
import "./history.css";
import "./profile.css";

// ------------------------------------------------------------------ helpers

export const MODE_SHORT: Record<GameModeKind, string> = { mayhem: "Mayhem", aram: "ARAM", sr: "Rift", arena: "Arena" };

export function champName(data: StaticData, id: string): string {
  return data.championsById.get(id)?.name ?? id;
}

export function wrTone(rate: number): "good" | "bad" | "even" {
  return rate >= 0.505 ? "good" : rate < 0.495 ? "bad" : "even";
}

/** "ARAM: Mayhem" for a record (translated), or Riot's raw mode name, or "Unknown mode". */
export function modeLabel(m: Pick<MatchRecord, "gameMode" | "augments">): string {
  const k = matchMode(m);
  return k ? tx(MODE_LABEL[k]) : m.gameMode && m.gameMode !== "UNKNOWN" ? m.gameMode.charAt(0) + m.gameMode.slice(1).toLowerCase() : tx("Unknown mode");
}

/** "Victory" / "Defeat". */
export const resultWord = (win: boolean) => (win ? tx("Victory") : tx("Defeat"));

/** KDA ratio text ("3.25", or "Perfect" translated). */
export function kdaText(k: number, d: number, a: number): string {
  const r = kda(k, d, a);
  return r === "Perfect" ? tx("Perfect") : r;
}

/** Locale for dates and times, following the app's language (not the PC's). */
export function uiLocale(): string {
  const l = getLanguage();
  return l === "es" ? "es" : l === "pt" ? "pt-BR" : "en-US";
}

/** A KDA ratio number as text (one decimal). */
export const ratioText = (r: number) => r.toFixed(1);

/** "5W 3L" (V/D in Spanish and Portuguese). */
export const wl = (w: number, l: number) => tf("{w}W {l}L", { w, l });

/** "1 game" / "5 games", translated. */
export const gamesWord = (n: number) => (n === 1 ? tx("1 game") : tf("{n} games", { n }));

/** Completed, non-boots items worth ranking ("your best items"). */
export function rankableItem(it: Item | undefined): it is Item {
  return !!it && it.completed && !it.tags.includes("Boots") && !it.tags.includes("Consumable") && !it.tags.includes("Trinket");
}

// ------------------------------------------------------------------ small pieces

export function WrBar({ rate, wide = false }: { rate: number; wide?: boolean }) {
  return (
    <span className={`hi-wrbar ${wide ? "hi-wrbar-wide" : ""}`} aria-hidden="true">
      <span className={`hi-wrbar-fill hi-${wrTone(rate)}`} style={{ width: `${Math.round(rate * 100)}%` }} />
      <span className="hi-wrbar-mid" />
    </span>
  );
}

/** Augment chip: icon + name, with the augment's description on hover. */
export function AugChip({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const aug = findAugment(name);
  const chip = (
    <span className={`hi-aug hi-aug-${size} hi-rar-${aug?.rarity ?? "silver"}`} tabIndex={aug?.desc ? 0 : undefined}>
      <AugmentIcon name={name} rarity={aug?.rarity} size={size === "sm" ? 16 : 20} />
      <span className="hi-aug-name">{name}</span>
    </span>
  );
  if (!aug?.desc) return chip;
  return (
    <Tip
      content={
        <div className="tt hi-aug-tip">
          <strong>{aug.name}</strong>
          <span className={`hi-aug-tip-rar hi-rar-text-${aug.rarity}`}>{tx(aug.rarity)}</span>
          <p>{aug.desc}</p>
        </div>
      }
    >
      {chip}
    </Tip>
  );
}

/** Augment icons only (match cards): a plain picture each, named on hover. */
export function AugIcons({ names, size = 22, max = 6 }: { names: string[]; size?: number; max?: number }) {
  if (!names.length) return null;
  return (
    <span className="pf-aug-icons">
      {names.slice(0, max).map((name) => (
        <span key={name} className="pf-aug-icon" title={name}>
          <AugmentIcon name={name} rarity={findAugment(name)?.rarity} size={size} />
        </span>
      ))}
      {names.length > max && <span className="hi-more">+{names.length - max}</span>}
    </span>
  );
}

/** Six item slots as plain pictures (no hover cards: they sit inside a clickable card). */
export function ItemSlots({ data, ids, size }: { data: StaticData; ids: number[]; size: number }) {
  const known = ids.filter((id) => data.items.has(id));
  return (
    <span className="hi-slots">
      {Array.from({ length: 6 }, (_, i) => {
        const it = known[i] !== undefined ? data.items.get(known[i]) : undefined;
        if (!it) return <span key={i} className="hi-slot-empty" style={{ width: size, height: size }} />;
        return (
          <span key={i} title={it.name} className="pf-slot">
            <GameIcon src={it.icon} name={it.name} size={size} />
          </span>
        );
      })}
    </span>
  );
}

// ------------------------------------------------------------------ awards

const AWARD_ICON: Record<Award["id"], IconName> = {
  perfect: "shield",
  carry: "star",
  teamPlayer: "user",
  comeback: "refresh",
  farmer: "coin",
  triple: "spark",
  quadra: "spark",
  penta: "spark",
  best: "heart",
};

const AWARD_LABEL: Record<Award["id"], string> = {
  perfect: "Perfect game",
  carry: "Carry",
  teamPlayer: "Team player",
  comeback: "Comeback",
  farmer: "Farmer",
  triple: "Triple kill",
  quadra: "Quadra kill",
  penta: "Penta kill",
  best: "Personal best",
};

export function awardLabel(a: Award): string {
  return tx(AWARD_LABEL[a.id]);
}

/** Why the award was given, e.g. "38% of your team's kills". */
export function awardDetail(a: Award, champion: string): string {
  const pct = (v = 0) => `${Math.round(v * 100)}%`;
  switch (a.id) {
    case "perfect":
      return tx("No deaths, at least 3 takedowns");
    case "carry":
      return tf("{pct} of your team's kills", { pct: pct(a.value) });
    case "teamPlayer":
      return tf("{pct} kill participation", { pct: pct(a.value) });
    case "comeback":
      return tf("Won after trailing by {gold} gold", { gold: Math.round(a.value ?? 0).toLocaleString("en-US") });
    case "farmer":
      return tf("{n} CS per minute", { n: (a.value ?? 0).toFixed(1) });
    case "triple":
      return tx("Three kills in a row");
    case "quadra":
      return tx("Four kills in a row");
    case "penta":
      return tx("Five kills in a row");
    case "best":
      return tf("Your most kills on {champion} in this mode ({n})", { champion, n: a.value ?? 0 });
  }
}

/** Award badges (small pills, the reason on hover). */
export function AwardBadges({ awards, champion, size = "sm" }: { awards: Award[]; champion: string; size?: "sm" | "md" }) {
  if (!awards.length) return null;
  return (
    <span className={`pf-awards pf-awards-${size}`}>
      {awards.map((a) => (
        <span key={a.id} className={`pf-award pf-award-${a.id}`} title={awardDetail(a, champion)}>
          <Icon name={AWARD_ICON[a.id]} size={size === "sm" ? 11 : 13} />
          {awardLabel(a)}
        </span>
      ))}
    </span>
  );
}

// ------------------------------------------------------------------ champion pool

type PoolMode = "all" | GameModeKind;

/** Champions shown per mode before "Show all". */
const POOL_PREVIEW = 8;

export function ChampionPool({ games, data, onPick }: { games: MatchRecord[]; data: StaticData; onPick: (champion: string, mode?: GameModeKind) => void }) {
  const groups = useMemo(() => championPool(games), [games]);
  const modes = groups.map((g) => g.mode).filter((m): m is GameModeKind => !!m);
  const [mode, setMode] = useState<PoolMode>("all");
  const [openModes, setOpenModes] = useState<Set<string>>(() => new Set());
  const shown = mode === "all" ? groups : groups.filter((g) => g.mode === mode);
  return (
    <div className="pf-pool">
      {modes.length > 1 && (
        <div className="pf-filterbar">
          <Segmented<PoolMode>
            size="sm"
            label="Game mode"
            value={mode}
            onChange={setMode}
            options={[{ value: "all", label: "All modes" }, ...MODE_ORDER.filter((k) => modes.includes(k)).map((k) => ({ value: k, label: MODE_SHORT[k], hint: tx(MODE_LABEL[k]) }))]}
          />
        </div>
      )}
      {shown.map((g) => (
        <Card
          key={g.mode ?? "unknown"}
          title={g.mode ? tx(MODE_LABEL[g.mode]) : tx("Unknown mode")}
          icon="user"
          className="pf-pool-card"
          extra={
            <span className="hi-sub">
              {gamesWord(g.games)} · {g.champions.length === 1 ? tx("1 champion") : tf("{n} champions", { n: g.champions.length })}
            </span>
          }
        >
          <ul className="pf-tiles">
            {(openModes.has(g.mode ?? "") ? g.champions : g.champions.slice(0, POOL_PREVIEW)).map((c) => {
              const ch = data.championsById.get(c.champion);
              const rate = c.wins / c.games;
              return (
                <li key={c.champion}>
                  <button
                    type="button"
                    className="pf-tile"
                    onClick={() => onPick(c.champion, g.mode)}
                    title={tf("Show {champion}'s games in Overview", { champion: ch?.name ?? c.champion })}
                  >
                    <GameIcon src={ch?.icon} name={ch?.name ?? c.champion} size={30} />
                    <span className="pf-tile-text">
                      <span className="pf-tile-top">
                        <span className="hi-champ-name">{ch?.name ?? c.champion}</span>
                        <span className="hi-sub tnum">
                          {gamesWord(c.games)} · {wl(c.wins, c.games - c.wins)}
                        </span>
                      </span>
                      <span className="pf-tile-stats tnum">
                        <span className={`hi-${wrTone(rate)}`}>{winRate(rate)}</span>
                        <span>{tf("{kda} KDA", { kda: kdaText(c.kills, c.deaths, c.assists) })}</span>
                        {c.csPerMin !== undefined && <span>{tf("{n} CS/min", { n: c.csPerMin.toFixed(1) })}</span>}
                      </span>
                    </span>
                    <WrBar rate={rate} />
                  </button>
                </li>
              );
            })}
          </ul>
          {g.champions.length > POOL_PREVIEW && (
            <button
              type="button"
              className="btn btn-sm btn-ghost pf-pool-more"
              onClick={() =>
                setOpenModes((o) => {
                  const n = new Set(o);
                  const k = g.mode ?? "";
                  if (n.has(k)) n.delete(k);
                  else n.add(k);
                  return n;
                })
              }
            >
              {openModes.has(g.mode ?? "") ? tx("Show less") : tf("Show all {n}", { n: g.champions.length })}
            </button>
          )}
        </Card>
      ))}
      <div className="pf-best-row">
        <BestAugments games={mode === "all" ? games : games.filter((m) => matchMode(m) === mode)} />
        <BestItems games={mode === "all" ? games : games.filter((m) => matchMode(m) === mode)} data={data} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ best augments / items

export function BestAugments({ games }: { games: MatchRecord[] }) {
  const rows = useMemo(
    () =>
      Object.entries(augmentStats(games))
        .filter(([, s]) => s.games >= 2)
        .map(([name, s]) => ({ name, ...s, rate: s.wins / s.games }))
        .sort((a, b) => b.rate - a.rate || b.games - a.games)
        .slice(0, 6),
    [games],
  );
  return (
    <Card title="Your best augments" icon="augments" className="hi-best">
      {rows.length === 0 ? (
        <p className="hi-sub no-margin">{tx("Augments show up here once you've taken one in at least 2 games.")}</p>
      ) : (
        <ul className="hi-best-list">
          {rows.map((s) => (
            <li key={s.name}>
              <AugChip name={s.name} />
              <span className="hi-sub tnum">{tf("{n}g", { n: s.games })}</span>
              <WrBar rate={s.rate} />
              <span className={`tnum hi-wr-num hi-${wrTone(s.rate)}`}>{winRate(s.rate)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function BestItems({ games, data }: { games: MatchRecord[]; data: StaticData }) {
  const rows = useMemo(
    () =>
      Object.entries(itemStats(games))
        .map(([id, s]) => ({ it: data.items.get(Number(id)), ...s, rate: s.wins / s.games }))
        .filter((x): x is { it: Item; games: number; wins: number; rate: number } => rankableItem(x.it) && x.games >= 2)
        .sort((a, b) => b.rate - a.rate || b.games - a.games)
        .slice(0, 6),
    [games, data],
  );
  return (
    <Card title="Your best items" icon="build" className="hi-best">
      {rows.length === 0 ? (
        <p className="hi-sub no-margin">{tx("Finish an item in at least 2 games to see how it performs for you.")}</p>
      ) : (
        <ul className="hi-best-list hi-best-items">
          {rows.map((s) => (
            <li key={s.it.id}>
              <span className="hi-item-cell">
                <ItemIcon item={s.it} size={26} />
                <span className="hi-item-name">{s.it.name}</span>
              </span>
              <span className="hi-sub tnum">{tf("{n}g", { n: s.games })}</span>
              <WrBar rate={s.rate} />
              <span className={`tnum hi-wr-num hi-${wrTone(s.rate)}`}>{winRate(s.rate)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
