import { useContext, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { t as tx } from "../i18n";
import { LANGUAGES, tf, t as tr, type Lang } from "../i18n";
import {
  DEFAULT_SETTINGS,
  DEFAULT_THEME,
  KNOWN_HOTKEY_CONFLICTS,
  MODE_LABEL,
  THEME_PRESETS,
  effectiveMode,
  actions,
  getState,
  useApp,
  type Settings,
  type ThemePreset,
  type ThemeSettings,
} from "../app/store";
import type { Playstyle } from "../engine/types";
import { getAppInfo, getAutostart, isTauri, type AppInfo, openUrl, setAutostart, setHudEdit, setHudPreview } from "../bridge";
import { Card, Kbd, Pill, Segmented, Toggle } from "../ui/controls";
import { showOnboarding } from "../ui/Onboarding";
import { toast } from "../ui/Toasts";
import { WindowSettings } from "../ui/WindowControls";
import { Dropdown } from "../ui/Dropdown";
import "./settings.css";
import { LogoMark } from "../ui/TopBar";
import { PLAYSTYLES, displayPatch, gold } from "../ui/format";
import { Icon, type IconName } from "../ui/icons";
import { HudCard, hudHasContent, sampleHudModel, useHudModel } from "./MiniHud";
import { useLeagueClientConnected } from "../ui/ImportToLeague";
import { DetectionTest, DiagnosticsSection, GamePreviewToggle } from "./Diagnostics";
import {
  Advanced,
  Block,
  GoToSectionCtx,
  Group,
  RangeRow,
  ResetZone,
  Row,
  SearchingCtx,
  SectionHead,
  ToggleRow,
  onSettingsSection,
  takePendingSection,
  type SettingsSection,
} from "./settingsUi";
import { KofiMark } from "../ui/KofiMark";
import { BAR, HUD_DEFAULTS, HUD_HOVER_OPACITY, HUD_IDLE_OPACITY, HUD_OPACITY, HUD_POSITIONS, HUD_SCALE, WIDGET_FLAG, activeHudPreset, hudFrac, hudOf, hudPreset, moveWidget, presetFrac, type HudPosition, type HudPreset, type HudSettings, type HudWidget } from "./hudSettings";

const update = (patch: Partial<Settings>) => void actions.updateSettings(patch);
const updateTheme = (patch: Partial<ThemeSettings>) => void actions.updateTheme(patch);

/** Local value that commits shortly after the user stops changing it (every save re-registers hotkeys). */
function useDebounced<T>(value: T, commit: (v: T) => void, ms = 200): [T, (v: T) => void] {
  const [local, setLocal] = useState(value);
  const timer = useRef<number | undefined>(undefined);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => setLocal(value), [value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const change = (v: T) => {
    setLocal(v);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => commitRef.current(v), ms);
  };
  return [local, change];
}

const setVar = (k: string, v: string) => document.documentElement.style.setProperty(k, v);

// ------------------------------------------------------------------ keybinds

type HotkeyField = "hotkeyToggle" | "hotkeyScan" | "hotkeyHud" | "hotkeyHudEdit";

const CODE_NAMES: Record<string, string> = {
  Space: "Space",
  Tab: "Tab",
  Enter: "Enter",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Insert: "Insert",
  Delete: "Delete",
  PrintScreen: "PrintScreen",
  Pause: "Pause",
  NumpadAdd: "NumAdd",
  NumpadSubtract: "NumSubtract",
  NumpadMultiply: "NumMultiply",
  NumpadDivide: "NumDivide",
  NumpadDecimal: "NumDecimal",
  NumpadEnter: "NumEnter",
};

/** Turn a keydown into a Tauri accelerator string ("Ctrl+Shift+Space"). */
function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `Num${code.slice(6)}`;
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
  return CODE_NAMES[code] ?? null;
}

type RecordResult = { combo: string } | { error: string } | null;

function recordCombo(e: KeyboardEvent): RecordResult {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph", "OS"].includes(e.key)) return null;
  const key = keyName(e.code);
  if (!key) return { error: tf("“{key}” can't be used in a shortcut", { key: e.key }) };
  const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter((m): m is string => !!m);
  // F-keys and the backquote key (`) work alone; anything else needs a modifier.
  if (!mods.length && !/^F\d+$/.test(key) && key !== "`") return { error: tr("Add Ctrl, Alt or Shift (F-keys and ` work alone)") };
  return { combo: [...mods, key].join("+") };
}

function KeybindRow({ field, label, hint, value, others }: { field: HotkeyField; label: string; hint: string; value: string; others: string[] }) {
  const [recording, setRecording] = useState(false);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const btn = useRef<HTMLButtonElement>(null);

  const start = () => {
    if (recording) return;
    setRecording(true);
    setPreview("");
    setError("");
    void actions.suspendHotkeys(true);
  };
  const stop = async (combo?: string) => {
    if (!recording) return;
    setRecording(false);
    setPreview("");
    const changed = combo !== undefined && combo !== value;
    if (changed) await actions.updateSettings({ [field]: combo });
    await actions.suspendHotkeys(false);
    btn.current?.blur();
    if (changed) announceHotkey(label, combo, others);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey) return void stop();
    if (e.key === "Backspace" && !e.ctrlKey && !e.altKey && !e.shiftKey) return void stop("");
    const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean).join("+");
    const r = recordCombo(e);
    if (!r) {
      setPreview(mods ? `${mods}+…` : "");
      return;
    }
    if ("error" in r) {
      setError(r.error);
      return;
    }
    void stop(r.combo);
  };

  const conflict = value ? KNOWN_HOTKEY_CONFLICTS[value] : undefined;
  const dup = value && others.includes(value);

  return (
    <Row
      title={label}
      hint={
        recording && error ? (
          <span className="warn-text">{error}</span>
        ) : !recording && dup ? (
          <span className="err">{tx("Same shortcut as another action")}</span>
        ) : !recording && conflict ? (
          <span className="warn-text">{tf("May clash with {what}", { what: conflict })}</span>
        ) : (
          hint
        )
      }
    >
      <button
        ref={btn}
        type="button"
        className={`kb-btn ${recording ? "recording" : ""} ${dup ? "kb-dup" : conflict ? "kb-warn" : ""}`}
        onClick={start}
        onKeyDown={onKeyDown}
        onBlur={() => void stop()}
        aria-label={`${tr(label)}: ${value || tr("not set")}. ${tr("Click to change.")}`}
      >
        {recording ? <span className="kb-rec">{preview || tr("Press keys…")}</span> : <Kbd>{value}</Kbd>}
      </button>
    </Row>
  );
}

/** Feedback after a shortcut changes: saved, disabled, or a (possible) conflict. */
function announceHotkey(label: string, combo: string, others: string[]) {
  const id = "hotkey";
  if (!combo) return void toast(`${tr(label)}: ${tr("shortcut disabled")}`, "info", { id });
  const errors = getState().hotkeyErrors;
  if (errors.length) return void toast(tf("Couldn't register {combo}", { combo }), "bad", { id, detail: errors[0] });
  if (others.includes(combo))
    return void toast(tf("{combo} is already used by another action", { combo }), "warn", { id, detail: tr("Pick a different combination so both keep working.") });
  const clash = KNOWN_HOTKEY_CONFLICTS[combo];
  if (clash) return void toast(tf("Saved, but {combo} may clash with {what}", { combo, what: clash }), "warn", { id });
  toast(`${tr(label)}: ${combo}`, "good", { id, detail: tr("Shortcut saved") });
}

function HotkeysSection() {
  const s = useApp((st) => st.settings);
  const errors = useApp((st) => st.hotkeyErrors);
  const all: Record<HotkeyField, string> = { hotkeyToggle: s.hotkeyToggle, hotkeyScan: s.hotkeyScan, hotkeyHud: s.hotkeyHud, hotkeyHudEdit: s.hotkeyHudEdit };
  const others = (f: HotkeyField) => (Object.keys(all) as HotkeyField[]).filter((k) => k !== f).map((k) => all[k]);
  const isDefault = (Object.keys(all) as HotkeyField[]).every((k) => all[k] === DEFAULT_SETTINGS[k]);
  const mine = new Set(Object.values(all));
  return (
    <>
      <SectionHead title="Hotkeys" sub="Global shortcuts that also work in game." />
      <Group
        title="Shortcuts"
        note={
          <>
            {tr("Click a shortcut and press the new combination.")} <Kbd>Esc</Kbd> {tr("cancels,")} <Kbd>Backspace</Kbd> {tr("disables it.")}
          </>
        }
      >
        <KeybindRow field="hotkeyToggle" label="Show / hide overlay" hint="Opens this window over the game" value={s.hotkeyToggle} others={others("hotkeyToggle")} />
        <KeybindRow field="hotkeyScan" label="Scan augments" hint="Reads the augment cards on screen" value={s.hotkeyScan} others={others("hotkeyScan")} />
        <KeybindRow field="hotkeyHud" label="Toggle in-game HUD" hint="Shows / hides the passive layer" value={s.hotkeyHud} others={others("hotkeyHud")} />
        <KeybindRow field="hotkeyHudEdit" label="Edit HUD layout" hint="Drag / resize the mini HUD in game · Esc finishes" value={s.hotkeyHudEdit} others={others("hotkeyHudEdit")} />
        {errors.length > 0 && (
          <Block>
            <div className="warn">
              <Icon name="warning" size={16} />
              <div>
                {errors.map((e, i) => (
                  <div key={i}>{e}</div>
                ))}
              </div>
            </div>
          </Block>
        )}
      </Group>
      <Advanced label="Shortcuts to avoid">
        <Block search="Shortcuts to avoid">
          <p className="sg-hint no-margin">{tr("Shortcuts are global, so avoid League binds (Alt+Q/W/E, Ctrl+Q/W/E/R) and other overlays.")}</p>
          <ul className="ref conflicts">
            {Object.entries(KNOWN_HOTKEY_CONFLICTS).map(([combo, what]) => (
              <li key={combo} className={mine.has(combo) ? "is-hit" : ""}>
                <Kbd>{combo}</Kbd>
                <span className="dim small">{what}</span>
              </li>
            ))}
          </ul>
        </Block>
      </Advanced>
      <ResetZone>
        <Row title="Reset shortcuts" hint="Puts all four shortcuts back to their defaults">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={isDefault}
            onClick={() =>
              void actions
                .updateSettings({
                  hotkeyToggle: DEFAULT_SETTINGS.hotkeyToggle,
                  hotkeyScan: DEFAULT_SETTINGS.hotkeyScan,
                  hotkeyHud: DEFAULT_SETTINGS.hotkeyHud,
                  hotkeyHudEdit: DEFAULT_SETTINGS.hotkeyHudEdit,
                })
                .then(() => {
                  const errors = getState().hotkeyErrors;
                  if (errors.length) toast(tr("Couldn't register the default shortcuts"), "bad", { id: "hotkey", detail: errors[0] });
                  else toast(tr("Shortcuts reset to defaults"), "good", { id: "hotkey" });
                })
            }
          >
            {tr("Reset to defaults")}
          </button>
        </Row>
      </ResetZone>
    </>
  );
}

// ------------------------------------------------------------------ inputs

function TextSetting({ value, placeholder, onCommit, mono, label }: { value: string; placeholder: string; onCommit: (v: string) => void; mono?: boolean; label: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft.trim() !== value && onCommit(draft.trim());
  return (
    <input
      className={`input ${mono ? "mono" : ""}`}
      value={draft}
      placeholder={placeholder}
      spellCheck={false}
      aria-label={tr(label)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

const pct0 = (v: number) => `${Math.round(v * 100)}%`;
const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`;
const signedPct = (v: number) => `${v > 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;

// ------------------------------------------------------------------ appearance

function ThemeSwatch({ id, active, onPick }: { id: ThemePreset; active: boolean; onPick: () => void }) {
  const p = THEME_PRESETS[id];
  const style = {
    "--sw-bg": `rgb(${p.bg})`,
    "--sw-panel": `rgb(${p.panel})`,
    "--sw-text": p.text,
    "--sw-muted": p.muted,
    "--sw-accent": p.accent,
    "--sw-accent2": p.accent2,
  } as CSSProperties;
  return (
    <button type="button" className={`swatch ${active ? "active" : ""}`} onClick={onPick} aria-pressed={active} style={style}>
      <span className="sw-preview">
        <span className="sw-top">
          <i className="sw-dot" />
          <i className="sw-line" />
        </span>
        <span className="sw-body">
          <span className="sw-nav">
            <i />
            <i />
            <i />
          </span>
          <span className="sw-cards">
            <span className="sw-card">
              <i className="sw-accent" />
              <i className="sw-text" />
              <i className="sw-text short" />
            </span>
            <span className="sw-card">
              <i className="sw-accent2" />
              <i className="sw-text" />
            </span>
          </span>
        </span>
      </span>
      <span className="sw-label">
        {p.label}
        {active && <Icon name="check" size={13} strokeWidth={2.6} />}
      </span>
    </button>
  );
}

function AppearanceSection() {
  const s = useApp((st) => st.settings);
  const t = s.theme;
  const preset = THEME_PRESETS[t.preset];
  const [scale, setScale] = useDebounced(t.scale, (v) => updateTheme({ scale: v }));
  const [radius, setRadius] = useDebounced(t.radius, (v) => updateTheme({ radius: v }));
  const [opacity, setOpacity] = useDebounced(s.opacity, (v) => update({ opacity: v }));
  const [accent, setAccent] = useDebounced(t.accent || preset.accent, (v) => updateTheme({ accent: v.toLowerCase() === preset.accent.toLowerCase() ? "" : v }), 150);

  return (
    <>
      <SectionHead title="Appearance" sub="Theme, size and the Nexis window." />
      <Group title="Theme">
        <Block search="Theme colors">
          <div className="swatches">
            {(Object.keys(THEME_PRESETS) as ThemePreset[]).map((id) => (
              <ThemeSwatch key={id} id={id} active={t.preset === id} onPick={() => updateTheme({ preset: id })} />
            ))}
          </div>
        </Block>
        <Row title="Accent color" hint={t.accent ? tr("Custom accent") : tf("{theme} default", { theme: preset.label })}>
          <span className="accent-controls">
            <label className="color-pick" style={{ background: accent }}>
              <input
                type="color"
                value={accent}
                onChange={(e) => {
                  setVar("--accent", e.target.value);
                  setAccent(e.target.value);
                }}
                aria-label={tr("Accent color")}
              />
            </label>
            <code className="tnum">{accent.toUpperCase()}</code>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!t.accent} onClick={() => updateTheme({ accent: "" })}>
              {tr("Reset to preset")}
            </button>
          </span>
        </Row>
      </Group>
      <Group title="Size">
        <RangeRow
          title="UI scale"
          hint="Makes everything in Nexis bigger or smaller"
          value={scale}
          min={0.85}
          max={1.25}
          step={0.05}
          format={pct0}
          onChange={(v) => {
            setVar("--ui-scale", String(v));
            setScale(v);
          }}
        />
        <Row title="Density" hint="Compact fits more on screen">
          <Segmented<ThemeSettings["density"]>
            size="sm"
            label="Density"
            value={t.density}
            onChange={(density) => updateTheme({ density })}
            options={[
              { value: "comfortable", label: "Comfortable" },
              { value: "compact", label: "Compact" },
            ]}
          />
        </Row>
      </Group>
      <Group title="Window" className="sg-window">
        <WindowSettings />
      </Group>
      <Advanced>
        <RangeRow
          title="Corner radius"
          hint="Roundness of cards and buttons"
          value={radius}
          min={6}
          max={20}
          step={1}
          format={(v) => `${v}px`}
          onChange={(v) => {
            setVar("--radius", `${v}px`);
            setRadius(v);
          }}
        />
        <ToggleRow
          checked={s.seeThroughWindow}
          onChange={(v) => {
            void update({ seeThroughWindow: v });
            toast(tr("Restart Nexis to apply"), "info", {
              detail: tr(v ? "The window will be see-through (uses more GPU; the mouse can feel less smooth over it)." : "The window will be solid (smoothest)."),
            });
          }}
          title="See-through window"
          hint="Lets the game show through. Applies after a restart"
          tip="Lets the game show through the overlay. Uses more GPU, and on some PCs the mouse feels less smooth over it. Applies after a restart."
        />
        {s.seeThroughWindow && (
          <RangeRow
            sub
            title="Background opacity"
            hint="Lower values let the game show through the glass."
            value={opacity}
            min={0.6}
            max={1}
            step={0.01}
            format={pct0}
            onChange={(v) => {
              setVar("--opacity", String(v));
              setOpacity(v);
            }}
          />
        )}
      </Advanced>
      <ResetZone>
        <Row title="Reset appearance" hint="Theme, accent, scale, density and corners back to defaults">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              void actions.updateSettings({ theme: { ...DEFAULT_THEME, badgeScale: t.badgeScale }, opacity: DEFAULT_SETTINGS.opacity });
              toast(tr("Appearance reset to defaults"), "good", { id: "appearance", detail: tf("{theme} theme, 100% scale", { theme: THEME_PRESETS[DEFAULT_THEME.preset].label }) });
            }}
          >
            {tr("Reset appearance")}
          </button>
        </Row>
      </ResetZone>
    </>
  );
}

// ------------------------------------------------------------------ in-game HUD

/** Saves `settings.hud` (merged onto the latest stored value). */
const updateHud = (patch: Partial<HudSettings>) => void actions.updateSettings({ hud: { ...hudOf(getState().settings), ...patch } });
/** Tier badge position / size (part of the HUD layout, like in the on-screen editor). */
const updateBadges = (patch: Partial<HudSettings["layout"]["badges"]>) => {
  const h = hudOf(getState().settings);
  updateHud({ layout: { ...h.layout, badges: { ...h.layout.badges, ...patch } } });
};
/** The HUD with the badges back at their default spot (size kept). */
const badgeOffsetReset = (): HudSettings => {
  const h = hudOf(getState().settings);
  return { ...h, layout: { ...h.layout, badges: { ...h.layout.badges, dx: 0, dy: 0 } } };
};

const HUD_WIDGET_INFO: Record<HudWidget, { label: string; hint: string; tip: string }> = {
  shop: { label: "Shop", hint: "Your next buy and what you're saving for", tip: "What to buy on your next back and what you're saving for (falls back to the next build item)" },
  path: { label: "Core build", hint: "Your six core items, the next one highlighted", tip: "Your six core items, owned ones checked off, the next one highlighted" },
  skill: { label: "Skill order", hint: "Max order and the next ability to level", tip: "Max order — and the next ability to level when a skill point is free" },
  threats: { label: "Enemy damage & threats", hint: "AD / AP split and flags like healing or tanks", tip: "AD / AP / true damage split, plus flags like healing, tanks or heavy CC" },
  augments: { label: "Augments", hint: "The augments you've taken this game", tip: "The augments you've taken this game (ARAM: Mayhem / Arena)" },
  stats: { label: "Stats (you vs average)", hint: "CS, gold, kill share and KDA vs the game", tip: "A small table: CS/min, gold/min, kill participation, KDA and level against the game average, plus next buy and skill to level" },
  farm: { label: "Farming (CS/min)", hint: "Your CS per minute, green when on pace", tip: "Your CS per minute — green at 7+ for lanes, 6+ for jungle on Summoner's Rift" },
  power: { label: "Team power", hint: "Team and lane item-gold difference", tip: "Team item-gold difference and your lane's (Summoner's Rift), from the scoreboard" },
};

/** Approximate on-screen width of the HUD (% of a 16:9 screen) for the position sketch. */
const hudWidthPct = (h: HudSettings) => (h.collapsed ? 5.5 : h.compact ? 9.5 : 14) * h.scale;

function HudSection() {
  const s = useApp((st) => st.settings);
  const data = useApp((st) => st.data);
  const go = useContext(GoToSectionCtx);
  const hud = hudOf(s);
  const live = useHudModel();
  const [scale, setScale] = useDebounced(hud.scale, (v) => updateHud({ scale: v }), 150);
  const [opacity, setOpacity] = useDebounced(hud.opacity, (v) => updateHud({ opacity: v }), 150);
  const [hoverOpacity, setHoverOpacity] = useDebounced(hud.hoverOpacity, (v) => updateHud({ hoverOpacity: v }), 150);
  const [idleOpacity, setIdleOpacity] = useDebounced(hud.idleOpacity, (v) => updateHud({ idleOpacity: v }), 150);
  const view: HudSettings = { ...hud, scale, opacity };
  const usingLive = hudHasContent({ ...hud, collapsed: false }, live) && (live.path.length > 0 || !!live.next || !!live.shop);
  const model = usingLive ? live : sampleHudModel(data);
  const anyWidget = hud.order.some((w) => hud[WIDGET_FLAG[w]]);
  // One live preview: inline at the top on narrow windows, in a column beside the settings that
  // stays in view while you scroll on wide ones (CSS picks which one shows).
  const stage = (
    <div className="hudset-stage nl-tokens" aria-label="HUD preview">
      <span className="hudset-stage-tag">{tr(usingLive ? "Preview · your current game" : "Preview · sample build")}</span>
      {anyWidget || hud.collapsed ? (
        <HudCard hud={view} model={model} hotkey={s.hotkeyToggle} inline />
      ) : (
        <span className="hudset-empty">{tx("All widgets are off \u2014 turn one on below to show the HUD in game.")}</span>
      )}
    </div>
  );

  return (
    <div className="hudset-layout">
      <div className="hudset-main">
      <SectionHead title="In-game HUD" sub="The small panel Nexis draws over your game." />
      <Group title="HUD">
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
        <Block search="HUD preview" className={`hudset-inline ${s.hudEnabled ? "" : "is-off"}`}>
          {stage}
        </Block>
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
        <RangeRow title="HUD size" value={scale} min={HUD_SCALE.min} max={HUD_SCALE.max} step={0.05} format={pct0} onChange={setScale} />
        <RangeRow
          title="Panel opacity"
          hint="Only the panel fades — text and icons stay fully readable."
          value={opacity}
          min={HUD_OPACITY.min}
          max={HUD_OPACITY.max}
          step={0.01}
          format={pct0}
          onChange={setOpacity}
        />
        <Row title="Position" hint="Drag the HUD anywhere in game, or pick a corner">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => go("detection")}>
            {tr("Detection & layout")}
            <Icon name="chevron" size={13} />
          </button>
        </Row>
      </Group>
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
                <Toggle checked={hud[WIDGET_FLAG[w]]} onChange={(v) => updateHud({ [WIDGET_FLAG[w]]: v })} />
              </span>
            </div>
          ))}
        </div>
      </Group>
      <Group title="Behavior">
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
          hint={
            hud.hoverMode === "off"
              ? "The panel stays as it is."
              : hud.hoverMode === "fade"
                ? "The panel turns see-through."
                : "The panel hides until you move away."
          }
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
        <ToggleRow
          checked={hud.deathShop}
          onChange={(v) => updateHud({ deathShop: v })}
          title="Shop view while dead"
          hint="Opens the shop and your respawn time while you're dead"
          tip="While you're dead the HUD opens up with the shop first (and your respawn time), then goes back to your layout"
        />
        <ToggleRow
          checked={hud.pickReminder}
          onChange={(v) => updateHud({ pickReminder: v })}
          title="Augment pick reminder"
          hint="A short reminder to mark your augment pick"
          tip="When augment cards are detected, a reminder to mark your pick in Nexis shows for ~8 seconds"
        />
        <ToggleRow
          checked={hud.levelArrows}
          onChange={(v) => updateHud({ levelArrows: v })}
          title="Level-up arrow on League's ability bar"
          hint="Points at the ability to level next"
          tip="When you have a skill point, a glowing arrow appears over the ability your build levels next, on the game's own bottom bar"
        />
      </Group>
      <Advanced>
        <ToggleRow
          checked={s.hudPerMode}
          onChange={(v) => void actions.updateSettings({ hudPerMode: v, ...(v ? {} : { hudByMode: {} }) })}
          title="Separate layout per mode"
          hint={
            s.hudPerMode
              ? tf("You're editing the {mode} layout.", { mode: MODE_LABEL[effectiveMode(getState())] })
              : "Mayhem, ARAM, Arena and Rift each keep their own HUD"
          }
          tip="Give Mayhem, ARAM, Arena and Rift their own HUD position and widgets"
        />
        <ToggleRow checked={hud.showTips} onChange={(v) => updateHud({ showTips: v })} title="Show tips" hint="Why each item is suggested, and the game phase" tip="Shop tips, why each item is suggested and the game phase on the HUD" />
        <ToggleRow checked={hud.collapsed} onChange={(v) => updateHud({ collapsed: v })} title="Collapse to a pill" hint="Just the next buy (and a skill point reminder) in a tiny pill" />
        <ToggleRow checked={hud.compact} onChange={(v) => updateHud({ compact: v })} title="Compact" hint="Icons only — a narrow strip with no labels" />
        <ToggleRow
          checked={hud.showHint}
          onChange={(v) => updateHud({ showHint: v })}
          title="Full-view hint"
          hint={
            <>
              {tr("A small")} <Kbd>{s.hotkeyToggle}</Kbd> {tr("reminder at the bottom of the HUD")}
            </>
          }
        />
      </Advanced>
      <ResetZone>
        <Row title="Reset HUD" hint="Look, widgets, position and fading back to defaults">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void actions.updateSettings({ hud: { ...HUD_DEFAULTS, order: [...HUD_DEFAULTS.order] } })}>
            {tr("Reset HUD to defaults")}
          </button>
        </Row>
      </ResetZone>
      </div>
      <aside className={`hudset-aside ${s.hudEnabled ? "" : "is-off"}`} aria-label={tr("HUD preview")}>
        <span className="hudset-aside-title">{tr("Live preview")}</span>
        {stage}
        <span className="hudset-aside-note">{tr("Updates as you change settings")}</span>
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------ detection & layout

function HudPositionPicker() {
  const s = useApp((st) => st.settings);
  const hud = hudOf(s);
  const frac = hudFrac(hud);
  const custom = hud.x !== null;
  const pick = (position: HudPosition) => updateHud({ position, x: null, y: null });
  return (
    <div className="hudset-screen" aria-label={tr("HUD position on screen")}>
      <span className="hudset-game g-score" />
      <span className="hudset-game g-chat" />
      <span className="hudset-game g-bar" />
      <span className="hudset-game g-map" />
      {HUD_POSITIONS.map((p) => {
        const f = presetFrac(p.value);
        const here = Math.abs(f.x - frac.x) < 0.02 && Math.abs(f.y - frac.y) < 0.02;
        if (here) return null;
        return (
          <button
            key={p.value}
            type="button"
            aria-label={`${tr("Move the HUD")}: ${tr(p.label)}`}
            title={tr(p.label)}
            className="hudset-spot hudset-preset"
            style={{ "--fx": String(f.x), "--fy": String(f.y), width: `${hudWidthPct(hud)}%` } as CSSProperties}
            onClick={() => pick(p.value)}
          >
            <span>{tr(p.label)}</span>
          </button>
        );
      })}
      <span
        className={`hudset-spot active ${hud.collapsed ? "is-pill" : ""}`}
        style={{ "--fx": String(frac.x), "--fy": String(frac.y), width: `${hudWidthPct(hud)}%`, "--hud-a": String(hud.opacity) } as CSSProperties}
        title={tr((custom ? "Your custom position" : HUD_POSITIONS.find((p) => p.value === hud.position)?.label) ?? "")}
      >
        <span className="hudset-skel">
          <i />
          <i />
          <i />
          <i />
        </span>
      </span>
    </div>
  );
}

function DetectionSection() {
  const s = useApp((st) => st.settings);
  const hud = hudOf(s);
  const [region, setRegion] = useDebounced(s.scanRegion, (scanRegion) => update({ scanRegion }));
  const [offset, setOffset] = useDebounced(hud.layout.badges.dy, (dy) => updateBadges({ dy }));
  const [badge, setBadge] = useDebounced(hud.layout.badges.scale, (scale) => updateBadges({ scale }));
  const [barX, setBarX] = useDebounced(hud.barX, (v) => updateHud({ barX: v }), 120);
  const [barY, setBarY] = useDebounced(hud.barY, (v) => updateHud({ barY: v }), 120);
  const [barGap, setBarGap] = useDebounced(hud.barGap, (v) => updateHud({ barGap: v }), 120);
  const setR = (k: keyof Settings["scanRegion"], v: number) => {
    const next = { ...region, [k]: v };
    next.w = Math.min(next.w, 1 - next.x);
    next.h = Math.min(next.h, 1 - next.y);
    setRegion(next);
  };
  const edit = () => {
    void setHudEdit(true, true);
    if (!isTauri) toast(tr("Layout editing runs in the desktop app"), "info", { detail: tr("Open the HUD view (?view=hud) to try it in a browser.") });
  };

  return (
    <>
      <SectionHead title="Detection & layout" sub="What Nexis reads from your screen, and where things go." />
      <Group title="Screen reading" note="Nexis only looks at your screen: no game memory, no mouse or keyboard input.">
        <ToggleRow checked={s.autoDetectAugments} onChange={(v) => update({ autoDetectAugments: v })} title="Auto-detect augments" hint="Shows tier badges on the augment cards automatically" />
        <ToggleRow
          checked={s.detectPicks}
          onChange={(v) => update({ detectPicks: v })}
          title="Detect your pick"
          hint="Marks the augment you choose"
          tip="Marks the augment you choose when only that card is left on screen (reads the screen only, never your mouse)"
        />
        <ToggleRow
          checked={s.shopDetect}
          onChange={(v) => update({ shopDetect: v })}
          title="Detect the shop"
          hint="Buy advice on the HUD while League's shop is open"
          tip="Shows what to buy on the HUD while League's shop is open (reads a small part of the screen twice a second)"
        />
      </Group>
      <Group title="HUD position">
        <Block search="HUD position on screen Move the HUD" className={s.hudEnabled ? "" : "is-off"}>
          <HudPositionPicker />
        </Block>
        <Row
          title="Edit layout in game"
          hint={
            <>
              {tr("Drag every overlay piece on screen: HUD, augment badges, level-up arrow, notices")} · <Kbd>{s.hotkeyHudEdit || "—"}</Kbd>
            </>
          }
          tip="Or press the Edit HUD layout hotkey in game. Every piece gets a frame: drag it anywhere (it snaps to the edges, the center and the other pieces; hold Alt to move freely), resize it from the corner, nudge it with the arrow keys. Done or Esc saves and makes the overlay click-through again."
        >
          <button type="button" className="btn btn-primary btn-sm" onClick={edit}>
            <Icon name="spark" size={14} />
            {tr("Edit layout in game")}
          </button>
        </Row>
      </Group>
      <Group title="Augment tier badges">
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
      </Group>
      <Group title="Test detection">
        <Block search="Test augment detection calibration">
          <DetectionTest />
        </Block>
        <GamePreviewToggle />
      </Group>
      <Advanced label="Advanced: scan region & positions">
        <RangeRow title="Region left" value={region.x} min={0} max={0.9} step={0.005} format={pct0} onChange={(v) => setR("x", v)} />
        <RangeRow title="Region top" value={region.y} min={0} max={0.9} step={0.005} format={pct0} onChange={(v) => setR("y", v)} />
        <RangeRow title="Region width" value={region.w} min={0.1} max={1} step={0.005} format={pct0} onChange={(v) => setR("w", v)} />
        <RangeRow title="Region height" value={region.h} min={0.1} max={1} step={0.005} format={pct0} onChange={(v) => setR("h", v)} />
        <Block search="Augment scan region preview">
          <div className="sg-region">
            <div className="screen" aria-label={tr("Scan region preview")}>
              <div className="screen-cards">
                <span />
                <span />
                <span />
              </div>
              <div className="screen-rect" style={{ left: pct0(region.x), top: pct0(region.y), width: pct0(region.w), height: pct0(region.h) }} />
            </div>
            <span className="sg-hint">{tx("Part of your screen captured when scanning. The three cards mark where augments appear.")}</span>
          </div>
        </Block>
        <RangeRow title="Badge vertical offset" hint="Nudge the badges if they overlap the cards at your resolution." value={offset} min={-0.1} max={0.1} step={0.0025} format={signedPct} onChange={setOffset} />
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
      </Advanced>
      <ResetZone>
        <Row title="Reset scan region" hint="Back to the default capture area">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => update({ scanRegion: DEFAULT_SETTINGS.scanRegion })}>
            {tr("Reset region")}
          </button>
        </Row>
        <Row title="Reset region & badge offset" hint="Scan region and badge offset back to defaults">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void actions.updateSettings({ scanRegion: DEFAULT_SETTINGS.scanRegion, hud: badgeOffsetReset() })}>
            {tx("Reset region & offset")}
          </button>
        </Row>
      </ResetZone>
    </>
  );
}

// ------------------------------------------------------------------ general / data / about

function AutostartToggle() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    void getAutostart().then(setOn, () => setOn(null));
  }, []);
  if (on === null) return null; // browser preview / not available
  return (
    <ToggleRow
      checked={on}
      onChange={(v) => void setAutostart(v).then(setOn, (e) => toast(`${tr("Couldn't change Launch with Windows")}: ${String(e)}`, "warn"))}
      title="Launch with Windows"
      hint="Starts Nexis when Windows starts"
      tip="Adds Nexis to your Windows startup apps (removed again when you turn this off)"
    />
  );
}

function GeneralSection() {
  const s = useApp((st) => st.settings);
  const [startGold, setStartGold] = useDebounced(s.startGold, (v) => update({ startGold: v }));
  return (
    <>
      <SectionHead title="General" sub="When Nexis opens, language and the League client." />
      <Group title="Overlay behavior">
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
        <ToggleRow
          checked={s.autoHideInGame}
          onChange={(v) => update({ autoHideInGame: v })}
          title="Hide when the game starts"
          hint={
            <>
              {tr("Reopen any time with")} <Kbd>{s.hotkeyToggle}</Kbd>
            </>
          }
        />
        <ToggleRow checked={s.showPostGame} onChange={(v) => update({ showPostGame: v })} title="Post-game summary" hint="Opens a short recap of your game when it ends" />
        <ToggleRow
          checked={s.alwaysOnTop}
          onChange={(v) => update({ alwaysOnTop: v })}
          title="Keep Nexis on top"
          hint="Stays above other windows"
          tip="Keeps the Nexis window above all other windows. Off: it behaves like a normal window and goes behind whatever you click (the in-game HUD always stays over the game)."
        />
        <ToggleRow checked={s.startHidden} onChange={(v) => update({ startHidden: v })} title="Start hidden in the tray" hint="Launch quietly; open with the hotkey, the tray icon or champ select" />
        <AutostartToggle />
      </Group>
      <Group title="Language & privacy">
        <Row title="Language" hint="Champion, item and augment names stay in English." tip="Menus, cards and settings. Champion, item and augment names stay in English.">
          <Dropdown<Lang>
            className="settings-dd"
            label="Language"
            value={s.language}
            align="right"
            options={LANGUAGES}
            onChange={(language) => update({ language })}
            trigger={<span className="settings-dd-value">{LANGUAGES.find((l) => l.value === s.language)?.label ?? s.language}</span>}
          />
        </Row>
        <ToggleRow
          checked={s.streamerMode}
          onChange={(v) => update({ streamerMode: v })}
          title="Streamer mode"
          hint="Hides player names and Riot IDs"
          tip="Hides every player name and Riot ID (players show as their champion), so Nexis is safe to show on stream"
        />
      </Group>
      <Group title="Builds & live game">
        <Row title="Default playstyle" hint={`${tr(PLAYSTYLES.find((p) => p.value === s.playstyle)?.hint ?? "")}.`} tip="Also switchable from the top bar." stack>
          <Segmented<Playstyle> size="sm" label={tr("Default playstyle")} options={PLAYSTYLES} value={s.playstyle} onChange={(playstyle) => update({ playstyle })} />
        </Row>
        <Row title="Live game order" hint={s.liveOrder === "build" ? "Your build first, then both teams." : "Both teams first, then your build."}>
          <Segmented<Settings["liveOrder"]>
            size="sm"
            label={tr("Live game order")}
            value={s.liveOrder}
            onChange={(liveOrder) => update({ liveOrder })}
            options={[
              { value: "players", label: "Players first" },
              { value: "build", label: "Build first" },
            ]}
          />
        </Row>
      </Group>
      <LeagueClientGroup />
      <DiscordGroup />
      <Advanced>
        <RangeRow
          title="Starting gold"
          hint="ARAM Mayhem starting gold — used for the starting items suggestion."
          value={startGold}
          min={500}
          max={3000}
          step={50}
          format={(v) => `${gold(v)}g`}
          onChange={setStartGold}
        />
      </Advanced>
    </>
  );
}

/** Optional Discord status. Needs the user's own (free) Discord application ID. */
function DiscordGroup() {
  const d = useApp((st) => st.settings.discord);
  const [id, setId] = useState(d.appId);
  const valid = /^\d{15,22}$/.test(id.trim());
  return (
    <Group title="Discord status">
      <ToggleRow
        checked={d.enabled}
        onChange={(v) => update({ discord: { ...d, enabled: v } })}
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
          onBlur={() => update({ discord: { ...d, appId: id.trim() } })}
          placeholder={`${tr("e.g.")} 1234567890123456789`}
          aria-label="Discord application ID"
          inputMode="numeric"
          spellCheck={false}
        />
      </Row>
    </Group>
  );
}

/** Opt-in "Import to League" — the only feature that writes anything, and only to the League client. */
function LeagueClientGroup() {
  const li = useApp((st) => st.settings.leagueImport);
  const connected = useLeagueClientConnected();
  const set = (patch: Partial<Settings["leagueImport"]>) => update({ leagueImport: { ...li, ...patch } });
  const anyOn = li.runes || li.itemSets;
  return (
    <Group
      title="League client"
      className="league-client-card"
      extra={
        <Pill tone={connected ? "green" : "muted"} dot title={tr(connected ? "The League client is running" : "The League client isn't running (or not detected yet)")}>
          {tr(connected ? "Client connected" : "Client not detected")}
        </Pill>
      }
      note={
        <span
          className="sg-note-tip"
          title={`${tr("Import to League")} ${tr("is the only Nexis feature that writes anything — and only to the")} ${tr("League client")} ${tr("(rune pages and item sets), never to the game. It uses Riot's own client endpoints, the same ones companion apps like Blitz or U.GG use.")}`}
        >
          {tr('Off by default. Nexis only replaces rune pages and item sets whose name starts with "Nexis:".')}
        </span>
      }
    >
      <ToggleRow checked={li.runes} onChange={(v) => set({ runes: v })} title="Import rune pages" hint={'Creates "Nexis: <champion>" with the recommended runes and shards'} />
      <ToggleRow checked={li.itemSets} onChange={(v) => set({ itemSets: v })} title="Import item sets" hint="Starting items, core build and counters in the shop" tip="Starting items, core build, boots and situational counters in the in-game shop" />
      <ToggleRow
        checked={li.auto}
        onChange={(v) => set({ auto: v })}
        title="Import automatically in champ select"
        hint={anyOn ? "Once per champion, right after you lock in" : "Turn on rune pages and/or item sets above first"}
        tip="Once per champion, a moment after you lock it in (otherwise use the Import to League button on the Build tab)"
      />
    </Group>
  );
}

function DataSection() {
  const s = useApp((st) => st.settings);
  const web = useApp((st) => st.web);
  const gameVersion = useApp((st) => st.data?.version);
  const stats = useApp((st) => st.stats);
  const statsStatus = useApp((st) => st.statsStatus);
  const statsError = useApp((st) => st.statsError);
  const webPill = !s.webStats ? (
    <Pill dot>{tr("Off")}</Pill>
  ) : web.status === "ok" ? (
    <Pill tone="green" dot>
      {tr("Live")}
    </Pill>
  ) : web.status === "loading" ? (
    <Pill tone="gold" dot>
      {tr("Loading…")}
    </Pill>
  ) : web.status === "error" ? (
    <Pill tone="red" dot>
      {tr("Unavailable")}
    </Pill>
  ) : (
    <Pill dot>{tr("Idle")}</Pill>
  );
  const statsPill =
    statsStatus === "ok" ? (
      <Pill tone="green" dot>
        {tr("Connected")}
      </Pill>
    ) : statsStatus === "loading" ? (
      <Pill tone="gold" dot>
        {tr("Loading…")}
      </Pill>
    ) : statsStatus === "error" ? (
      <Pill tone="red" dot>
        {tr("Unavailable")}
      </Pill>
    ) : (
      <Pill dot>{tr("Not set")}</Pill>
    );
  const loaded = Object.values(web.champions).filter((c) => typeof c === "object").length;
  const refresh = () => {
    const id = toast(tr("Refreshing live stats…"), "info", { id: "refresh", duration: 0 });
    actions.refreshData().then(
      () => {
        const w = getState().web;
        if (w.status === "error") toast(tr("Couldn't refresh stats"), "bad", { id, detail: w.error ? w.error.replace(/^Error:\s*/, "") : tr("The stats sites didn't respond. Using cached data.") });
        else toast(tr("Stats refreshed"), "good", { id, detail: w.patch ? `${tr("Patch")} ${displayPatch(w.patch)} · ${w.totalAugments} ${tr("augments")}` : undefined });
      },
      (e: unknown) => toast(tr("Couldn't refresh stats"), "bad", { id, detail: e instanceof Error ? e.message : String(e) }),
    );
  };
  const webDetail =
    s.webStats && web.status === "ok"
      ? [
          `${tr("Mayhem patch")} ${displayPatch(web.patch) ?? "?"}`,
          web.dataDate ? tf("data from {date}", { date: web.dataDate }) : "",
          `${web.totalAugments} ${tr("augments")}`,
          tf(loaded === 1 ? "{n} champion page loaded" : "{n} champion pages loaded", { n: loaded }),
          web.fetchedAt ? tf("checked {time}", { time: new Date(web.fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }) : "",
          gameVersion && web.patch && !gameVersion.startsWith(web.patch) ? tf("game is on {patch}, stats catch up shortly after a patch", { patch: displayPatch(gameVersion) ?? "" }) : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  return (
    <>
      <SectionHead title="Data & sources" sub="Where win rates, builds and augment stats come from." />
      <Group
        title="Live ARAM: Mayhem stats"
        extra={webPill}
        note={<span title={tr("Reads public pages on hexmayhem.com and op.gg (not affiliated with Nexis). If a site changes or is down, Nexis falls back to the Riot dataset, your own games and baseline builds.")}>{tr("If a site is down, Nexis falls back to cached data and baseline builds.")}</span>}
      >
        <ToggleRow
          checked={s.webStats}
          onChange={(v) => update({ webStats: v })}
          title="Use live web stats"
          hint="Win rates, builds and augments from HexMayhem and OP.GG"
          tip="ARAM: Mayhem from HexMayhem; ARAM and Summoner's Rift from OP.GG — per-champion win & pick rates, builds, items, runes, skill orders, summoner spells and augments. Refreshed every 3 h. No API key needed."
        />
        {s.webStats && (
          <Row
            sub
            title="Stats status"
            hint={web.status === "error" ? <span className="err">{`${web.error ?? ""} — ${tr("falling back to your other data sources.")}`}</span> : webDetail || tr("Refreshed every 3 h.")}
          >
            <button type="button" className="btn btn-ghost btn-sm" disabled={web.status === "loading"} onClick={refresh}>
              <Icon name="history" size={14} />
              {tr(web.status === "loading" ? "Refreshing…" : "Refresh stats now")}
            </button>
          </Row>
        )}
      </Group>
      <Advanced>
        <Row
          title="Win-rate stats (Riot API dataset)"
          hint={
            statsStatus === "error" ? (
              <span className="err">{statsError}</span>
            ) : statsStatus === "ok" && stats ? (
              `${tr("Patch")} ${displayPatch(stats.patch)} · ${gold(stats.totalGames)} ${tr("games")} · ${tf("generated {date}", { date: new Date(stats.generatedAt).toLocaleDateString() })}`
            ) : (
              "Optional dataset built from the official Riot API"
            )
          }
          tip="Optional dataset built from the official Riot API — see docs/STATS.md. Without it, Nexis uses curated baselines and your own games."
        >
          {statsPill}
        </Row>
        <Row title="Stats source URL" hint="Where the Riot API dataset is downloaded from" stack>
          <TextSetting label="Stats source URL" value={s.statsUrl} placeholder="https://…/stats.json" onCommit={(v) => update({ statsUrl: v })} mono />
        </Row>
        <Row title="League install path" hint="Leave empty to detect automatically." stack>
          <TextSetting label="Install path" value={s.leaguePath} placeholder="C:\Riot Games\League of Legends" onCommit={(v) => update({ leaguePath: v })} mono />
        </Row>
      </Advanced>
      <ResetZone>
        <Row title="Default stats source" hint="Puts the stats source URL back to the default">
          <button type="button" className="btn btn-ghost btn-sm" disabled={s.statsUrl === DEFAULT_SETTINGS.statsUrl} onClick={() => update({ statsUrl: DEFAULT_SETTINGS.statsUrl })}>
            {tr("Use default source")}
          </button>
        </Row>
      </ResetZone>
    </>
  );
}

const REPO_URL = "https://github.com/exodux-dev/NexisOverlay";
const KOFI_URL = "https://ko-fi.com/exoduxdev";

const CREDITS: Array<{ name: string; what: string; url: string }> = [
  { name: "HexMayhem", what: "ARAM: Mayhem augment & champion stats", url: "https://hexmayhem.com" },
  { name: "OP.GG", what: "ARAM & Summoner's Rift stats, player profiles", url: "https://op.gg" },
  { name: "Riot Data Dragon", what: "Champion, item & rune data and icons", url: "https://developer.riotgames.com/docs/lol#data-dragon" },
];

/** External link. The desktop webview can't open a browser on its own, so there it copies the URL instead. */
function ExtLink({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a
      className={`ext-link ${className}`}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        if (!isTauri) return;
        e.preventDefault();
        void openUrl(href).catch(() =>
          navigator.clipboard
            ?.writeText(href)
            .then(() => toast(tr("Link copied"), "info", { id: "link", detail: `${href} · ${tr("paste it in your browser")}` })),
        );
      }}
    >
      {children}
      <Icon name="external" size={12} className="ext-icon" />
    </a>
  );
}

function useAppInfo() {
  const [info, setInfo] = useState<AppInfo | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    getAppInfo()
      .then((i) => alive && setInfo(i))
      .catch(() => alive && setInfo(null));
    return () => {
      alive = false;
    };
  }, []);
  return info;
}

function StorageInfo({ info }: { info: AppInfo | null | undefined }) {
  if (!info) {
    return (
      <div className="about-storage">
        <span className="field-label">
          <Icon name="folder" size={14} /> {tr("Storage")}
        </span>
        <span className="field-hint">{tr("Running in a browser: settings are kept in this browser's local storage.")}</span>
      </div>
    );
  }
  return (
    <div className="about-storage">
      <span className="field-label">
        <Icon name="folder" size={14} /> {tr(info.portable ? "Portable storage" : "Fallback storage")}
      </span>
      <span className="field-hint">
        {tr(
          info.portable
            ? "Everything (settings, match history, caches) is stored in the data folder next to the app. Delete the folder to remove Nexis completely."
            : "Nexis couldn't write next to its exe (e.g. it's in Program Files), so data is in your user profile. Move the Nexis folder somewhere writable to keep everything in one place.",
        )}
      </span>
      <code className="about-path mono">{info.dataDir}</code>
    </div>
  );
}

/** "Your data & safety": what Nexis writes, where, and how settings are protected. */
function DataSafetyCard({ info }: { info: AppInfo | null | undefined }) {
  const items = [
    "Settings, match history and caches live only in Nexis's data folder (shown under App). No registry, no cloud, no account.",
    "Saves are atomic, and settings.json / history.json keep a backup of the last good version (*.bak.json).",
    "If a file can't be read, a copy is kept (*.corrupt-<date>.json) and it's never overwritten until you change something. Updates only add new settings, never reset yours.",
    "Nexis never writes League's game files or config. It only reads them (e.g. to check Borderless mode).",
    "The only thing Nexis can change in League is opt-in: Import to League creates or replaces just the rune page and item set named “Nexis: …” in the League client.",
  ];
  return (
    <Card title="Your data & safety" icon="shield" className="about-card">
      {info?.settingsNotice && (
        <div className="settings-notice" role="status">
          <Icon name="warning" size={15} />
          <span>{info.settingsNotice}</span>
        </div>
      )}
      <ul className="safety-list">
        {items.map((t) => (
          <li key={t}>
            <Icon name="check" size={14} />
            <span>{tr(t)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Settings → About: manual update check. */
function UpdateCheck() {
  const [st, setSt] = useState<"idle" | "checking" | "latest" | "available" | "error" | "dev">("idle");
  const update = useApp((x) => x.update);
  const label = { idle: "", checking: "Checking…", latest: "You're on the newest version.", available: "A new version is out: see Update in the top bar.", error: "Couldn't reach GitHub. Try again later.", dev: "Development build: updates aren't checked." }[st];
  return (
    <div className="field-row">
      <div className="field-text">
        <span className="field-label">{tr("Updates")}</span>
        <span className="field-hint">{tr(label) || (update ? tr("A new version is out: see Update in the top bar.") : tr("Nexis checks GitHub for a new version every few hours."))}</span>
      </div>
      <button
        type="button"
        className="btn btn-sm"
        disabled={st === "checking"}
        onClick={() => {
          setSt("checking");
          void actions.checkForUpdates().then(setSt);
        }}
      >
        {tr("Check for updates")}
      </button>
    </div>
  );
}

function AboutSection() {
  const s = useApp((st) => st.settings);
  const patch = useApp((st) => st.data?.version);
  const info = useAppInfo();
  const appVersion = info?.version ? `v${info.version}` : info === undefined ? "…" : tr("Dev build");
  return (
    <>
      <Card className="about-hero span-2">
        <div className="about-brand">
          <span className="about-mark">
            <LogoMark size={40} />
          </span>
          <div className="about-id">
            <span className="about-name">Nexis Overlay</span>
            <span className="about-tag">{tx("Free, open-source League of Legends companion")}</span>
            <span className="about-meta">
              <Pill tone="teal">{appVersion}</Pill>
              {patch && (
                <Pill>
                  {tr("Game data")} {displayPatch(patch)}
                </Pill>
              )}
              <Pill>{tr("MIT license")}</Pill>
            </span>
          </div>
          <div className="about-hero-actions">
            <button type="button" className="btn btn-sm" onClick={showOnboarding}>
              <Icon name="play" size={13} />
              {tr("Show welcome tour")}
            </button>
            <ExtLink href={REPO_URL} className="btn btn-ghost btn-sm">
              GitHub
            </ExtLink>
          </div>
        </div>
        <UpdateCheck />
      </Card>
      <Card className="about-kofi-card span-2">
        <div className="kofi-row">
          <KofiMark size={60} />
          <div className="kofi-text">
            <span className="kofi-title">
              {tx("Support Nexis")} <span className="kofi-x">× Ko-fi</span>
            </span>
            <span className="kofi-body">
              {tx("Nexis is free and always will be. Supporting the project helps with development: new features, updates every patch and quick fixes when stats sites change.")}
            </span>
          </div>
          <ExtLink href={KOFI_URL} className="btn kofi-btn">
            <span aria-hidden="true">☕</span>
            {tx("Support on Ko-fi")}
          </ExtLink>
        </div>
      </Card>
      <Card title="Fair play" icon="shield" className="about-card">
        <ul className="fair">
          <li>
            <Icon name="check" size={14} /> {tr("Read-only: uses Riot's official Live Client Data API.")}
          </li>
          <li>
            <Icon name="check" size={14} /> {tr("Augment detection takes passive screenshots of your own screen.")}
          </li>
          <li>
            <Icon name="check" size={14} /> {tr("No memory reading, injection or automation of any kind.")}
          </li>
        </ul>
        <p className="dim small no-margin">
          {tr(
            "Nexis Overlay isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing League of Legends. League of Legends is a trademark of Riot Games, Inc.",
          )}
        </p>
      </Card>
      <DataSafetyCard info={info} />
      <Card title="Keyboard shortcuts" icon="keyboard">
        <ul className="ref">
          <li>
            <span>{tx("Show / hide overlay")}</span>
            <Kbd>{s.hotkeyToggle}</Kbd>
          </li>
          <li>
            <span>{tx("Scan augments")}</span>
            <Kbd>{s.hotkeyScan}</Kbd>
          </li>
          <li>
            <span>{tx("Toggle in-game HUD")}</span>
            <Kbd>{s.hotkeyHud}</Kbd>
          </li>
          <li>
            <span>{tx("Close dialogs, or hide the overlay")}</span>
            <Kbd>Esc</Kbd>
          </li>
        </ul>
        <p className="dim small no-margin">{tx("Change them in the Hotkeys section.")}</p>
      </Card>
      <Card title="Data & credits" icon="heart">
        <ul className="credits">
          {CREDITS.map((c) => (
            <li key={c.name}>
              <ExtLink href={c.url}>{c.name}</ExtLink>
              <span className="dim small">{tr(c.what)}</span>
            </li>
          ))}
        </ul>
        <p className="dim small no-margin">{tx("Stats sites aren't affiliated with Nexis. Thanks for keeping the data public.")}</p>
      </Card>
      <Card title="App" icon="power">
        <p className="dim small no-margin">
          {tr("Hide the overlay with")} <Kbd>{s.hotkeyToggle}</Kbd> {tr("and Nexis keeps running in the tray. Quitting stops game detection and hotkeys.")}
        </p>
        <StorageInfo info={info} />
        <div>
          <button type="button" className="btn btn-danger" onClick={actions.quit}>
            <Icon name="power" size={15} />
            {tr("Quit Nexis")}
          </button>
        </div>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ view

const NAV: Array<{ label: string; items: Array<{ id: SettingsSection; label: string; icon: IconName }> }> = [
  {
    label: "App",
    items: [
      { id: "general", label: "General", icon: "build" },
      { id: "hotkeys", label: "Hotkeys", icon: "keyboard" },
      { id: "appearance", label: "Appearance", icon: "spark" },
    ],
  },
  {
    label: "In game",
    items: [
      { id: "overlay", label: "In-game HUD", icon: "grid" },
      { id: "detection", label: "Detection & layout", icon: "scan" },
    ],
  },
  {
    label: "Data & help",
    items: [
      { id: "data", label: "Data & sources", icon: "history" },
      { id: "diagnostics", label: "Diagnostics", icon: "shield" },
      { id: "about", label: "About", icon: "info" },
    ],
  },
];
const SECTION_IDS = NAV.flatMap((g) => g.items.map((i) => i.id));
const isSection = (v: unknown): v is SettingsSection => SECTION_IDS.includes(v as SettingsSection);

/** Settings sections the search goes through (Diagnostics and About hold no settings). */
const SEARCHABLE: Array<{ id: SettingsSection; el: () => ReactNode }> = [
  { id: "general", el: () => <GeneralSection /> },
  { id: "hotkeys", el: () => <HotkeysSection /> },
  { id: "appearance", el: () => <AppearanceSection /> },
  { id: "overlay", el: () => <HudSection /> },
  { id: "detection", el: () => <DetectionSection /> },
  { id: "data", el: () => <DataSection /> },
];

let lastSection: SettingsSection = "general";

export function SettingsView() {
  const [section, setSection] = useState<SettingsSection>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("settings");
    const pending = takePendingSection();
    return isSection(pending) ? pending : isSection(fromUrl) ? fromUrl : lastSection;
  });
  const errors = useApp((st) => st.hotkeyErrors.length);
  const [q, setQ] = useState("");
  const searching = q.trim().length > 0;
  const results = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [noMatch, setNoMatch] = useState(false);
  const pick = (s: SettingsSection) => {
    lastSection = s;
    setSection(s);
    setQ("");
    body.current?.closest(".content")?.scrollTo({ top: 0 });
  };
  // Other views ask for a section with openSettingsSection() while Settings is already open.
  useEffect(() => onSettingsSection((s) => isSection(s) && pick(s)), []);
  // Search: every settings section is shown and filtered by text. A group whose title matches stays
  // whole; otherwise only its matching rows stay. (The results remount per query, so styles start clean.)
  useEffect(() => {
    if (!searching || !results.current) return setNoMatch(false);
    const needle = q.trim().toLowerCase();
    let any = false;
    for (const sec of Array.from(results.current.querySelectorAll<HTMLElement>(".sx-sec"))) {
      let secHit = false;
      for (const group of Array.from(sec.querySelectorAll<HTMLElement>(".sg-group"))) {
        const title = group.querySelector(".sg-group-title")?.textContent?.toLowerCase() ?? "";
        const rows = Array.from(group.querySelectorAll<HTMLElement>(".sg-box > .sg-row, .sg-box > .sg-list > .sg-row, .sg-box > :not(.sg-row):not(.sg-list)"));
        let hit = false;
        for (const r of rows) {
          const text = `${r.textContent ?? ""} ${r.dataset.search ?? ""} ${r.getAttribute("aria-label") ?? ""}`.toLowerCase();
          const ok = title.includes(needle) || text.includes(needle);
          r.style.display = ok ? "" : "none";
          hit ||= ok;
        }
        group.style.display = hit ? "" : "none";
        secHit ||= hit;
      }
      sec.style.display = secHit ? "" : "none";
      any ||= secHit;
    }
    setNoMatch(!any);
  }, [q, searching]);
  const sectionBody: Record<SettingsSection, ReactNode> = {
    general: <GeneralSection />,
    hotkeys: <HotkeysSection />,
    appearance: <AppearanceSection />,
    overlay: <HudSection />,
    detection: <DetectionSection />,
    data: <DataSection />,
    diagnostics: (
      <>
        <SectionHead title="Diagnostics" sub="Status checks and a log to attach to bug reports." />
        <div className="settings-cards">
          <DiagnosticsSection />
        </div>
      </>
    ),
    about: (
      <>
        <SectionHead title="About" sub="Version, fair play, credits and support." />
        <div className="settings-cards">
          <AboutSection />
        </div>
      </>
    ),
  };
  const label = (id: SettingsSection) => NAV.flatMap((g) => g.items).find((i) => i.id === id)?.label ?? id;
  return (
    <GoToSectionCtx.Provider value={pick}>
      <div className="view view-settings sx">
        <aside className="sx-nav">
          <label className="search search-sm sx-search">
            <Icon name="search" size={14} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Search settings")} aria-label="Search settings" spellCheck={false} />
            {searching && (
              <button type="button" className="sx-search-clear" onClick={() => setQ("")} aria-label={tr("Clear search")}>
                <Icon name="close" size={12} />
              </button>
            )}
          </label>
          <div className="sx-nav-list" role="tablist" aria-orientation="vertical" aria-label={tr("Settings sections")}>
            {NAV.map((g) => (
              <div key={g.label} className="sx-nav-group" role="presentation">
                <span className="sx-nav-label">{tr(g.label)}</span>
                {g.items.map((s) => {
                  const on = !searching && section === s.id;
                  return (
                    <button key={s.id} type="button" role="tab" aria-selected={on} className={`sx-nav-btn ${on ? "active" : ""}`} onClick={() => pick(s.id)} data-section={s.id}>
                      <Icon name={s.icon} size={15} />
                      <span className="sx-nav-text">{tr(s.label)}</span>
                      {s.id === "hotkeys" && errors > 0 && <span className="tab-alert" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </aside>
        <div className="sx-body" ref={body}>
          {searching ? (
            <SearchingCtx.Provider value={true}>
              <div className="sx-results" key={`search-${q}`} ref={results}>
                {SEARCHABLE.map((s) => (
                  <div key={s.id} className={`sx-sec settings-${s.id}`}>
                    <button type="button" className="sx-sec-link" onClick={() => pick(s.id)}>
                      {tr(label(s.id))}
                      <Icon name="chevron" size={13} />
                    </button>
                    {s.el()}
                  </div>
                ))}
                {noMatch && (
                  <p className="dim sx-nomatch">
                    {tr("No settings match")} “{q}”.
                  </p>
                )}
              </div>
            </SearchingCtx.Provider>
          ) : (
            <div className={`sx-page settings-${section}`} key={section}>
              {sectionBody[section]}
            </div>
          )}
        </div>
      </div>
    </GoToSectionCtx.Provider>
  );
}
