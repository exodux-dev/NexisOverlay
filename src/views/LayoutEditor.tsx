// On-screen layout editor for everything the HUD layer draws (edit mode: hotkey, default
// Ctrl+Shift+L, or Settings → Detection & layout → "Edit layout in game").
//
// Every piece is drawn as a sample (the HUD panel, the augment tier badges, the level-up arrow on
// League's ability bar, the top notices) with an edit frame on top: drag the frame to move it,
// drag its corner to resize it, ↺ puts it back. Pieces snap to the screen edges, the screen center
// lines and each other's edges (guide lines show what they line up with); Alt or Shift moves freely.
// Arrow keys nudge the selected piece by 1 px (Shift: 10 px). Positions are saved as screen
// fractions in the active HUD layout (per mode when that's on), so they follow the game window
// and survive resolution changes.
//
// Ban safety: this only makes Nexis's own transparent window clickable while edit mode is on. The
// backend turns click-through back on with Done, Esc, the hotkey, a focus change or a timeout
// (src-tauri/src/hud.rs). Arrow keys / Alt reach this window (which never takes focus) as events
// from the backend's key-state poll, the same read-only poll that already ends edit mode on Esc.

import { keyLabel } from "../ui/keyLabel";
import { t, tf } from "../i18n";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { getLayerState, layerActions as actions, useLayer } from "../app/layerStore";
import * as bridge from "../bridge";
import { GripIcon, HudCard, hudHasContent, sampleModel } from "./MiniHud";
import { HUD_DEFAULTS, HUD_ELEMENTS, abilitySlotCss, hudOf, sameLayout, withLayoutOf, withReset, type HudElementId, type HudSettings } from "./hudSettings";
import { dragRect, moveElement, nudgeStep, resizable, resizeElement, unionRect, type Guide, type Rect } from "./layoutMath";
import { AbilityArrow, Badge, SAMPLE_CARDS, badgeStyle, noticesStyle, type SampleBadge } from "./layerParts";

const LABEL: Record<HudElementId, string> = {
  hud: "HUD",
  badges: "Augment badges",
  levelup: "Level-up arrow",
  notices: "Notices",
};

/** What to measure inside each piece's container (null: the container itself). */
const BOX: Record<HudElementId, string | null> = {
  hud: null,
  badges: ".nl-badge",
  levelup: ".nl-lvl-arrow",
  notices: ".nl-pick-reminder",
};

const SAMPLE_BADGES: SampleBadge[] = [
  { grade: "A", line: "54.8% WR" },
  { grade: "S", line: "57.2% WR" },
  { grade: "B", line: "51.3% WR" },
];

/** Space between a piece and its frame (px). */
const FRAME_PAD = 5;
const SNAP_PREF = "nexis:hudEditSnap";
/** Keyboard nudges are saved once the keys go quiet. */
const NUDGE_SAVE_MS = 400;

type Rects = Partial<Record<HudElementId, Rect>>;

interface DragState {
  id: HudElementId;
  kind: "move" | "resize";
  pointer: number;
  sx: number;
  sy: number;
  rect: Rect;
  base: HudSettings;
  others: Rect[];
}

const readSnapPref = () => {
  try {
    return localStorage.getItem(SNAP_PREF) !== "off";
  } catch {
    return true;
  }
};
const writeSnapPref = (on: boolean) => {
  try {
    localStorage.setItem(SNAP_PREF, on ? "on" : "off");
  } catch {
    /* private mode etc.: the toggle still works for this session */
  }
};

const toRect = (r: DOMRect): Rect => ({ left: r.left, top: r.top, width: r.width, height: r.height });
const sameRect = (a: Rect | undefined, b: Rect | undefined) =>
  !!a && !!b && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
const sameRects = (a: Rects, b: Rects) => HUD_ELEMENTS.every((id) => (!a[id] && !b[id]) || sameRect(a[id], b[id]));
const screenSize = () => ({ width: window.innerWidth, height: window.innerHeight });

export function LayoutEditor() {
  const settings = useLayer((s) => s.settings);
  const hud = settings.hud;
  // The main window's model (and its sample, with real pictures); a plain sample until it's heard from.
  const live = useLayer((s) => s.view?.model);
  const sampleView = useLayer((s) => s.view?.sample);
  const fallback = useMemo(() => sampleModel(), []);
  const model = live && hudHasContent(hud, live) ? live : (sampleView ?? fallback);
  const sample = model !== live;

  // Tooltips (portaled to <body>) would pop up under the cursor while dragging.
  useEffect(() => {
    document.body.classList.add("nl-editing");
    return () => document.body.classList.remove("nl-editing");
  }, []);

  // Local copy of the layout while it's being changed (saved on release / after a nudge).
  const [draft, setDraftState] = useState<HudSettings | null>(null);
  const draftRef = useRef<HudSettings | null>(null);
  const setDraft = useCallback((h: HudSettings | null) => {
    draftRef.current = h;
    setDraftState(h);
  }, []);
  const cur = useMemo(() => (draft ? withLayoutOf(hud, draft) : hud), [hud, draft]);
  const curRef = useRef(cur);
  curRef.current = cur;

  const [selected, setSelectedState] = useState<HudElementId>("hud");
  const selectedRef = useRef<HudElementId>("hud");
  const setSelected = (id: HudElementId) => {
    selectedRef.current = id;
    setSelectedState(id);
  };
  const [snapOn, setSnapOnState] = useState(readSnapPref);
  const snapRef = useRef(snapOn);
  const setSnapOn = (on: boolean) => {
    snapRef.current = on;
    setSnapOnState(on);
    writeSnapPref(on);
  };
  const altHeld = useRef(false);
  const [guides, setGuides] = useState<Guide[]>([]);
  const drag = useRef<DragState | null>(null);
  const [dragging, setDragging] = useState<HudElementId | null>(null);
  const saveTimer = useRef(0);

  // ---- saving

  const commit = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = 0;
    const d = draftRef.current;
    if (!d) return;
    const latest = hudOf(getLayerState().settings);
    if (sameLayout(latest, d)) {
      setDraft(null);
      return;
    }
    void actions.updateSettings({ hud: withLayoutOf(latest, d) });
  }, [setDraft]);
  // The save landed (or the settings changed elsewhere): show the stored layout again.
  useEffect(() => {
    if (!drag.current && !saveTimer.current && draftRef.current) setDraft(null);
  }, [hud, setDraft]);
  // Leaving edit mode (Done, Esc, the hotkey, focus change) keeps what was changed.
  useEffect(() => () => commit(), [commit]);

  // ---- measuring (frames sit on the pieces' real rects, so they follow every size change)

  const nodes = useRef<Partial<Record<HudElementId, HTMLElement | null>>>({});
  const [rects, setRects] = useState<Rects>({});
  const rectsRef = useRef<Rects>({});
  const measure = useCallback(() => {
    const next: Rects = {};
    for (const id of HUD_ELEMENTS) {
      const el = nodes.current[id];
      if (!el) continue;
      const sel = BOX[id];
      const els = sel ? Array.from(el.querySelectorAll<HTMLElement>(sel)) : [el];
      const u = unionRect(els.map((e) => toRect(e.getBoundingClientRect())));
      if (u) next[id] = u;
    }
    rectsRef.current = next;
    setRects((prev) => (sameRects(prev, next) ? prev : next));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const id = window.setInterval(measure, 250);
    window.addEventListener("resize", measure);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  // ---- dragging

  const onDown = (id: HudElementId, kind: DragState["kind"]) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    e.stopPropagation();
    setSelected(id);
    const rect = rectsRef.current[id];
    if (!rect) return;
    const others = HUD_ELEMENTS.filter((o) => o !== id)
      .map((o) => rectsRef.current[o])
      .filter((r): r is Rect => !!r);
    drag.current = { id, kind, pointer: e.pointerId, sx: e.clientX, sy: e.clientY, rect, base: curRef.current, others };
    window.clearTimeout(saveTimer.current);
    saveTimer.current = 0;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(id);
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const screen = screenSize();
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (d.kind === "move") {
      const free = !snapRef.current || e.altKey || e.shiftKey || altHeld.current;
      const r = dragRect(d.rect, dx, dy, screen, d.others, free);
      setDraft(moveElement(d.id, d.base, d.rect, r.dx, r.dy, screen));
      setGuides(r.guides);
    } else {
      setDraft(resizeElement(d.id, d.base, (d.rect.width + dx) / Math.max(1, d.rect.width)));
    }
  };
  const onUp = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null;
    setDragging(null);
    setGuides([]);
    commit();
  };

  // ---- keyboard nudges

  const nudge = useCallback(
    (dx: number, dy: number) => {
      if (drag.current) return;
      const id = selectedRef.current;
      const rect = rectsRef.current[id];
      if (!rect) return;
      const screen = screenSize();
      const r = dragRect(rect, dx, dy, screen, [], true);
      if (!r.dx && !r.dy) return;
      const next = moveElement(id, curRef.current, rect, r.dx, r.dy, screen);
      // Repeats can come faster than a render: move the references along right away.
      curRef.current = next;
      rectsRef.current = { ...rectsRef.current, [id]: { ...rect, left: rect.left + r.dx, top: rect.top + r.dy } };
      setDraft(next);
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(commit, NUDGE_SAVE_MS);
    },
    [commit, setDraft],
  );
  useEffect(() => {
    // The desktop layer never takes keyboard focus: the backend reports arrow keys / Alt while
    // editing. In a browser (dev, tests) the page gets the keys itself.
    if (bridge.isTauri) {
      let alive = true;
      const offs: Array<() => void> = [];
      const keep = (u: () => void) => (alive ? offs.push(u) : u());
      void bridge.on<{ key: string; shift: boolean }>("hud-edit-key", (k) => {
        const step = nudgeStep(k.key, k.shift);
        if (step) nudge(step.dx, step.dy);
      }).then(keep);
      void bridge.on<boolean>("hud-edit-alt", (v) => (altHeld.current = !!v)).then(keep);
      return () => {
        alive = false;
        offs.forEach((u) => u());
      };
    }
    const onKey = (e: KeyboardEvent) => {
      const step = nudgeStep(e.key, e.shiftKey);
      if (!step) return;
      e.preventDefault();
      nudge(step.dx, step.dy);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nudge]);

  // ---- actions

  const reset = (id: HudElementId | "all") => {
    setDraft(withReset(curRef.current, id));
    commit();
  };
  const done = () => {
    commit();
    void bridge.setHudEdit(false);
  };

  // ---- drawing

  const region = settings.scanRegion;
  const placement = settings.badgePlacement;
  const badges = cur.layout.badges;
  const badgeScope = { "--u": `calc(var(--u-base) * ${badges.scale})`, fontSize: "var(--u)" } as CSSProperties;
  const off: Partial<Record<HudElementId, boolean>> = { hud: !settings.hudEnabled, levelup: !cur.levelArrows };
  const sizeOf: Partial<Record<HudElementId, number>> = { hud: cur.scale, badges: badges.scale, levelup: cur.barGap / HUD_DEFAULTS.barGap };
  // Smaller frames on top, so a piece dropped onto the HUD panel can still be grabbed.
  const order = HUD_ELEMENTS.filter((id) => rects[id]).sort((a, b) => area(rects[b]!) - area(rects[a]!));

  return (
    <>
      <div className="nl-ed-scrim" />
      <div className="nl-ed-content">
        <div className="nl-ed-piece" ref={(el) => void (nodes.current.badges = el)} style={badgeScope}>
          {SAMPLE_CARDS.map((x, i) => (
            <Badge key={i} name={tf("Sample augment {n}", { n: i + 1 })} sample={SAMPLE_BADGES[i]} best={i === 1} style={badgeStyle(region, x, badges, placement)} />
          ))}
        </div>
        <div className="nl-ed-piece" ref={(el) => void (nodes.current.levelup = el)}>
          {(["Q", "W", "E", "R"] as const).map((k) => (
            <AbilityArrow key={k} slot={abilitySlotCss(cur, k)} label={k} sample active={k === "Q"} />
          ))}
        </div>
        <div className="nl-top-notices" style={noticesStyle(cur.layout.notices)} ref={(el) => void (nodes.current.notices = el)}>
          <div className="nl-top-notice">
            <div className="nl-pick-reminder nl-in">
              {t("Mark your augment pick in Nexis")} · <b>{keyLabel(settings.hotkeyToggle)}</b>
            </div>
          </div>
        </div>
        <HudCard hud={cur} model={model} hotkey={settings.hotkeyToggle} editing panelRef={(el) => void (nodes.current.hud = el)} />
      </div>

      <div className={`nl-edit nl-ed-overlay ${dragging ? "is-dragging" : ""}`}>
        {guides.map((g, i) => (
          <div key={i} className={`nl-ed-guide nl-ed-guide-${g.axis} is-${g.kind}`} style={g.axis === "x" ? { left: g.at } : { top: g.at }} />
        ))}
        {order.map((id) => {
          const r = rects[id]!;
          const low = r.top - FRAME_PAD < 30;
          const size = sizeOf[id];
          return (
            <div
              key={id}
              className={`nl-ed-frame ${selected === id ? "is-selected" : ""} ${dragging === id ? "is-dragging" : ""} ${low ? "is-low" : ""}`}
              data-el={id}
              style={{ left: r.left - FRAME_PAD, top: r.top - FRAME_PAD, width: r.width + 2 * FRAME_PAD, height: r.height + 2 * FRAME_PAD }}
              onPointerDown={onDown(id, "move")}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              <div className="nl-ed-label">
                <GripIcon />
                <span className="nl-ed-name">{t(LABEL[id])}</span>
                {off[id] && <span className="nl-ed-off">{t("Off")}</span>}
                {resizable(id) && size !== undefined && <span className="nl-ed-size">{Math.round(size * 100)}%</span>}
                {id === "hud" && (
                  <button type="button" className="nl-ed-btn" onClick={() => void actions.updateSettings({ hud: { ...hudOf(getLayerState().settings), collapsed: !cur.collapsed } })}>
                    {t(cur.collapsed ? "Expand" : "Collapse")}
                  </button>
                )}
                <button type="button" className="nl-ed-btn nl-ed-reset" title={t("Reset")} aria-label={`${t("Reset")}: ${t(LABEL[id])}`} onClick={() => reset(id)}>
                  ↺
                </button>
              </div>
              {resizable(id) && <span className="nl-ed-resize" title={t("Drag to resize")} onPointerDown={onDown(id, "resize")} />}
            </div>
          );
        })}

        <div className="nl-ed-bar" role="toolbar" aria-label={t("Edit layout")} onPointerDown={(e) => e.stopPropagation()}>
          <div className="nl-ed-bar-row">
            <strong>{t("Edit layout")}</strong>
            <button type="button" className={`nl-ed-btn nl-ed-snap ${snapOn ? "is-on" : ""}`} aria-pressed={snapOn} onClick={() => setSnapOn(!snapOn)}>
              {t("Snapping")}: {t(snapOn ? "On" : "Off")}
            </button>
            <button type="button" className="nl-ed-btn" onClick={() => reset("all")}>
              {t("Reset all")}
            </button>
            <button type="button" className="nl-ed-btn nl-ed-done" onClick={done}>
              {t("Done")}
            </button>
          </div>
          <div className="nl-ed-hint">{t("Drag any piece to move it · drag a corner to resize · hold Alt or Shift to move freely · arrow keys nudge (Shift: 10 px)")}</div>
          <div className="nl-ed-hint">
            {tf("Esc or {key} saves and locks the overlay", { key: keyLabel(settings.hotkeyHudEdit) || "Esc" })}
          </div>
          {off.hud && <div className="nl-ed-warn">{tf("The HUD is switched off — {key} shows it in game", { key: keyLabel(settings.hotkeyHud) || "—" })}</div>}
          {sample && <div className="nl-ed-note">{t("Sample content — your build shows here in game")}</div>}
        </div>
      </div>
    </>
  );
}

const area = (r: Rect) => r.width * r.height;
