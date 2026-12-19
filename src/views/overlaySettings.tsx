// Setting rows for each overlay, shared by Settings (In-game HUD, Detection & layout, General) and
// the Overlays page's Customize drawer, so both always show the same controls.

import { useState } from "react";
import { t as tr, tf } from "../i18n";
import { actions, getState, useApp, type Settings } from "../app/store";
import { isTauri, setHudPreview } from "../bridge";
import { Kbd, Segmented, Toggle } from "../ui/controls";
import { Icon } from "../ui/icons";
import type { BenchKey } from "../engine/benchmark";
import { BAR, HUD_HOVER_OPACITY, HUD_IDLE_OPACITY, HUD_OPACITY, HUD_SCALE, WIDGET_FLAG, activeHudPreset, hudOf, hudPreset, moveWidget, type BenchMode, type HudBench, type HudPreset, type HudSettings, type HudWidget } from "./hudSettings";
import { validDiscordAppId } from "./overlaysModel";
import { Group, RangeRow, Row, ToggleRow, useDebounced } from "./settingsUi";
import "./settings.css";

export const update = (patch: Partial<Settings>) => void actions.updateSettings(patch);
/** Saves `settings.hud` (merged onto the latest stored value). */
export const updateHud = (patch: Partial<HudSettings>) => void actions.updateSettings({ hud: { ...hudOf(getState().settings), ...patch } });
/** Tier badge position / size (part of the HUD layout, like in the on-screen editor). */
export const updateBadges = (patch: Partial<HudSettings["layout"]["badges"]>) => {
  const h = hudOf(getState().settings);
  updateHud({ layout: { ...h.layout, badges: { ...h.layout.badges, ...patch } } });
};

export const pct0 = (v: number) => `${Math.round(v * 100)}%`;
export const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`;

// ------------------------------------------------------------------ in-game HUD

export const HUD_WIDGET_INFO: Record<HudWidget, { label: string; hint: string; tip: string }> = {
  shop: { label: "Shop", hint: "Your next buy and what you're saving for", tip: "What to buy on your next back and what you're saving for (falls back to the next build item)" },
  path: { label: "Core build", hint: "Your six core items, the next one highlighted", tip: "Your six core items, owned ones checked off, the next one highlighted" },
  skill: { label: "Skill order", hint: "Max order and the next ability to level", tip: "Max order — and the next ability to level when a skill point is free" },
  threats: { label: "Enemy damage & threats", hint: "AD / AP split and flags like healing or tanks", tip: "AD / AP / true damage split, plus flags like healing, tanks or heavy CC" },
  augments: { label: "Augments", hint: "The augments you've taken this game", tip: "The augments you've taken this game (ARAM: Mayhem / Arena)" },
  stats: { label: "Stats (you vs average)", hint: "CS, gold, kill share and KDA vs the game", tip: "A small table: CS/min, gold/min, kill participation, KDA and level against the game average, plus next buy and skill to level" },
  farm: { label: "Farming (CS/min)", hint: "Your CS per minute, green when on pace", tip: "Your CS per minute — green at 7+ for lanes, 6+ for jungle on Summoner's Rift" },
  power: { label: "Team power", hint: "Team and lane item-gold difference", tip: "Team item-gold difference and your lane's (Summoner's Rift), from the scoreboard" },
};

/** The HUD on / off, with its hotkey. */
export function HudToggleRow() {
  const s = useApp((st) => st.settings);
  return (
    <ToggleRow
      checked={s.hudEnabled}
      onChange={(v) => update({ hudEnabled: v })}
      title="In-game HUD"
      hint={
        <>
          {tr("Build, shop and skill tips over the game")} · <Kbd>{s.hotkeyHud}</Kbd>
        </>
      }
      tip="Shop advice, core build, skill order and enemy threats, drawn passively over the game"
    />
  );
}

/** HUD size and panel opacity as local values (a preview can follow them before they're saved). */
export function useHudLook() {
  const hud = hudOf(useApp((st) => st.settings));
  const [scale, setScale] = useDebounced(hud.scale, (v) => updateHud({ scale: v }), 150);
  const [opacity, setOpacity] = useDebounced(hud.opacity, (v) => updateHud({ opacity: v }), 150);
  return { scale, setScale, opacity, setOpacity };
}

/** Look preset, size and panel opacity. */
export function HudLookRows({ look }: { look: ReturnType<typeof useHudLook> }) {
  const hud = hudOf(useApp((st) => st.settings));
  return (
    <>
      <Row
        title="Look"
        hint="How much the HUD shows"
        tip="Minimal (default): a tiny stats table (you vs the game average, next buy, skill to level). Standard: a slim panel with your next buy, what you are saving for and the skill to level. Full: every widget, titles and tips."
      >
        <Segmented<HudPreset | "custom">
          size="sm"
          label={tr("HUD preset")}
          value={activeHudPreset(hud) ?? "custom"}
          onChange={(p) => p !== "custom" && updateHud(hudPreset(p))}
          options={[
            { value: "minimal", label: "Minimal" },
            { value: "standard", label: "Standard" },
            { value: "full", label: "Full" },
            ...(activeHudPreset(hud) ? [] : [{ value: "custom" as const, label: "Custom" }]),
          ]}
        />
      </Row>
      <RangeRow title="HUD size" value={look.scale} min={HUD_SCALE.min} max={HUD_SCALE.max} step={0.05} format={pct0} onChange={look.setScale} />
      <RangeRow
        title="Panel opacity"
        hint="Only the panel fades — text and icons stay fully readable."
        value={look.opacity}
        min={HUD_OPACITY.min}
        max={HUD_OPACITY.max}
        step={0.01}
        format={pct0}
        onChange={look.setOpacity}
      />
    </>
  );
}

/** "What it shows": every HUD widget with an on/off switch and up / down arrows. */
export function HudWidgetsGroup() {
  const hud = hudOf(useApp((st) => st.settings));
  return (
    <Group title="What it shows" note="Top to bottom; use the arrows to reorder.">
      <div role="list" aria-label={tr("HUD widgets (top to bottom)")} className="sg-list">
        {hud.order.map((w, i) => (
          <div key={w} role="listitem" className="sg-row sg-toggle" data-search={tr(HUD_WIDGET_INFO[w].tip)}>
            <span className="sg-text">
              <span className="sg-title">
                {tr(HUD_WIDGET_INFO[w].label)}
                <span className="sg-tip" title={tr(HUD_WIDGET_INFO[w].tip)} role="img" aria-label={tr(HUD_WIDGET_INFO[w].tip)}>
                  <Icon name="info" size={12} />
                </span>
              </span>
              <span className="sg-hint">{tr(HUD_WIDGET_INFO[w].hint)}</span>
            </span>
            <span className="sg-control">
              <span className="hudset-order">
                <button type="button" className="btn btn-ghost btn-xs" disabled={i === 0} aria-label={tf("Move {name} up", { name: tr(HUD_WIDGET_INFO[w].label) })} onClick={() => updateHud({ order: moveWidget(hud.order, w, -1) })}>
                  ▲
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  disabled={i === hud.order.length - 1}
                  aria-label={tf("Move {name} down", { name: tr(HUD_WIDGET_INFO[w].label) })}
                  onClick={() => updateHud({ order: moveWidget(hud.order, w, 1) })}
                >
                  ▼
                </button>
              </span>
              <Toggle checked={hud[WIDGET_FLAG[w]]} onChange={(v) => updateHud({ [WIDGET_FLAG[w]]: v })} ariaLabel={tr(HUD_WIDGET_INFO[w].label)} />
            </span>
          </div>
        ))}
      </div>
    </Group>
  );
}

/** Saves `settings.hud.bench` (merged onto the latest stored value). */
export const updateBench = (patch: Partial<HudBench>) => updateHud({ bench: { ...hudOf(getState().settings).bench, ...patch } });

const BENCH_ROWS: Array<{ key: BenchKey; title: string; hint?: string }> = [
  { key: "csm", title: "CS per minute", hint: "Not shown in ARAM: Mayhem and Arena" },
  { key: "gpm", title: "Gold per minute", hint: "Item gold per minute, counted the same way for everyone" },
  { key: "kp", title: "Kill participation" },
  { key: "kda", title: "KDA" },
  { key: "vis", title: "Vision per minute", hint: "Your vision score per minute, compared with your own games only: other players' vision isn't on the scoreboard" },
];

/** The stats box (the Minimal look): which stats, how much detail, and what they're compared with. */
export function HudStatsGroup() {
  const hud = hudOf(useApp((st) => st.settings));
  const b = hud.bench;
  return (
    <Group title="Stats box" note={hud.showStats ? undefined : "Turn on Stats in What it shows to see it in game."}>
      <Row
        title="Detail"
        hint={b.mode === "simple" ? "Your number with an arrow: up when ahead, down when behind" : b.mode === "detailed" ? "You, the average and the difference" : "You and the average"}
      >
        <Segmented<BenchMode>
          size="sm"
          label={tr("Stats box detail")}
          value={b.mode}
          onChange={(mode) => updateBench({ mode })}
          options={[
            { value: "simple", label: "Simple" },
            { value: "standard", label: "Standard" },
            { value: "detailed", label: "Detailed" },
          ]}
        />
      </Row>
      <Row
        title="Compare with"
        hint={
          b.compare === "champion"
            ? "Your average on this champion in this mode, from your match history (3+ games). With fewer games, the game average."
            : "The average of the other players in this game (scoreboard)"
        }
        tip="Your champion average comes from games Nexis recorded or imported. Each stat needs 3 games with that stat; until then the box uses the game average and marks it."
      >
        <Segmented<HudBench["compare"]>
          size="sm"
          label={tr("Compare with")}
          value={b.compare}
          onChange={(compare) => updateBench({ compare })}
          options={[
            { value: "game", label: "This game" },
            { value: "champion", label: "Your champion" },
          ]}
        />
      </Row>
      {BENCH_ROWS.map((r) => (
        <ToggleRow key={r.key} sub checked={b[r.key]} onChange={(v) => updateBench({ [r.key]: v })} title={r.title} hint={r.hint} />
      ))}
    </Group>
  );
}

/** Fading while you play and what happens under the mouse. */
export function HudFadeRows() {
  const hud = hudOf(useApp((st) => st.settings));
  const [hoverOpacity, setHoverOpacity] = useDebounced(hud.hoverOpacity, (v) => updateHud({ hoverOpacity: v }), 150);
  const [idleOpacity, setIdleOpacity] = useDebounced(hud.idleOpacity, (v) => updateHud({ idleOpacity: v }), 150);
  return (
    <>
      <ToggleRow
        checked={hud.idleDim}
        onChange={(v) => updateHud({ idleDim: v })}
        title="Fade during play"
        hint="See-through while you play, full when it matters"
        tip="Mostly see-through while you play; fully visible when you're dead, have gold for your next item, see augments, or in the first 90 s"
      />
      {hud.idleDim && <RangeRow sub title="Opacity while faded" value={idleOpacity} min={HUD_IDLE_OPACITY.min} max={HUD_IDLE_OPACITY.max} step={0.05} format={pct0} onChange={setIdleOpacity} />}
      {hud.idleDim && (
        <ToggleRow
          sub
          checked={hud.hoverWake}
          onChange={(v) => updateHud({ hoverWake: v })}
          title="Show on hover"
          hint="Pointing at the faded HUD shows it in full"
          tip="Pointing at the faded HUD shows it in full. Off: it stays see-through until there's a reason to look"
        />
      )}
      <Row
        title="When your mouse is over it"
        hint={hud.hoverMode === "off" ? "The panel stays as it is." : hud.hoverMode === "fade" ? "The panel turns see-through." : "The panel hides until you move away."}
      >
        <Segmented<HudSettings["hoverMode"]>
          size="sm"
          label={tr("When your mouse is over it")}
          value={hud.hoverMode}
          onChange={(hoverMode) => updateHud({ hoverMode })}
          options={[
            { value: "off", label: "Keep" },
            { value: "fade", label: "Fade" },
            { value: "hide", label: "Hide" },
          ]}
        />
      </Row>
      {hud.hoverMode === "fade" && (
        <RangeRow sub title="Opacity on hover" value={hoverOpacity} min={HUD_HOVER_OPACITY.min} max={HUD_HOVER_OPACITY.max} step={0.05} format={pct0} onChange={setHoverOpacity} />
      )}
    </>
  );
}

export function DeathShopRow() {
  const hud = hudOf(useApp((st) => st.settings));
  return (
    <ToggleRow
      checked={hud.deathShop}
      onChange={(v) => updateHud({ deathShop: v })}
      title="Shop view while dead"
      hint="Opens the shop and your respawn time while you're dead"
      tip="While you're dead the HUD opens up with the shop first (and your respawn time), then goes back to your layout"
    />
  );
}

export function PickReminderRow() {
  const hud = hudOf(useApp((st) => st.settings));
  return (
    <ToggleRow
      checked={hud.pickReminder}
      onChange={(v) => updateHud({ pickReminder: v })}
      title="Augment pick reminder"
      hint="A short reminder to mark your augment pick"
      tip="When augment cards are detected, a reminder to mark your pick in Nexis shows for ~8 seconds"
    />
  );
}

export function LevelArrowRow() {
  const hud = hudOf(useApp((st) => st.settings));
  return (
    <ToggleRow
      checked={hud.levelArrows}
      onChange={(v) => updateHud({ levelArrows: v })}
      title="Level-up arrow on League's ability bar"
      hint="Points at the ability to level next"
      tip="When you have a skill point, a glowing arrow appears over the ability your build levels next, on the game's own bottom bar"
    />
  );
}

/** Leave Nexis out of screenshots and recordings (the backend applies it to every window). */
export function HideFromCaptureRow() {
  const on = useApp((st) => st.settings.hideFromCapture);
  return (
    <ToggleRow
      checked={on}
      onChange={(v) => update({ hideFromCapture: v })}
      title="Hide Nexis from screen recordings and screenshots"
      hint="Recorders, instant replay tools and screenshots can't capture the overlay then (that's the point). Needs Windows 10 2004 or newer."
      tip="The HUD and the Nexis window stay on your screen; only captures leave them out, so your clips show just the game. Nexis's own screen reading keeps working. On older Windows nothing changes (Diagnostics shows why)."
    />
  );
}

export function LoadingTagsRow() {
  const on = useApp((st) => st.settings.loadingTags);
  return (
    <ToggleRow
      checked={on}
      onChange={(v) => update({ loadingTags: v })}
      title="Scouting tags on the loading screen"
      hint="Each player's top tags, in the gap between the two rows of cards"
      tip="Tags like a win streak or a first game on a champion, from public OP.GG profiles. Needs web stats on."
    />
  );
}

// ------------------------------------------------------------------ screen reading

export function AugmentDetectRow() {
  const on = useApp((st) => st.settings.autoDetectAugments);
  return <ToggleRow checked={on} onChange={(v) => update({ autoDetectAugments: v })} title="Auto-detect augments" hint="Shows tier badges on the augment cards automatically" />;
}

export function DetectPicksRow() {
  const on = useApp((st) => st.settings.detectPicks);
  return (
    <ToggleRow
      checked={on}
      onChange={(v) => update({ detectPicks: v })}
      title="Detect your pick"
      hint="Marks the augment you choose"
      tip="Marks the augment you choose when only that card is left on screen (reads the screen only, never your mouse)"
    />
  );
}

export function ShopDetectRow() {
  const on = useApp((st) => st.settings.shopDetect);
  return (
    <ToggleRow
      checked={on}
      onChange={(v) => update({ shopDetect: v })}
      title="Detect the shop"
      hint="Buy advice on the HUD while League's shop is open"
      tip="Shows what to buy on the HUD while League's shop is open (reads a small part of the screen twice a second)"
    />
  );
}

/** Where the augment / stat tier badges sit, and their size. */
export function BadgeRows() {
  const s = useApp((st) => st.settings);
  const hud = hudOf(s);
  const [badge, setBadge] = useDebounced(hud.layout.badges.scale, (scale) => updateBadges({ scale }));
  return (
    <>
      <Row title="Badge position" hint="Above keeps the reroll buttons under the cards clear">
        <Segmented<"above" | "below">
          size="sm"
          label={tr("Badge position")}
          value={s.badgePlacement}
          onChange={(badgePlacement) => update({ badgePlacement })}
          options={[
            { value: "above", label: "Above cards" },
            { value: "below", label: "Below cards" },
          ]}
        />
      </Row>
      <RangeRow title="Badge size" value={badge} min={0.75} max={1.5} step={0.05} format={pct0} onChange={setBadge} />
    </>
  );
}

/** Where League's ability bar is, for the level-up arrow. */
export function AbilityBarRows() {
  const hud = hudOf(useApp((st) => st.settings));
  const [barX, setBarX] = useDebounced(hud.barX, (v) => updateHud({ barX: v }), 120);
  const [barY, setBarY] = useDebounced(hud.barY, (v) => updateHud({ barY: v }), 120);
  const [barGap, setBarGap] = useDebounced(hud.barGap, (v) => updateHud({ barGap: v }), 120);
  return (
    <>
      <RangeRow title="Ability bar: left / right" hint="Where the level-up arrow sits" value={barX} min={BAR.x.min} max={BAR.x.max} step={0.001} format={pct1} onChange={setBarX} />
      <RangeRow title="Ability bar: up / down" value={barY} min={BAR.y.min} max={BAR.y.max} step={0.001} format={pct1} onChange={setBarY} />
      <RangeRow title="Ability bar: spacing" hint="Match League's HUD scale (Settings → Interface)." value={barGap} min={BAR.gap.min} max={BAR.gap.max} step={0.001} format={pct1} onChange={setBarGap} />
      {isTauri && (
        <Row title="Line up on the game screen" hint="Shows the arrows in game while you adjust them">
          <button type="button" className="btn btn-sm" onClick={() => void setHudPreview(true)}>
            {tr("Line up on the game screen")}
          </button>
        </Row>
      )}
    </>
  );
}

// ------------------------------------------------------------------ client & more

/** What opens in champ select: the pick bar, the full overlay or nothing. */
export function ChampSelectRow() {
  const s = useApp((st) => st.settings);
  return (
    <Row
      title="In champ select"
      hint={!s.autoShowChampSelect ? "Nothing opens; use the hotkey when you want it." : s.champSelectFull ? "Opens the full overlay with the pick helper." : "A slim bar over the client with your best picks."}
      tip="Pick bar: a slim bar over the League client with your pick and the best ones you can still get. Click a champion (or Expand, or the hotkey) to open the full overlay."
    >
      <Segmented<"off" | "compact" | "full">
        size="sm"
        label={tr("In champ select")}
        value={!s.autoShowChampSelect ? "off" : s.champSelectFull ? "full" : "compact"}
        onChange={(v) => update({ autoShowChampSelect: v !== "off", champSelectFull: v === "full" })}
        options={[
          { value: "compact", label: "Pick bar" },
          { value: "full", label: "Full overlay" },
          { value: "off", label: "Don't open" },
        ]}
      />
    </Row>
  );
}

export function PostGameRow() {
  const on = useApp((st) => st.settings.showPostGame);
  return <ToggleRow checked={on} onChange={(v) => update({ showPostGame: v })} title="Open the post-game summary automatically" hint="When a game ends. Off: open it any time from Last game in the top bar." />;
}

/** Optional Discord status. Needs the user's own (free) Discord application ID. */
export function DiscordRows() {
  const d = useApp((st) => st.settings.discord);
  const [id, setId] = useState(d.appId);
  const valid = validDiscordAppId(id);
  return (
    <>
      <ToggleRow
        checked={d.enabled}
        onChange={(v) => update({ discord: { ...getState().settings.discord, enabled: v } })}
        title="Show on Discord"
        hint="“Playing Ahri · ARAM: Mayhem” on your profile"
        tip="Your Discord profile shows “Playing Ahri · ARAM: Mayhem” during games and champ select. Off by default; only talks to the Discord app on this PC."
      />
      <Row
        title="Discord application ID"
        hint={id && !valid ? <span className="err">{tr("That doesn't look like an application ID (15–22 digits).")}</span> : "One-time setup, see the tip"}
        tip="One-time setup: open discord.com/developers/applications, click New Application, name it “Nexis Overlay”, then copy its Application ID here."
      >
        <input
          className="input sg-input"
          value={id}
          onChange={(e) => setId(e.target.value)}
          onBlur={() => update({ discord: { ...getState().settings.discord, appId: id.trim() } })}
          placeholder={`${tr("e.g.")} 1234567890123456789`}
          aria-label="Discord application ID"
          inputMode="numeric"
          spellCheck={false}
        />
      </Row>
    </>
  );
}

export function DiscordGroup() {
  return (
    <Group title="Discord status">
      <DiscordRows />
    </Group>
  );
}
