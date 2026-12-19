// Post-game summary: shown right after a game ends (and from a match in History).
//
//   <PostGameSummary record={rec} onClose={…} onOpenHistory={…} />

import { tf, t as tx } from "../i18n";
import { te } from "../i18nText";
import { wrappedPng } from "../ui/wrappedImage";
import * as bridge from "../bridge";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MODE_LABEL, modeFromGameMode, myOpggLink, useApp, webKey } from "../app/store";
import { copyOpggLink } from "../ui/opggLink";
import { datasetMode } from "../engine/mode";
import { findAugment, rankAugments, type AugmentScore } from "../engine/augments";
import { recommendBuild, type ItemRec } from "../engine/build";
import { getItemMap, itemMapFor, setItemMap } from "../engine/staticData";
import { analyzeEnemies } from "../engine/threat";
import type { ChampionStats, MatchRecord, PlayerState, StaticData } from "../engine/types";
import { toast } from "../ui/Toasts";
import { applyVariant, pickVariant, variantsFor } from "../engine/variants";
import { clock, kda, winRate } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { AugmentTip } from "../ui/GameTips";
import { GameTimelinePanel } from "./GameTimeline";
import { compareToUsual } from "../engine/gameReport";
import { matchAwards } from "../engine/profile";
import { AwardBadges } from "./profileParts";
import { ItemIcon } from "../ui/ItemIcon";
import { Tip } from "../ui/Tip";
import { useDialogFocus } from "../ui/useDialogFocus";
import { EogStatsSection } from "./EogStats";
import "./postgame.css";

const SPLASH = "https://ddragon.leagueoflegends.com/cdn/img/champion/centered";

interface Props {
  record: MatchRecord;
  onClose: () => void;
  /** "View in Profile": open this game's match page. */
  onOpenHistory: () => void;
}

function norm(name: string | undefined): string {
  return (name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function signed(n: number, digits = 0): string {
  const v = n.toFixed(digits);
  return n > 0 ? `+${v}` : v;
}

/**
 * Picture of the post-game panel exactly as shown (the whole thing, not just what's scrolled into
 * view), without the close button and the footer buttons.
 */
async function shareRecap(record: MatchRecord, history: MatchRecord[], data: StaticData | null | undefined, how: "save" | "copy") {
  try {
    const png = await wrappedPng(record, history, data);
    if (how === "copy") {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      toast(tx("Image copied"), "good", { id: "recap", detail: tx("Paste it into Discord (Ctrl+V).") });
      return;
    }
    const name = `nexis-${record.champion.toLowerCase()}-${record.date.slice(0, 10)}-${record.date.slice(11, 16).replace(":", "")}.png`;
    const saved = await bridge.saveExport(name, png).catch(() => undefined);
    if (saved) {
      toast(tx("Image saved"), "good", { id: "recap", detail: saved });
      void bridge.revealExport(saved).catch(() => {});
      return;
    }
    const url = URL.createObjectURL(png);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(tx("Image saved"), "good", { id: "recap", detail: tx("It's in your Downloads folder.") });
  } catch {
    toast(tx("Couldn't create the image"), "bad", { id: "recap", detail: how === "copy" ? tx("The clipboard is unavailable here; try Save image.") : tx("Try Copy image instead.") });
  }
}

export function PostGameSummary({ record, onClose, onOpenHistory }: Props) {
  const data = useApp((s) => s.data);
  const history = useApp((s) => s.history);
  const settings = useApp((s) => s.settings);
  const opgg = myOpggLink(settings);
  const dataset = useApp((s) => s.stats);
  const web = useApp((s) => s.web);
  const lastPosition = useApp((s) => s.lastPosition);
  // The demo's sample game is only shown, never saved.
  const demo = useApp((s) => s.demoStage === "postgame");
  const footNote = demo ? "Demo game: not saved to your match history." : "Saved to your match history on this PC.";
  const [splashOk, setSplashOk] = useState(true);
  const [tab, setTab] = useState<"summary" | "stats">("summary");
  const closeBtn = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useDialogFocus(dialog, { initial: closeBtn });

  const win = record.result === "Win";
  const mode = modeFromGameMode(record.gameMode);
  const champ = data?.championsById.get(record.champion);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // Enemy comp → threat report (same engine the live build uses).
  const threat = useMemo(() => {
    const enemies: PlayerState[] = record.enemies.map((id) => {
      const c = data?.championsById.get(id);
      return { championName: c?.name ?? id, champion: c, riotId: "", team: "CHAOS", level: 18, items: [], kills: 0, deaths: 0, assists: 0, isMe: false };
    });
    return analyzeEnemies(enemies);
  }, [record.enemies, data]);

  const stats: ChampionStats | undefined = useMemo(() => {
    if (!champ) return undefined;
    // The Riot dataset is for one queue (Mayhem by default): only use it for games of that mode.
    const g = dataset && mode && datasetMode(dataset) === mode ? dataset.champions[champ.id] : undefined;
    if (g && g.games > 0) return g;
    if (!settings.webStats || !mode) return undefined;
    const w = web.champions[webKey(mode, champ.id, lastPosition)];
    return w && typeof w === "object" && w.games > 0 ? w : undefined;
  }, [champ, dataset, settings.webStats, web, mode, lastPosition]);

  const variant = useMemo(() => (champ ? pickVariant(champ, settings.buildStyles[champ.id]) : undefined), [champ, settings.buildStyles]);
  const champion = useMemo(() => (champ ? applyVariant(champ, variant) : undefined), [champ, variant]);

  // Recommended build for this champion vs this enemy team.
  const plan = useMemo(() => {
    if (!data || !champion) return undefined;
    const prev = getItemMap();
    setItemMap(itemMapFor(mode));
    try {
      const variantIsDefault = !variant || variantsFor(champ!)[0]?.id === variant.id;
      return recommendBuild({
        data,
        champion,
        threat,
        playstyle: settings.playstyle,
        stats: variantIsDefault ? stats : undefined,
        startGold: mode === "sr" ? 500 : settings.startGold,
        variant,
        variantIsDefault,
        mode,
        augments: record.augments,
      });
    } catch {
      return undefined;
    } finally {
      setItemMap(prev);
    }
  }, [data, champion, champ, threat, settings.playstyle, settings.startGold, stats, variant, mode, record.augments]);

  const builtNames = useMemo(() => new Set(record.items.map((id) => norm(data?.items.get(id)?.name))), [record.items, data]);
  const isBuilt = (r: ItemRec) => record.items.includes(r.item.id) || builtNames.has(norm(r.item.name));
  const core = (plan?.order ?? []).filter((r) => r.kind === "core");
  const coreBuilt = core.filter(isBuilt).length;
  const recommendedNames = new Set((plan?.order ?? []).concat(plan?.situational ?? []).map((r) => norm(r.item.name)));
  const counterBuilt = (plan?.situational ?? []).filter((r) => r.kind === "situational" && isBuilt(r) && !core.some((c) => c.item.id === r.item.id));

  // Augments you took, graded for this champion (in the order you took them).
  const graded = useMemo(() => {
    if (!champion) return [] as Array<{ name: string; score?: AugmentScore }>;
    const augs = record.augments.map(findAugment).filter((a): a is NonNullable<typeof a> => !!a);
    const ranked = rankAugments(augs, {
      champion,
      threat,
      stats,
      // HexMayhem's mode-wide augment stats are Mayhem-only data; rank in this game's augment pool.
      global: settings.webStats && mode !== "arena" ? (web.global ?? undefined) : undefined,
      globalAvgWr: web.globalAvgWr,
      mode,
    });
    return record.augments.map((name) => ({ name, score: ranked.find((r) => r.augment.name === name) }));
  }, [record.augments, champion, threat, stats, web.global, web.globalAvgWr, settings.webStats, mode]);

  // Your record on this champion, now vs before this game.
  const champStats = useMemo(() => {
    const all = history.filter((m) => m.champion === record.champion);
    if (!all.some((m) => m.id === record.id)) all.push(record);
    const before = all.filter((m) => m.id !== record.id);
    const wr = (l: MatchRecord[]) => (l.length ? l.filter((m) => m.result === "Win").length / l.length : 0);
    const sum = (l: MatchRecord[], k: "kills" | "deaths" | "assists") => l.reduce((s, m) => s + m[k], 0);
    const avgRatio = (l: MatchRecord[]) => {
      const d = sum(l, "deaths");
      return d === 0 ? sum(l, "kills") + sum(l, "assists") : (sum(l, "kills") + sum(l, "assists")) / d;
    };
    return {
      games: all.length,
      wins: all.filter((m) => m.result === "Win").length,
      wr: wr(all),
      wrBefore: before.length ? wr(before) : undefined,
      kda: kda(sum(all, "kills"), sum(all, "deaths"), sum(all, "assists")),
      ratioBefore: before.length ? avgRatio(before) : undefined,
      rank: all.sort((a, b) => a.date.localeCompare(b.date)).findIndex((m) => m.id === record.id) + 1,
    };
  }, [history, record]);

  const usual = useMemo(() => compareToUsual(record, history, data), [record, history, data]);
  const awards = useMemo(() => matchAwards(record, history), [record, history]);
  const name = champ?.name ?? record.champion;
  const ratio = record.deaths === 0 ? record.kills + record.assists : (record.kills + record.assists) / record.deaths;
  const ratioDelta = champStats.ratioBefore !== undefined ? ratio - champStats.ratioBefore : undefined;
  const wrDelta = champStats.wrBefore !== undefined ? (champStats.wr - champStats.wrBefore) * 100 : undefined;

  const body = (
    <div className="pg-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className={`pg-card ${win ? "pg-win" : "pg-loss"}`} role="dialog" aria-modal="true" aria-labelledby="pg-title">
        <header className="pg-banner">
          {splashOk && champ && <img className="pg-splash" src={`${SPLASH}/${champ.id}_0.jpg`} alt="" draggable={false} onError={() => setSplashOk(false)} />}
          <span className="pg-banner-shade" />
          <button ref={closeBtn} type="button" className="pg-close" onClick={onClose} aria-label={tx("Close summary")}>
            <Icon name="close" size={16} />
          </button>
          <div className="pg-banner-body">
            <GameIcon src={champ?.icon} name={name} size={64} className="pg-portrait" />
            <div className="pg-headline">
              <span className="pg-eyebrow">
                {mode ? tx(MODE_LABEL[mode]) : tx("Game")} · {clock(record.durationSec)}
              </span>
              <h2 id="pg-title" className="pg-result">
                {win ? tx("Victory") : tx("Defeat")}
              </h2>
              <span className="pg-champ">{name}</span>
              {awards.length > 0 && <AwardBadges awards={awards} champion={name} size="md" />}
            </div>
            <div className="pg-kda">
              <span className="pg-kda-line tnum">
                {record.kills}
                <i>/</i>
                <span className="pg-deaths">{record.deaths}</span>
                <i>/</i>
                {record.assists}
              </span>
              <span className="pg-kda-ratio tnum">
                {record.deaths === 0 ? tx("Perfect KDA") : `${ratio.toFixed(2)} KDA`}
                {ratioDelta !== undefined && Math.abs(ratioDelta) >= 0.05 && (
                  <span className={ratioDelta > 0 ? "pg-up" : "pg-down"}> {tf("{n} vs your avg", { n: signed(ratioDelta, 1) })}</span>
                )}
              </span>
            </div>
          </div>
        </header>

        <div className="pg-tabs" role="tablist" aria-label={tx("Post-game sections")}>
          {(["summary", "stats"] as const).map((k) => (
            <button key={k} type="button" role="tab" id={`pg-tab-${k}`} aria-controls={`pg-panel-${k}`} aria-selected={tab === k} className={`pg-tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>
              {k === "summary" ? tx("Summary") : tx("Stats")}
            </button>
          ))}
        </div>

        <div className="pg-body pg-body-stats" id="pg-panel-stats" role="tabpanel" aria-labelledby="pg-tab-stats" hidden={tab !== "stats"}>
          <EogStatsSection record={record} data={data} />
        </div>
        <div className="pg-body" id="pg-panel-summary" role="tabpanel" aria-labelledby="pg-tab-summary" hidden={tab !== "summary"}>
          <section className="pg-sec">
            <div className="pg-sec-head">
              <h3>{tx("Build check")}</h3>
              {core.length > 0 && (
                <span className={`pg-score ${coreBuilt === core.length ? "pg-score-full" : coreBuilt === 0 ? "pg-score-none" : ""}`}>
                  {tf("{built}/{total} core items", { built: coreBuilt, total: core.length })}
                </span>
              )}
            </div>
            <div className="pg-build">
              <div className="pg-build-row">
                <span className="pg-row-label">{tx("Your build")}</span>
                <span className="pg-items">
                  {Array.from({ length: 6 }, (_, i) => {
                    // Only items this patch's data knows (mode-only items like Mayhem's have no icon).
                    const id = (data ? record.items.filter((x) => data.items.has(x)) : record.items)[i];
                    const it = id !== undefined ? data?.items.get(id) : undefined;
                    if (id === undefined) return <span key={i} className="pg-slot-empty" />;
                    const rec = recommendedNames.has(norm(it?.name));
                    return <ItemIcon key={i} item={it} name={tf("Item {id}", { id })} size={34} className={rec ? "pg-item-rec" : ""} note={rec ? tx("In Nexis' recommended build for this game") : undefined} />;
                  })}
                </span>
              </div>
              <div className="pg-build-row">
                <span className="pg-row-label">
                  {tx("Recommended")}
                  {plan && (
                    <Tip content={<span className="tt-plain">{tf("Core build from {source}, against this enemy team.", { source: plan.sourceLabel })}</span>}>
                      <span className="pg-info" tabIndex={0}>
                        <Icon name="info" size={12} />
                      </span>
                    </Tip>
                  )}
                </span>
                <span className="pg-items">
                  {core.length === 0 && <span className="pg-muted pg-items-none">{tf("No recommendation available for {champion}.", { champion: name })}</span>}
                  {core.map((r) => {
                    const ok = isBuilt(r);
                    return (
                      <ItemIcon key={r.item.id} item={r.item} rec={r} size={34} className={`pg-core ${ok ? "pg-core-ok" : "pg-core-miss"}`} note={ok ? undefined : tx("Not in your final build")}>
                        <span className="pg-core-badge" aria-label={ok ? tx("Built") : tx("Not built")}>
                          <Icon name={ok ? "check" : "close"} size={10} />
                        </span>
                      </ItemIcon>
                    );
                  })}
                </span>
                <p className="pg-note">
                  {core.length === 0 ? (
                    null
                  ) : coreBuilt === core.length ? (
                    tx("You finished the full recommended core.")
                  ) : coreBuilt === 0 ? (
                    tf("None of the recommended core — {items} — made it into your final build.", { items: core.map((r) => r.item.name).join(", ") })
                  ) : (
                    <>
                      <span className="pg-note-miss">{tx("Missing:")}</span> {core.filter((r) => !isBuilt(r)).map((r) => r.item.name).join(", ")}.
                    </>
                  )}
                  {counterBuilt.length > 0 && ` ${tf("Good call on {items} against this comp.", { items: counterBuilt.map((r) => r.item.name).join(", ") })}`}
                </p>
              </div>
            </div>
          </section>

          {usual.length > 0 && (
            <section className="pg-sec" aria-label={tx("Compared with your usual")}>
              <div className="pg-sec-head">
                <h3>{tx("Compared with your usual")}</h3>
                <span className="pg-muted">{tx("Your earlier games on this champion")}</span>
              </div>
              <ul className="pg-usual">
                {usual.map((r) => (
                  <li key={r.key} className={r.better ? "pg-usual-up" : "pg-usual-down"}>
                    <span className="pg-usual-icon" aria-hidden="true">
                      <Icon name={r.better ? "check" : "info"} size={12} />
                    </span>
                    <span className="pg-usual-label">{tx(r.label)}</span>
                    <span className="pg-usual-val tnum">{r.value}</span>
                    <span className="pg-usual-avg tnum">
                      {tx("usually")} {r.avg}
                    </span>
                    <span className="pg-usual-diff tnum">{r.diff.replace(/ (sooner|later|fewer|more)$/, (_, w: string) => ` ${tx(w)}`)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {record.timeline && record.timeline.samples.length > 0 && (
            <section className="pg-sec" aria-label={tx("Game timeline")}>
              <div className="pg-sec-head">
                <h3>{tx("Game timeline")}</h3>
                <span className="pg-muted">{tx("From your scoreboard during the game")}</span>
              </div>
              <GameTimelinePanel timeline={record.timeline} data={data} final={record} />
            </section>
          )}

          <section className="pg-sec">
            <div className="pg-sec-head">
              <h3>{tx("Augments")}</h3>
              {graded.length > 0 && <span className="pg-muted">{tf("Graded for {champion}", { champion: name })}</span>}
            </div>
            {graded.length === 0 ? (
              <p className="pg-muted pg-tight">{tx("No augments were recorded for this game.")}</p>
            ) : (
              <ul className="pg-augs">
                {graded.map(({ name: a, score }) => {
                  const aug = findAugment(a);
                  return (
                    <li key={a} className={`pg-aug pg-rar-${aug?.rarity ?? "silver"}`}>
                      <span className={`pg-grade pg-grade-${score?.grade ?? "none"}`}>{score?.grade ?? "?"}</span>
                      <span className="pg-aug-text">
                        <AugmentTip name={a} className="pg-aug-tip">
                          <span className="pg-aug-name gt-focus" tabIndex={0}>
                            {a}
                          </span>
                        </AugmentTip>
                        <span className="pg-aug-why">{te(score?.reasons[0]) ?? (aug ? tx(aug.rarity) : tx("Unknown augment"))}</span>
                      </span>
                      {score?.winRate && <span className="pg-aug-wr tnum">{winRate(score.winRate.rate)}</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="pg-sec pg-sec-stats">
            <div className="pg-sec-head">
              <h3>{tf("Your {champion}", { champion: name })}</h3>
              <span className="pg-muted">{tf("Game #{n} on this champion", { n: champStats.rank })}</span>
            </div>
            <div className="pg-stats">
              <div className="pg-stat">
                <span className="pg-stat-label">{tx("Games")}</span>
                <span className="pg-stat-val tnum">{champStats.games}</span>
                <span className="pg-muted tnum">
                  {tf("{w}W {l}L", { w: champStats.wins, l: champStats.games - champStats.wins })}
                </span>
              </div>
              <div className="pg-stat">
                <span className="pg-stat-label">{tx("Win rate")}</span>
                <span className={`pg-stat-val tnum ${champStats.wr >= 0.5 ? "pg-up" : "pg-down"}`}>{winRate(champStats.wr)}</span>
                <span className="pg-muted tnum">
                  {wrDelta === undefined ? tx("First game recorded") : Math.abs(wrDelta) < 0.5 ? tx("Unchanged") : tf("{n} pts this game", { n: signed(wrDelta, 1) })}
                </span>
              </div>
              <div className="pg-stat">
                <span className="pg-stat-label">{tx("Avg KDA")}</span>
                <span className="pg-stat-val tnum">{champStats.kda}</span>
                <span className="pg-muted">{tx("across all games")}</span>
              </div>
            </div>
          </section>
        </div>

        <footer className="pg-foot">
          <span className="pg-foot-note pg-muted" title={tx(footNote)}>
            <Icon name={demo ? "info" : "check"} size={12} />
            <span>{tx(footNote)}</span>
          </span>
          <span className="pg-foot-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void shareRecap(record, history, data, "save")} title={tx("Save a Wrapped-style picture of this game (PNG) to share")}>
              {tx("Save image")}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void shareRecap(record, history, data, "copy")} title={tx("Copy a Wrapped-style picture of this game to paste into Discord")}>
              {tx("Copy image")}
            </button>
            {opgg && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copyOpggLink(opgg)} title={tx("Copy the link to your OP.GG profile, where this game is listed")}>
                <Icon name="external" size={14} /> {tx("Copy OP.GG link")}
              </button>
            )}
            {!demo && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenHistory} title={tx("Open this game's page in Profile")}>
                <Icon name="history" size={14} />
                {tx("View in Profile")}
              </button>
            )}
            <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
              {tx("Done")}
            </button>
          </span>
        </footer>
      </div>
    </div>
  );
  return createPortal(body, document.body);
}
