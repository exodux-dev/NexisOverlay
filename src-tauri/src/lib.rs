//! Nexis Overlay — lightweight, open-source ARAM Mayhem companion.
//!
//! Backend responsibilities (all read-only towards the game):
//!   * poll Riot's Live Client Data API + LCU champ select  (live.rs, lcu.rs)
//!   * League client push events (champ select, gameflow)  (lcu_ws.rs, lcu_events.rs)
//!   * hotkey-triggered screen capture + Windows OCR        (capture.rs)
//!   * persistence for settings / match history / caches   (store.rs)
//!   * window management: interactive overlay + click-through HUD
//!   * opt-in "Import to League": rune page / item set via the League *client* API (league_import.rs)
//!   * read-only scouting from the client's match history (lcu_scout.rs)

mod autostart;
mod backoff;
mod capture;
mod capture_privacy;
mod diag;
mod discord;
mod fullscreen;
mod gamewin;
mod geom;
mod hotkey_poll;
mod hud;
mod lcu;
mod lcu_events;
mod lcu_scout;
mod lcu_ws;
mod league_import;
mod live;
mod store;
mod tray_menu;
mod window;

use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[derive(Default)]
struct Hotkeys {
    toggle: Option<Shortcut>,
    scan: Option<Shortcut>,
    hud: Option<Shortcut>,
    hud_edit: Option<Shortcut>,
}

pub struct AppState {
    hotkeys: Mutex<Hotkeys>,
    settings: Mutex<Value>,
    pub in_game: AtomicBool,
    /// A champ select is running (set from the client's champ-select session, live.rs).
    pub in_champ_select: AtomicBool,
    hud_enabled: AtomicBool,
    pub http: reqwest::Client,
    portable: bool,
    /// Last time each hotkey action fired (toggle, scan, hud, hud edit) — dedupes the two detection paths.
    last_fired: Mutex<[Option<std::time::Instant>; 4]>,
    /// HUD layout editor open (the HUD window takes mouse input while true). See hud.rs.
    hud_edit: AtomicBool,
    /// Bumped on every edit-mode change (the timeout only ends the session it was started for).
    hud_edit_gen: AtomicU64,
    /// Editor opened from Settings: show the main window again when it closes.
    hud_edit_reopen_main: AtomicBool,
    /// Foreground window seen while editing; a change (Alt+Tab…) ends edit mode.
    hud_edit_fg: Mutex<Option<isize>>,
    /// True while the user records a new keybind in Settings.
    hotkeys_suspended: AtomicBool,
    /// Whether the current game mode has augments (ARAM: Mayhem / Arena), as the UI sees it. Gates
    /// the OCR loop when the live game's own mode (`game_mode`) isn't known.
    augment_mode: AtomicBool,
    /// The live game's `gameData.gameMode` ("KIWI" = ARAM: Mayhem, "CHERRY" = Arena, ...), empty
    /// outside a game (live.rs).
    pub game_mode: Mutex<String>,
    /// The League game window: client area on screen, monitor, DPI, minimized / in front
    /// (gamewin.rs). The HUD layer is placed over it and scans are relative to it.
    pub game_window: Mutex<Option<gamewin::GameWindow>>,
    /// League runs in exclusive fullscreen (overlays can't draw over it), and which signal said so
    /// (fullscreen.rs, checked by the game-window tracker).
    fullscreen: Mutex<Option<fullscreen::Signal>>,
    /// League client credentials found by the champ-select watcher (used by the import commands).
    lcu_creds: Mutex<Option<lcu::Credentials>>,
    /// Where the HUD layer is drawing right now (badges, panel, notices), as fractions of the
    /// layer, which covers the game's client area (else the primary monitor). Blacked out of augment scans so OCR never reads our own text. This replaces
    /// excluding our windows from capture, which made recorders (GeForce Instant Replay /
    /// desktop capture) treat the screen as protected content and switch themselves off.
    capture_mask: Mutex<Vec<capture::Region>>,
    /// Augment cards are on screen right now (the app saw an offer): scan faster to catch the pick.
    offer_active: AtomicBool,
    /// League's shop window is open (read from the screen, see shop_detect_loop).
    shop_open: AtomicBool,
}

impl AppState {
    fn setting_str(&self, key: &str, default: &str) -> String {
        self.settings
            .lock()
            .ok()
            .and_then(|s| s.get(key).and_then(|v| v.as_str()).map(str::to_string))
            .unwrap_or_else(|| default.to_string())
    }
    pub fn league_path(&self) -> String {
        self.setting_str("leaguePath", "")
    }
    /// Boolean setting with a default (settings are stored as free-form JSON).
    pub fn flag(&self, key: &str, default: bool) -> bool {
        self.settings.lock().ok().and_then(|s| s.get(key).and_then(Value::as_bool)).unwrap_or(default)
    }
    pub fn auto_detect(&self) -> bool {
        self.settings
            .lock()
            .ok()
            .and_then(|s| s.get("autoDetectAugments").and_then(Value::as_bool))
            .unwrap_or(true)
    }
    /// Can augment cards show up in this game? From the live game's mode when known (ARAM: Mayhem
    /// or Arena), else from what the UI detected.
    fn augments_possible(&self) -> bool {
        let gm = self.game_mode.lock().map(|g| g.clone()).unwrap_or_default();
        if gm.is_empty() {
            self.augment_mode.load(Ordering::Relaxed)
        } else {
            live::is_augment_mode(&gm)
        }
    }
    fn scan_region(&self) -> capture::Region {
        self.settings
            .lock()
            .ok()
            .and_then(|s| s.get("scanRegion").cloned())
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default()
    }
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

/// Hide without moving focus anywhere (automatic hides, e.g. when the game starts).
pub fn hide_main(app: &AppHandle) {
    window::save_now(app);
    if let Some(w) = main_window(app) {
        let _ = w.hide();
        window::set_mini(app, &w, false);
        suspend_webview(&w);
    }
}

/// A hidden window's WebView2 still thinks it's visible: it keeps compositing CSS animations and
/// running `requestAnimationFrame` at full rate. Telling WebView2 it's hidden (controller
/// `IsVisible = false`) lets Chromium pause rendering and throttle timers (`document.hidden`
/// becomes true) while the overlay is closed. Events still reach the page.
fn suspend_webview(w: &WebviewWindow) {
    let _ = w.as_ref().hide();
}

fn resume_webview(w: &WebviewWindow) {
    let _ = w.as_ref().show();
}

/// During champ select with the pick bar on, closing the full overlay goes back to the pick bar
/// (it opened from there, or would have); closing the pick bar itself hides everything.
fn back_to_pick_bar(app: &AppHandle, w: &WebviewWindow) -> bool {
    let state = app.state::<AppState>();
    let pick_bar = state.in_champ_select.load(Ordering::Relaxed)
        && state.flag("autoShowChampSelect", true)
        && !state.flag("champSelectFull", false);
    if !pick_bar || window::is_mini() || !w.is_visible().unwrap_or(false) {
        return false;
    }
    window::save_now(app);
    window::set_mini(app, w, true);
    true
}

/// The user hid the overlay (hotkey / Esc / close button): hand focus back to the game.
pub fn hide_main_to_game(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        if back_to_pick_bar(app, &w) {
            return;
        }
    }
    window::save_now(app);
    if let Some(w) = main_window(app) {
        window::hide_and_return_focus(&w);
        window::set_mini(app, &w, false);
        suspend_webview(&w);
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        if !w.is_visible().unwrap_or(false) {
            // Remember who had focus (the game) and place the window *before* showing it: no flicker.
            window::remember_foreground(&w);
            window::restore(app, &w);
        }
        resume_webview(&w);
        let _ = w.show();
        let _ = w.unminimize();
        window::focus(&w);
    }
}

/// In game, clicking or Alt+Tabbing away from the overlay hides it (instead of leaving it open
/// behind League). Checked again after a moment so a focus hop inside Nexis doesn't count.
fn hide_on_blur_in_game(app: &AppHandle, w: &WebviewWindow) {
    let app = app.clone();
    w.on_window_event(move |e| {
        if !matches!(e, tauri::WindowEvent::Focused(false)) {
            return;
        }
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(150)).await;
            let state = app.state::<AppState>();
            if !state.in_game.load(Ordering::Relaxed) || state.hud_edit.load(Ordering::Relaxed) || window::is_mini() {
                return;
            }
            if let Some(w) = main_window(&app) {
                if w.is_visible().unwrap_or(false) && !w.is_focused().unwrap_or(true) {
                    hide_main(&app);
                }
            }
        });
    });
}

fn toggle_main(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let visible = w.is_visible().unwrap_or(false);
        if visible && window::is_mini() {
            // The hotkey on the compact champ-select view expands it to the full overlay.
            window::set_mini(app, &w, false);
            window::focus(&w);
        } else if visible {
            hide_main_to_game(app);
        } else {
            show_main(app);
        }
    }
}

/// The "hud" window is a transparent, click-through layer over the game's client area (else the
/// primary monitor) that draws the mini HUD and the augment tier badges under the in-game augment
/// cards.
/// It's shown only while in game (or while its layout editor is open), never takes focus, and
/// ignores the mouse except in the layout editor (see hud.rs).
pub fn sync_hud_visibility(app: &AppHandle) {
    let state = app.state::<AppState>();
    let in_game = state.in_game.load(Ordering::Relaxed);
    let editing = state.hud_edit.load(Ordering::Relaxed);
    let preview = HUD_PREVIEW.load(Ordering::Relaxed);
    let want = editing || preview || (in_game && (state.hud_enabled.load(Ordering::Relaxed) || state.auto_detect()));
    if let Some(hud) = hud::window(app) {
        if want {
            place_layer(app, &hud);
            // Show first: the native window must exist before it can be made click-through.
            hud::show_passive(&hud);
            hud::apply_cursor_mode(app, &hud);
        } else {
            let _ = hud.set_ignore_cursor_events(true);
            let _ = hud.hide();
        }
        // After tao has applied the style changes above (queued on the main thread before this).
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            hud::keep_tool_window(&handle);
            sync_hud_suspended(&handle);
        });
    }
}

/// The HUD layer's webview is suspended (see `suspend_webview`) while its window is hidden.
static HUD_SUSPENDED: AtomicBool = AtomicBool::new(false);

/// Suspend the HUD layer's webview while the layer is hidden (no rendering or full-rate timers
/// outside games), resume it when shown. Decided on the main thread from the window's real
/// visibility, after the show / hide queued before it, so syncs racing from several threads can't
/// leave a visible layer suspended. On resume the layer re-reads settings, in case something it
/// draws changed while it was throttled.
fn sync_hud_suspended(app: &AppHandle) {
    let Some(hud) = hud::window(app) else { return };
    if hud.is_visible().unwrap_or(false) {
        if HUD_SUSPENDED.swap(false, Ordering::SeqCst) {
            resume_webview(&hud);
            let _ = app.emit_to("hud", "settings-changed", ());
        }
    } else if !HUD_SUSPENDED.swap(true, Ordering::SeqCst) {
        suspend_webview(&hud);
    }
}

/// Calibration preview (Settings → Diagnostics): the HUD layer shows the scan region and sample
/// tier badges, click-through, while the user tunes them. Bumped generation = timeout owner.
static HUD_PREVIEW: AtomicBool = AtomicBool::new(false);
static HUD_PREVIEW_GEN: AtomicU64 = AtomicU64::new(0);

/// The primary monitor's rectangle (physical pixels).
fn primary_rect(w: &WebviewWindow) -> Option<geom::PxRect> {
    let mon = w.primary_monitor().ok().flatten()?;
    let (p, s) = (mon.position(), mon.size());
    Some(geom::PxRect::new(p.x, p.y, s.width.min(i32::MAX as u32) as i32, s.height.min(i32::MAX as u32) as i32))
}

/// The area the HUD layer covers and scans are relative to: the game's client area when the game
/// window is on screen, else the primary monitor.
fn layer_area(app: &AppHandle) -> Option<geom::PxRect> {
    let primary = hud::window(app).or_else(|| main_window(app)).and_then(|w| primary_rect(&w));
    geom::layer_area(gamewin::current_area(app), primary)
}

/// Cover the layer area exactly (moves across monitors, follows a windowed game). No-op when it's
/// already there.
fn place_layer(app: &AppHandle, hud: &WebviewWindow) {
    let Some(a) = layer_area(app) else { return };
    let (pos, size) = (tauri::PhysicalPosition::new(a.x, a.y), tauri::PhysicalSize::new(a.w.max(1) as u32, a.h.max(1) as u32));
    if hud.outer_position().ok() == Some(pos) && hud.inner_size().ok() == Some(size) {
        return;
    }
    // Move first, then size, then pin the position again: crossing onto a monitor with another
    // DPI makes Windows / tao rescale the window (WM_DPICHANGED), which would undo a size set
    // beforehand (same as window.rs `apply`).
    let _ = hud.set_position(pos);
    let _ = hud.set_size(size);
    let _ = hud.set_position(pos);
}

/// Game-window tracker (gamewin.rs): the game moved / resized / changed monitor, was minimized or
/// restored, or came to the front. Re-place the HUD over it and keep it above the game.
pub fn on_game_window_changed(app: &AppHandle, prev: Option<gamewin::GameWindow>, now: Option<gamewin::GameWindow>) {
    let Some(hud) = hud::window(app) else { return };
    if !hud.is_visible().unwrap_or(false) {
        return;
    }
    let (area_before, area_now) = (prev.and_then(|g| g.area()), now.and_then(|g| g.area()));
    // Minimizing keeps the layer where it was (no jump to the primary monitor and back).
    if area_now != area_before && (area_now.is_some() || now.is_none()) {
        place_layer(app, &hud);
    }
    let came_to_front = now.map(|g| g.foreground).unwrap_or(false) && !prev.map(|g| g.foreground).unwrap_or(false);
    if came_to_front || (area_now.is_some() && area_now != area_before) {
        hud::reassert_topmost(&hud);
    }
}

/// The exclusive-fullscreen check's latest verdict (gamewin.rs): stored, logged and sent to the
/// windows as `fullscreen-exclusive` (true / false) when it changes.
pub fn on_fullscreen_check(app: &AppHandle, signal: Option<fullscreen::Signal>) {
    let state = app.state::<AppState>();
    let prev = match state.fullscreen.lock() {
        Ok(mut f) => std::mem::replace(&mut *f, signal),
        Err(_) => return,
    };
    if prev.is_some() == signal.is_some() {
        return;
    }
    match signal {
        Some(s) => diag::warn("app", format!("League is in exclusive fullscreen ({}): overlays can't draw over it", s.label())),
        None => diag::info("app", "League is no longer in exclusive fullscreen"),
    }
    let _ = app.emit("fullscreen-exclusive", signal.is_some());
}

/// Whether League is in exclusive fullscreen right now (the event only reports changes).
#[tauri::command]
fn get_fullscreen_exclusive(state: tauri::State<AppState>) -> bool {
    state.fullscreen.lock().map(|f| f.is_some()).unwrap_or(false)
}

/// HUD layer → where it draws (fractions of the layer = the game's client area), so scans can
/// black those spots out.
#[tauri::command]
fn set_capture_mask(state: tauri::State<AppState>, rects: Vec<capture::Region>) {
    if let Ok(mut m) = state.capture_mask.lock() {
        *m = rects.into_iter().take(64).collect();
    }
}

/// Everything of ours on screen during a scan: the HUD layer's drawn areas, plus the main
/// window when it is open (as fractions of the layer area, see `layer_area`).
fn capture_mask(app: &AppHandle, area: Option<geom::PxRect>) -> Vec<capture::Region> {
    let mut out = app.state::<AppState>().capture_mask.lock().map(|m| m.clone()).unwrap_or_default();
    if let (Some(w), Some(area)) = (main_window(app), area) {
        // Mask the overlay only where it actually covers the screen: when it has focus or stays on
        // top (setting, compact champ-select view). Open but behind League (you clicked back into
        // the game), the augment cards are what's on screen there and must be read.
        let on_top = w.is_focused().unwrap_or(false) || window::is_mini() || app.state::<AppState>().flag("alwaysOnTop", false);
        if on_top && w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false) {
            if let (Ok(pos), Ok(size)) = (w.outer_position(), w.outer_size()) {
                let r = geom::PxRect::new(pos.x, pos.y, size.width.min(i32::MAX as u32) as i32, size.height.min(i32::MAX as u32) as i32);
                let f = geom::to_frac(r, area);
                out.push(capture::Region { x: f.x, y: f.y, w: f.w, h: f.h });
            }
        }
    }
    out
}

fn run_scan(app: AppHandle) {
    let region = app.state::<AppState>().scan_region();
    tauri::async_runtime::spawn(async move {
        let _ = app.emit("augment-scan-started", ());
        let payload = scan_payload(&app, region, false, false).await;
        let _ = app.emit("augment-scan", payload);
        show_main(&app);
        let _ = app.emit("navigate", "augments");
    });
}

/// Run one scan off the async runtime and wrap it as the `augment-scan` payload (also logged).
async fn scan_payload(app: &AppHandle, region: capture::Region, auto: bool, debug: bool) -> Value {
    let game = gamewin::current_area(app);
    let mask = capture_mask(app, layer_area(app));
    let result = tauri::async_runtime::spawn_blocking(move || capture::scan(region, &mask, debug, game)).await;
    match result {
        Ok(Ok(scan)) => {
            diag::scan_ok(auto, scan.lines.len(), scan.millis);
            json!({ "ok": true, "auto": auto, "scan": scan })
        }
        Ok(Err(e)) => {
            diag::scan_err(auto, &e);
            json!({ "ok": false, "auto": auto, "error": e })
        }
        Err(e) => {
            diag::scan_err(auto, &e.to_string());
            json!({ "ok": false, "auto": auto, "error": e.to_string() })
        }
    }
}

/// (Re)registers the global hotkeys from settings. Returns human-readable errors.
fn apply_hotkeys(app: &AppHandle) -> Vec<String> {
    let state = app.state::<AppState>();
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let suspended = state.hotkeys_suspended.load(Ordering::Relaxed);
    let mut errors = Vec::new();
    let mut status = Vec::new();
    let mut parse = |action: &'static str, key: &str, default: &str| -> Option<Shortcut> {
        let raw = state.setting_str(key, default);
        if raw.trim().is_empty() {
            return None;
        }
        let mut row = diag::HotkeyStatus { action, combo: raw.clone(), registered: false, polled: false, error: None };
        let parsed = match raw.parse::<Shortcut>() {
            // While a keybind is being recorded, don't register (it would swallow the keystroke);
            // the shortcuts are still parsed so the poller knows them after recording ends.
            Ok(s) if suspended => Some(s),
            // A key with no modifier (the default ` toggle) is never registered system-wide: that
            // would swallow it in every app (chat, editors). The poller below reads it instead and
            // only acts while League or Nexis is in front.
            Ok(s) if s.mods.is_empty() && cfg!(windows) && hotkey_poll::vk_for(&s.key).is_some() => Some(s),
            Ok(s) => match gs.register(s) {
                Ok(()) => {
                    row.registered = true;
                    Some(s)
                }
                Err(e) => {
                    errors.push(format!("{raw}: {e}"));
                    row.error = Some(e.to_string());
                    None
                }
            },
            Err(e) => {
                errors.push(format!("{raw}: {e}"));
                row.error = Some(e.to_string());
                None
            }
        };
        row.polled = cfg!(windows) && parsed.as_ref().map(|s| hotkey_poll::vk_for(&s.key).is_some()).unwrap_or(false);
        status.push(row);
        parsed
    };
    let toggle = parse("Show / hide overlay", "hotkeyToggle", "`");
    let scan = parse("Scan augments", "hotkeyScan", "Ctrl+Shift+X");
    let hud = parse("Toggle HUD", "hotkeyHud", "Ctrl+Shift+H");
    let hud_edit = parse("Edit HUD layout", "hotkeyHudEdit", "Ctrl+Shift+L");
    *state.hotkeys.lock().unwrap() = Hotkeys { toggle, scan, hud, hud_edit };
    if !suspended {
        diag::set_hotkeys(status);
    }
    errors
}

/// A modifier-less hotkey only counts while League's game window, the League client or a Nexis
/// window has focus, so typing that key elsewhere does nothing (also when no game is running).
fn bare_key_allowed() -> bool {
    window::league_or_nexis_in_front()
}

fn on_hotkey(app: &AppHandle, shortcut: &Shortcut) {
    if shortcut.mods.is_empty() && !bare_key_allowed() {
        return;
    }
    let state = app.state::<AppState>();
    let (is_toggle, is_scan, is_hud, is_hud_edit) = {
        let hk = state.hotkeys.lock().unwrap();
        (
            hk.toggle.as_ref() == Some(shortcut),
            hk.scan.as_ref() == Some(shortcut),
            hk.hud.as_ref() == Some(shortcut),
            hk.hud_edit.as_ref() == Some(shortcut),
        )
    };
    let action = if is_toggle {
        0
    } else if is_scan {
        1
    } else if is_hud {
        2
    } else if is_hud_edit {
        3
    } else {
        return;
    };
    // A combo with modifiers reaches us twice per press (the registered shortcut and the key
    // poller, at most ~40 ms apart): drop the second. A bare key (the ` toggle) only comes from the
    // poller, which already fires once per press, so it can be spammed with no lockout.
    if !shortcut.mods.is_empty() {
        let mut last = state.last_fired.lock().unwrap();
        if last[action].map(|t| t.elapsed() < std::time::Duration::from_millis(80)).unwrap_or(false) {
            return;
        }
        last[action] = Some(std::time::Instant::now());
    }
    if is_hud_edit {
        hud::toggle_edit(app);
    } else if is_toggle {
        toggle_main(app);
    } else if is_scan {
        run_scan(app.clone());
    } else if is_hud {
        toggle_hud(app);
    }
}

/// Flip the in-game HUD on/off and persist it (hotkey and tray menu).
fn toggle_hud(app: &AppHandle) {
    let state = app.state::<AppState>();
    {
        // Flip and write while holding the settings lock (like save_settings), so a save racing
        // with the hotkey can't put back a copy without the change.
        let mut s = state.settings.lock().unwrap();
        let now = !state.hud_enabled.load(Ordering::Relaxed);
        state.hud_enabled.store(now, Ordering::Relaxed);
        if !s.is_object() {
            *s = json!({});
        }
        s["hudEnabled"] = Value::Bool(now);
        let _ = store::write_json(app, "settings.json", &s);
    }
    sync_hud_visibility(app);
    let _ = app.emit("settings-changed", ());
}

/// While in game, periodically OCR the augment-card region so tier badges can appear
/// under the cards automatically. Cheap: one cropped capture + Windows OCR (~50 ms).
async fn auto_detect_loop(app: AppHandle) {
    let mut last_error_sent = false;
    let mut backoff = backoff::Backoff::default();
    loop {
        // ~0.6 s: badges appear within about half a second of the offer (one cropped capture +
        // OCR is ~50 ms, and this only runs in augment modes with the game in front). While cards
        // are on screen, every 0.15 s, so the short flash of the card you pick is caught.
        let fast = app.state::<AppState>().offer_active.load(Ordering::Relaxed);
        tokio::time::sleep(std::time::Duration::from_millis(if fast { 150 } else { 600 })).await;
        let state = app.state::<AppState>();
        // Only while an augment offer is plausible: in game, in a mode with augments (Mayhem /
        // Arena), auto-detect on, not editing the HUD layout, and the game (or our overlay) in front.
        if !state.in_game.load(Ordering::Relaxed)
            || !state.auto_detect()
            || !state.augments_possible()
            || state.hud_edit.load(Ordering::Relaxed)
            || gamewin::minimized(&app)
            || !window::game_in_front(&app)
            || !backoff.ready(std::time::Instant::now())
        {
            continue;
        }
        let region = state.scan_region();
        let payload = scan_payload(&app, region, true, false).await;
        let ok = payload["ok"].as_bool() == Some(true);
        scan_outcome(&mut backoff, "augment", ok);
        if ok {
            last_error_sent = false;
            let _ = app.emit("augment-scan", payload);
        } else if !last_error_sent {
            last_error_sent = true;
            let _ = app.emit("augment-scan", payload);
        }
    }
}

/// Count a background scan's result: repeated failures pause the loop (backoff.rs), shown in
/// Diagnostics.
fn scan_outcome(backoff: &mut backoff::Backoff, name: &'static str, ok: bool) {
    let now = std::time::Instant::now();
    if ok {
        if backoff.failures() > 0 {
            backoff.success();
            diag::scan_loop(name, 0, std::time::Duration::ZERO);
        }
    } else {
        backoff.failure(now);
        diag::scan_loop(name, backoff.failures(), backoff.paused_for(now));
    }
}

/// While in game, check about twice a second whether League's shop window is open (OCR of its tab
/// row only: a small cropped capture, ~10–20 ms). The HUD shows what to buy only while you shop.
/// Emits `shop-open` (true / false) when it changes.
async fn shop_detect_loop(app: AppHandle) {
    let set = |app: &AppHandle, open: bool| {
        let state = app.state::<AppState>();
        if state.shop_open.swap(open, Ordering::Relaxed) != open {
            let _ = app.emit("shop-open", open);
        }
    };
    let mut backoff = backoff::Backoff::default();
    loop {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let state = app.state::<AppState>();
        if !state.in_game.load(Ordering::Relaxed) || !state.flag("shopDetect", true) || state.hud_edit.load(Ordering::Relaxed) {
            set(&app, false);
            continue;
        }
        // The shop exists in every mode, but only on screen while the game is in front.
        if gamewin::minimized(&app) || !window::game_in_front(&app) || !backoff.ready(std::time::Instant::now()) {
            continue;
        }
        let game = gamewin::current_area(&app);
        let mask = capture_mask(&app, layer_area(&app));
        let found = tauri::async_runtime::spawn_blocking(move || capture::scan(capture::SHOP_BAND, &mask, false, game)).await;
        scan_outcome(&mut backoff, "shop", matches!(found, Ok(Ok(_))));
        if let Ok(Ok(scan)) = found {
            let texts: Vec<&str> = scan.lines.iter().map(|l| l.text.as_str()).collect();
            set(&app, capture::shop_header_seen(&texts));
        }
    }
}

/// Fallback hotkey detection that also works while League is focused (see hotkey_poll.rs).
/// Full rate (~60 polls/s: a few GetAsyncKeyState calls each, far below even a fast tap's length)
/// only while League (game or client) or a Nexis window is in front, or the layout editor is open.
/// Otherwise nothing is polled, only the foreground is checked 4 times a second: combos are
/// registered shortcuts there, and bare keys don't count outside League / Nexis anyway.
fn spawn_hotkey_poller(app: AppHandle) {
    if !cfg!(windows) {
        return;
    }
    const FAST: std::time::Duration = std::time::Duration::from_millis(16);
    const SLOW: std::time::Duration = std::time::Duration::from_millis(250);
    std::thread::spawn(move || {
        let mut was = [false; 4];
        let mut esc_was = false;
        let mut edit_since: Option<std::time::Instant> = None;
        let mut edit_keys = hud::EditKeys::default();
        let mut fast = true;
        loop {
            std::thread::sleep(if fast { FAST } else { SLOW });
            let state = app.state::<AppState>();
            // HUD layout editor: Esc / focus change always restore click-through (hud.rs).
            if state.hud_edit.load(Ordering::Relaxed) {
                let since = *edit_since.get_or_insert_with(std::time::Instant::now);
                let esc = hotkey_poll::vk_down(0x1B);
                hud::poll_edit(&app, esc, esc_was, since);
                esc_was = esc;
                // Arrow-key nudges / Alt for the layout editor (the layer never has focus).
                if state.hud_edit.load(Ordering::Relaxed) {
                    edit_keys.poll(&app, hotkey_poll::vk_down);
                }
            } else {
                edit_since = None;
                esc_was = false;
                edit_keys = hud::EditKeys::default();
            }
            let was_fast = fast;
            fast = state.hud_edit.load(Ordering::Relaxed) || window::league_or_nexis_in_front();
            if !fast {
                continue;
            }
            if state.hotkeys_suspended.load(Ordering::Relaxed) {
                // Treat keys as already held: after recording a new combo it must be
                // released and pressed again before it fires.
                was = [true; 4];
                continue;
            }
            let keys = {
                let hk = state.hotkeys.lock().unwrap();
                [hk.toggle, hk.scan, hk.hud, hk.hud_edit]
            };
            for (i, sc) in keys.iter().enumerate() {
                let held = sc.as_ref().map(hotkey_poll::is_held).unwrap_or(false);
                // Back from slow mode: a key already down was pressed in another app (a combo there
                // already fired as a registered shortcut), so it only counts once released.
                if held && !was[i] && was_fast {
                    if let Some(sc) = sc {
                        on_hotkey(&app, sc);
                    }
                }
                was[i] = held;
            }
        }
    });
}

// ---------------------------------------------------------------- portable mode

/// Nexis is portable: ALL app data (settings, history, caches and the WebView's own storage)
/// lives in a `data` folder next to the executable, and nothing is written to AppData.
/// Deleting the folder removes everything.
///
/// Only if that folder can't be written (e.g. the exe was placed in Program Files) does it fall
/// back to the normal per-user app data directory. `NEXIS_DATA_DIR` overrides the location.
fn portable_data_dir() -> Option<std::path::PathBuf> {
    if let Ok(custom) = std::env::var("NEXIS_DATA_DIR") {
        let dir = std::path::PathBuf::from(custom);
        if std::fs::create_dir_all(&dir).is_ok() {
            return Some(dir);
        }
    }
    let exe = std::env::current_exe().ok()?;
    let data = exe.parent()?.join("data");
    std::fs::create_dir_all(&data).ok()?;
    // Make sure we can actually write there.
    let probe = data.join(".write-test");
    std::fs::write(&probe, b"ok").ok()?;
    let _ = std::fs::remove_file(probe);
    Some(data)
}

// ---------------------------------------------------------------- commands

#[tauri::command]
fn app_info(app: AppHandle) -> Value {
    json!({
        "portable": app.state::<AppState>().portable,
        "dataDir": store::data_dir(&app).to_string_lossy(),
        "version": app.package_info().version.to_string(),
        "settingsNotice": store::settings_notice(),
    })
}


#[tauri::command]
fn get_settings(state: tauri::State<AppState>) -> Value {
    state.settings.lock().unwrap().clone()
}

/// Top-level keys of `patch` replace those of `base` (settings are saved as patches of changed keys).
fn merge_settings(base: &Value, patch: Value) -> Value {
    let mut out = if base.is_object() { base.clone() } else { json!({}) };
    if let (Some(o), Value::Object(p)) = (out.as_object_mut(), patch) {
        o.extend(p);
    }
    out
}

/// `merge`: `settings` holds only the changed keys (the UI sends patches). Merged into the current
/// settings and written while holding the settings lock, so the main window, the HUD window (layout
/// editor) and the hotkeys saving at the same moment can't undo each other's change with a stale copy.
#[tauri::command]
fn save_settings(app: AppHandle, settings: Value, background: Option<bool>, merge: Option<bool>) -> Result<Vec<String>, String> {
    if !settings.is_object() {
        return Err("settings must be an object".into());
    }
    let state = app.state::<AppState>();
    {
        let mut cur = state.settings.lock().unwrap();
        let next = if merge.unwrap_or(false) { merge_settings(&cur, settings) } else { settings };
        // Background saves (remembered champion, migrations) never replace a settings file that
        // couldn't be read at startup — only a change made by the user does (see store.rs).
        if !(background.unwrap_or(false) && store::settings_held()) {
            store::write_json(&app, "settings.json", &next)?;
        }
        state.hud_enabled.store(next.get("hudEnabled").and_then(Value::as_bool).unwrap_or(true), Ordering::Relaxed);
        *cur = next;
    }
    sync_hud_visibility(&app);
    capture_privacy::apply(&app);
    let errors = apply_hotkeys(&app);
    let _ = app.emit("settings-changed", ());
    Ok(errors)
}

#[tauri::command]
fn load_store(app: AppHandle, name: String) -> Value {
    if !store::valid_store_name(&name) {
        return Value::Null;
    }
    store::read_json(&app, &name).unwrap_or(Value::Null)
}

#[tauri::command]
fn save_store(app: AppHandle, name: String, value: Value) -> Result<(), String> {
    if !store::valid_store_name(&name) {
        return Err("invalid store name".into());
    }
    if name == "settings.json" || name.contains(".bak.") || name.contains(".corrupt-") {
        return Err("use save_settings".into());
    }
    store::write_json(&app, &name, &value)
}

#[tauri::command]
async fn fetch_json(app: AppHandle, url: String, cache: String, max_age_hours: f64) -> Result<Value, String> {
    let state = app.state::<AppState>();
    let client = state.http.clone();
    let stats_url = state.setting_str("statsUrl", "");
    store::fetch_json_cached(&app, &client, &url, &cache, max_age_hours, &stats_url).await
}

/// Temporarily release global hotkeys while the user records a new keybind in Settings,
/// so pressing the current combo doesn't trigger it.
#[tauri::command]
fn suspend_hotkeys(app: AppHandle, suspended: bool) -> Vec<String> {
    app.state::<AppState>().hotkeys_suspended.store(suspended, Ordering::Relaxed);
    if suspended {
        let _ = app.global_shortcut().unregister_all();
        Vec::new()
    } else {
        apply_hotkeys(&app)
    }
}

#[tauri::command]
async fn fetch_text(app: AppHandle, url: String, cache: String, max_age_hours: f64) -> Result<String, String> {
    let client = app.state::<AppState>().http.clone();
    store::fetch_text_cached(&app, &client, &url, &cache, max_age_hours).await
}

/// The UI tells the backend whether the detected mode has augments (no OCR work otherwise).
#[tauri::command]
fn set_augment_mode(app: AppHandle, enabled: bool) {
    app.state::<AppState>().augment_mode.store(enabled, Ordering::Relaxed);
}

/// The app saw augment cards on screen (or they went away): scan faster meanwhile.
#[tauri::command]
fn set_offer_active(app: AppHandle, active: bool) {
    app.state::<AppState>().offer_active.store(active, Ordering::Relaxed);
}

/// Sites the UI links to (credits, repo, update page). Anything else is refused, so the webview
/// can never make the OS open a local file, a `ms-settings:`-style URI or an arbitrary site.
const LINK_HOSTS: &[&str] = &["github.com", "hexmayhem.com", "www.hexmayhem.com", "op.gg", "www.op.gg", "developer.riotgames.com", "ko-fi.com"];

fn link_allowed(url: &str) -> bool {
    store::https_host(url).is_some_and(|h| LINK_HOSTS.contains(&h.as_str()))
}

/// Open an https link (allow-listed site) in the user's default browser.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !link_allowed(&url) {
        return Err("only links to known sites can be opened".into());
    }
    #[cfg(windows)]
    let r = std::process::Command::new("explorer").arg(&url).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(&url).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

/// Open / close the HUD layout editor (Settings button, the HUD's own Done button).
#[tauri::command]
fn set_hud_edit(app: AppHandle, on: bool, from_settings: Option<bool>) {
    hud::set_edit(&app, on, from_settings.unwrap_or(false));
}

#[tauri::command]
fn get_hud_edit(state: tauri::State<AppState>) -> bool {
    state.hud_edit.load(Ordering::Relaxed)
}

/// `debug` (Settings → Diagnostics → Test augment detection): scan now and return the result
/// with a downscaled screenshot preview, without emitting events or switching views.
/// Normal scans (hotkey / tray / no flag) never encode images.
#[tauri::command]
async fn scan_augments(app: AppHandle, debug: Option<bool>) -> Option<Value> {
    if debug.unwrap_or(false) {
        let region = app.state::<AppState>().scan_region();
        return Some(scan_payload(&app, region, false, true).await);
    }
    run_scan(app);
    None
}

/// Show / hide the calibration preview on the HUD layer (auto-off after 3 minutes).
#[tauri::command]
fn set_hud_preview(app: AppHandle, on: bool) {
    HUD_PREVIEW.store(on, Ordering::Relaxed);
    let gen = HUD_PREVIEW_GEN.fetch_add(1, Ordering::Relaxed) + 1;
    sync_hud_visibility(&app);
    let _ = app.emit("hud-preview", on);
    if on {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(hud::EDIT_TIMEOUT).await;
            if HUD_PREVIEW_GEN.load(Ordering::Relaxed) == gen && HUD_PREVIEW.swap(false, Ordering::Relaxed) {
                sync_hud_visibility(&app);
                let _ = app.emit("hud-preview", false);
            }
        });
    }
}

#[tauri::command]
fn get_hud_preview() -> bool {
    HUD_PREVIEW.load(Ordering::Relaxed)
}

/// Everything Settings → Diagnostics shows that only the backend knows.
#[tauri::command]
fn diagnostics(app: AppHandle) -> Value {
    let state = app.state::<AppState>();
    let mut v = diag::snapshot();
    let hud = hud::window(&app);
    let dir = store::data_dir(&app);
    let probe = dir.join(".write-test");
    let writable = std::fs::write(&probe, b"ok").is_ok();
    let _ = std::fs::remove_file(probe);
    v["hud"] = json!({
        "visible": hud.as_ref().and_then(|w| w.is_visible().ok()).unwrap_or(false),
        "editing": state.hud_edit.load(Ordering::Relaxed),
        "clickThrough": !state.hud_edit.load(Ordering::Relaxed),
        "enabled": state.hud_enabled.load(Ordering::Relaxed),
        "preview": HUD_PREVIEW.load(Ordering::Relaxed),
        "suspended": HUD_SUSPENDED.load(Ordering::Relaxed),
    });
    v["capturePrivacy"] = json!(capture_privacy::status());
    v["augment"] = json!({
        "autoDetect": state.auto_detect(),
        "modeHasAugments": state.augments_possible(),
        "gameMode": state.game_mode.lock().map(|g| g.clone()).unwrap_or_default(),
        "inGame": state.in_game.load(Ordering::Relaxed),
        "gameInFront": window::game_in_front(&app),
        "ocrAvailable": cfg!(windows),
    });
    v["gameWindow"] = json!(gamewin::current(&app));
    let fs = state.fullscreen.lock().ok().and_then(|f| *f);
    v["fullscreen"] = json!({ "exclusive": fs.is_some(), "signal": fs.map(|s| s.label()) });
    v["layerArea"] = json!(layer_area(&app));
    v["storage"] = json!({ "writable": writable, "portable": state.portable });
    v["platform"] = json!(format!("{} {}", std::env::consts::OS, std::env::consts::ARCH));
    v
}

/// Where exported files go (post-game images, History CSV / backups): `data\\exports` inside
/// Nexis' own folder, like everything else Nexis writes.
fn exports_dir(app: &AppHandle) -> std::path::PathBuf {
    store::data_dir(app).join("exports")
}

/// Keep a file name to [A-Za-z0-9-_] + one of the allowed extensions.
fn export_name(name: &str) -> Option<String> {
    let (stem, ext) = name.rsplit_once('.')?;
    let ext = ext.to_ascii_lowercase();
    if !["png", "csv", "json"].contains(&ext.as_str()) {
        return None;
    }
    let stem: String = stem.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(80).collect();
    Some(format!("{}.{ext}", if stem.is_empty() { "nexis" } else { &stem }))
}

/// Save an exported file (base64) into data\\exports; returns the full path. PNG, CSV or JSON only.
#[tauri::command]
fn save_export(app: AppHandle, name: String, data_base64: String) -> Result<String, String> {
    use base64::Engine;
    let name = export_name(&name).ok_or("only .png, .csv and .json files can be saved")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data_base64.as_bytes()).map_err(|e| e.to_string())?;
    if bytes.len() > 40_000_000 || (name.ends_with(".png") && !bytes.starts_with(&[0x89, b'P', b'N', b'G'])) {
        return Err("not a valid file".into());
    }
    let dir = exports_dir(&app);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// Show an exported file in Explorer (only files in data\\exports).
#[tauri::command]
fn reveal_export(app: AppHandle, path: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    let ok_name = p.file_name().and_then(|n| n.to_str()).and_then(export_name).is_some();
    if p.parent() != Some(exports_dir(&app).as_path()) || !ok_name {
        return Err("not a Nexis export".into());
    }
    // Explorer wants /select,"path" as one raw argument (normal quoting breaks paths with spaces).
    #[cfg(windows)]
    let r = {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer").raw_arg(format!("/select,\"{}\"", p.display())).spawn()
    };
    #[cfg(not(windows))]
    let r = std::process::Command::new("xdg-open").arg(p.parent().unwrap_or(&p)).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

/// Open Nexis's own data folder in the file manager (only ever that folder).
#[tauri::command]
fn open_data_dir(app: AppHandle) -> Result<(), String> {
    let dir = store::data_dir(&app);
    #[cfg(windows)]
    let r = std::process::Command::new("explorer").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(&dir).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(&dir).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn show_overlay(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
fn hide_overlay(app: AppHandle) {
    hide_main_to_game(&app);
}

/// Show the overlay as the champ-select pick bar (over the League client's free lower center).
pub fn show_main_mini(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        if !w.is_visible().unwrap_or(false) {
            window::set_mini(app, &w, true);
            resume_webview(&w);
            let _ = w.show();
            let _ = w.unminimize();
            // Showing / restoring can bring back the full window's old size: keep the bar's.
            window::ensure_mini_size(&w);
        } else {
            // Already open at full size (the user opened it): leave it alone.
        }
    }
}

/// Compact champ-select view on/off (the Expand button, or the show / hide hotkey while compact).
#[tauri::command]
fn set_mini_mode(app: AppHandle, on: bool) {
    if let Some(w) = main_window(&app) {
        window::set_mini(&app, &w, on);
        if !on {
            window::focus(&w);
        }
    }
}

#[tauri::command]
fn get_mini_mode() -> bool {
    window::is_mini()
}

/// Resize the main window to a preset ("compact" / "standard" / "large"), keeping its center.
#[tauri::command]
fn set_window_preset(app: AppHandle, preset: String) -> Result<(), String> {
    let w = main_window(&app).ok_or("no main window")?;
    window::apply_preset(&app, &w, &preset)
}

/// Forget the saved window spot: standard size, centered on League's monitor.
#[tauri::command]
fn reset_window(app: AppHandle) {
    if let Some(w) = main_window(&app) {
        window::reset(&app, &w);
    }
}

/// League's display mode (fullscreen / windowed / borderless), read-only.
#[tauri::command]
async fn league_window_mode(app: AppHandle) -> Value {
    window::league_window_mode(&app).await
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

// ---------------------------------------------------------------- tray icon

/// The tray menu (tray_menu.rs) with the given labels.
fn tray_menu<R: tauri::Runtime>(app: &AppHandle<R>, labels: &std::collections::HashMap<String, String>) -> tauri::Result<Menu<R>> {
    let menu = Menu::new(app)?;
    for entry in tray_menu::MENU {
        match *entry {
            tray_menu::Entry::Item(id, english) => menu.append(&MenuItem::with_id(app, id, tray_menu::label(labels, id, english), true, None::<&str>)?)?,
            tray_menu::Entry::Separator => menu.append(&PredefinedMenuItem::separator(app)?)?,
        }
    }
    Ok(menu)
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = tray_menu(app, &Default::default())?;
    let mut tray = TrayIconBuilder::with_id("tray")
        .tooltip("Nexis Overlay")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_tray_menu(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                toggle_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        tray = tray.icon(icon);
    }
    tray.build(app)?;
    Ok(())
}

/// Show the main window at full size (not the compact champ-select view), for a page.
fn show_main_full(app: &AppHandle) {
    show_main(app);
    if window::is_mini() {
        if let Some(w) = main_window(app) {
            window::set_mini(app, &w, false);
            window::focus(&w);
        }
    }
}

fn on_tray_menu(app: &AppHandle, id: &str) {
    match id {
        "show" => toggle_main(app),
        "hud" => toggle_hud(app),
        "hud-edit" => hud::toggle_edit(app),
        "scan" => run_scan(app.clone()),
        // Pages open in the main window (shown first if hidden in the tray).
        "overlays" | "settings" => {
            show_main_full(app);
            let _ = app.emit("navigate", id);
        }
        // The update check lives in the UI (GitHub releases); it shows the result.
        "updates" => {
            show_main_full(app);
            let _ = app.emit("check-updates", ());
        }
        "data" => {
            let _ = open_data_dir(app.clone());
        }
        "quit" => app.exit(0),
        _ => {}
    }
}

/// The UI's language changed (or it started): rebuild the tray menu with its labels.
#[tauri::command]
fn set_tray_labels(app: AppHandle, labels: std::collections::HashMap<String, String>) -> Result<(), String> {
    let Some(tray) = app.tray_by_id("tray") else {
        return Ok(()); // no tray on this PC
    };
    let menu = tray_menu(&app, &labels).map_err(|e| e.to_string())?;
    tray.set_menu(Some(menu)).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- entry

pub fn run() {
    let mut context = tauri::generate_context!();
    let portable = portable_data_dir();
    if let Some(dir) = &portable {
        context.config_mut().app.app_directories_override =
            Some(tauri::utils::config::AppDirectoriesOverride::Root(dir.clone()));
    }
    let is_portable = portable.is_some();

    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        on_hotkey(app, shortcut);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle().clone();
            let settings = store::load_settings(&handle);
            let hud_enabled = settings.get("hudEnabled").and_then(Value::as_bool).unwrap_or(true);
            app.manage(AppState {
                hotkeys: Mutex::new(Hotkeys::default()),
                settings: Mutex::new(settings),
                in_game: AtomicBool::new(false),
                in_champ_select: AtomicBool::new(false),
                hud_enabled: AtomicBool::new(hud_enabled),
                http: reqwest::Client::builder()
                    .user_agent("NexisOverlay/0.1 (+open-source)")
                    .timeout(std::time::Duration::from_secs(20))
                    .build()?,
                portable: is_portable,
                last_fired: Mutex::new([None; 4]),
                hud_edit: AtomicBool::new(false),
                hud_edit_gen: AtomicU64::new(0),
                hud_edit_reopen_main: AtomicBool::new(false),
                hud_edit_fg: Mutex::new(None),
                hotkeys_suspended: AtomicBool::new(false),
                augment_mode: AtomicBool::new(true),
                game_mode: Mutex::new(String::new()),
                game_window: Mutex::new(None),
                fullscreen: Mutex::new(None),
                lcu_creds: Mutex::new(None),
                capture_mask: Mutex::new(Vec::new()),
                offer_active: AtomicBool::new(false),
                shop_open: AtomicBool::new(false),
            });

            // The main window is created here (not from tauri.conf) so "See-through window" can pick
            // its transparency: a transparent WebView2 window is composited per-pixel by Windows, which
            // makes the mouse feel laggy over it on some PCs. Solid is the default.
            {
                let see_through = app.state::<AppState>().flag("seeThroughWindow", false);
                if let Some(cfg) = app.config().app.windows.iter().find(|w| w.label == "main").cloned() {
                    let mut cfg = cfg;
                    cfg.transparent = see_through;
                    cfg.create = true;
                    tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?.build()?;
                }
            }
            diag::init_file(&store::data_dir(&handle));
            // Every window exists now (the HUD layer from tauri.conf, the main window above).
            capture_privacy::apply(&handle);
            diag::info(
                "app",
                format!(
                    "Nexis {} started ({}, {} storage)",
                    app.package_info().version,
                    std::env::consts::OS,
                    if is_portable { "portable" } else { "fallback" }
                ),
            );
            if let Some(n) = store::settings_notice() {
                diag::warn("app", n);
            }
            for e in apply_hotkeys(&handle) {
                log::warn!("hotkey: {e}");
            }

            // Tray icon (English labels until the UI sends translated ones). Without a tray (no
            // notification area, a shell that refuses icons) the app still runs: the hotkey and the
            // taskbar keep working.
            if let Err(e) = build_tray(app.handle()) {
                diag::warn("app", format!("tray icon unavailable: {e}"));
            }

            if let Some(w) = app.get_webview_window("main") {
                // Starts hidden (tauri.conf.json) so it appears directly at its saved spot.
                window::restore(&handle, &w);
                window::track(&handle, &w);
                hide_on_blur_in_game(&handle, &w);
                // "Start hidden in the tray": stay in the tray until the hotkey / tray / champ select.
                if !handle.state::<AppState>().flag("startHidden", false) {
                    let _ = w.show();
                    let _ = w.set_focus();
                } else {
                    // Hidden in the tray: throttled like after a hide, until it's first shown.
                    suspend_webview(&w);
                }
            }
            autostart::refresh();
            store::prune_cache(&handle);
            hud::init_window(&handle);
            // The layer starts hidden: suspended until a game (or the editor) shows it.
            sync_hud_suspended(&handle);
            tauri::async_runtime::spawn(auto_detect_loop(handle.clone()));
            tauri::async_runtime::spawn(shop_detect_loop(handle.clone()));
            spawn_hotkey_poller(handle.clone());
            tauri::async_runtime::spawn(lcu_ws::run(handle.clone()));
            gamewin::spawn(handle.clone());
            tauri::async_runtime::spawn(live::run(handle));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            load_store,
            save_store,
            fetch_json,
            fetch_text,
            app_info,
            set_augment_mode,
            set_offer_active,
            open_url,
            scan_augments,
            set_capture_mask,
            set_hud_edit,
            get_hud_edit,
            hud::hud_cursor,
            suspend_hotkeys,
            hide_overlay,
            show_overlay,
            quit_app,
            set_window_preset,
            set_mini_mode,
            get_mini_mode,
            reset_window,
            league_window_mode,
            get_fullscreen_exclusive,
            set_tray_labels,
            diagnostics,
            open_data_dir,
            save_export,
            reveal_export,
            autostart::get_autostart,
            autostart::set_autostart,
            set_hud_preview,
            get_hud_preview,
            league_import::lcu_status,
            league_import::lcu_apply_runes,
            league_import::lcu_apply_item_set,
            league_import::lcu_match_history,
            league_import::lcu_eog_stats,
            lcu_scout::lcu_puuid,
            lcu_scout::lcu_player_history,
            discord::discord_set_activity,
            discord::discord_disconnect,
            diag::diag_note
        ])
        .build(context)
        .expect("error while running Nexis Overlay")
        .run(|_, _| {});
}

#[cfg(test)]
mod tests {
    #[test]
    fn export_names_are_safe() {
        assert_eq!(super::export_name("nexis-xayah-2026-11-28-1030.png").as_deref(), Some("nexis-xayah-2026-11-28-1030.png"));
        assert_eq!(super::export_name("nexis-history-2026-11-29.CSV").as_deref(), Some("nexis-history-2026-11-29.csv"));
        assert_eq!(super::export_name("..\\..\\evil.json").as_deref(), Some("evil.json"));
        assert_eq!(super::export_name("x.exe"), None);
        assert_eq!(super::export_name("noext"), None);
    }

    #[test]
    fn settings_patches_merge_into_the_current_settings() {
        use serde_json::json;
        let cur = json!({ "hudEnabled": true, "theme": { "preset": "void" }, "lastChampion": "Ahri" });
        let merged = super::merge_settings(&cur, json!({ "lastChampion": "Jinx", "theme": { "preset": "frost" } }));
        assert_eq!(merged, json!({ "hudEnabled": true, "theme": { "preset": "frost" }, "lastChampion": "Jinx" }));
        assert_eq!(super::merge_settings(&json!(null), json!({ "a": 1 })), json!({ "a": 1 }));
    }

    #[test]
    fn only_known_https_links_open() {
        assert!(super::link_allowed("https://github.com/exodux-dev/NexisOverlay"));
        assert!(super::link_allowed("https://op.gg"));
        assert!(super::link_allowed("https://ko-fi.com/exoduxdev"));
        for bad in ["file:///C:/Windows/System32/calc.exe", "ms-settings:", "http://github.com", "https://evil.com", "https://github.com.evil.com/", "https://op.gg@evil.com/", "https://github.com/\" x"] {
            assert!(!super::link_allowed(bad), "{bad}");
        }
    }
}
