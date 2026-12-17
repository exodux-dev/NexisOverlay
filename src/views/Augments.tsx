import { memo, useEffect, useMemo, useState } from "react";
import { tf, t as tx } from "../i18n";
import { te } from "../i18nText";
import { augmentTargets, RARITY_ORDER } from "../engine/augmentPlan";
import { DataSourceBar } from "../ui/DataSourceBar";
import { MODE_LABEL as GAME_MODE_LABEL, actions, useApp, webKey, type Derived } from "../app/store";
import { combosFor, rerollAdvice, synergiesFor, type AugmentScore, type AugmentSynergy } from "../engine/augments";
import { buildLabel, type AugmentCombo } from "../engine/sources/combos";
import { statName, type StatCardScore, type StatScore } from "../engine/statPicks";
import { norm } from "../engine/text";
import type { AugmentRarity } from "../engine/types";
import { Card, Empty, Kbd, Meter, Pill, Segmented, SkeletonCard, Spinner } from "../ui/controls";
import { ChampionPicker } from "../ui/ChampionPicker";
import { GameIcon } from "../ui/GameIcon";
import { AugmentTip, AugmentTooltip } from "../ui/GameTips";
import { ItemIcon } from "../ui/ItemIcon";
import { ARCHETYPE_LABEL } from "../ui/format";
import { RARITY_LABEL } from "../ui/format";
import { Icon } from "../ui/icons";
import { Tip } from "../ui/Tip";
import { PageHeader } from "../ui/PageHeader";
import { ArenaPlacement } from "../ui/arenaText";
import "./augments.css";
import { AugmentIcon } from "../ui/AugmentIcon";

type Grade = AugmentScore["grade"];
const GRADES: Grade[] = ["S", "A", "B", "C", "D"];
const GRADE_HINT: Record<Grade, string> = { S: "Take it", A: "Strong", B: "Solid", C: "Situational", D: "Avoid" };

const WR_SOURCE: Record<string, string> = { champion: "this champion", global: "all champions", personal: "your games" };

/** Short card blurb: whole sentences up to `max` characters, else the first one cut on a word boundary. */
function shortDesc(text: string, max = 110): string {
  const t = text.trim();
  if (t.length <= max) return t;
  let out = "";
  for (const s of t.match(/[^.!?]+[.!?]+(\s+|$)/g) ?? []) {
    if ((out + s).trim().length > max) break;
    out += s;
  }
  if (out.trim()) return `${out.trim()} …`;
  const cut = t.slice(0, max + 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.5 ? cut.slice(0, sp) : t.slice(0, max)).replace(/[\s,;:.–—-]+$/, "")}…`;
}

function fmtN(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n);
}

/** HexMayhem "God-Tier Combos", once the store loads them into `web.combos` (read defensively). */
function useCombos(): AugmentCombo[] | undefined {
  return useApp((s) => (s.web as { combos?: AugmentCombo[] }).combos);
}

type SynCtx = Parameters<typeof synergiesFor>[1];

/** Combo synergies for a scored augment, plus its reasons with the combo reason first (deduped). */
function withSynergies(s: AugmentScore, ctx: SynCtx): { syn: AugmentSynergy[]; reasons: string[] } {
  const syn = ctx.combos?.length ? synergiesFor(s.augment, ctx) : [];
  const combo = syn.slice(0, 1).map((x) => x.reason);
  return { syn, reasons: [...combo, ...s.reasons.filter((r) => !combo.includes(r))].slice(0, 3) };
}

function WinLine({ s }: { s: AugmentScore }) {
  if (!s.winRate) return null;
  const pr = s.winRate.pickRate;
  return (
    <span className="aug-wr">
      <span className="aug-wr-main">
        {(s.winRate.rate * 100).toFixed(1)}% {s.winRate.metric === "top4" ? "top 4" : tx("win||stats line")}
        {pr !== undefined && (
          <>
            {" "}
            · {(pr * 100).toFixed(1)}% {tx("pick||stats line")}
          </>
        )}{" "}
        · {fmtN(s.winRate.games)} {tx("games")}
      </span>
      <span className="aug-wr-src">&nbsp;· {tx(WR_SOURCE[s.winRate.source])}</span>
    </span>
  );
}

function AugTip({ s, ctx }: { s: AugmentScore; ctx: SynCtx }) {
  const { syn, reasons } = withSynergies(s, ctx);
  const comboReason = syn[0]?.reason;
  return (
    <div className="tt tt-wide">
      <div className="tt-head">
        <strong>{s.augment.name}</strong>
        <span className={`grade-mini g-${s.grade}`}>{s.grade}</span>
      </div>
      <div className={`tt-kind rar-text-${s.augment.rarity}`}>
        {tx(RARITY_LABEL[s.augment.rarity])} · {tx("score")} {Math.round(s.score * 100)}
      </div>
      <p className="tt-desc">{s.augment.desc}</p>
      {reasons.length > 0 && (
        <ul className="tt-list">
          {reasons.map((r, i) => (
            <li key={i} className={r === comboReason ? "tt-combo" : undefined}>
              {te(r)}
            </li>
          ))}
        </ul>
      )}
      {syn[0]?.combo.note && <div className="tt-note">{syn[0].combo.note}</div>}
      {s.winRate && (
        <div className="tt-foot">
          <WinLine s={s} />
        </div>
      )}
    </div>
  );
}

function OfferCard({ s, best, ctx }: { s: AugmentScore; best: boolean; ctx: SynCtx }) {
  const { syn, reasons } = withSynergies(s, ctx);
  const comboReason = syn[0]?.reason;
  return (
    <article className={`offer rar-${s.augment.rarity} ${best ? "offer-best" : ""}`}>
      {best && <span className="ribbon">{tx("#1 Pick")}</span>}
      <div className="offer-top">
        <span className={`rar-label rar-text-${s.augment.rarity}`}>{tx(RARITY_LABEL[s.augment.rarity])}</span>
        <button type="button" className="icon-btn icon-btn-sm" onClick={() => actions.toggleOffered(s.augment.name)} aria-label={tx("Remove from offered")} title={tx("Remove")}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <div className="offer-grade-row">
        <span className={`grade-big g-${s.grade}`}>{s.grade}</span>
        <div className="offer-score">
          <span className="offer-hint">{tx(GRADE_HINT[s.grade])}</span>
          <span className="tnum dim small">{Math.round(s.score * 100)}/100</span>
        </div>
      </div>
      <Meter value={s.score} tone={s.grade === "S" || s.grade === "A" ? "gold" : s.grade === "B" ? "blue" : "muted"} />
      <h4 className="offer-name">{s.augment.name}</h4>
      <WinLine s={s} />
      {comboReason && (
        <span className="combo-tag" title={syn[0].combo.note}>
          <Icon name="spark" size={12} />
          {te(comboReason)}
        </span>
      )}
      <ul className="offer-reasons">
        {(reasons.length ? reasons.filter((r) => r !== comboReason) : [tx("No strong synergy signals for your champion")]).map((r, i) => (
          <li key={i}>{te(r)}</li>
        ))}
      </ul>
      <p className="offer-desc" title={s.augment.desc}>
        {shortDesc(s.augment.desc)}
      </p>
      <button type="button" className={`btn ${best ? "btn-primary" : "btn-ghost"} offer-take`} onClick={() => actions.takeAugment(s.augment.name)}>
        {tx("Take")}
      </button>
    </article>
  );
}

/** One stat option of a Stat Anvil offer (stat cards, not augments: nothing to "take"). */
function StatOfferCard({ s, best }: { s: StatCardScore; best: boolean }) {
  const values = s.card.stats.map((id) => (s.card.values?.[id] !== undefined ? `+${s.card.values[id]} ${tx(statName(id))}` : tx(statName(id))));
  return (
    <article className={`offer stat-offer ${best ? "offer-best" : ""}`} data-stat-card={s.card.name}>
      {best && <span className="ribbon">{tx("#1 Pick")}</span>}
      <div className="offer-grade-row">
        <span className={`grade-big g-${s.grade}`}>{s.grade}</span>
        <div className="offer-score">
          <span className="offer-hint">{tx(GRADE_HINT[s.grade])}</span>
          <span className="tnum dim small">{Math.round(s.score * 100)}/100</span>
        </div>
      </div>
      <Meter value={s.score} tone={s.grade === "S" || s.grade === "A" ? "gold" : s.grade === "B" ? "blue" : "muted"} />
      <h4 className="offer-name">{s.card.name}</h4>
      <span className="dim small stat-offer-values">{values.join(" · ")}</span>
      {s.reason && (
        <ul className="offer-reasons">
          <li>{te(s.reason)}</li>
        </ul>
      )}
    </article>
  );
}

/** "Stat pick": the Stat Anvil cards on screen, ranked for your champion. */
function StatOfferPanel({ d }: { d: Derived }) {
  const ranked = d.statOfferRanked;
  if (!ranked.length) return null;
  const best = ranked[0];
  return (
    <Card
      title="Stat pick"
      icon="spark"
      className="stat-pick-card"
      extra={
        <button type="button" className="btn btn-ghost btn-sm" onClick={actions.clearStatOffer}>
          {tx("Clear")}
        </button>
      }
    >
      <p className="small no-margin stat-pick-best" role="status">
        {tf("Take {name}", { name: best.card.name })}
        {d.baseChampion ? ` · ${tf("for {name}", { name: d.baseChampion.name })}` : ""}
      </p>
      <div className="offers">
        {ranked.map((s, i) => (
          <StatOfferCard key={s.card.name} s={s} best={i === 0 && ranked.length > 1} />
        ))}
      </div>
    </Card>
  );
}

/** Stat picks priority for your champion: useful even when the scan misses the cards. */
function StatPriority({ ranked, championName }: { ranked: StatScore[]; championName: string }) {
  return (
    <Card title="Stat picks" icon="check" collapseId="stat-picks" extra={<span className="dim small">{tf("Best stats for {name}", { name: championName })}</span>}>
      <ol className="stat-priority">
        {ranked.slice(0, 5).map((s) => (
          <li key={s.id}>
            <span className={`grade-mini g-${s.grade}`}>{s.grade}</span>
            <strong>{tx(statName(s.id))}</strong>
            <span className="dim small">{te(s.reason)}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** "Consider a reroll" — static evaluation of the offer on screen (Mayhem lets you reroll augment offers). */
function RerollBanner({ offered }: { offered: AugmentScore[] }) {
  const advice = rerollAdvice(offered);
  if (!advice?.reroll) return null;
  return (
    <div className="reroll-banner" role="note">
      <span className="reroll-icon">
        <Icon name="swap" size={16} />
      </span>
      <div className="reroll-text">
        <strong>{tx("Consider a reroll")}</strong>
        <span>{te(advice.reason)}</span>
      </div>
    </div>
  );
}

/** Top HexMayhem "God-Tier Combos" for your champion (and multi-augment combos with what you own). */
const RARITY_NAME = { prismatic: "Prismatic", gold: "Gold", silver: "Silver" } as const;

/** "Look for next": the best augments still to take, per rarity (offers come one rarity at a time). */
const LookForNext = memo(function LookForNext({ ranked, ctx }: { ranked: AugmentScore[]; ctx: SynCtx }) {
  const targets = useMemo(() => augmentTargets(ranked, ctx), [ranked, ctx]);
  if (!RARITY_ORDER.some((r) => targets[r].length)) return null;
  return (
    <Card title="Look for next" icon="spark" className="lfn-card" extra={<span className="dim small">{tx("Best picks left for this champion and what you own")}</span>}>
      <div className="lfn-grid">
        {RARITY_ORDER.map((r) =>
          targets[r].length ? (
            <div key={r} className={`lfn-col rar-chip-${r}`}>
              <span className="lfn-rarity">
                <span className="rar-dot" />
                {tx(RARITY_NAME[r])}
              </span>
              {targets[r].map((t) => (
                <AugmentTip key={t.score.augment.name} name={t.score.augment.name} block>
                  <div className="lfn-item gt-focus" tabIndex={0}>
                    <span className={`lfn-grade g-${t.score.grade}`}>{t.score.grade}</span>
                    <span className="lfn-text">
                      <span className="lfn-name">{t.score.augment.name}</span>
                      <span className="lfn-sub">
                        {t.pairsWith.length
                          ? tf("Pairs with {names}", { names: t.pairsWith.join(", ") })
                          : t.score.winRate
                            ? `${(t.score.winRate.rate * 100).toFixed(1)}% ${t.score.winRate.metric === "top4" ? "top 4" : "WR"}`
                            : te(t.score.reasons[0]) ?? ""}
                      </span>
                    </span>
                  </div>
                </AugmentTip>
              ))}
            </div>
          ) : null,
        )}
      </div>
    </Card>
  );
});

function CombosCard({ ctx, championName }: { ctx: SynCtx; championName: string }) {
  const items = useApp((s) => s.data?.items);
  const mine = useApp((s) => s.myAugments);
  const offered = useApp((s) => s.offered);
  const list = combosFor(ctx, 5);
  return (
    <Card
      title={tf("Combos for {name}", { name: championName })}
      icon="spark"
      className="combos-card"
      extra={
        <span className="dim small" title={tx("HexMayhem “God-Tier Combos”: augment + core build, ranked by sample-adjusted win rate")}>
          HexMayhem · {tx("god-tier combos")}
        </span>
      }
    >
      {list.length === 0 ? (
        <p className="dim small no-margin">{tf("No god-tier combos listed for {name} this patch — the tier list below still uses its own augment stats.", { name: championName })}</p>
      ) : (
        <ul className="combo-list">
          {list.map((c, i) => {
            const taken = c.augments.filter((a) => mine.includes(a));
            const onOffer = c.augments.some((a) => offered.includes(a));
            return (
              <li key={`${c.augments.join("+")}:${i}`} className={`combo-row ${onOffer ? "combo-on-offer" : ""}`}>
                <div className="combo-main">
                  <div className="combo-augs">
                    {c.augments.map((a) => (
                      <Tip
                        key={a}
                        content={
                          <AugmentTooltip name={a}>
                            <div className="tt-foot dim small">{tx(offered.includes(a) ? "Click to remove from “Offered now”" : "Click to add to “Offered now” and compare")}</div>
                          </AugmentTooltip>
                        }
                      >
                        <button type="button" className={`combo-aug ${taken.includes(a) ? "combo-aug-mine" : ""}`} onClick={() => actions.toggleOffered(a)}>
                          {a}
                          {taken.includes(a) && <Icon name="check" size={11} strokeWidth={3} />}
                        </button>
                      </Tip>
                    ))}
                    {c.hidden && (
                      <Pill tone="gold" title={tx("Few people play this combo — strong but under the radar")}>
                        {tx("Hidden gem")}
                      </Pill>
                    )}
                    {onOffer && <Pill tone="teal">{tx("On offer")}</Pill>}
                  </div>
                  <span className="dim small">
                    {[
                      buildLabel(c.build) && tf("{name} build", { name: buildLabel(c.build) ?? "" }),
                      c.games !== undefined && `${fmtN(c.games)} ${tx("games")}`,
                      c.lift !== undefined && tf("{lift}% vs. {name} average", { lift: `${c.lift >= 0 ? "+" : ""}${c.lift.toFixed(1)}`, name: championName }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                {c.items?.length ? (
                  <div className="combo-items" aria-label={tx("Core build")}>
                    {c.items.map((id, k) => (
                      <ItemIcon key={`${id}:${k}`} item={items?.get(id)} name={`Item ${id}`} size={30} />
                    ))}
                  </div>
                ) : null}
                {c.winRate !== undefined && (
                  <span className="combo-wr tnum" title={tx("Win rate with this augment + core build")}>
                    {(c.winRate * 100).toFixed(1)}%<small>{tx("win")}</small>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function ScanBanner() {
  const scan = useApp((s) => s.scan);
  const hotkey = useApp((s) => s.settings.hotkeyScan);
  const auto = useApp((s) => s.settings.autoDetectAugments);
  return (
    <div className="banner">
      <span className="banner-icon">
        <Icon name="spark" size={18} />
      </span>
      <div className="banner-text">
        <div>
          {tx(auto ? "Augments are detected automatically in game and tier badges appear under the cards." : "Automatic detection is off.")} {tx("Press")}{" "}
          <Kbd>{hotkey}</Kbd> {tx("to scan manually.")}
        </div>
        {scan.status === "scanning" && (
          <div className="scan-status">
            <Spinner size={13} /> {tx("Scanning screen…")}
          </div>
        )}
        {scan.status === "error" && (
          <div className="scan-status scan-error">
            <Icon name="warning" size={14} /> {tx(scan.error ?? "")}
          </div>
        )}
        {scan.status === "done" && scan.stats ? (
          <div className="scan-status scan-ok">
            <Icon name="check" size={14} /> {tf("Found {n} stat options", { n: scan.stats })}
          </div>
        ) : scan.status === "done" && (
          <div className="scan-status scan-ok">
            <Icon name="check" size={14} /> {scan.ms !== undefined
              ? tf("Found {n} augments in {ms} ms", { n: scan.matches?.length ?? 0, ms: scan.ms })
              : tf("Found {n} augments", { n: scan.matches?.length ?? 0 })}
          </div>
        )}
      </div>
      <button type="button" className="btn btn-primary" onClick={() => void actions.scan()} disabled={scan.status === "scanning"}>
        <Icon name="scan" size={16} />
        {tx("Scan screen")}
      </button>
    </div>
  );
}

type RarityFilter = "all" | AugmentRarity;
/** Tiers longer than this collapse to the first TIER_PREVIEW chips (about three rows) behind "Show all". */
const TIER_COLLAPSE_AT = 30;
const TIER_PREVIEW = 18;

const TierList = memo(function TierList({ ranked, ctx }: { ranked: AugmentScore[]; ctx: SynCtx }) {
  const offered = useApp((s) => s.offered);
  const mine = useApp((s) => s.myAugments);
  const [rarity, setRarity] = useState<RarityFilter>("all");
  const [q, setQ] = useState("");
  const [expanded, setExpanded] = useState<Grade[]>([]);
  // The chip whose "Take / Compare" popup is open.
  const [menuFor, setMenuFor] = useState<string | null>(null);
  useEffect(() => {
    if (!menuFor) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e instanceof PointerEvent && (e.target as HTMLElement | null)?.closest(".aug-chip-wrap")) return;
      setMenuFor(null);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [menuFor]);
  const rows = useMemo(() => {
    const n = norm(q);
    const list = ranked.filter((s) => (rarity === "all" || s.augment.rarity === rarity) && (!n || norm(s.augment.name).includes(n) || norm(s.augment.desc).includes(n)));
    return GRADES.map((g) => ({ g, items: list.filter((s) => s.grade === g) }));
  }, [ranked, rarity, q]);
  const total = rows.reduce((n, r) => n + r.items.length, 0);

  return (
    <Card
      title="Tier list"
      icon="augments"
      className="tier-card"
      extra={
        <div className="tier-tools">
          <Segmented<RarityFilter>
            size="sm"
            label={tx("Rarity")}
            value={rarity}
            onChange={setRarity}
            options={[
              { value: "all", label: "All" },
              { value: "prismatic", label: "Prismatic" },
              { value: "gold", label: "Gold" },
              { value: "silver", label: "Silver" },
            ]}
          />
          <label className="search search-sm">
            <Icon name="search" size={14} />
            <input value={q} placeholder={tx("Search augments…")} aria-label={tx("Search augments")} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
      }
    >
      <p className="dim small tier-help">{tx("Click an augment to mark it as picked, or to compare it with what's offered.")}</p>
      {total === 0 ? (
        <Empty
          title="No augments match"
          icon="search"
          action={
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setQ("");
                setRarity("all");
              }}
            >
              {tx("Clear filters")}
            </button>
          }
        >
          Try another name or rarity.
        </Empty>
      ) : (
        <div className="tiers">
          {rows
            .filter((r) => r.items.length)
            .map((r) => (
              <div key={r.g} className="tier-row">
                <div className={`tier-label g-${r.g}`}>
                  <span>{r.g}</span>
                </div>
                <div className="tier-chips">
                  {(r.items.length > TIER_COLLAPSE_AT && !q && !expanded.includes(r.g) ? r.items.slice(0, TIER_PREVIEW) : r.items).map((s) => {
                    const isOffered = offered.includes(s.augment.name);
                    const isMine = mine.includes(s.augment.name);
                    const hasCombo = !!ctx.combos?.length && synergiesFor(s.augment, ctx).length > 0;
                    const open = menuFor === s.augment.name;
                    return (
                      <span key={s.augment.name} className="aug-chip-wrap">
                      <Tip content={open ? null : <AugTip s={s} ctx={ctx} />}>
                        <button
                          type="button"
                          className={`aug-chip rar-chip-${s.augment.rarity} ${isOffered ? "chip-offered" : ""} ${isMine ? "chip-mine" : ""}`}
                          onClick={() => setMenuFor(open ? null : s.augment.name)}
                          aria-expanded={open}
                          aria-haspopup="menu"
                        >
                          <AugmentIcon name={s.augment.name} rarity={s.augment.rarity} size={18} />
                          {s.augment.name}
                          {hasCombo && (
                            <span className="chip-combo" aria-label={tx("Known combo")}>
                              <Icon name="spark" size={11} />
                            </span>
                          )}
                          {s.winRate ? (
                            <span className="chip-wr" title={`${tx(s.winRate.metric === "top4" ? "Top-4 rate" : "Win rate")} · ${tx(WR_SOURCE[s.winRate.source])}`}>
                              {(s.winRate.rate * 100).toFixed(1)}%
                            </span>
                          ) : (
                            <span className="chip-wr chip-wr-none" title={tx("No win-rate data")}>
                              —
                            </span>
                          )}
                          {isOffered && <Icon name="check" size={12} strokeWidth={3} />}
                          {isMine && <Icon name="check" size={12} strokeWidth={3} className="chip-mine-check" />}
                        </button>
                      </Tip>
                      {open && (
                        <span className="aug-chip-menu" role="menu" aria-label={s.augment.name}>
                          <button
                            type="button"
                            role="menuitem"
                            className="btn btn-primary btn-sm"
                            autoFocus
                            onClick={() => {
                              if (isMine) actions.removeAugment(s.augment.name);
                              else actions.takeAugment(s.augment.name);
                              setMenuFor(null);
                            }}
                          >
                            <Icon name={isMine ? "close" : "check"} size={13} />
                            {isMine ? tx("Remove from my augments") : tx("I picked this")}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              actions.toggleOffered(s.augment.name);
                              setMenuFor(null);
                            }}
                          >
                            <Icon name="spark" size={13} />
                            {isOffered ? tx("Remove from comparison") : tx("Compare with the offer")}
                          </button>
                        </span>
                      )}
                      </span>
                    );
                  })}
                  {r.items.length > TIER_COLLAPSE_AT && !q && (
                    <button
                      type="button"
                      className="tier-more"
                      aria-expanded={expanded.includes(r.g)}
                      onClick={() => setExpanded((e) => (e.includes(r.g) ? e.filter((g) => g !== r.g) : [...e, r.g]))}
                    >
                      {expanded.includes(r.g) ? tx("Show less") : `${tx("Show all")} (${r.items.length})`}
                    </button>
                  )}
                </div>
              </div>
            ))}
        </div>
      )}
    </Card>
  );
});

const MODE_LABEL: Record<Derived["mode"], string> = {
  live: "Auto-detected · in game",
  champselect: "Auto-detected · champ select",
  demo: "Demo game",
  explore: "",
};

/** Which champion the augments are ranked for, where it came from, and how much per-champion data is loaded. */
function ChampionBar({ d }: { d: Derived }) {
  const [picking, setPicking] = useState(false);
  const champions = useApp((s) => s.data?.champions ?? []);
  const explore = useApp((s) => s.explore);
  const webOn = useApp((s) => s.settings.webStats);
  const webEntry = useApp((s) => (d.baseChampion ? s.web.champions[webKey(d.gameMode, d.baseChampion.id, d.position)] : undefined));
  const c = d.baseChampion;
  if (!c) return null;
  const locked = d.mode === "live" || d.mode === "champselect";
  const source = tx(MODE_LABEL[d.mode] || (explore.source === "detected" ? "Last detected champion" : "Picked manually"));

  const champAugs = d.allRanked.filter((s) => s.winRate?.source === "champion").length;
  const stats = d.championStats;
  let data: React.ReactNode;
  if ((d.statsProvider === "hexmayhem" || d.statsProvider === "riot" || (d.statsProvider === "opgg" && d.gameMode === "arena")) && champAugs > 0) {
    data = (
      <Pill tone="teal" dot title={tx(d.gameMode === "arena" ? "Augment ratings use this champion's own top-4 rates (OP.GG Arena)" : "Augment ratings use this champion's own win rates")}>
        {tf("{n} augments rated for {name}", { n: champAugs, name: c.name })}
        {stats ? ` · ${stats.games >= 1e6 ? `${(stats.games / 1e6).toFixed(1)}M` : stats.games >= 1e3 ? `${(stats.games / 1e3).toFixed(0)}k` : stats.games} ${tx("games")}` : ""}
      </Pill>
    );
  } else if (webOn && webEntry === "loading") {
    data = (
      <Pill tone="gold" dot>
        {tf("Loading {name} stats…", { name: c.name })}
      </Pill>
    );
  } else if (webOn && webEntry === "error") {
    data = (
      <Pill tone="red" dot title={tx("Using champion fit + all-champion stats instead")}>
        {tf("No {name} data — using fit + global stats", { name: c.name })}
      </Pill>
    );
  } else {
    data = <Pill dot>{tx(d.statsProvider === "personal" ? "Champion fit + your games" : "Champion fit estimates")}</Pill>;
  }

  return (
    <div className="aug-champbar">
      <GameIcon src={c.icon} name={c.name} size={44} round />
      <div className="aug-champbar-text">
        <strong>
          {c.name}
          {d.variants.length > 1 && d.variant ? <span className="dim"> · {d.variant.label}</span> : null}
        </strong>
        <span className="dim small">
          {source} · {tx(ARCHETYPE_LABEL[d.champion?.archetype ?? c.archetype])}
        </span>
        {d.gameMode === "arena" && <ArenaPlacement stats={stats} className="small" />}
      </div>
      <div className="aug-champbar-data">{data}</div>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={locked}
        title={tx(locked ? "Following your champion automatically" : "Rank augments for another champion")}
        onClick={() => setPicking(true)}
      >
        {tx("Change")}
      </button>
      {picking && (
        <ChampionPicker
          title={tx("Rank augments for…")}
          champions={champions}
          onPick={(p) => {
            actions.setExploreChampion(p.id);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

export function AugmentsView({ d }: { d: Derived }) {
  const mine = useApp((s) => s.myAugments);
  const offered = d.offeredRanked;
  const byName = useMemo(() => new Map(d.allRanked.map((s) => [s.augment.name, s])), [d.allRanked]);
  const combos = useCombos();
  const synCtx = useMemo<SynCtx>(() => ({ combos, owned: mine, champion: d.champion ?? d.baseChampion }), [combos, mine, d.champion, d.baseChampion]);
  const statsLoading = useApp((s) => (d.baseChampion && s.settings.webStats ? s.web.champions[webKey(d.gameMode, d.baseChampion.id, d.position)] === "loading" : false));

  const updatedAt = useApp((s) => (s.settings.webStats ? s.web.fetchedAt : undefined));
  const forName = (d.champion ?? d.baseChampion)?.name;
  return (
    <div className="view view-augments">
      <PageHeader
        title="Augments"
        sub={
          forName
            ? tf("Every augment rated for {name} in {mode}, and what's on offer right now.", { name: forName, mode: tx(GAME_MODE_LABEL[d.gameMode]) })
            : "Pick a champion to see every augment rated for it."
        }
        updatedAt={updatedAt}
      />
      {d.gameMode !== "mayhem" && d.gameMode !== "arena" && (
        <Card>
          <Empty
            title={tf("No augments in {mode}", { mode: GAME_MODE_LABEL[d.gameMode] })}
            icon="augments"
            action={
              <button type="button" className="btn btn-sm" onClick={() => actions.setMode("mayhem")}>
                {tx("Switch to ARAM: Mayhem")}
              </button>
            }
          >
            {tx(
              "Augments are an ARAM: Mayhem and Arena feature, so detection is paused. The tier list below shows Mayhem ratings — switch the mode in the top bar to plan ahead.",
            )}
          </Empty>
        </Card>
      )}
      <ChampionBar d={d} />
      <DataSourceBar d={d} />
      <ScanBanner />
      <StatOfferPanel d={d} />
      <Card
        title="Offered now"
        icon="spark"
        extra={
          <>
            {d.baseChampion && (
              <Pill tone="teal" title={tx("Augments are ranked for this champion and build style (change it on the Build tab)")}>
                {tf("Ranked for {name}", { name: d.baseChampion.name })}
                {d.variants.length > 1 && d.variant ? ` · ${d.variant.label}` : ""}
              </Pill>
            )}
            {offered.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={actions.clearOffered}>
                {tx("Clear")}
              </button>
            )}
          </>
        }
      >
        {offered.length === 0 ? (
          <div className="offered-empty" role="status">
            <span className="offered-empty-icon">
              <Icon name="augments" size={16} />
            </span>
            <span className="offered-empty-text">
              <strong>{tx("Nothing offered right now")}</strong>
              <span className="dim">
                {tx("When the augment choice appears in game it shows up here automatically. You can also click augments in the tier list below.")}
              </span>
            </span>
          </div>
        ) : (
          <>
            <RerollBanner offered={offered} />
            <div className="offers">
              {offered.map((s, i) => (
                <OfferCard key={s.augment.name} s={s} best={i === 0 && offered.length > 1} ctx={synCtx} />
              ))}
            </div>
          </>
        )}
      </Card>
      <Card title="Your augments this game" icon="check" extra={<span className="dim small">{tf("{n} taken", { n: mine.length })}</span>}>
        {mine.length === 0 ? (
          <p className="dim small no-margin">{tx("None yet \u2014 press \u201cTake\u201d on an offered augment. Owned augments influence the next recommendations.")}</p>
        ) : (
          <div className="my-augs">
            {mine.map((name) => {
              const s = byName.get(name);
              return (
                <span key={name} className={`my-aug rar-chip-${s?.augment.rarity ?? "silver"}`}>
                  <AugmentIcon name={name} rarity={s?.augment.rarity} size={22} />
                  <AugmentTip name={name}>
                    <span className="gt-focus" tabIndex={0}>
                      {name}
                    </span>
                  </AugmentTip>
                  <button type="button" onClick={() => actions.removeAugment(name)} aria-label={tf("Remove {name}", { name })}>
                    <Icon name="close" size={11} strokeWidth={2.6} />
                  </button>
                </span>
              );
            })}
          </div>
        )}
      </Card>
      {d.baseChampion && (d.gameMode === "mayhem" || d.gameMode === "arena") && <StatPriority ranked={d.statPriority} championName={d.baseChampion.name} />}
      {d.baseChampion && (d.gameMode === "mayhem" || d.gameMode === "arena") && <LookForNext ranked={d.allRanked} ctx={synCtx} />}
      {combos?.length && d.baseChampion && d.gameMode === "mayhem" ? <CombosCard ctx={synCtx} championName={d.baseChampion.name} /> : null}
      {statsLoading && (d.gameMode === "mayhem" || d.gameMode === "arena") && d.statsProvider !== "riot" ? (
        <SkeletonCard title="Tier list" icon="augments" rows={5} label={tf("Rating augments for {name}…", { name: d.baseChampion?.name ?? tx("your champion") })} className="tier-card" />
      ) : (
        <TierList ranked={d.allRanked} ctx={synCtx} />
      )}
    </div>
  );
}

/**
 * Live game page: the augment or stat cards on screen right now, ranked (nothing when no offer is
 * up). Detection and the scan hotkey fill it; it never switches tabs on its own.
 */
export function LiveOffers({ d }: { d: Derived }) {
  const mine = useApp((s) => s.myAugments);
  const scan = useApp((s) => s.scan);
  const combos = useCombos();
  const synCtx = useMemo<SynCtx>(() => ({ combos, owned: mine, champion: d.champion ?? d.baseChampion }), [combos, mine, d.champion, d.baseChampion]);
  const offered = d.offeredRanked;
  const scanning = scan.status === "scanning";
  const scanError = scan.status === "error" ? scan.error : undefined;
  if (!offered.length && !d.statOfferRanked.length && !scanning && !scanError) return null;
  return (
    <div className="live-offers" role="region" aria-label={tx("Offered now")}>
      {(scanning || scanError) && (
        <div className={`live-offers-scan ${scanError ? "scan-error" : ""}`} role="status">
          {scanning ? <Spinner size={13} /> : <Icon name="warning" size={14} />}
          <span>{scanning ? tx("Scanning screen…") : tx(scanError ?? "")}</span>
          {scanError && !offered.length && (
            <button type="button" className="icon-btn icon-btn-sm" onClick={actions.clearOffered} aria-label={tx("Hide")} title={tx("Hide")}>
              <Icon name="close" size={13} />
            </button>
          )}
        </div>
      )}
      <StatOfferPanel d={d} />
      {offered.length > 0 && (
        <Card
          title="Offered now"
          icon="spark"
          className="live-offer-card"
          extra={
            <>
              {d.baseChampion && <Pill tone="teal">{tf("Ranked for {name}", { name: d.baseChampion.name })}</Pill>}
              <button type="button" className="btn btn-ghost btn-sm" onClick={actions.clearOffered}>
                {tx("Clear")}
              </button>
            </>
          }
        >
          <RerollBanner offered={offered} />
          <div className="offers">
            {offered.map((s, i) => (
              <OfferCard key={s.augment.name} s={s} best={i === 0 && offered.length > 1} ctx={synCtx} />
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
