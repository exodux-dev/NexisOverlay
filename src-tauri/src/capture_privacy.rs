//! "Hide Nexis from screen recordings and screenshots" (Settings → In-game HUD; off by default).
//!
//! On: every Nexis window (the HUD layer and the main window) gets `WDA_EXCLUDEFROMCAPTURE`, so
//! Windows leaves it out of screenshots, recordings, streams and instant-replay captures while it
//! still draws on the monitor. Off: `WDA_NONE` (only sent when this run had turned it on).
//!
//! Nexis's own screen reading (capture.rs: augment cards, shop, pick detection) is a capture too,
//! and it stops seeing these windows as well. That is what it wants: it reads the game, and it never
//! relies on seeing the overlay. Our windows are already blacked out of every scan by the capture
//! mask (set_capture_mask / capture_mask in lib.rs) before OCR runs, so with the windows excluded
//! the masked spots hold game pixels instead of overlay pixels, and they are blacked out the same
//! way. The mask stays in place regardless, so scans behave the same whether or not exclusion took
//! effect (e.g. on an older Windows). The one visible difference: the Diagnostics test-scan preview
//! no longer shows the overlay on top of the game.
//!
//! `WDA_EXCLUDEFROMCAPTURE` needs Windows 10 2004 (build 19041). Older builds treat it as
//! `WDA_MONITOR` (the window turns into a black box in captures), so there it is not applied at
//! all; the reason is logged and shown in Diagnostics.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

/// First Windows build with WDA_EXCLUDEFROMCAPTURE (Windows 10 2004).
pub const MIN_BUILD: u32 = 19041;

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The setting is on.
    pub requested: bool,
    /// Windows can exclude windows from captures (build 19041+); None off Windows.
    pub supported: Option<bool>,
    /// Windows currently excluded (labels).
    pub excluded: Vec<String>,
    pub build: Option<u32>,
    pub error: Option<String>,
}

static STATUS: Mutex<Option<Status>> = Mutex::new(None);
/// Exclusion was applied at some point in this run (so turning it off has something to undo).
static APPLIED: AtomicBool = AtomicBool::new(false);

pub fn status() -> Status {
    STATUS.lock().unwrap_or_else(|e| e.into_inner()).clone().unwrap_or_default()
}

/// Whether a Windows build supports WDA_EXCLUDEFROMCAPTURE.
pub fn supported(build: u32) -> bool {
    build >= MIN_BUILD
}

/// Apply the setting to every Nexis window. Called at startup and whenever settings are saved.
pub fn apply(app: &AppHandle) {
    let on = app.state::<crate::AppState>().flag("hideFromCapture", false);
    let mut st = Status { requested: on, ..Status::default() };
    if !on && !APPLIED.load(Ordering::Relaxed) {
        set_status(st);
        return;
    }
    let build = imp::windows_build();
    st.build = build;
    st.supported = imp::AVAILABLE.then(|| build.is_some_and(supported));
    if on && st.supported != Some(true) {
        st.error = Some(match build {
            Some(b) if imp::AVAILABLE => format!("needs Windows 10 2004 or newer (this is build {b})"),
            _ if imp::AVAILABLE => "couldn't read the Windows version".into(),
            _ => "Windows only".into(),
        });
        log_change(&st);
        set_status(st);
        return;
    }
    let mut errors = Vec::new();
    for (label, w) in app.webview_windows() {
        match imp::set_excluded(&w, on) {
            Ok(()) if on => st.excluded.push(label),
            Ok(()) => {}
            Err(e) => errors.push(format!("{label}: {e}")),
        }
    }
    st.excluded.sort();
    if on && !st.excluded.is_empty() {
        APPLIED.store(true, Ordering::Relaxed);
    }
    if !errors.is_empty() {
        st.error = Some(errors.join("; "));
    }
    log_change(&st);
    set_status(st);
}

fn set_status(st: Status) {
    *STATUS.lock().unwrap_or_else(|e| e.into_inner()) = Some(st);
}

/// One log line when the outcome changes (not on every settings save).
fn log_change(st: &Status) {
    let prev = STATUS.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let same = prev.as_ref().is_some_and(|p| p.requested == st.requested && p.excluded == st.excluded && p.error == st.error);
    if same {
        return;
    }
    match (&st.error, st.requested) {
        (Some(e), true) => crate::diag::warn("app", format!("Hide from screen captures: not applied ({e})")),
        (Some(e), false) => crate::diag::warn("app", format!("Show in screen captures again: {e}")),
        (None, true) => crate::diag::info("app", format!("Hidden from screen captures: {}", st.excluded.join(", "))),
        (None, false) => crate::diag::info("app", "Shown in screen captures again"),
    }
}

#[cfg(windows)]
mod imp {
    use tauri::WebviewWindow;
    use windows::core::w;
    use windows::Win32::Foundation::{ERROR_SUCCESS, HWND};
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
    use windows::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};

    pub const AVAILABLE: bool = true;

    /// Windows build number (e.g. 19045), from the registry (no manifest needed, unlike GetVersionEx).
    pub fn windows_build() -> Option<u32> {
        unsafe {
            let mut buf = vec![0u16; 32];
            let mut len = (buf.len() * 2) as u32;
            let r = RegGetValueW(
                HKEY_LOCAL_MACHINE,
                w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"),
                w!("CurrentBuildNumber"),
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr().cast()),
                Some(&mut len),
            );
            if r != ERROR_SUCCESS {
                return None;
            }
            let n = (len as usize / 2).saturating_sub(1).min(buf.len());
            String::from_utf16_lossy(&buf[..n]).trim().parse().ok()
        }
    }

    pub fn set_excluded(w: &WebviewWindow, on: bool) -> Result<(), String> {
        let h = w.hwnd().map_err(|e| e.to_string())?;
        unsafe { SetWindowDisplayAffinity(HWND(h.0 as _), if on { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE }) }.map_err(|e| e.to_string())
    }
}

#[cfg(not(windows))]
mod imp {
    use tauri::WebviewWindow;

    pub const AVAILABLE: bool = false;

    pub fn windows_build() -> Option<u32> {
        None
    }

    pub fn set_excluded(_w: &WebviewWindow, _on: bool) -> Result<(), String> {
        Err("Windows only".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn needs_windows_10_2004() {
        assert!(!supported(18363)); // 1909
        assert!(supported(19041)); // 2004
        assert!(supported(22631)); // Windows 11
    }
}
