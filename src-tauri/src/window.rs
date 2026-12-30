//! Placement of the main (interactive) window.
//!
//! * remembers its size and position in `data/window.json` (debounced on move/resize, and on hide);
//! * restores them on startup and on every show, clamped onto a monitor that still exists
//!   (unplugged monitor, resolution or DPI change);
//! * with nothing saved, centers it on the monitor League is running on (else the primary one);
//! * size presets (Compact / Standard / Large);
//! * on Windows: brings it to the front when shown over the game, and hands focus back to the
//!   game (or whatever was focused before) when the user hides it.
//!
//! Window geometry lives in its own file (not settings.json) so the backend and the UI never
//! overwrite each other's copy of the settings.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

use crate::store;

const FILE: &str = "window.json";
/// Logical (DPI-independent) sizes.
pub const DEFAULT_SIZE: (f64, f64) = (1180.0, 760.0);
pub const MIN_SIZE: (f64, f64) = (820.0, 560.0);

pub fn preset_size(name: &str) -> Option<(f64, f64)> {
    match name {
        "compact" => Some((880.0, 600.0)),
        "standard" => Some(DEFAULT_SIZE),
        "large" => Some((1440.0, 900.0)),
        _ => None,
    }
}

/// Saved geometry: position in physical pixels (virtual-desktop coordinates), size in logical pixels.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Geometry {
    pub x: i32,
    pub y: i32,
    pub w: f64,
    pub h: f64,
}

/// A monitor's usable area in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Screen {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub scale: f64,
}

/// Physical position + size to apply.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Placement {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

fn overlap(a: (i32, i32, i32, i32), s: &Screen) -> i64 {
    let w = (a.0 + a.2).min(s.x + s.w) - a.0.max(s.x);
    let h = (a.1 + a.3).min(s.y + s.h) - a.1.max(s.y);
    if w <= 0 || h <= 0 {
        0
    } else {
        w as i64 * h as i64
    }
}

fn fit(screen: &Screen, x: i32, y: i32, logical: (f64, f64)) -> Placement {
    let s = if screen.scale.is_finite() { screen.scale.max(0.5) } else { 1.0 };
    let screen = &Screen { w: screen.w.max(1), h: screen.h.max(1), ..*screen };
    let w = ((logical.0.max(MIN_SIZE.0) * s).round() as i32).min(screen.w).max(1);
    let h = ((logical.1.max(MIN_SIZE.1) * s).round() as i32).min(screen.h).max(1);
    let x = x.clamp(screen.x, screen.x + screen.w - w);
    let y = y.clamp(screen.y, screen.y + screen.h - h);
    Placement { x, y, w: w as u32, h: h as u32 }
}

fn centered(screen: &Screen, logical: (f64, f64)) -> Placement {
    let s = screen.scale.max(0.5);
    let (w, h) = ((logical.0 * s) as i32, (logical.1 * s) as i32);
    fit(screen, screen.x + (screen.w - w.min(screen.w)) / 2, screen.y + (screen.h - h.min(screen.h)) / 2, logical)
}

/// Where the window goes. `preferred` is the monitor League is on (else the primary), used when
/// nothing is saved or the saved spot is no longer on any monitor.
pub fn place(saved: Option<Geometry>, screens: &[Screen], preferred: usize) -> Option<Placement> {
    let fallback = screens.get(preferred).or_else(|| screens.first())?;
    let Some(g) = saved.filter(|g| g.w.is_finite() && g.h.is_finite() && g.w > 0.0 && g.h > 0.0) else {
        return Some(centered(fallback, DEFAULT_SIZE));
    };
    // The monitor showing most of the saved window (sized with that monitor's DPI).
    let best = screens
        .iter()
        .map(|s| (overlap((g.x, g.y, (g.w * s.scale) as i32, (g.h * s.scale) as i32), s), s))
        .filter(|(area, _)| *area > 0)
        .max_by_key(|(area, _)| *area)
        .map(|(_, s)| s);
    match best {
        Some(s) => Some(fit(s, g.x, g.y, (g.w, g.h))),
        // Monitor gone: same size, centered where the game (or primary) is.
        None => Some(centered(fallback, (g.w, g.h))),
    }
}

/// Keep the window's center while resizing to a preset (then clamp onto that monitor).
pub fn resize_around_center(cur: Placement, screens: &[Screen], logical: (f64, f64)) -> Placement {
    let cx = cur.x + cur.w as i32 / 2;
    let cy = cur.y + cur.h as i32 / 2;
    let screen = screens
        .iter()
        .find(|s| cx >= s.x && cx < s.x + s.w && cy >= s.y && cy < s.y + s.h)
        .or_else(|| screens.iter().max_by_key(|s| overlap((cur.x, cur.y, cur.w as i32, cur.h as i32), s)));
    let Some(s) = screen else { return cur };
    let w = (logical.0 * s.scale) as i32;
    let h = (logical.1 * s.scale) as i32;
    fit(s, cx - w / 2, cy - h / 2, logical)
}

// ---------------------------------------------------------------- runtime

/// Ignore move/resize events we caused ourselves until this instant.
static SUPPRESS_UNTIL: Mutex<Option<Instant>> = Mutex::new(None);
/// The user moved/resized the window since it was last saved.
static DIRTY: AtomicBool = AtomicBool::new(false);
static GENERATION: AtomicU64 = AtomicU64::new(0);

fn suppressed() -> bool {
    SUPPRESS_UNTIL.lock().ok().and_then(|t| *t).map(|t| Instant::now() < t).unwrap_or(false)
}

fn suppress() {
    if let Ok(mut t) = SUPPRESS_UNTIL.lock() {
        *t = Some(Instant::now() + Duration::from_millis(400));
    }
}

fn screens(w: &WebviewWindow) -> Vec<Screen> {
    let mut list: Vec<Screen> = Vec::new();
    let primary = w.primary_monitor().ok().flatten();
    let mut monitors = w.available_monitors().unwrap_or_default();
    // Primary first, so index 0 is the default fallback.
    if let Some(p) = &primary {
        monitors.sort_by_key(|m| m.position() != p.position());
    }
    for m in monitors {
        let a = m.work_area();
        // A degenerate (0-size) work area would make the clamping in `fit` panic.
        if a.size.width == 0 || a.size.height == 0 || a.size.width > i32::MAX as u32 || a.size.height > i32::MAX as u32 {
            continue;
        }
        list.push(Screen {
            x: a.position.x,
            y: a.position.y,
            w: a.size.width as i32,
            h: a.size.height as i32,
            scale: m.scale_factor(),
        });
    }
    list
}

/// Index of the monitor League's game window (or client) is on, if it's running.
fn league_screen(list: &[Screen]) -> Option<usize> {
    let (cx, cy) = league_window_center()?;
    list.iter().position(|s| cx >= s.x && cx < s.x + s.w && cy >= s.y && cy < s.y + s.h)
}

fn load_saved(app: &AppHandle) -> Option<Geometry> {
    store::read_json(app, FILE).and_then(|v| serde_json::from_value(v).ok())
}

fn current(w: &WebviewWindow) -> Option<Placement> {
    let pos = w.outer_position().ok()?;
    let size = w.inner_size().ok()?;
    Some(Placement { x: pos.x, y: pos.y, w: size.width, h: size.height })
}

fn apply(w: &WebviewWindow, p: Placement) {
    suppress();
    // Move first: crossing onto a monitor with another DPI makes Windows/tao rescale the window
    // (WM_DPICHANGED keeps its *logical* size and may nudge it), which would undo a size set for
    // the target monitor beforehand. Then size, then pin the position again.
    let _ = w.set_position(PhysicalPosition::new(p.x, p.y));
    let _ = w.set_size(PhysicalSize::new(p.w, p.h));
    let _ = w.set_position(PhysicalPosition::new(p.x, p.y));
}

/// Put the window at its saved spot (clamped), or centered on League's monitor. Call before showing.
pub fn restore(app: &AppHandle, w: &WebviewWindow) {
    let list = screens(w);
    let preferred = league_screen(&list).unwrap_or(0);
    if let Some(p) = place(load_saved(app), &list, preferred) {
        if current(w) != Some(p) {
            apply(w, p);
        }
    }
}

/// Persist the current geometry if the user changed it.
pub fn save_now(app: &AppHandle) {
    if !DIRTY.swap(false, Ordering::Relaxed) {
        return;
    }
    let Some(w) = app.get_webview_window("main") else { return };
    if w.is_minimized().unwrap_or(false) {
        return;
    }
    let (Some(p), Ok(scale)) = (current(&w), w.scale_factor()) else { return };
    // Minimized windows on Windows report -32000; never save that.
    if p.x <= -30_000 || p.y <= -30_000 || p.w == 0 || p.h == 0 {
        return;
    }
    let g = Geometry { x: p.x, y: p.y, w: p.w as f64 / scale, h: p.h as f64 / scale };
    // The compact champ-select view has its own size and spot (kept relative to the League client,
    // which moves between games); never save it as the full window's size.
    if MINI.load(Ordering::Relaxed) {
        let rel = league_client_rect().and_then(|c| relative_center(p, c));
        let m = MiniGeometry { x: g.x, y: g.y, w: g.w, h: g.h, rel_x: rel.map(|r| r.0), rel_y: rel.map(|r| r.1) };
        if let Ok(v) = serde_json::to_value(m) {
            let _ = store::write_json(app, MINI_FILE, &v);
        }
        return;
    }
    if let Ok(v) = serde_json::to_value(g) {
        let _ = store::write_json(app, FILE, &v);
    }
}

// ---------------------------------------------------------------- champ-select pick bar

const MINI_FILE: &str = "window-mini.json";

/// The pick bar as you last left it: size (logical px), spot (physical px), and its center as a
/// fraction of the League client's width / height, when the client was open.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct MiniGeometry {
    pub x: i32,
    pub y: i32,
    pub w: f64,
    pub h: f64,
    #[serde(default)]
    pub rel_x: Option<f64>,
    #[serde(default)]
    pub rel_y: Option<f64>,
}

/// Largest saved bar size that counts as one you chose (logical px): anything bigger is a full
/// window that was saved by mistake (older versions), and is ignored.
const MINI_SAVED_MAX: (f64, f64) = (1600.0, 360.0);

impl MiniGeometry {
    /// Your size, if it's a usable bar size.
    fn size(&self) -> Option<(f64, f64)> {
        let ok = |v: f64, lo: f64, hi: f64| v.is_finite() && v >= lo && v <= hi;
        (ok(self.w, MINI_FLOOR.0, MINI_SAVED_MAX.0) && ok(self.h, MINI_FLOOR.1, MINI_SAVED_MAX.1)).then_some((self.w, self.h))
    }
    fn rel(&self) -> Option<(f64, f64)> {
        let ok = |v: Option<f64>| v.filter(|v| v.is_finite() && (-0.25..=1.25).contains(v));
        Some((ok(self.rel_x)?, ok(self.rel_y)?))
    }
}

/// A window's center as a fraction of the client's width / height (None when far off it).
pub fn relative_center(p: Placement, client: Rect) -> Option<(f64, f64)> {
    let (cw, ch) = ((client.right - client.left) as f64, (client.bottom - client.top) as f64);
    if cw < 200.0 || ch < 150.0 || client.left <= -30_000 || client.top <= -30_000 {
        return None;
    }
    let rx = (p.x as f64 + p.w as f64 / 2.0 - client.left as f64) / cw;
    let ry = (p.y as f64 + p.h as f64 / 2.0 - client.top as f64) / ch;
    ((-0.25..=1.25).contains(&rx) && (-0.25..=1.25).contains(&ry)).then_some((rx, ry))
}
/// Logical size of the champ-select pick bar (the compact view).
pub const MINI_SIZE: (f64, f64) = (760.0, 100.0);
/// Never narrower than this (logical px), even over a small client.
const MINI_MIN_W: f64 = 460.0;
/// The smallest the pick bar can be dragged to (logical px); its contents scale with the window.
const MINI_FLOOR: (f64, f64) = (300.0, 60.0);
/// Where the bar's center sits, as a fraction of the client's height from its top. ARAM / Mayhem
/// champ select keeps the bench at the top and the pick cards in the middle; the lower center
/// (between the chat on the left and the buttons on the right) is free.
const MINI_ANCHOR_Y: f64 = 0.79;
/// At most this share of the client's width.
const MINI_MAX_SHARE: f64 = 0.62;
static MINI: AtomicBool = AtomicBool::new(false);

pub fn is_mini() -> bool {
    MINI.load(Ordering::Relaxed)
}

/// A window rectangle in physical pixels (GetWindowRect).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

/// The pick bar over the League client: centered horizontally, its center ~79% down the client,
/// sized with the DPI of the monitor the client is on (narrower over a small client), and kept on
/// that monitor. None when the rectangle isn't a usable on-screen window.
pub fn anchor_to_client(client: Rect, screens: &[Screen], saved: Option<&MiniGeometry>) -> Option<Placement> {
    let (cw, ch) = (client.right - client.left, client.bottom - client.top);
    // Minimized windows report -32000; tiny rects are not the client UI.
    if cw < 200 || ch < 150 || client.left <= -30_000 || client.top <= -30_000 {
        return None;
    }
    let (cx, cy) = (client.left + cw / 2, client.top + ch / 2);
    let s = screens
        .iter()
        .find(|s| cx >= s.x && cx < s.x + s.w && cy >= s.y && cy < s.y + s.h)
        .or_else(|| screens.iter().filter(|s| overlap((client.left, client.top, cw, ch), s) > 0).max_by_key(|s| overlap((client.left, client.top, cw, ch), s)))?;
    let scale = if s.scale.is_finite() { s.scale.max(0.5) } else { 1.0 };
    // Your size and spot when you've set them, else the default bar at the lower center.
    let (logical_w, logical_h) = saved.and_then(|g| g.size()).unwrap_or((MINI_SIZE.0.min((cw as f64 * MINI_MAX_SHARE) / scale).max(MINI_MIN_W), MINI_SIZE.1));
    let w = ((logical_w * scale).round() as i32).min(s.w.max(1)).max(1);
    let h = ((logical_h * scale).round() as i32).min(s.h.max(1)).max(1);
    let (mx, my) = match saved.and_then(|g| g.rel()) {
        Some((rx, ry)) => (client.left + (cw as f64 * rx).round() as i32, client.top + (ch as f64 * ry).round() as i32),
        None => (cx, client.top + (ch as f64 * MINI_ANCHOR_Y).round() as i32),
    };
    let x = (mx - w / 2).clamp(s.x, s.x + s.w.max(1) - w);
    let y = (my - h / 2).clamp(s.y, s.y + s.h.max(1) - h);
    Some(Placement { x, y, w: w as u32, h: h as u32 })
}

/// No client window: where you last left the bar (your size, kept on a monitor), if anywhere.
pub fn place_mini(g: &MiniGeometry, screens: &[Screen]) -> Option<Placement> {
    let (lw, lh) = g.size()?;
    let s = screens
        .iter()
        .map(|s| (overlap((g.x, g.y, (lw * s.scale) as i32, (lh * s.scale) as i32), s), s))
        .filter(|(a, _)| *a > 0)
        .max_by_key(|(a, _)| *a)
        .map(|(_, s)| s)?;
    let scale = if s.scale.is_finite() { s.scale.max(0.5) } else { 1.0 };
    let w = ((lw * scale).round() as i32).min(s.w.max(1)).max(1);
    let h = ((lh * scale).round() as i32).min(s.h.max(1)).max(1);
    Some(Placement { x: g.x.clamp(s.x, s.x + s.w.max(1) - w), y: g.y.clamp(s.y, s.y + s.h.max(1) - h), w: w as u32, h: h as u32 })
}

/// No client window: the right edge of League's (or the primary) monitor, a third of the way down.
fn right_edge(s: &Screen) -> Placement {
    let (pw, ph) = ((MINI_SIZE.0 * s.scale).round() as i32, (MINI_SIZE.1 * s.scale).round() as i32);
    let (pw, ph) = (pw.min(s.w).max(1), ph.min(s.h).max(1));
    let m = (16.0 * s.scale) as i32;
    Placement { x: (s.x + s.w - pw - m).max(s.x), y: s.y + (s.h - ph) / 3, w: pw as u32, h: ph as u32 }
}

/// Switch the main window between the champ-select pick bar and its normal size/spot.
/// Bar: over the League client (see `anchor_to_client`); without a client window, where you last
/// dragged it, else at the right edge of the screen. Leaving it restores the full-size geometry.
pub fn set_mini(app: &AppHandle, w: &WebviewWindow, on: bool) {
    if on == MINI.load(Ordering::Relaxed) {
        return;
    }
    if on {
        save_now(app);
        MINI.store(true, Ordering::Relaxed);
        // A maximized window ignores set_size, and on Windows clearing the minimum (None) can leave
        // the full window's 820×560 floor in place: set an explicit small one so the bar is bar-sized.
        // A minimized window would be restored to its old full-size rectangle afterwards (Windows
        // keeps that "normal" rect apart from SetWindowPos on an iconic window): restore it first.
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        if w.is_maximized().unwrap_or(false) {
            let _ = w.unmaximize();
        }
        let _ = w.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(MINI_FLOOR.0, MINI_FLOOR.1))));
        let list = screens(w);
        let preferred = league_screen(&list).unwrap_or(0);
        let saved: Option<MiniGeometry> = store::read_json(app, MINI_FILE).and_then(|v| serde_json::from_value(v).ok());
        let p = league_client_rect()
            .and_then(|r| anchor_to_client(r, &list, saved.as_ref()))
            .or_else(|| saved.as_ref().and_then(|g| place_mini(g, &list)))
            .or_else(|| list.get(preferred).or_else(|| list.first()).map(right_edge));
        if let Some(p) = p {
            if let Ok(mut t) = MINI_TARGET.lock() {
                *t = Some(p);
            }
            apply(w, p);
            // Unmaximize / restore / show finish asynchronously and can put the old size back:
            // check again shortly after and re-apply the bar's size if it didn't stick.
            let w = w.clone();
            tauri::async_runtime::spawn(async move {
                for ms in [150, 500, 1200] {
                    tokio::time::sleep(Duration::from_millis(ms)).await;
                    ensure_mini_size(&w);
                }
            });
        }
    } else {
        save_now(app);
        MINI.store(false, Ordering::Relaxed);
        let _ = w.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(820.0, 560.0))));
        restore(app, w);
    }
    use tauri::Emitter;
    let _ = app.emit("mini-mode", on);
}

/// Where the pick bar was last put (physical px), to re-apply when Windows undid it.
static MINI_TARGET: Mutex<Option<Placement>> = Mutex::new(None);

/// The bar is far bigger than it was put: Windows restored an old full-size rectangle (after an
/// unminimize / unmaximize / show). Only a size well above the target counts, so a bar the user
/// dragged a little larger is left alone.
pub fn mini_size_lost(cur: Placement, target: Placement) -> bool {
    cur.h > target.h.saturating_mul(2) || cur.w > target.w.saturating_mul(2)
}

/// Put the pick bar back to its size and spot if it lost them (see `mini_size_lost`).
pub fn ensure_mini_size(w: &WebviewWindow) {
    if !MINI.load(Ordering::Relaxed) || w.is_minimized().unwrap_or(false) {
        return;
    }
    let target = MINI_TARGET.lock().ok().and_then(|t| *t);
    let (Some(target), Some(cur)) = (target, current(w)) else { return };
    if mini_size_lost(cur, target) {
        if w.is_maximized().unwrap_or(false) {
            let _ = w.unmaximize();
        }
        apply(w, target);
    }
}

/// Hook move/resize events of the main window: debounced save.
pub fn track(app: &AppHandle, w: &WebviewWindow) {
    let app = app.clone();
    w.on_window_event(move |e| {
        if !matches!(e, WindowEvent::Moved(_) | WindowEvent::Resized(_)) || suppressed() {
            return;
        }
        DIRTY.store(true, Ordering::Relaxed);
        let gen = GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(600)).await;
            if GENERATION.load(Ordering::Relaxed) == gen {
                save_now(&app);
            }
        });
    });
}

// ---------------------------------------------------------------- focus (Windows)

/// The window that had focus before we showed the overlay (raw HWND, 0 = none).
#[cfg(windows)]
static PREV_FOREGROUND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

#[cfg(windows)]
fn hwnd_of(w: &WebviewWindow) -> Option<windows::Win32::Foundation::HWND> {
    w.hwnd().ok().map(|h| windows::Win32::Foundation::HWND(h.0 as _))
}

/// Remember who has focus right now (unless it's us), to give it back on hide.
pub fn remember_foreground(w: &WebviewWindow) {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        let fg = GetForegroundWindow();
        if !fg.is_invalid() && Some(fg) != hwnd_of(w) {
            PREV_FOREGROUND.store(fg.0 as isize, Ordering::Relaxed);
        }
    }
    #[cfg(not(windows))]
    let _ = w;
}

/// Bring the overlay to the front and focus it. Windows refuses `SetForegroundWindow` from a
/// background app (our hotkey poller doesn't count as user input to us), so briefly attach to
/// the foreground thread's input queue — the standard, input-free way to be allowed to.
pub fn focus(w: &WebviewWindow) {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
        use windows::Win32::UI::WindowsAndMessaging::{BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow};
        if let Some(me) = hwnd_of(w) {
            let fg = GetForegroundWindow();
            if fg != me {
                let ours = GetCurrentThreadId();
                let theirs = if fg.is_invalid() { 0 } else { GetWindowThreadProcessId(fg, None) };
                let attached = theirs != 0 && theirs != ours && AttachThreadInput(ours, theirs, true).as_bool();
                let _ = BringWindowToTop(me);
                let _ = SetForegroundWindow(me);
                if attached {
                    let _ = AttachThreadInput(ours, theirs, false);
                }
            }
        }
    }
    let _ = w.set_focus();
}

/// After the user hides the overlay, give focus back to the game (or what was focused before)
/// instead of leaving it on the desktop. Only when the overlay actually had focus.
pub fn hide_and_return_focus(w: &WebviewWindow) {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, IsIconic, IsWindow, IsWindowVisible, SetForegroundWindow};
        let had_focus = hwnd_of(w).map(|me| GetForegroundWindow() == me).unwrap_or(false);
        let _ = w.hide();
        if had_focus {
            let prev = HWND(PREV_FOREGROUND.load(Ordering::Relaxed) as _);
            let usable = |h: HWND| !h.is_invalid() && IsWindow(Some(h)).as_bool() && IsWindowVisible(h).as_bool() && !IsIconic(h).as_bool();
            let target = if usable(prev) { Some(prev) } else { league_hwnd().filter(|h| usable(*h)) };
            if let Some(h) = target {
                let _ = SetForegroundWindow(h);
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = w.hide();
    }
}

#[cfg(windows)]
fn league_hwnd() -> Option<windows::Win32::Foundation::HWND> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::UI::WindowsAndMessaging::FindWindowW;
    unsafe {
        // The in-game window, else the League client.
        FindWindowW(w!("RiotWindowClass"), PCWSTR::null())
            .ok()
            .filter(|h| !h.is_invalid())
            .or_else(|| FindWindowW(PCWSTR::null(), w!("League of Legends")).ok().filter(|h| !h.is_invalid()))
    }
}

/// Could an augment offer be on screen for the player right now? True when the League game window
/// (or our own overlay, which is kept out of screenshots) is in front. False while the player has
/// Alt+Tabbed to something else (or the game is minimized): no point screenshotting + OCRing then.
/// Unknown (game window not found) counts as yes: only for gating scans, never for hotkeys (see
/// `league_or_nexis_in_front`).
#[cfg(windows)]
pub fn game_in_front(app: &AppHandle) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, IsIconic};
    let Some(game) = (unsafe { windows::Win32::UI::WindowsAndMessaging::FindWindowW(windows::core::w!("RiotWindowClass"), windows::core::PCWSTR::null()) })
        .ok()
        .filter(|h| !h.is_invalid())
    else {
        return true;
    };
    unsafe {
        if IsIconic(game).as_bool() {
            return false;
        }
        let fg = GetForegroundWindow();
        fg == game || app.get_webview_window("main").and_then(|w| hwnd_of(&w)) == Some(fg)
    }
}
#[cfg(not(windows))]
pub fn game_in_front(_app: &AppHandle) -> bool {
    true
}

/// League window classes: the game window and the client (the client's main window has also been
/// reported as RiotWindowClass, titled "League of Legends").
pub fn is_league_class(class: &str) -> bool {
    matches!(class, "RiotWindowClass" | "RCLIENT")
}

/// Is League (its game window or the client) or one of Nexis' own windows in front? Bare-key
/// hotkeys only count then, and the hotkey poller only runs at full rate then. Unlike
/// `game_in_front`, nothing found means no.
#[cfg(windows)]
pub fn league_or_nexis_in_front() -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId};
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_invalid() {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        if pid == std::process::id() {
            return true;
        }
        let mut buf = [0u16; 64];
        let n = GetClassNameW(fg, &mut buf).max(0) as usize;
        is_league_class(&String::from_utf16_lossy(&buf[..n.min(buf.len())]))
    }
}
#[cfg(not(windows))]
pub fn league_or_nexis_in_front() -> bool {
    true
}

#[cfg(windows)]
fn league_window_center() -> Option<(i32, i32)> {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let h = league_hwnd()?;
    let mut r = RECT::default();
    unsafe { GetWindowRect(h, &mut r).ok()? };
    (r.right > r.left && r.left > -30_000).then_some(((r.left + r.right) / 2, (r.top + r.bottom) / 2))
}

#[cfg(not(windows))]
fn league_window_center() -> Option<(i32, i32)> {
    None
}

/// The League client (champ select) window's rectangle in physical pixels: read-only (FindWindowW
/// and GetWindowRect; nothing is sent to it). The client's main window is "League of Legends" of
/// class RiotWindowClass; during champ select the game window doesn't exist yet. Hidden or
/// minimized clients count as not found.
#[cfg(windows)]
fn league_client_rect() -> Option<Rect> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, GetWindowRect, IsIconic, IsWindowVisible};
    unsafe {
        let h = FindWindowW(w!("RiotWindowClass"), w!("League of Legends"))
            .ok()
            .filter(|h| !h.is_invalid())
            .or_else(|| FindWindowW(w!("RiotWindowClass"), PCWSTR::null()).ok().filter(|h| !h.is_invalid()))?;
        if !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() {
            return None;
        }
        let mut r = RECT::default();
        GetWindowRect(h, &mut r).ok()?;
        Some(Rect { left: r.left, top: r.top, right: r.right, bottom: r.bottom })
    }
}

#[cfg(not(windows))]
fn league_client_rect() -> Option<Rect> {
    None
}

// ---------------------------------------------------------------- League display mode (read-only)

/// `WindowMode` from League's game.cfg `[General]` section: 0 fullscreen, 1 windowed, 2 borderless.
pub fn parse_window_mode(cfg: &str) -> Option<u8> {
    let mut in_general = false;
    for line in cfg.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_general = line.eq_ignore_ascii_case("[General]");
        } else if in_general {
            if let Some((k, v)) = line.split_once('=') {
                if k.trim().eq_ignore_ascii_case("WindowMode") {
                    return v.trim().parse().ok();
                }
            }
        }
    }
    None
}

pub fn mode_label(mode: u8) -> &'static str {
    match mode {
        0 => "fullscreen",
        1 => "windowed",
        2 => "borderless",
        _ => "unknown",
    }
}

/// Read (never write) League's display mode: from the running client's settings API, else game.cfg.
pub async fn league_window_mode(app: &AppHandle) -> Value {
    let state = app.state::<crate::AppState>();
    let creds = state.lcu_creds.lock().ok().and_then(|c| c.clone());
    if let Some(creds) = creds {
        let api = crate::lcu::LcuApi::new(crate::live::local_client(), creds);
        if let Ok(v) = api.get("/lol-game-settings/v1/game-settings").await {
            if let Some(m) = v.pointer("/General/WindowMode").and_then(Value::as_u64) {
                return json!({ "mode": mode_label(m as u8), "source": "client" });
            }
        }
    }
    let league = state.league_path();
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if !league.trim().is_empty() {
        candidates.push(std::path::Path::new(league.trim()).join("Config").join("game.cfg"));
    }
    candidates.push("C:\\Riot Games\\League of Legends\\Config\\game.cfg".into());
    candidates.push("D:\\Riot Games\\League of Legends\\Config\\game.cfg".into());
    for path in candidates {
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Some(m) = parse_window_mode(&text) {
                return json!({ "mode": mode_label(m), "source": "game.cfg" });
            }
        }
    }
    json!({ "mode": Value::Null })
}

/// Resize to a preset, keeping the window's center on the same monitor.
pub fn apply_preset(app: &AppHandle, w: &WebviewWindow, name: &str) -> Result<(), String> {
    let size = preset_size(name).ok_or_else(|| format!("unknown size preset: {name}"))?;
    let cur = current(w).ok_or("window not available")?;
    let p = resize_around_center(cur, &screens(w), size);
    apply(w, p);
    DIRTY.store(true, Ordering::Relaxed);
    save_soon(app);
    Ok(())
}

/// Forget the saved spot and re-center on League's monitor at the standard size.
pub fn reset(app: &AppHandle, w: &WebviewWindow) {
    let list = screens(w);
    let preferred = league_screen(&list).unwrap_or(0);
    if let Some(p) = place(None, &list, preferred) {
        apply(w, p);
    }
    DIRTY.store(true, Ordering::Relaxed);
    save_soon(app);
}

fn save_soon(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Let the OS apply the new bounds first.
        tokio::time::sleep(Duration::from_millis(150)).await;
        save_now(&app);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRIMARY: Screen = Screen { x: 0, y: 0, w: 1920, h: 1040, scale: 1.0 };
    const RIGHT_4K: Screen = Screen { x: 1920, y: 0, w: 3840, h: 2120, scale: 2.0 };
    const LEFT: Screen = Screen { x: -1920, y: 0, w: 1920, h: 1080, scale: 1.0 };

    #[test]
    fn nothing_saved_centers_on_preferred_monitor() {
        let p = place(None, &[PRIMARY, RIGHT_4K], 1).unwrap();
        assert_eq!((p.w, p.h), (2360, 1520));
        assert_eq!((p.x, p.y), (1920 + (3840 - 2360) / 2, (2120 - 1520) / 2));
        let p = place(None, &[PRIMARY], 0).unwrap();
        assert_eq!(p, Placement { x: 370, y: 140, w: 1180, h: 760 });
    }

    #[test]
    fn saved_spot_is_kept_when_visible() {
        let g = Geometry { x: 100, y: 50, w: 900.0, h: 640.0 };
        assert_eq!(place(Some(g), &[PRIMARY], 0).unwrap(), Placement { x: 100, y: 50, w: 900, h: 640 });
    }

    #[test]
    fn saved_spot_on_unplugged_monitor_falls_back() {
        let g = Geometry { x: -1500, y: 100, w: 1000.0, h: 700.0 };
        // Left monitor present: kept.
        assert_eq!(place(Some(g), &[PRIMARY, LEFT], 0).unwrap(), Placement { x: -1500, y: 100, w: 1000, h: 700 });
        // Left monitor gone: same size, centered on the preferred monitor.
        assert_eq!(place(Some(g), &[PRIMARY], 0).unwrap(), Placement { x: 460, y: 170, w: 1000, h: 700 });
    }

    #[test]
    fn partially_offscreen_is_pulled_back_and_oversize_is_shrunk() {
        let g = Geometry { x: 1500, y: 900, w: 1180.0, h: 760.0 };
        let p = place(Some(g), &[PRIMARY], 0).unwrap();
        assert_eq!(p, Placement { x: 1920 - 1180, y: 1040 - 760, w: 1180, h: 760 });
        // Resolution dropped below the saved size.
        let small = Screen { x: 0, y: 0, w: 1280, h: 680, scale: 1.0 };
        let g = Geometry { x: 0, y: 0, w: 1440.0, h: 900.0 };
        assert_eq!(place(Some(g), &[small], 0).unwrap(), Placement { x: 0, y: 0, w: 1280, h: 680 });
    }

    #[test]
    fn dpi_scales_the_logical_size() {
        let g = Geometry { x: 2000, y: 100, w: 1180.0, h: 760.0 };
        let p = place(Some(g), &[PRIMARY, RIGHT_4K], 0).unwrap();
        assert_eq!(p, Placement { x: 2000, y: 100, w: 2360, h: 1520 });
    }

    #[test]
    fn junk_geometry_and_no_monitors() {
        let g = Geometry { x: 0, y: 0, w: f64::NAN, h: 0.0 };
        assert_eq!(place(Some(g), &[PRIMARY], 0).unwrap(), place(None, &[PRIMARY], 0).unwrap());
        assert_eq!(place(None, &[], 0), None);
        // Tiny saved sizes are raised to the minimum.
        let g = Geometry { x: 0, y: 0, w: 100.0, h: 100.0 };
        let p = place(Some(g), &[PRIMARY], 0).unwrap();
        assert_eq!((p.w, p.h), (MIN_SIZE.0 as u32, MIN_SIZE.1 as u32));
    }

    #[test]
    fn degenerate_monitor_does_not_panic() {
        let zero = Screen { x: 0, y: 0, w: 0, h: 0, scale: f64::NAN };
        let p = place(None, &[zero], 0).unwrap();
        assert_eq!((p.x, p.y), (0, 0));
    }

    #[test]
    fn presets_keep_the_center() {
        let cur = Placement { x: 370, y: 140, w: 1180, h: 760 };
        let p = resize_around_center(cur, &[PRIMARY], preset_size("compact").unwrap());
        assert_eq!(p, Placement { x: 520, y: 220, w: 880, h: 600 });
        // Large near an edge gets clamped onto the monitor.
        let cur = Placement { x: 0, y: 0, w: 880, h: 600 };
        let p = resize_around_center(cur, &[PRIMARY], preset_size("large").unwrap());
        assert_eq!(p, Placement { x: 0, y: 0, w: 1440, h: 900 });
        assert_eq!(preset_size("huge"), None);
    }

    #[test]
    fn pick_bar_sits_over_the_client_lower_center() {
        // 1280×720 client centered on a 1080p monitor.
        let client = Rect { left: 320, top: 180, right: 1600, bottom: 900 };
        let p = anchor_to_client(client, &[PRIMARY], None).unwrap();
        assert_eq!((p.w, p.h), (760, 100));
        assert_eq!(p.x, 960 - 380);
        assert_eq!(p.y, 180 + 569 - 50);
        // 1600×900 client on a 4K monitor at 200%: physical size doubles, still centered.
        let client = Rect { left: 2000, top: 200, right: 2000 + 3200, bottom: 200 + 1800 };
        let p = anchor_to_client(client, &[PRIMARY, RIGHT_4K], None).unwrap();
        assert_eq!((p.w, p.h), (1520, 200));
        assert_eq!(p.x, 3600 - 760);
        // Small 1024×576 client: narrower bar (62% of the client), never below the minimum.
        let client = Rect { left: 0, top: 0, right: 1024, bottom: 576 };
        let p = anchor_to_client(client, &[PRIMARY], None).unwrap();
        assert_eq!(p.w, 635);
        assert_eq!(p.x, 512 - 635 / 2);
    }

    #[test]
    fn pick_bar_keeps_your_size_and_spot_over_the_client() {
        // You made it 900×140 and left it in the upper right of a 1280×720 client.
        let client = Rect { left: 320, top: 180, right: 1600, bottom: 900 };
        let mine = Placement { x: 1000, y: 250, w: 900, h: 140 };
        let (rx, ry) = relative_center(mine, client).unwrap();
        let g = MiniGeometry { x: mine.x, y: mine.y, w: 900.0, h: 140.0, rel_x: Some(rx), rel_y: Some(ry) };
        // Next champ select, same client spot: back where you left it, your size.
        let p = anchor_to_client(client, &[PRIMARY], Some(&g)).unwrap();
        assert_eq!((p.w, p.h), (900, 140));
        assert!((p.x - 1000).abs() <= 1 && (p.y - 250).abs() <= 1, "{p:?}");
        // The client moved: the bar moves with it, same spot on the client (kept on screen).
        let moved = Rect { left: 0, top: 0, right: 1280, bottom: 720 };
        let p = anchor_to_client(moved, &[PRIMARY], Some(&g)).unwrap();
        assert!((p.x - 680).abs() <= 1 && (p.y - 70).abs() <= 1, "{p:?}");
        // Saved before positions were kept: your size, the default spot.
        let old = MiniGeometry { rel_x: None, rel_y: None, ..g };
        let p = anchor_to_client(client, &[PRIMARY], Some(&old)).unwrap();
        assert_eq!((p.w, p.h), (900, 140));
        assert_eq!(p.x, 960 - 450);
        // A full-size window saved by mistake (older versions) is ignored: the default bar.
        let big = MiniGeometry { w: 1180.0, h: 760.0, ..g };
        let p = anchor_to_client(client, &[PRIMARY], Some(&big)).unwrap();
        assert_eq!((p.w, p.h), (760, 100));
        // No client window: where you left it, at your size, never the full window's minimum.
        assert_eq!(place_mini(&g, &[PRIMARY]), Some(Placement { x: 1000, y: 250, w: 900, h: 140 }));
        assert_eq!(place_mini(&big, &[PRIMARY]), None);
        // Far off the client: no spot is kept.
        assert_eq!(relative_center(Placement { x: 3000, y: 2000, w: 700, h: 100 }, client), None);
    }

    #[test]
    fn pick_bar_ignores_minimized_or_tiny_clients_and_stays_on_screen() {
        assert_eq!(anchor_to_client(Rect { left: -32000, top: -32000, right: -31840, bottom: -31972 }, &[PRIMARY], None), None);
        assert_eq!(anchor_to_client(Rect { left: 0, top: 0, right: 100, bottom: 80 }, &[PRIMARY], None), None);
        assert_eq!(anchor_to_client(Rect { left: 0, top: 0, right: 1280, bottom: 720 }, &[], None), None);
        // Client hanging off the bottom of the screen: the bar is pulled back onto it.
        let p = anchor_to_client(Rect { left: 400, top: 700, right: 1680, bottom: 1420 }, &[PRIMARY], None).unwrap();
        assert_eq!(p.y, 1040 - 100);
        // No client: right edge, a third of the way down.
        let bar = Placement { x: 0, y: 0, w: 680, h: 120 };
        assert!(mini_size_lost(Placement { w: 1180, h: 760, ..bar }, bar));
        assert!(!mini_size_lost(Placement { w: 900, h: 180, ..bar }, bar));
        assert!(!mini_size_lost(bar, bar));
        assert_eq!(right_edge(&PRIMARY), Placement { x: 1920 - 760 - 16, y: (1040 - 100) / 3, w: 760, h: 100 });
    }

    #[test]
    fn league_window_classes() {
        assert!(is_league_class("RiotWindowClass"));
        assert!(is_league_class("RCLIENT"));
        for other in ["", "Chrome_WidgetWin_1", "Notepad", "riotwindowclass", "CabinetWClass"] {
            assert!(!is_league_class(other), "{other}");
        }
    }

    #[test]
    fn parses_game_cfg_window_mode() {
        let cfg = "[FloatingText]\nWindowMode=9\n[General]\nWidth=1920\nWindowMode=2\n[HUD]\n";
        assert_eq!(parse_window_mode(cfg), Some(2));
        assert_eq!(parse_window_mode("[General]\r\nWindowMode = 0\r\n"), Some(0));
        assert_eq!(parse_window_mode("[General]\nWidth=1\n"), None);
        assert_eq!(mode_label(0), "fullscreen");
    }
}
