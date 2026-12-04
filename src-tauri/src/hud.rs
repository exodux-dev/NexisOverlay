//! The "hud" window: a transparent, click-through, always-on-top layer that draws the mini HUD and
//! the augment tier badges. It covers the League game window's client area (on whatever monitor,
//! fullscreen or windowed; see gamewin.rs), else the primary monitor. It must never take focus
//! from the game:
//!   * it is created non-focusable (`focusable: false` => WS_EX_NOACTIVATE on Windows, kept by tao
//!     across every later style change), and
//!   * it is only `show()`n when hidden, and if Windows still hands it the foreground, the previous
//!     foreground window (the game) gets it straight back.
//!
//! Layout editor ("edit HUD layout"): while on, the window takes mouse input so every overlay
//! piece (HUD panel, tier badges, level-up arrow, notices) can be dragged / resized, and the
//! arrow keys / Alt are reported to it (`EditKeys`). Click-through is always restored when it ends — via the Done button, the
//! hotkey, Esc (polled, works without focus), a 3-minute timeout, or the foreground window changing
//! (Alt+Tab, opening the overlay…).

use crate::AppState;
use std::sync::atomic::Ordering;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

/// Safety net: edit mode never outlives this, whatever happens to the UI.
pub const EDIT_TIMEOUT: Duration = Duration::from_secs(180);

pub fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("hud")
}

/// Make the layer non-activating (also set in tauri.conf.json; repeated in case of an old config).
pub fn init_window(app: &AppHandle) {
    if let Some(w) = window(app) {
        let _ = w.set_focusable(false);
    }
}

/// Show without activating; no-op when already visible (every `show()` is a chance to steal focus).
pub fn show_passive(hud: &WebviewWindow) {
    if hud.is_visible().unwrap_or(false) {
        return;
    }
    let before = foreground();
    let _ = hud.show();
    if let (Some(prev), Some(h)) = (before, hwnd_of(hud)) {
        if foreground() == Some(h) && prev != h {
            restore_foreground(prev);
        }
    }
}

/// Click-through unless the layout editor is open.
/// Re-checks after applying: two concurrent syncs (edit toggled from the poller thread while a
/// command or the live loop also syncs) could otherwise apply a stale "take the mouse" last and
/// leave the layer capturing clicks with edit mode already off.
pub fn apply_cursor_mode(app: &AppHandle, hud: &WebviewWindow) {
    let state = app.state::<AppState>();
    for _ in 0..4 {
        let editing = state.hud_edit.load(Ordering::SeqCst);
        let _ = hud.set_ignore_cursor_events(!editing);
        if state.hud_edit.load(Ordering::SeqCst) == editing {
            return;
        }
    }
    // Still flapping: apply the latest state.
    let _ = hud.set_ignore_cursor_events(!state.hud_edit.load(Ordering::SeqCst));
}

/// Enter / leave the layout editor. Idempotent.
pub fn set_edit(app: &AppHandle, on: bool, from_settings: bool) {
    let state = app.state::<AppState>();
    let was = state.hud_edit.swap(on, Ordering::SeqCst);
    let gen = state.hud_edit_gen.fetch_add(1, Ordering::SeqCst) + 1;
    *state.hud_edit_fg.lock().unwrap() = None;
    if on && from_settings {
        state.hud_edit_reopen_main.store(true, Ordering::Relaxed);
        crate::hide_main(app);
    }
    crate::sync_hud_visibility(app);
    let _ = app.emit("hud-edit", on);
    if on {
        // Timeout safety net. (Re)armed on every "on" call: the generation bump above cancels the
        // previous timer, so a repeated "on" (Settings button while already editing) must re-arm.
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(EDIT_TIMEOUT).await;
            let state = app.state::<AppState>();
            if state.hud_edit.load(Ordering::SeqCst) && state.hud_edit_gen.load(Ordering::SeqCst) == gen {
                set_edit(&app, false, false);
            }
        });
    }
    if !on && was && state.hud_edit_reopen_main.swap(false, Ordering::Relaxed) {
        crate::show_main(app);
    }
}

pub fn toggle_edit(app: &AppHandle) {
    let on = !app.state::<AppState>().hud_edit.load(Ordering::SeqCst);
    set_edit(app, on, false);
}

/// Called by the hotkey poller (~every 30 ms) while editing: Esc or a foreground change ends it.
/// `esc_now` is whether Esc is held this tick; `esc_was` the previous tick.
pub fn poll_edit(app: &AppHandle, esc_now: bool, esc_was: bool, since: std::time::Instant) {
    if esc_now && !esc_was {
        set_edit(app, false, false);
        return;
    }
    // Grace period: the foreground may still be settling (main window hiding, etc.).
    if since.elapsed() < Duration::from_millis(600) {
        return;
    }
    let Some(fg) = foreground() else { return };
    let ours: Vec<isize> = ["hud", "main"]
        .iter()
        .filter_map(|l| app.get_webview_window(l))
        .filter_map(|w| hwnd_of(&w))
        .collect();
    let state = app.state::<AppState>();
    let mut rec = state.hud_edit_fg.lock().unwrap();
    match *rec {
        None => *rec = Some(fg),
        Some(first) if first != fg && !ours.contains(&fg) => {
            drop(rec);
            set_edit(app, false, false);
        }
        _ => {}
    }
}

/// Arrow keys (nudge the selected piece) and Alt (move without snapping) for the layout editor.
/// The layer never takes keyboard focus, so while editing the hotkey poller reads these keys'
/// state (GetAsyncKeyState, read-only, like Esc above) and reports them to the layer as events.
/// Nothing is sent to the game or any other window.
#[derive(Default)]
pub struct EditKeys {
    /// Per arrow (Left, Up, Right, Down): when it went down and when it last fired.
    held: [Option<(std::time::Instant, std::time::Instant)>; 4],
    alt: bool,
}

const ARROWS: [(i32, &str); 4] = [(0x25, "ArrowLeft"), (0x26, "ArrowUp"), (0x27, "ArrowRight"), (0x28, "ArrowDown")];
/// Key repeat while an arrow is held: first repeat after this, then every `REPEAT_EVERY`.
const REPEAT_AFTER: Duration = Duration::from_millis(350);
const REPEAT_EVERY: Duration = Duration::from_millis(45);

impl EditKeys {
    /// One poller tick while editing. `down` reads a virtual key's state.
    pub fn poll(&mut self, app: &AppHandle, down: impl Fn(i32) -> bool) {
        let now = std::time::Instant::now();
        let shift = down(0x10);
        for (i, (vk, name)) in ARROWS.iter().enumerate() {
            if !down(*vk) {
                self.held[i] = None;
                continue;
            }
            let fire = match self.held[i] {
                None => {
                    self.held[i] = Some((now, now));
                    true
                }
                Some((since, last)) if now.duration_since(since) >= REPEAT_AFTER && now.duration_since(last) >= REPEAT_EVERY => {
                    self.held[i] = Some((since, now));
                    true
                }
                _ => false,
            };
            if fire {
                let _ = app.emit("hud-edit-key", serde_json::json!({ "key": name, "shift": shift }));
            }
        }
        let alt = down(0x12);
        if alt != self.alt {
            self.alt = alt;
            let _ = app.emit("hud-edit-alt", alt);
        }
    }
}

/// Put the layer back on top of the topmost band (the game, when it comes back to the front, can
/// end up above it). No activation, no move / resize; no-op while hidden.
pub fn reassert_topmost(hud: &WebviewWindow) {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE};
        if !hud.is_visible().unwrap_or(false) {
            return;
        }
        if let Some(h) = hwnd_of(hud) {
            unsafe {
                let _ = SetWindowPos(HWND(h as _), Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
            }
        }
    }
    #[cfg(not(windows))]
    let _ = hud;
}

/// Keep the layer out of Alt+Tab (WS_EX_TOOLWINDOW). tao rewrites the extended style whenever the
/// window's state flags change (show / hide, click-through), so this is re-applied after those and
/// by the game-window tracker's periodic check. Leaves the other bits (click-through, no-activate)
/// as they are.
pub fn keep_tool_window(app: &AppHandle) {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_TOOLWINDOW};
        let Some(h) = window(app).as_ref().and_then(hwnd_of) else { return };
        unsafe {
            let hwnd = HWND(h as _);
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            if ex != 0 && ex & WS_EX_TOOLWINDOW.0 as isize == 0 {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | WS_EX_TOOLWINDOW.0 as isize);
            }
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(windows)]
fn hwnd_of(w: &WebviewWindow) -> Option<isize> {
    w.hwnd().ok().map(|h| h.0 as isize)
}
#[cfg(not(windows))]
fn hwnd_of(_w: &WebviewWindow) -> Option<isize> {
    None
}

#[cfg(windows)]
fn foreground() -> Option<isize> {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    let h = unsafe { GetForegroundWindow() };
    (!h.0.is_null()).then_some(h.0 as isize)
}
#[cfg(not(windows))]
fn foreground() -> Option<isize> {
    None
}

#[cfg(windows)]
fn restore_foreground(prev: isize) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow;
    unsafe {
        let _ = SetForegroundWindow(HWND(prev as _));
    }
}
#[cfg(not(windows))]
fn restore_foreground(_prev: isize) {}

/// Mouse position relative to the HUD window in CSS pixels, so the click-through HUD can fade
/// or hide its panel while the cursor is over it. Read-only (GetCursorPos); None off Windows.
#[tauri::command]
pub fn hud_cursor(app: AppHandle) -> Option<(f64, f64)> {
    #[cfg(windows)]
    {
        use tauri::Manager;
        use windows::Win32::Foundation::POINT;
        use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
        let w = app.get_webview_window("hud")?;
        let mut p = POINT::default();
        unsafe { GetCursorPos(&mut p) }.ok()?;
        let pos = w.outer_position().ok()?;
        let sf = w.scale_factor().ok()?.max(0.1);
        Some(((p.x - pos.x) as f64 / sf, (p.y - pos.y) as f64 / sf))
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        None
    }
}
