//! Is League running in *exclusive* fullscreen? Overlays (our HUD layer and the main window) can't
//! draw over an exclusive-fullscreen game, so the app tells the user to switch to Borderless.
//!
//! Decided from public window-manager state only, sampled by the game-window tracker (gamewin.rs):
//! whether the game window is in front, minimized, and covering its whole monitor, plus the shell's
//! notification state (`SHQueryUserNotificationState`), which reports a Direct3D exclusive-fullscreen
//! app separately from a borderless one. Nothing is read from or sent to the game process.
//!
//! A window covering the whole monitor is also what Borderless looks like, so that alone never
//! counts. Two independent signals do, each only once it has repeated:
//!   * the shell reports "Direct3D full screen" while the game is in front, on screen and covering
//!     its monitor, for at least `CONFIRM_MS` over `CONFIRM_SAMPLES` checks;
//!   * the game minimizes itself right after losing the foreground (what exclusive fullscreen does on
//!     Alt+Tab; Borderless stays on screen), seen `MINIMIZE_CONFIRMATIONS` times.
//!
//! The opposite evidence clears it: the game shown in a window smaller than its monitor (Windowed),
//! the shell reporting no Direct3D fullscreen for the same span, or the game staying on screen after
//! losing the foreground (Borderless behaviour).
//!
//! Plain Rust with no dependencies, so the tests run anywhere.

#![cfg_attr(not(windows), allow(dead_code))]

/// Checks in a row (and the time they must span) before a shell report counts either way.
pub const CONFIRM_SAMPLES: u32 = 3;
pub const CONFIRM_MS: u64 = 1_000;
/// How soon after losing the foreground the game must minimize to count as an exclusive-mode Alt+Tab.
pub const MINIMIZE_WITHIN_MS: u64 = 2_000;
/// Alt+Tab minimizes needed (one could be the user minimizing a Borderless game by hand).
pub const MINIMIZE_CONFIRMATIONS: u32 = 2;

/// One look at the game window.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Sample {
    /// Monotonic time, milliseconds.
    pub t_ms: u64,
    /// The game window exists.
    pub present: bool,
    pub foreground: bool,
    pub minimized: bool,
    /// The client area is the whole monitor (Fullscreen or Borderless, not Windowed). While
    /// minimized: as last seen on screen.
    pub covers_monitor: bool,
    /// The shell reports a Direct3D exclusive-fullscreen app. `None`: not asked (game not in
    /// front) or the query failed.
    pub d3d_fullscreen: Option<bool>,
}

/// Which signal decided "exclusive fullscreen" (for Diagnostics).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Signal {
    ShellReport,
    MinimizesOnAltTab,
}

impl Signal {
    pub fn label(self) -> &'static str {
        match self {
            Signal::ShellReport => "shell reports Direct3D fullscreen",
            Signal::MinimizesOnAltTab => "game minimizes on Alt+Tab",
        }
    }
}

/// A run of equal shell reports: how many checks, since when.
#[derive(Clone, Copy, Debug, Default)]
struct Streak {
    hits: u32,
    since: u64,
}

impl Streak {
    fn hit(&mut self, t: u64) -> bool {
        if self.hits == 0 {
            self.since = t;
        }
        self.hits = self.hits.saturating_add(1);
        self.hits >= CONFIRM_SAMPLES && t.saturating_sub(self.since) >= CONFIRM_MS
    }
}

#[derive(Clone, Debug, Default)]
pub struct Detector {
    d3d_yes: Streak,
    d3d_no: Streak,
    by_shell: bool,
    alt_tab_minimizes: u32,
    by_minimize: bool,
    /// The previous sample had the game in front and on screen.
    was_in_front: bool,
    /// When the game lost the foreground while on screen (waiting to see if it minimizes).
    lost_front_at: Option<u64>,
}

impl Detector {
    /// Exclusive fullscreen, and which signal said so.
    pub fn signal(&self) -> Option<Signal> {
        if self.by_shell {
            Some(Signal::ShellReport)
        } else if self.by_minimize {
            Some(Signal::MinimizesOnAltTab)
        } else {
            None
        }
    }

    pub fn exclusive(&self) -> bool {
        self.signal().is_some()
    }

    /// Take one sample; returns whether the game is in exclusive fullscreen now.
    pub fn observe(&mut self, s: Sample) -> bool {
        if !s.present {
            *self = Detector::default();
            return false;
        }
        let on_screen = !s.minimized;
        if on_screen && !s.covers_monitor {
            // Windowed: overlays work. Start over (the mode can be changed again later).
            *self = Detector::default();
            return false;
        }
        let in_front = s.foreground && on_screen;

        if in_front {
            match s.d3d_fullscreen {
                Some(true) => {
                    self.d3d_no = Streak::default();
                    if self.d3d_yes.hit(s.t_ms) {
                        self.by_shell = true;
                    }
                }
                Some(false) => {
                    self.d3d_yes = Streak::default();
                    if self.d3d_no.hit(s.t_ms) {
                        self.by_shell = false;
                    }
                }
                None => {}
            }
            self.lost_front_at = None;
        } else if self.was_in_front && !s.foreground {
            self.lost_front_at = Some(s.t_ms);
        }

        if let Some(at) = self.lost_front_at {
            let waited = s.t_ms.saturating_sub(at);
            if s.minimized && waited <= MINIMIZE_WITHIN_MS {
                self.lost_front_at = None;
                self.alt_tab_minimizes = self.alt_tab_minimizes.saturating_add(1);
                if self.alt_tab_minimizes >= MINIMIZE_CONFIRMATIONS {
                    self.by_minimize = true;
                }
            } else if s.minimized {
                // Minimized much later (by hand): says nothing either way.
                self.lost_front_at = None;
            } else if waited > MINIMIZE_WITHIN_MS {
                // Stayed on screen behind another window: Borderless behaviour.
                self.lost_front_at = None;
                self.alt_tab_minimizes = 0;
                self.by_minimize = false;
                self.by_shell = false;
                self.d3d_yes = Streak::default();
            }
        }
        self.was_in_front = in_front;
        self.exclusive()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn front(t: u64, d3d: Option<bool>) -> Sample {
        Sample { t_ms: t, present: true, foreground: true, minimized: false, covers_monitor: true, d3d_fullscreen: d3d }
    }
    fn away(t: u64, minimized: bool) -> Sample {
        Sample { t_ms: t, present: true, foreground: false, minimized, covers_monitor: true, d3d_fullscreen: None }
    }

    #[test]
    fn shell_report_must_repeat_before_it_counts() {
        let mut d = Detector::default();
        assert!(!d.observe(front(0, Some(true))));
        assert!(!d.observe(front(500, Some(true))));
        // Three checks, but over less than a second (a burst of hook events): not yet.
        let mut quick = Detector::default();
        for t in [0, 10, 20, 30] {
            assert!(!quick.observe(front(t, Some(true))));
        }
        assert!(d.observe(front(1_000, Some(true))));
        assert_eq!(d.signal(), Some(Signal::ShellReport));
    }

    #[test]
    fn a_single_odd_report_changes_nothing() {
        let mut d = Detector::default();
        for t in [0, 500, 1_000] {
            d.observe(front(t, Some(true)));
        }
        assert!(d.exclusive());
        // One "not fullscreen" check (e.g. a notification moment) doesn't clear it...
        assert!(d.observe(front(1_500, Some(false))));
        assert!(d.observe(front(2_000, Some(true))));
        // ...but a steady run does (switched to Borderless in the game's settings).
        for t in [2_500, 3_000, 3_500] {
            d.observe(front(t, Some(false)));
        }
        assert!(!d.exclusive());
    }

    #[test]
    fn borderless_never_counts() {
        // Whole monitor, in front, shell says no D3D fullscreen; Alt+Tab leaves it on screen.
        let mut d = Detector::default();
        for i in 0..10 {
            assert!(!d.observe(front(i * 500, Some(false))));
        }
        for i in 0..10 {
            assert!(!d.observe(away(5_000 + i * 500, false)));
        }
        // The user minimizing it by hand much later says nothing.
        assert!(!d.observe(away(20_000, true)));
    }

    #[test]
    fn windowed_resets_everything() {
        let mut d = Detector::default();
        for t in [0, 500, 1_000] {
            d.observe(front(t, Some(true)));
        }
        assert!(d.exclusive());
        assert!(!d.observe(Sample { covers_monitor: false, ..front(1_500, Some(true)) }));
        assert_eq!(d.signal(), None);
    }

    #[test]
    fn minimizing_on_alt_tab_twice_counts() {
        let mut d = Detector::default();
        // The shell query is unavailable (None) on this PC: only the minimize signal is left.
        d.observe(front(0, None));
        d.observe(away(100, false)); // foreground left first...
        assert!(!d.observe(away(300, true))); // ...then it minimized: one
        d.observe(front(5_000, None));
        assert!(d.observe(away(5_100, true))); // both at once: two
        assert_eq!(d.signal(), Some(Signal::MinimizesOnAltTab));
        // Staying minimized keeps the verdict.
        assert!(d.observe(away(9_000, true)));
    }

    #[test]
    fn staying_on_screen_after_alt_tab_clears_it() {
        let mut d = Detector::default();
        for (t, min) in [(0, false), (100, true), (5_000, false), (5_100, true)] {
            if min {
                d.observe(away(t, true));
            } else {
                d.observe(front(t, None));
            }
        }
        assert!(d.exclusive());
        d.observe(front(10_000, None));
        d.observe(away(10_100, false));
        assert!(d.exclusive(), "still waiting to see whether it minimizes");
        assert!(!d.observe(away(12_500, false)));
    }

    #[test]
    fn late_minimize_does_not_count() {
        let mut d = Detector::default();
        for k in 0..3 {
            let t = k * 10_000;
            d.observe(front(t, None));
            d.observe(away(t + 100, false));
            d.observe(away(t + 2_500, true));
        }
        // Each time it stayed on screen past the window first: Borderless, minimized by hand.
        assert!(!d.exclusive());
    }

    #[test]
    fn game_closing_resets() {
        let mut d = Detector::default();
        for t in [0, 500, 1_000] {
            d.observe(front(t, Some(true)));
        }
        assert!(d.exclusive());
        assert!(!d.observe(Sample { t_ms: 2_000, ..Sample::default() }));
        assert!(!d.observe(front(2_500, Some(true))));
    }
}
