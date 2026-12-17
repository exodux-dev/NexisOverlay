// Overlays page: one card per thing Nexis draws over League or the client, each with a live
// preview (the real components with sample data), an on/off switch bound to its existing setting
// and a Customize drawer with that overlay's options (the same rows as in Settings).

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t, tf } from "../i18n";
import { te } from "../i18nText";
import { MODE_LABEL, actions, getState, useApp, type ChampSelectState, type Derived } from "../app/store";
import { isTauri, setHudEdit } from "../bridge";
import { findItem } from "../engine/staticData";
import { GameIcon } from "../ui/GameIcon";
import { Icon } from "../ui/icons";
import { LogoMark } from "../ui/TopBar";
import { toast } from "../ui/Toasts";
import { useDialogFocus } from "../ui/useDialogFocus";
import { ChampSelectMini } from "./ChampSelectMini";
import { HudCard, hudHasContent } from "./MiniHud";
import { sampleHudModel, useHudModel } from "./hudModel";
import { hudOf, type HudSettings } from "./hudSettings";
import { AbilityArrow, Badge } from "./layerParts";
import {
  AbilityBarRows,
  AugmentDetectRow,
  BadgeRows,
  ChampSelectRow,
  DeathShopRow,
  DetectPicksRow,
  DiscordRows,
  HudFadeRows,
  HudLookRows,
  HudToggleRow,
  HudWidgetsGroup,
  LevelArrowRow,
  LoadingTagsRow,
  PickReminderRow,
  ShopDetectRow,
  useHudLook,
} from "./overlaySettings";
import { OVERLAYS, OVERLAY_GROUPS, overlayDef, overlayOn, overlayPatch, overlayWarning, overlaysOnCount, type OverlayDef, type OverlayId } from "./overlaysModel";
import { Group, openSettingsSection } from "./settingsUi";
import "./overlays.css";
import "./loadingTags.css";

// ------------------------------------------------------------------ previews

/** Sample augments for the badge previews (names as the game shows them). */
const SAMPLE_AUGMENTS = ["Draw Your Sword", "Back To Basics", "Clown College"];

/** The HUD as you set it up, with your current game or a sample build. */
function HudPreview() {
  const s = useApp((st) => st.settings);
  const data = useApp((st) => st.data);
  const hud = hudOf(s);
  const live = useHudModel();
  const model = hudHasContent({ ...hud, collapsed: false }, live) && (live.path.length > 0 || !!live.next || !!live.shop) ? live : sampleHudModel(data);
  const shown = hudHasContent(hud, model) ? hud : { ...hud, showStats: true, order: hud.order.includes("stats") ? hud.order : [...hud.order, "stats" as const] };
  return (
    <div className="ov-prev-hud nl-tokens">
      <HudCard hud={{ ...shown, scale: 1, opacity: Math.max(shown.opacity, 0.85), showHint: false }} model={model} inline />
    </div>
  );
}

/** Only the shop part of the HUD, as it looks while League's shop is open. */
function ShopPreview() {
  const s = useApp((st) => st.settings);
  const data = useApp((st) => st.data);
  const hud: HudSettings = {
    ...hudOf(s),
    order: ["shop"],
    showNextItem: true,
    showBuildPath: false,
    showSkillOrder: false,
    showThreats: false,
    showAugments: false,
    showPower: false,
    showFarm: false,
    showStats: false,
    showHint: false,
    collapsed: false,
    compact: false,
    slim: true,
    scale: 1,
    opacity: 0.9,
  };
  return (
    <div className="ov-prev-shop nl-tokens">
      <span className="ov-prev-tag">{t("Shop open")}</span>
      <HudCard hud={hud} model={sampleHudModel(data)} inline />
    </div>
  );
}

function AugmentPreview() {
  return (
    <div className="ov-prev-badges nl-tokens">
      <Badge name={SAMPLE_AUGMENTS[0]} sample={{ grade: "S", line: "57.2% WR" }} best style={{}} />
      <Badge name={SAMPLE_AUGMENTS[1]} sample={{ grade: "B", line: "51.3% WR" }} best={false} style={{}} />
    </div>
  );
}

function StatPreview() {
  return (
    <div className="ov-prev-badges nl-tokens">
      <Badge name="Attack Damage Shard" sample={{ grade: "S", line: `${t("Stat pick")} · ${t("Attack Damage")}` }} best style={{}} />
      <Badge name="Magic Resist Shard" sample={{ grade: "C", line: `${t("Stat pick")} · ${t("Magic Resist")}` }} best={false} style={{}} />
    </div>
  );
}

/** Three augment cards: the one you clicked stays lit, the notice confirms it. */
function PickPreview() {
  return (
    <div className="ov-prev-picks nl-tokens">
      <div className="ov-aug-cards">
        {SAMPLE_AUGMENTS.map((name, i) => (
          <span key={name} className={`ov-aug-card ${i === 0 ? "is-picked" : ""}`}>
            <span className="ov-aug-gem" />
            <span className="ov-aug-name">{name}</span>
          </span>
        ))}
      </div>
      <div className="nl-pick-reminder nl-picked">
        ✓ {t("Picked")} <b>{SAMPLE_AUGMENTS[0]}</b>
      </div>
    </div>
  );
}

/** League's ability bar with the arrow over the skill to level next. */
function LevelUpPreview() {
  const model = useHudModel();
  const key = model.skill?.levelUp ?? "Q";
  return (
    <div className="ov-prev-abilities nl-tokens">
      {(["Q", "W", "E", "R"] as const).map((k) => (
        <span key={k} className="ov-ab-slot">
          <span className="ov-ab-key">{k}</span>
          {k === key && <AbilityArrow slot={{ left: "50%", top: "50%", size: "100%" }} label={k} />}
        </span>
      ))}
      <span className="ov-ab-gap" />
      <span className="ov-ab-slot is-small">D</span>
      <span className="ov-ab-slot is-small">F</span>
    </div>
  );
}

/** Two rows of loading screen cards with sample tags in the gap between them. */
function LoadingTagsPreview() {
  const top: Array<Array<[string, string]>> = [[["Loss streak", "bad"]], [], [["One-trick", "info"]], [], [["Win streak", "good"]]];
  const bottom: Array<Array<[string, string]>> = [[], [["Smurf?", "warn"]], [], [["Loss streak", "bad"]], []];
  const row = (tags: Array<Array<[string, string]>>, cls: string) => (
    <div className={`ov-lt-row ${cls}`}>
      {tags.map((list, i) => (
        <div key={i} className="ov-lt-col">
          <span className="ov-lt-card" />
          <span className="ov-lt-tags">
            {list.map(([label, tone]) => (
              <span key={label} className={`nl-lt-tag nl-lt-${tone}`}>
                {te(label)}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
  return (
    <div className="ov-prev-lt">
      {row(top, "is-top")}
      {row(bottom, "is-bottom")}
    </div>
  );
}

/** The real pick bar with a sample champ select (you on Ahri, a bench to swap with). */
function ChampSelectPreview({ d }: { d: Derived }) {
  const data = useApp((st) => st.data);
  const sample = useMemo<ChampSelectState | undefined>(() => {
    const get = (id: string) => data?.championsById.get(id);
    const me = get("Ahri");
    if (!me) return undefined;
    const pick = (ids: string[]) => ids.map(get).filter((c): c is NonNullable<typeof c> => !!c);
    return { me, team: pick(["Ahri", "Lux", "Garen", "Jinx", "Thresh"]), bench: pick(["Yasuo", "Malphite", "Darius"]) };
  }, [data]);
  if (!sample) return null;
  return (
    <div className="ov-prev-csm">
      <ChampSelectMini d={d} sample={sample} maxChips={2} />
    </div>
  );
}

function PostGamePreview() {
  const data = useApp((st) => st.data);
  const ahri = data?.championsById.get("Ahri");
  const items = ["Luden's Echo", "Sorcerer's Shoes", "Shadowflame", "Rabadon's Deathcap"].map((n) => (data ? findItem(data, n) : undefined));
  return (
    <div className="ov-prev-pg">
      <div className="ov-pg-head">
        <span className="ov-pg-result">{t("Victory")}</span>
        <span className="ov-pg-meta">{MODE_LABEL.mayhem} · 18:42</span>
      </div>
      <div className="ov-pg-body">
        <GameIcon src={ahri?.icon} name={ahri?.name ?? "Ahri"} size={34} />
        <span className="ov-pg-kda">
          <b>12 / 3 / 17</b>
          <small>{tf("{kda} KDA", { kda: "9.7" })}</small>
        </span>
        <span className="ov-pg-items">
          {items.map((it, i) => (
            <GameIcon key={i} src={it?.icon} name={it?.name ?? "Item"} size={20} />
          ))}
        </span>
      </div>
    </div>
  );
}

/** What your Discord profile shows during a game. */
function DiscordPreview() {
  return (
    <div className="ov-prev-dc">
      <span className="ov-dc-label">{t("Playing a game")}</span>
      <div className="ov-dc-row">
        <span className="ov-dc-art">
          <LogoMark size={30} />
        </span>
        <span className="ov-dc-text">
          <b>Nexis Overlay</b>
          <span>{tf("Playing {name}", { name: "Ahri" })}</span>
          <span>
            {MODE_LABEL.mayhem} · {t("with Nexis")}
          </span>
          <small>{tf("{time} elapsed", { time: "12:34" })}</small>
        </span>
      </div>
    </div>
  );
}

function Preview({ id, d }: { id: OverlayId; d: Derived }) {
  switch (id) {
    case "hud":
      return <HudPreview />;
    case "augments":
      return <AugmentPreview />;
    case "stats":
      return <StatPreview />;
    case "picks":
      return <PickPreview />;
    case "shop":
      return <ShopPreview />;
    case "levelup":
      return <LevelUpPreview />;
    case "loadingtags":
      return <LoadingTagsPreview />;
    case "champselect":
      return <ChampSelectPreview d={d} />;
    case "postgame":
      return <PostGamePreview />;
    case "discord":
      return <DiscordPreview />;
  }
}

// ------------------------------------------------------------------ cards

function OverlayCard({ def, d, onCustomize }: { def: OverlayDef; d: Derived; onCustomize: (id: OverlayId, opener: HTMLElement) => void }) {
  const s = useApp((st) => st.settings);
  const on = overlayOn(def.id, s);
  const warning = overlayWarning(def.id, s);
  const titleId = useId();
  const toggle = () => void actions.updateSettings(overlayPatch(def.id, !on, getState().settings));
  return (
    <article className={`ov-card ${on ? "is-on" : "is-off"}`} data-overlay={def.id} aria-labelledby={titleId}>
      <div className="ov-stage" aria-hidden="true" inert>
        <Preview id={def.id} d={d} />
      </div>
      <div className="ov-body">
        <h3 className="ov-card-title" id={titleId}>
          <Icon name={def.icon} size={15} />
          {t(def.title)}
        </h3>
        <p className="ov-desc">{t(def.desc)}</p>
        {warning && (
          <p className="ov-warn" role="status">
            <Icon name="warning" size={13} />
            <span>{t(warning.text)}</span>
            {warning.needs && (
              <button type="button" className="ov-warn-fix" onClick={() => void actions.updateSettings(overlayPatch(warning.needs!, true, getState().settings))}>
                {tf("Turn on {name}", { name: t(overlayDef(warning.needs).title) })}
              </button>
            )}
          </p>
        )}
      </div>
      <div className="ov-actions">
        <button type="button" role="switch" aria-checked={on} aria-label={t(def.title)} className={`ov-toggle ${on ? "is-on" : ""}`} onClick={toggle}>
          <span className="ov-toggle-dot" aria-hidden="true" />
          {t(on ? "Enabled" : "Disabled")}
        </button>
        {def.customize && (
          <button type="button" className="btn btn-ghost btn-sm ov-customize" aria-haspopup="dialog" aria-label={tf("Customize {name}", { name: t(def.title) })} onClick={(e) => onCustomize(def.id, e.currentTarget)}>
            <Icon name="settings" size={14} />
            {t("Customize")}
          </button>
        )}
      </div>
    </article>
  );
}

// ------------------------------------------------------------------ customize drawer

function HudOptions() {
  const look = useHudLook();
  return (
    <>
      <Group title="HUD">
        <HudToggleRow />
        <HudLookRows look={look} />
      </Group>
      <HudWidgetsGroup />
      <Group title="Behavior">
        <HudFadeRows />
      </Group>
    </>
  );
}

function DrawerOptions({ id }: { id: OverlayId }) {
  switch (id) {
    case "hud":
      return <HudOptions />;
    case "augments":
      return (
        <>
          <Group>
            <AugmentDetectRow />
          </Group>
          <Group title="Augment tier badges">
            <BadgeRows />
          </Group>
        </>
      );
    case "stats":
      return (
        <>
          <Group note="The same screen scan reads augment and Stat Anvil cards.">
            <AugmentDetectRow />
          </Group>
          <Group title="Augment tier badges">
            <BadgeRows />
          </Group>
        </>
      );
    case "picks":
      return (
        <Group>
          <DetectPicksRow />
          <PickReminderRow />
        </Group>
      );
    case "shop":
      return (
        <Group>
          <ShopDetectRow />
          <DeathShopRow />
        </Group>
      );
    case "levelup":
      return (
        <>
          <Group>
            <LevelArrowRow />
          </Group>
          <Group title="Ability bar">
            <AbilityBarRows />
          </Group>
        </>
      );
    case "loadingtags":
      return (
        <Group>
          <LoadingTagsRow />
        </Group>
      );
    case "champselect":
      return (
        <Group>
          <ChampSelectRow />
        </Group>
      );
    case "discord":
      return (
        <Group>
          <DiscordRows />
        </Group>
      );
    case "postgame":
      return null;
  }
}

function CustomizeDrawer({ id, onClose, returnTo }: { id: OverlayId; onClose: () => void; returnTo: () => HTMLElement | null }) {
  const def = overlayDef(id);
  const panel = useRef<HTMLElement>(null);
  const titleId = useId();
  useDialogFocus(panel, { returnTo });
  // Esc closes only the drawer (not the overlay window), unless the command palette is open on top.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".cp")) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const editPositions = () => {
    onClose();
    void setHudEdit(true, true);
    if (!isTauri) toast(t("Layout editing runs in the desktop app"), "info", { detail: t("Open the HUD view (?view=hud) to try it in a browser.") });
  };
  const allOptions = () => {
    onClose();
    openSettingsSection(def.section);
    actions.setTab("settings");
  };
  const host = document.querySelector(".shell") ?? document.body;
  return createPortal(
    <div className="ov-drawer-wrap">
      <div className="ov-drawer-scrim" onMouseDown={onClose} />
      <aside ref={panel} className="ov-drawer" role="dialog" aria-modal="true" aria-labelledby={titleId} data-overlay={id}>
        <header className="ov-drawer-head">
          <span className="ov-drawer-icon">
            <Icon name={def.icon} size={17} />
          </span>
          <span className="ov-drawer-titles">
            <span className="ov-drawer-eyebrow">{t("Customize")}</span>
            <h2 id={titleId} className="ov-drawer-title">
              {t(def.title)}
            </h2>
          </span>
          <button type="button" className="ov-drawer-close" onClick={onClose} aria-label={t("Close")}>
            <Icon name="close" size={15} />
          </button>
        </header>
        <div className="ov-drawer-body">
          <DrawerOptions id={id} />
        </div>
        <footer className="ov-drawer-foot">
          {def.positions && (
            <button type="button" className="btn btn-primary btn-sm" onClick={editPositions}>
              <Icon name="spark" size={14} />
              {t("Edit positions in game")}
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={allOptions}>
            {t("All options in Settings")}
            <Icon name="chevron" size={13} />
          </button>
        </footer>
      </aside>
    </div>,
    host,
  );
}

// ------------------------------------------------------------------ page

export function OverlaysView({ d }: { d: Derived }) {
  const s = useApp((st) => st.settings);
  const [open, setOpen] = useState<OverlayId | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const count = overlaysOnCount(s);
  // The pick bar preview ranks with the tier list (cached; loads once if needed).
  useEffect(() => {
    void actions.loadTierList(d.gameMode);
  }, [d.gameMode]);
  const customize = (id: OverlayId, el: HTMLElement) => {
    opener.current = el;
    setOpen(id);
  };
  const close = useMemo(() => () => setOpen(null), []);
  const groups: Array<{ id: string; label: string; items: ReactNode[] }> = OVERLAY_GROUPS.map((g) => ({
    id: g.id,
    label: g.label,
    items: OVERLAYS.filter((o) => o.group === g.id).map((o) => <OverlayCard key={o.id} def={o} d={d} onCustomize={customize} />),
  }));
  return (
    <div className="view view-overlays">
      <header className="ov-head">
        <div className="ov-head-text">
          <h1 className="ov-title">{t("Overlays")}</h1>
          <p className="ov-sub">{t("Everything Nexis draws over League and the client. Turn each one on or off, or customize it.")}</p>
        </div>
        <span className="ov-count" aria-live="polite">
          {tf("{n} of {total} on", { n: count, total: OVERLAYS.length })}
        </span>
      </header>
      {groups.map((g) => (
        <section key={g.id} className="ov-group" aria-label={t(g.label)}>
          <h2 className="ov-group-title">{t(g.label)}</h2>
          <div className="ov-grid">{g.items}</div>
        </section>
      ))}
      <p className="ov-note">{t("Nexis only reads your screen and Riot's own read-only data: no game memory, no mouse or keyboard input.")}</p>
      {open && <CustomizeDrawer id={open} onClose={close} returnTo={() => opener.current} />}
    </div>
  );
}
