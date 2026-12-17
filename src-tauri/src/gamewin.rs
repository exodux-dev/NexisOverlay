//! Tracks the League *game* window (not the client): where its client area is on screen, which
//! monitor it's on, its DPI, and whether it is minimized / in front.
//!
//! The HUD layer is placed over that client area and the screen scans are relative to it, so the
//! overlay works on any monitor and in windowed mode (see geom.rs, lib.rs `place_layer`, capture.rs).
//!
//! Read-only and Vanguard-friendly: window-manager queries only (FindWindowEx, GetClientRect,
//! ClientToScreen, MonitorFromWindow, GetDpiForWindow) plus an out-of-context WinEvent hook, which
//! Windows delivers to *our* thread's message queue; nothing is loaded into, opened in or sent to
//! the game process. A 500 ms re-check backs up the hook (and finds the window when a game starts).

use crate::geom::PxRect;
use serde::Serialize;

/// What we know about the game window.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Serialize)]
pub struct GameWindow {
    /// Raw HWND.
    #[serde(skip)]
    pub hwnd: isize,
    #[serde(skip)]
    pub pid: u32,
    /// Client area in screen (virtual-desktop) physical pixels. While minimized: the last on-screen
    /// rectangle (empty if it was never seen on screen).
    pub client: PxRect,
    /// The full rectangle of the monitor the game is on.
    pub monitor: PxRect,
    /// The game window's DPI (96 = 100 %).
    pub dpi: u32,
    pub minimized: bool,
    pub foreground: bool,
}

impl Serialize for PxRect {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = s.serialize_struct("PxRect", 4)?;
        st.serialize_field("x", &self.x)?;
        st.serialize_field("y", &self.y)?;
        st.serialize_field("w", &self.w)?;
        st.serialize_field("h", &self.h)?;
        st.end()
    }
}

impl GameWindow {
    /// The client area, when the window is on screen (not minimized, sane size).
    pub fn area(&self) -> Option<PxRect> {
        (!self.minimized).then_some(self.client).filter(PxRect::usable)
    }

    /// The client area is its whole monitor (Fullscreen or Borderless; Windowed is smaller). While
    /// minimized: as last seen on screen.
    pub fn covers_monitor(&self) -> bool {
        self.client.usable() && self.client == self.monitor
    }

    /// This window state as a sample for the exclusive-fullscreen check (fullscreen.rs).
    pub fn fullscreen_sample(&self, t_ms: u64, d3d_fullscreen: Option<bool>) -> crate::fullscreen::Sample {
        crate::fullscreen::Sample {
            t_ms,
            present: true,
            foreground: self.foreground,
            minimized: self.minimized,
            covers_monitor: self.covers_monitor(),
            d3d_fullscreen,
        }
    }
}

/// The in-game window's title ("League of Legends (TM) Client"). The League *client* uses the same
/// window class with the title "League of Legends", so the title tells them apart.
pub fn is_game_title(title: &str) -> bool {
    title.contains("(TM)")
}

/// The game window's on-screen area right now, if it's known and on screen.
pub fn current_area(app: &tauri::AppHandle) -> Option<PxRect> {
    current(app).and_then(|g| g.area())
}

pub fn current(app: &tauri::AppHandle) -> Option<GameWindow> {
    use tauri::Manager;
    app.state::<crate::AppState>().game_window.lock().ok().and_then(|g| *g)
}

/// Minimized game: nothing of it is on screen, so no scans.
pub fn minimized(app: &tauri::AppHandle) -> bool {
    current(app).map(|g| g.minimized).unwrap_or(false)
}

#[cfg(windows)]
pub use imp::spawn;

#[cfg(not(windows))]
pub fn spawn(_app: tauri::AppHandle) {}

#[cfg(windows)]
mod imp {
    use super::{is_game_title, GameWindow};
    use crate::geom::PxRect;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::Graphics::Gdi::{ClientToScreen, GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_RUNNING_D3D_FULL_SCREEN};
    use windows::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, FindWindowExW, GetClientRect, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        MsgWaitForMultipleObjects, PeekMessageW, TranslateMessage, EVENT_OBJECT_LOCATIONCHANGE, EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND,
        EVENT_SYSTEM_MINIMIZESTART, MSG, OBJID_WINDOW, PM_REMOVE, QS_ALLINPUT, WINEVENT_OUTOFCONTEXT,
    };

    /// Periodic re-check (finds the window when a game starts; covers missed hook events).
    const TICK: Duration = Duration::from_millis(500);
    /// Something relevant happened (set by the hook callback, read by the tracker loop).
    static DIRTY: AtomicBool = AtomicBool::new(false);

    unsafe extern "system" fn on_event(_hook: HWINEVENTHOOK, event: u32, _hwnd: HWND, id_object: i32, _id_child: i32, _thread: u32, _time: u32) {
        // Location changes also fire for the caret / cursor / child objects: only the window counts.
        if event == EVENT_OBJECT_LOCATIONCHANGE && id_object != OBJID_WINDOW.0 {
            return;
        }
        DIRTY.store(true, Ordering::Relaxed);
    }

    /// Hooks for one game process (location + minimize events), replaced when the game changes.
    struct GameHooks {
        pid: u32,
        hooks: Vec<HWINEVENTHOOK>,
    }

    impl GameHooks {
        fn new(pid: u32) -> Self {
            let mut hooks = Vec::new();
            for (min, max) in [(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE), (EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND)] {
                // Out of context: the callback runs on this thread, nothing is loaded into the game.
                let h = unsafe { SetWinEventHook(min, max, None, Some(on_event), pid, 0, WINEVENT_OUTOFCONTEXT) };
                if !h.is_invalid() {
                    hooks.push(h);
                }
            }
            GameHooks { pid, hooks }
        }
    }

    impl Drop for GameHooks {
        fn drop(&mut self) {
            for h in self.hooks.drain(..) {
                unsafe {
                    let _ = UnhookWinEvent(h);
                }
            }
        }
    }

    /// The in-game window (class RiotWindowClass, title "League of Legends (TM) Client").
    fn find_game() -> Option<HWND> {
        let mut after: Option<HWND> = None;
        // A handful of RiotWindowClass windows at most (game + client); bounded anyway.
        for _ in 0..16 {
            let h = unsafe { FindWindowExW(None, after, w!("RiotWindowClass"), PCWSTR::null()) }.ok().filter(|h| !h.is_invalid())?;
            let mut buf = [0u16; 128];
            let n = unsafe { GetWindowTextW(h, &mut buf) }.max(0) as usize;
            let title = String::from_utf16_lossy(&buf[..n.min(buf.len())]);
            if is_game_title(&title) && unsafe { IsWindowVisible(h) }.as_bool() {
                return Some(h);
            }
            after = Some(h);
        }
        None
    }

    fn client_rect(h: HWND) -> Option<PxRect> {
        let mut r = RECT::default();
        unsafe { GetClientRect(h, &mut r).ok()? };
        let mut p = POINT { x: 0, y: 0 };
        if !unsafe { ClientToScreen(h, &mut p) }.as_bool() {
            return None;
        }
        Some(PxRect::new(p.x, p.y, (r.right - r.left).max(0), (r.bottom - r.top).max(0)))
    }

    fn monitor_rect(h: HWND) -> PxRect {
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        unsafe {
            let mon = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
            if !GetMonitorInfoW(mon, &mut mi).as_bool() {
                return PxRect::default();
            }
        }
        let r = mi.rcMonitor;
        PxRect::from_ltrb(r.left, r.top, r.right, r.bottom)
    }

    fn read(prev: Option<GameWindow>) -> Option<GameWindow> {
        let h = find_game()?;
        let hwnd = h.0 as isize;
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
        let minimized = unsafe { IsIconic(h) }.as_bool();
        let same = prev.filter(|p| p.hwnd == hwnd);
        let client = match (minimized, client_rect(h)) {
            (false, Some(r)) => r,
            // Minimized: keep the last on-screen rectangle.
            _ => same.map(|p| p.client).unwrap_or_default(),
        };
        let monitor = if minimized { same.map(|p| p.monitor).unwrap_or_else(|| monitor_rect(h)) } else { monitor_rect(h) };
        let dpi = unsafe { GetDpiForWindow(h) };
        let foreground = unsafe { GetForegroundWindow() } == h;
        Some(GameWindow { hwnd, pid, client, monitor, dpi, minimized, foreground })
    }

    /// The shell's "a Direct3D exclusive-fullscreen app is running" state. Asked only while the game
    /// is in front, covering its monitor (so the fullscreen app is the game). `None` when it fails.
    fn d3d_fullscreen(g: &GameWindow) -> Option<bool> {
        if !g.foreground || g.minimized || !g.covers_monitor() {
            return None;
        }
        unsafe { SHQueryUserNotificationState() }.ok().map(|s| s == QUNS_RUNNING_D3D_FULL_SCREEN)
    }

    /// Start the tracker thread (once, at startup).
    pub fn spawn(app: AppHandle) {
        std::thread::Builder::new()
            .name("nexis-gamewin".into())
            .spawn(move || run(app))
            .ok();
    }

    fn run(app: AppHandle) {
        // Foreground changes anywhere (the game coming back to the front, Alt+Tab away). Rare
        // events; the per-game location / minimize hooks are added once the game is found.
        // Lives as long as the app (this thread never ends).
        let _fg_hook = unsafe { SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(on_event), 0, 0, WINEVENT_OUTOFCONTEXT) };
        let mut game_hooks: Option<GameHooks> = None;
        let mut last_check = Instant::now() - TICK;
        let started = Instant::now();
        let mut fullscreen = crate::fullscreen::Detector::default();
        loop {
            // Wake on a hook event (posted to this thread's queue) or after TICK.
            let wait = TICK.saturating_sub(last_check.elapsed()).as_millis() as u32;
            unsafe {
                let _ = MsgWaitForMultipleObjects(None, false, wait.max(1), QS_ALLINPUT);
                let mut msg = MSG::default();
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
            let dirty = DIRTY.swap(false, Ordering::Relaxed);
            if !dirty && last_check.elapsed() < TICK {
                continue;
            }
            last_check = Instant::now();

            let state = app.state::<crate::AppState>();
            let prev = state.game_window.lock().ok().and_then(|g| *g);
            let now = read(prev);
            match (now.map(|g| g.pid), game_hooks.as_ref().map(|g| g.pid)) {
                (Some(pid), Some(hooked)) if pid == hooked => {}
                (Some(pid), _) => game_hooks = Some(GameHooks::new(pid)),
                (None, _) => game_hooks = None,
            }
            if now != prev {
                if let Ok(mut g) = state.game_window.lock() {
                    *g = now;
                }
                crate::on_game_window_changed(&app, prev, now);
            }
            let t_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            let sample = match now {
                Some(g) => g.fullscreen_sample(t_ms, d3d_fullscreen(&g)),
                None => crate::fullscreen::Sample { t_ms, ..Default::default() },
            };
            fullscreen.observe(sample);
            crate::on_fullscreen_check(&app, fullscreen.signal());
            // tao rewrites the HUD's extended style on some state changes; keep it off Alt+Tab.
            crate::hud::keep_tool_window(&app);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_window_is_told_apart_from_the_client() {
        assert!(is_game_title("League of Legends (TM) Client"));
        assert!(!is_game_title("League of Legends"));
        assert!(!is_game_title(""));
    }

    #[test]
    fn minimized_game_has_no_area() {
        let on = GameWindow { client: PxRect::new(1920, 0, 1600, 900), ..Default::default() };
        assert_eq!(on.area(), Some(PxRect::new(1920, 0, 1600, 900)));
        assert_eq!(GameWindow { minimized: true, ..on }.area(), None);
        assert_eq!(GameWindow::default().area(), None);
    }
}
