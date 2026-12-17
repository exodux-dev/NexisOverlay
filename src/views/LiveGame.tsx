// Live game page: opens by itself when champ select starts or the game loads, and follows the phase.
//  · Champ select — your team (champion, role, damage type) with the team's damage split; suggested
//    picks until you hover a champion, then that champion's build.
//  · Loading screen / in game — both teams with their damage split (or your build first, Settings),
//    the augment / stat cards on offer at the top, then threats and scoreboard intel.
// Read-only: nothing here locks a pick, types in chat or presses keys in the client or the game.
// (The champ select demo stage adds controls to hover / lock in a sample pick: they only change
// Nexis's own sample session, never the League client.)

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { tf, t as tx } from "../i18n";
import { MODE_LABEL, actions, useApp, type ChampSelectState, type Derived } from "../app/store";
import { analyzeComp, championDamage } from "../engine/comp";
import { opggPosition } from "../engine/sources/opgg";
import { POSITION_LABEL } from "../engine/sources/tierlists";
import type { Champion, PlayerState, StaticData } from "../engine/types";
import { Card, Empty, Spinner } from "../ui/controls";
import { clock } from "../ui/format";
import { GameIcon } from "../ui/GameIcon";
import { PickingIcon } from "../ui/PickingIcon";
import { ChampionPicker } from "../ui/ChampionPicker";
import { ChampionSearch } from "../ui/ChampionSearch";
import { MoreTags, TagChip } from "./Scout";
import { scoutTags, type ScoutTag } from "../engine/sources/opggProfile";
import { Icon, type IconName } from "../ui/icons";
import { ItemIcon } from "../ui/ItemIcon";
import { LiveOffers } from "./Augments";
import { BuildView, ChampSelectHelperBox } from "./Build";
import { ChampSelectScout } from "./ChampSelectScout";
import { EnemiesView, GamePlanCard } from "./Enemies";
import { DamageBar, DamageLegend } from "./TeamComp";
import { TeamPowerCard } from "./TeamPower";
import "./live.css";

const DMG_SHORT = { ad: "AD", ap: "AP", mixed: "Mixed" } as const;

/** "Mid", "Support"… from a champ-select (middle / utility) or live-game (MIDDLE / UTILITY) position. */
function roleLabel(position?: string): string | undefined {
  const p = opggPosition(position);
  return p ? tx(POSITION_LABEL[p]) : undefined;
}

// ------------------------------------------------------------------ shared bits

function LiveHeader({ kicker, title, sub, children }: { kicker: string; title: string; sub?: string; children?: ReactNode }) {
  return (
    <header className="live-head">
      <span className="live-head-dot" aria-hidden="true" />
      <div className="live-head-text">
        <span className="eyebrow">{kicker}</span>
        <h2 className="live-head-title">
          {title}
          {sub && <span className="live-head-sub">{sub}</span>}
        </h2>
      </div>
      {children && <div className="live-head-extra">{children}</div>}
    </header>
  );
}

/** One player: champion, role, damage type bar; in game also level, KDA and items. */
function PlayerCard({
  champion,
  name,
  role,
  isMe,
  hovering,
  player,
  data,
  tags,
}: {
  tags?: ScoutTag[];
  champion?: Champion;
  name?: string;
  role?: string;
  isMe?: boolean;
  hovering?: boolean;
  player?: PlayerState;
  data?: StaticData | null;
}) {
  const dmg = champion ? championDamage(champion) : undefined;
  const label = champion?.name ?? player?.championName ?? tx("Picking…");
  const showItems = !!player && player.items.length > 0;
  return (
    <article className={`lp-card ${isMe ? "lp-me" : ""} ${hovering ? "lp-hover" : ""} ${champion ? "" : "lp-empty"}`} data-champion={champion?.id}>
      <div className="lp-head">
        <span className="lp-icon">
          {champion ? <GameIcon src={champion.icon} name={champion.name} size={38} round /> : <PickingIcon size={38} round />}
          {player && player.level > 1 && <span className="lp-lvl tnum">{player.level}</span>}
        </span>
        <div className="lp-id">
          <span className="lp-name" title={label}>
            {label}
          </span>
          <span className="lp-sub">
            {isMe && <span className="lp-you">{tx("You")}</span>}
            {hovering && <span className="lp-hovering">{tx("Hovering")}</span>}
            {role && <span>{role}</span>}
            {!role && !isMe && !hovering && name && <span className="lp-player">{name}</span>}
          </span>
        </div>
        {champion && <span className={`lp-dmg-tag lp-tag-${champion.damage}`}>{tx(DMG_SHORT[champion.damage])}</span>}
      </div>
      {dmg && <DamageBar p={{ damage: dmg }} thin label={champion?.name} />}
      {tags && tags.length > 0 && (
        <div className="lp-tags">
          {tags.slice(0, 2).map((t) => (
            <TagChip key={t.label} tag={t} size="sm" />
          ))}
          <MoreTags tags={tags.slice(2)} className="lp-tag-more" />
        </div>
      )}
      {player && (player.kills || player.deaths || player.assists || showItems) ? (
        <div className="lp-game">
          <span className="lp-kda tnum">
            {player.kills}/<span className="bad">{player.deaths}</span>/{player.assists}
          </span>
          <span className="lp-items">
            {Array.from({ length: 6 }, (_, i) => {
              const it = player.items[i];
              return it ? <ItemIcon key={i} item={data?.items.get(it.id)} name={it.name} size={18} /> : <span key={i} className="lp-item-empty" />;
            })}
          </span>
        </div>
      ) : null}
    </article>
  );
}

/** "Your team 58% AD · 42% AP" bar over a row of players. */
function TeamSplit({ title, champs, tone, mode }: { title: string; champs: Champion[]; tone: "ally" | "enemy"; mode: Derived["gameMode"] }) {
  const p = useMemo(() => analyzeComp(champs, mode), [champs, mode]);
  return (
    <div className={`lt-split lt-${tone}`}>
      <div className="lt-split-head">
        <span className="lt-team">{tx(title)}</span>
        {p.count > 0 ? <DamageLegend p={p} /> : <span className="dim small">{tx("No picks yet")}</span>}
      </div>
      <DamageBar p={p} label={tx(title)} />
    </div>
  );
}

// ------------------------------------------------------------------ champ select

function ChampSelectTeam({ cs, mode }: { cs: ChampSelectState; mode: Derived["gameMode"] }) {
  const mates = cs.mates ?? cs.team.map((c) => ({ champion: c, isMe: c.id === cs.me?.id, position: undefined, hover: undefined, riotId: undefined }));
  const champs = useMemo(() => mates.map((m) => m.champion ?? m.hover).filter((c): c is Champion => !!c), [mates]);
  const streamer = useApp((s) => s.settings.streamerMode);
  return (
    <Card className="lt-card lt-cs" pad>
      <TeamSplit title="Your team damage" champs={champs} tone="ally" mode={mode} />
      <div className="lt-row">
        {mates.map((m, i) => (
          <PlayerCard
            key={i}
            champion={m.champion ?? m.hover}
            hovering={!m.champion && !!m.hover}
            isMe={m.isMe}
            role={roleLabel(m.position)}
            name={!streamer && m.riotId ? m.riotId.split("#")[0] : undefined}
          />
        ))}
      </div>
    </Card>
  );
}

/**
 * Demo champ select only: hover any champion, lock it in, or start over. Each control builds a new
 * sample champ select session that goes through the same path as a real one (actions.demoHover…).
 */
function DemoChampSelectControls({ cs }: { cs: ChampSelectState }) {
  const champions = useApp((s) => s.data?.champions);
  const [browse, setBrowse] = useState(false);
  // Teammates' champions (locked in or hovering) can't be yours.
  const taken = useMemo(() => (cs.mates ?? []).filter((m) => !m.isMe).flatMap((m) => [m.champion?.id, m.hover?.id].filter((x): x is string => !!x)), [cs.mates]);
  if (!champions) return null;
  const locked = cs.me;
  const status = locked ? tf("Locked in: {name}", { name: locked.name }) : cs.hover ? tf("Hovering {name}", { name: cs.hover.name }) : tx("Picking: nothing hovered");
  return (
    <section className="demo-cs-bar" aria-label={tx("Demo controls")}>
      <div className="demo-cs-head">
        <span className="demo-cs-badge">
          <span className="nav-demo-dot" aria-hidden="true" /> {tx("Demo controls")}
        </span>
        <span className="demo-cs-status" aria-live="polite">
          {status}
        </span>
      </div>
      <div className="demo-cs-row">
        {locked ? (
          <span className="demo-cs-locked">
            <Icon name="lock" size={14} /> <GameIcon src={locked.icon} name={locked.name} size={26} round /> {locked.name}
          </span>
        ) : (
          <>
            <ChampionSearch
              className="demo-cs-search"
              champions={champions}
              exclude={taken}
              current={cs.hover}
              placeholder="Hover a champion"
              label={tx("Hover a champion (demo)")}
              onPick={(c) => actions.demoHover(c.id)}
            />
            <button type="button" className="btn btn-sm" onClick={() => setBrowse(true)} title={tx("Pick from all champions")}>
              <Icon name="grid" size={13} /> {tx("All champions")}
            </button>
          </>
        )}
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={!cs.hover || !!locked}
          onClick={() => actions.demoLockIn()}
          title={cs.hover ? tf("Lock in {name}", { name: cs.hover.name }) : undefined}
        >
          <Icon name="lock" size={13} /> {tx("Lock in")}
        </button>
        <button type="button" className="btn btn-sm" disabled={!cs.hover && !locked} onClick={() => actions.demoResetPick()} title={tx("Reset champ select")}>
          <Icon name="refresh" size={13} /> {tx("Reset")}
        </button>
      </div>
      <p className="demo-cs-note dim small">{tx("Demo champ select: these controls only change what Nexis shows, never the League client.")}</p>
      {browse && (
        <ChampionPicker
          title={tx("Hover a champion")}
          champions={champions}
          exclude={taken}
          onPick={(c) => {
            setBrowse(false);
            actions.demoHover(c.id);
          }}
          onClose={() => setBrowse(false)}
        />
      )}
    </section>
  );
}

function ChampSelectLive({ d, cs }: { d: Derived; cs: ChampSelectState }) {
  const previewing = useApp((s) => s.explore.source === "manual" && !!s.explore.champion);
  const demo = useApp((s) => !!s.demoStage);
  const demoControls = useApp((s) => s.demoStage === "champselect");
  const mine = cs.me ?? cs.hover;
  // Build once you hover or lock a champion (or click an option to preview it); suggestions before.
  const hasBuild = !!mine || previewing;
  const [panel, setPanel] = useState<"build" | "picks">("build");
  const champ = d.baseChampion;
  // A newly hovered / locked / previewed champion brings its build up.
  useEffect(() => setPanel("build"), [champ?.id]);
  const showBuild = hasBuild && panel === "build";
  const status = previewing && champ && mine && champ.id !== mine.id ? "Previewing" : cs.me ? "Your build" : cs.hover ? "Hovering" : previewing ? "Previewing" : "Pick a champion";
  return (
    <div className="view view-live live-cs">
      <LiveHeader kicker={tx(demo ? "Demo game" : "Live game")} title={tx("Champ select")} sub={MODE_LABEL[d.gameMode]} />
      {demoControls && <DemoChampSelectControls cs={cs} />}
      <ChampSelectTeam cs={cs} mode={d.gameMode} />
      {hasBuild && (
        <LiveTabs<"build" | "picks">
          label="Champ select"
          value={panel}
          onChange={setPanel}
          sections={[
            { id: "build", label: "Build", icon: "build" },
            { id: "picks", label: "Pick options", icon: "star" },
          ]}
        />
      )}
      {showBuild ? (
        <section className="live-sec" aria-label={tx("Your build")}>
          <header className="live-sec-head">
            {champ && <GameIcon src={champ.icon} name={champ.name} size={28} round />}
            <div className="live-sec-title">
              <span className="eyebrow">{tx(status)}</span>
              <strong>{champ?.name}</strong>
            </div>
            {status === "Previewing" && mine && (
              <button type="button" className="btn btn-sm" onClick={() => actions.setExploreChampion(mine.id)}>
                <Icon name="swap" size={13} /> {tf("Back to {name}", { name: mine.name })}
              </button>
            )}
          </header>
          <BuildView d={d} embedded />
        </section>
      ) : (
        <section className="live-sec live-picks" aria-label={tx("Suggested picks")}>
          {!hasBuild && (
            <p className="live-hint dim small">
              <Icon name="info" size={14} /> {tx("Hover a champion in the client to see its build here right away.")}
            </p>
          )}
          <ChampSelectHelperBox d={d} />
        </section>
      )}
      <ChampSelectScout />
    </div>
  );
}

// ------------------------------------------------------------------ loading screen / in game

function GameTeams({ d }: { d: Derived }) {
  const data = useApp((s) => s.data);
  const streamer = useApp((s) => s.settings.streamerMode);
  const game = d.game!;
  const allies = useMemo(() => [game.me, ...game.allies], [game.me, game.allies]);
  const champsOf = (ps: PlayerState[]) => ps.map((p) => p.champion).filter((c): c is Champion => !!c);
  const allyChamps = useMemo(() => champsOf(allies), [allies]);
  const enemyChamps = useMemo(() => champsOf(game.enemies), [game.enemies]);
  const profiles = useApp((s) => s.scout.profiles);
  const queue = game.gameMode === "CLASSIC" ? "SOLORANKED" : game.gameMode;
  // OP.GG scouting tags ("First time on X", "Loss streak", …) under each player, once loaded.
  const tagsOf = (p: PlayerState) => {
    const prof = p.riotId ? profiles[p.riotId] : undefined;
    return typeof prof === "object" ? scoutTags(prof, { id: p.champion?.id ?? p.championName, name: p.champion?.name ?? p.championName }, queue, { position: p.position }) : undefined;
  };
  const card = (p: PlayerState, i: number) => (
    <PlayerCard
      tags={tagsOf(p)}
      key={`${p.championName}-${i}`}
      champion={p.champion}
      player={p}
      isMe={p.isMe}
      role={roleLabel(p.position)}
      name={!streamer && !p.isMe && p.riotId ? p.riotId.split("#")[0] : undefined}
      data={data}
    />
  );
  return (
    <Card className="lt-card lt-game">
      <div className="lt-splits">
        <TeamSplit title="Your team damage" champs={allyChamps} tone="ally" mode={d.gameMode} />
        {game.enemies.length > 0 && <TeamSplit title="Enemy team damage" champs={enemyChamps} tone="enemy" mode={d.gameMode} />}
      </div>
      <div className="lt-team-block lt-ally">
        <span className="lt-row-label">{tx("Your team")}</span>
        <div className="lt-row">{allies.map(card)}</div>
      </div>
      {game.enemies.length > 0 && (
        <div className="lt-team-block lt-enemy">
          <span className="lt-row-label">{tx("Enemy team")}</span>
          <div className="lt-row">{game.enemies.map(card)}</div>
        </div>
      )}
    </Card>
  );
}

const SECTIONS: Array<{ id: "live-players" | "live-build" | "live-details"; label: string; icon: IconName }> = [
  { id: "live-players", label: "Players", icon: "enemies" },
  { id: "live-build", label: "Build", icon: "build" },
  { id: "live-details", label: "Threats & intel", icon: "shield" },
];

type LiveSection = "live-players" | "live-build" | "live-details";
/** The section you last opened, kept while you look at other pages during the game. */
let lastSection: LiveSection | undefined;

/** Tabs over the in-game page: one section at a time instead of one long scroll. */
function LiveTabs<T extends string>({ sections, value, onChange, label }: { sections: Array<{ id: T; label: string; icon: IconName }>; value: T; onChange: (s: T) => void; label: string }) {
  const move = (dir: number) => {
    const i = sections.findIndex((s) => s.id === value);
    const next = sections[(i + dir + sections.length) % sections.length];
    onChange(next.id);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.live-tab[data-sec="${next.id}"]`)?.focus());
  };
  return (
    <div
      className="live-tabs"
      role="tablist"
      aria-label={tx(label)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          move(e.key === "ArrowRight" ? 1 : -1);
        }
      }}
    >
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          id={`lt-${s.id}-tab`}
          aria-controls={s.id}
          aria-selected={value === s.id}
          tabIndex={value === s.id ? 0 : -1}
          data-sec={s.id}
          className={`live-tab ${value === s.id ? "active" : ""}`}
          onClick={() => onChange(s.id)}
        >
          <Icon name={s.icon} size={14} />
          {tx(s.label)}
        </button>
      ))}
    </div>
  );
}

function InGameLive({ d }: { d: Derived }) {
  const order = useApp((s) => s.settings.liveOrder);
  const game = d.game!;
  const early = game.loading || game.gameTime < 120;
  const sections = order === "build" ? [SECTIONS[1], SECTIONS[0], SECTIONS[2]] : SECTIONS;
  const [section, setSectionState] = useState<LiveSection>(() => lastSection ?? sections[0].id);
  const setSection = (s: LiveSection) => {
    lastSection = s;
    setSectionState(s);
    // Start the new section at its top, not halfway down where the last one was scrolled.
    const scroller = document.querySelector<HTMLElement>(".view-live")?.closest<HTMLElement>("main.content");
    const tabs = document.querySelector<HTMLElement>(".live-tabs");
    if (scroller && tabs && scroller.scrollTop > tabs.offsetTop) scroller.scrollTop = tabs.offsetTop;
  };
  const panel = (id: LiveSection, label: string, body: ReactNode) => (
    <section key={id} id={id} className="live-sec" role="tabpanel" aria-labelledby={`lt-${id}-tab`} aria-label={tx(label)}>
      {body}
    </section>
  );
  const kicker = d.mode === "demo" ? tx("Demo game") : tx("Live game");
  const title = game.loading ? tx("Loading screen") : tx("In game");
  return (
    <div className="view view-live live-game" data-order={order}>
      <LiveHeader kicker={kicker} title={title} sub={game.loading ? MODE_LABEL[d.gameMode] : `${clock(game.gameTime)} · ${MODE_LABEL[d.gameMode]}`} />
      <LiveOffers d={d} />
      <LiveTabs label="Live game sections" sections={sections} value={section} onChange={setSection} />
      {section === "live-players" &&
        panel(
          "live-players",
          "Players",
          <>
            <GameTeams d={d} />
            {early && <GamePlanCard d={d} />}
            {!game.loading && d.power && <TeamPowerCard power={d.power} />}
          </>,
        )}
      {section === "live-build" &&
        panel(
          "live-build",
          "Your build",
          <>
            {d.baseChampion && (
              <h3 className="live-sec-label">
                <Icon name="build" size={15} />
                {tx("Your build")}
                <span className="dim">· {d.baseChampion.name}</span>
              </h3>
            )}
            <BuildView d={d} embedded />
          </>,
        )}
      {section === "live-details" && panel("live-details", "Threats & intel", <EnemiesView d={d} embedded />)}
    </div>
  );
}

// ------------------------------------------------------------------ nothing running

function NoGame() {
  const starting = useApp((s) => !!s.clientInfo?.phase && ["GameStart", "InProgress", "Reconnect"].includes(s.clientInfo.phase));
  return (
    <div className="view view-live">
      <Card>
        {starting ? (
          <div className="live-wait" role="status">
            <Spinner size={18} />
            <strong>{tx("The game is loading…")}</strong>
            <span className="dim small">{tx("Teams and your build appear here as soon as the loading screen shows.")}</span>
          </div>
        ) : (
          <Empty
            title="No game right now"
            icon="play"
            action={
              <>
                <button type="button" className="btn btn-sm" onClick={() => actions.setTab("home")}>
                  <Icon name="home" size={13} />
                  {tx("Home")}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => actions.setDemo(true)}>
                  <Icon name="play" size={13} />
                  {tx("Try demo game")}
                </button>
              </>
            }
          >
            {tx("This page opens by itself when champ select starts or a game loads.")}
          </Empty>
        )}
      </Card>
    </div>
  );
}

export function LiveGameView({ d }: { d: Derived }) {
  const cs = useApp((s) => s.champSelect);
  if ((d.mode === "live" || d.mode === "demo") && d.game && !cs) return <InGameLive d={d} />;
  // Out of a game: the next one opens on its first tab again.
  lastSection = undefined;
  if (cs) return <ChampSelectLive d={d} cs={cs} />;
  return <NoGame />;
}
