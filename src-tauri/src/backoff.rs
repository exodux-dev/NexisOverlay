//! Back-off for the background scan loops (augment OCR, shop detection): when a scan keeps failing
//! (OCR engine missing, capture refused…), stop hammering it. After `FAILS_BEFORE_PAUSE` failures in
//! a row the loop pauses for `FIRST_PAUSE`, doubling on every further failure up to `MAX_PAUSE`.
//! One success resets it.

use std::time::{Duration, Instant};

pub const FAILS_BEFORE_PAUSE: u32 = 5;
pub const FIRST_PAUSE: Duration = Duration::from_secs(5);
pub const MAX_PAUSE: Duration = Duration::from_secs(120);

#[derive(Debug, Default, Clone)]
pub struct Backoff {
    /// Failures in a row (reset by a success).
    failures: u32,
    /// No scans before this instant.
    paused_until: Option<Instant>,
    /// Length of the current / last pause.
    pause: Duration,
}

impl Backoff {
    /// May the loop scan at `now`?
    pub fn ready(&self, now: Instant) -> bool {
        !matches!(self.paused_until, Some(t) if now < t)
    }

    pub fn success(&mut self) {
        *self = Backoff::default();
    }

    /// Record a failure at `now`; returns the pause it started, if any.
    pub fn failure(&mut self, now: Instant) -> Option<Duration> {
        self.failures = self.failures.saturating_add(1);
        if self.failures < FAILS_BEFORE_PAUSE {
            return None;
        }
        self.pause = if self.pause.is_zero() { FIRST_PAUSE } else { (self.pause * 2).min(MAX_PAUSE) };
        self.paused_until = Some(now + self.pause);
        Some(self.pause)
    }

    /// Failures in a row so far.
    pub fn failures(&self) -> u32 {
        self.failures
    }

    /// Time left in the current pause (zero = not paused).
    pub fn paused_for(&self, now: Instant) -> Duration {
        self.paused_until.map(|t| t.saturating_duration_since(now)).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pauses_after_five_failures_in_a_row() {
        let mut b = Backoff::default();
        let t = Instant::now();
        for _ in 0..FAILS_BEFORE_PAUSE - 1 {
            assert_eq!(b.failure(t), None);
            assert!(b.ready(t));
        }
        assert_eq!(b.failure(t), Some(FIRST_PAUSE));
        assert!(!b.ready(t));
        assert!(!b.ready(t + FIRST_PAUSE - Duration::from_millis(1)));
        assert!(b.ready(t + FIRST_PAUSE));
        assert_eq!((b.failures(), b.paused_for(t)), (FAILS_BEFORE_PAUSE, FIRST_PAUSE));
    }

    #[test]
    fn pause_doubles_up_to_the_cap() {
        let mut b = Backoff::default();
        let t = Instant::now();
        for _ in 0..FAILS_BEFORE_PAUSE - 1 {
            b.failure(t);
        }
        let pauses: Vec<u64> = (0..8).map(|_| b.failure(t).unwrap().as_secs()).collect();
        assert_eq!(pauses, vec![5, 10, 20, 40, 80, 120, 120, 120]);
    }

    #[test]
    fn a_success_resets_everything() {
        let mut b = Backoff::default();
        let t = Instant::now();
        for _ in 0..FAILS_BEFORE_PAUSE + 2 {
            b.failure(t);
        }
        assert!(!b.ready(t));
        b.success();
        assert!(b.ready(t));
        assert_eq!((b.failures(), b.paused_for(t)), (0, Duration::ZERO));
        // The count starts over: four more failures don't pause, the fifth starts at 5 s again.
        for _ in 0..FAILS_BEFORE_PAUSE - 1 {
            assert_eq!(b.failure(t), None);
        }
        assert_eq!(b.failure(t), Some(FIRST_PAUSE));
    }

    #[test]
    fn status_counts_down() {
        let mut b = Backoff::default();
        let t = Instant::now();
        for _ in 0..FAILS_BEFORE_PAUSE {
            b.failure(t);
        }
        assert_eq!(b.paused_for(t + Duration::from_secs(2)), Duration::from_secs(3));
        assert_eq!(b.paused_for(t + Duration::from_secs(9)), Duration::ZERO);
    }
}
