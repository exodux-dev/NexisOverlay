//! Pure screen geometry shared by the HUD placement and the screen scans. No platform code and no
//! dependencies, so the tests run anywhere (`rustc --edition 2021 --test src/geom.rs`).
//!
//! Coordinates are physical pixels. Scan regions and capture-mask rectangles are fractions (0..1)
//! of an *area*: the League game window's client rectangle when it's known, else the primary
//! monitor. The HUD layer is placed exactly over that same area, so the fractions the HUD reports
//! (its drawn boxes / its viewport size) line up with the scans.
#![cfg_attr(not(windows), allow(dead_code))]

/// A rectangle as fractions (0..1) of an area.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Frac {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

/// A pixel rectangle (physical px). `w` / `h` are never negative for rects built here.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct PxRect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl PxRect {
    pub const fn new(x: i32, y: i32, w: i32, h: i32) -> Self {
        PxRect { x, y, w, h }
    }

    /// From a Win32-style left / top / right / bottom rectangle.
    pub fn from_ltrb(left: i32, top: i32, right: i32, bottom: i32) -> Self {
        PxRect { x: left, y: top, w: (right - left).max(0), h: (bottom - top).max(0) }
    }

    pub fn right(&self) -> i32 {
        self.x + self.w
    }

    pub fn bottom(&self) -> i32 {
        self.y + self.h
    }

    pub fn center(&self) -> (i32, i32) {
        (self.x + self.w / 2, self.y + self.h / 2)
    }

    pub fn contains(&self, (px, py): (i32, i32)) -> bool {
        px >= self.x && px < self.right() && py >= self.y && py < self.bottom()
    }

    pub fn intersect(&self, o: &PxRect) -> Option<PxRect> {
        let (x0, y0) = (self.x.max(o.x), self.y.max(o.y));
        let (x1, y1) = (self.right().min(o.right()), self.bottom().min(o.bottom()));
        (x1 > x0 && y1 > y0).then(|| PxRect::new(x0, y0, x1 - x0, y1 - y0))
    }

    fn area(&self) -> i64 {
        self.w.max(0) as i64 * self.h.max(0) as i64
    }

    /// The same rectangle with its origin moved by (-dx, -dy) (screen → monitor-local).
    pub fn relative_to(&self, dx: i32, dy: i32) -> PxRect {
        PxRect::new(self.x - dx, self.y - dy, self.w, self.h)
    }

    /// A real, on-screen window client area: minimized windows report -32000 positions, and a
    /// window that is being created / torn down can report tiny sizes.
    pub fn usable(&self) -> bool {
        self.w >= 320 && self.h >= 200 && self.x > -30_000 && self.y > -30_000
    }
}

/// Pixel rectangle of `region` inside `area`: always inside it and non-empty (regions narrower
/// than 5% are widened to 5%, out-of-range fractions are clamped).
pub fn region_in(region: Frac, area: PxRect) -> PxRect {
    let (aw, ah) = (area.w.max(1), area.h.max(1));
    let (fw, fh) = (aw as f32, ah as f32);
    let fx = if region.x.is_finite() { region.x } else { 0.0 };
    let fy = if region.y.is_finite() { region.y } else { 0.0 };
    let fwr = if region.w.is_finite() { region.w } else { 1.0 };
    let fhr = if region.h.is_finite() { region.h } else { 1.0 };
    let x = ((fx.clamp(0.0, 1.0) * fw) as i32).min(aw - 1);
    let y = ((fy.clamp(0.0, 1.0) * fh) as i32).min(ah - 1);
    let w = ((fwr.clamp(0.05, 1.0) * fw) as i32).min(aw - x).max(1);
    let h = ((fhr.clamp(0.05, 1.0) * fh) as i32).min(ah - y).max(1);
    PxRect::new(area.x + x, area.y + y, w, h)
}

/// What a scan captures: `region` of `area`, clipped to the captured `monitor` (all three in the
/// same coordinate space). None when that part of the area is not on this monitor.
pub fn scan_crop(region: Frac, area: PxRect, monitor: PxRect) -> Option<PxRect> {
    region_in(region, area).intersect(&monitor)
}

/// Mask rectangles (fractions of `area`) as pixel rects relative to the `crop` origin; rects
/// outside the crop are dropped, partial ones clipped, junk (NaN / empty) ignored.
pub fn mask_in_crop(mask: &[Frac], area: PxRect, crop: PxRect) -> Vec<PxRect> {
    let (fw, fh) = (area.w.max(1) as f32, area.h.max(1) as f32);
    mask.iter()
        .filter(|m| m.x.is_finite() && m.y.is_finite() && m.w.is_finite() && m.h.is_finite() && m.w > 0.0 && m.h > 0.0)
        .filter_map(|m| {
            let x0 = (area.x as f32 + m.x * fw).floor().max(crop.x as f32);
            let y0 = (area.y as f32 + m.y * fh).floor().max(crop.y as f32);
            let x1 = (area.x as f32 + (m.x + m.w) * fw).ceil().min(crop.right() as f32);
            let y1 = (area.y as f32 + (m.y + m.h) * fh).ceil().min(crop.bottom() as f32);
            (x1 > x0 && y1 > y0).then(|| PxRect::new(x0 as i32 - crop.x, y0 as i32 - crop.y, (x1 - x0) as i32, (y1 - y0) as i32))
        })
        .collect()
}

/// A pixel rectangle as fractions of `area` (e.g. the open main window, for the capture mask).
pub fn to_frac(r: PxRect, area: PxRect) -> Frac {
    let (aw, ah) = (area.w.max(1) as f32, area.h.max(1) as f32);
    Frac { x: (r.x - area.x) as f32 / aw, y: (r.y - area.y) as f32 / ah, w: r.w as f32 / aw, h: r.h as f32 / ah }
}

/// The monitor a window is on: the one holding its center, else the one it overlaps most.
pub fn monitor_for(rect: PxRect, monitors: &[PxRect]) -> Option<usize> {
    let c = rect.center();
    monitors.iter().position(|m| m.contains(c)).or_else(|| {
        monitors
            .iter()
            .enumerate()
            .filter_map(|(i, m)| rect.intersect(m).map(|o| (i, o.area())))
            .max_by_key(|(_, a)| *a)
            .map(|(i, _)| i)
    })
}

/// Where the HUD layer goes and what the scans are relative to: the game's client area when the
/// game window is known and on screen, else the primary monitor.
pub fn layer_area(game_client: Option<PxRect>, primary: Option<PxRect>) -> Option<PxRect> {
    game_client.filter(PxRect::usable).or(primary.filter(|p| p.w > 0 && p.h > 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    const FHD: PxRect = PxRect::new(0, 0, 1920, 1080);

    #[test]
    fn region_matches_the_old_full_screen_crop() {
        // The default augment band on a 1080p primary monitor (unchanged from before).
        let band = Frac { x: 0.14, y: 0.16, w: 0.72, h: 0.46 };
        assert_eq!(region_in(band, FHD), PxRect::new(268, 172, 1382, 496));
        let edge = Frac { x: 1.0, y: 1.0, w: 1.0, h: 1.0 };
        let r = region_in(edge, FHD);
        assert!(r.right() <= 1920 && r.bottom() <= 1080 && r.w >= 1 && r.h >= 1);
        let nan = Frac { x: f32::NAN, y: 0.0, w: f32::NAN, h: 0.5 };
        assert_eq!(region_in(nan, FHD), PxRect::new(0, 0, 1920, 540));
    }

    #[test]
    fn region_follows_a_windowed_game_on_a_second_monitor() {
        // Second 1440p monitor right of the primary; a 1600x900 windowed game on it.
        let game = PxRect::new(1920 + 200, 100, 1600, 900);
        let band = Frac { x: 0.25, y: 0.5, w: 0.5, h: 0.25 };
        assert_eq!(region_in(band, game), PxRect::new(2120 + 400, 100 + 450, 800, 225));
        // Monitor-local crop for xcap (monitor at x = 1920).
        let mon = PxRect::new(1920, 0, 2560, 1440);
        let crop = scan_crop(band, game, mon).unwrap().relative_to(mon.x, mon.y);
        assert_eq!(crop, PxRect::new(600, 550, 800, 225));
    }

    #[test]
    fn scan_crop_is_clipped_to_the_monitor() {
        // Game window hanging off the right edge of the primary monitor.
        let game = PxRect::new(1600, 0, 1280, 720);
        let all = Frac { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
        assert_eq!(scan_crop(all, game, FHD), Some(PxRect::new(1600, 0, 320, 720)));
        // Entirely on another monitor.
        assert_eq!(scan_crop(all, PxRect::new(3000, 0, 800, 600), FHD), None);
    }

    #[test]
    fn mask_maps_from_area_fractions_into_the_crop() {
        // Same numbers as the old full-screen mask test: area = whole 1080p screen.
        let region = Frac { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }; // crop (480, 270, 960, 540)
        let crop = scan_crop(region, FHD, FHD).unwrap();
        let inside = Frac { x: 0.5, y: 0.5, w: 0.1, h: 0.1 };
        let partial = Frac { x: 0.0, y: 0.0, w: 0.3, h: 0.3 };
        let outside = Frac { x: 0.9, y: 0.9, w: 0.05, h: 0.05 };
        let bad = Frac { x: f32::NAN, y: 0.0, w: 1.0, h: 1.0 };
        let r = mask_in_crop(&[inside, partial, outside, bad], FHD, crop);
        assert_eq!(r, vec![PxRect::new(480, 270, 192, 108), PxRect::new(0, 0, 96, 54)]);
    }

    #[test]
    fn mask_follows_the_game_area_not_the_screen() {
        // 1280x720 windowed game at (320, 180): a HUD badge at the game's center.
        let game = PxRect::new(320, 180, 1280, 720);
        let region = Frac { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
        let crop = scan_crop(region, game, FHD).unwrap();
        assert_eq!(crop, PxRect::new(640, 360, 640, 360));
        let badge = Frac { x: 0.5, y: 0.5, w: 0.1, h: 0.1 };
        assert_eq!(mask_in_crop(&[badge], game, crop), vec![PxRect::new(320, 180, 128, 72)]);
        // Same mask with crop / area in monitor-local coordinates (what capture.rs uses).
        let mon = PxRect::new(-1920, 0, 1920, 1080);
        let game_l = PxRect::new(-1600, 180, 1280, 720).relative_to(mon.x, mon.y);
        let crop_l = scan_crop(region, game_l, PxRect::new(0, 0, 1920, 1080)).unwrap();
        assert_eq!(mask_in_crop(&[badge], game_l, crop_l), vec![PxRect::new(320, 180, 128, 72)]);
    }

    #[test]
    fn window_rect_to_fractions_of_the_area() {
        let game = PxRect::new(1920, 0, 2560, 1440);
        let f = to_frac(PxRect::new(1920 + 640, 360, 1280, 720), game);
        assert_eq!(f, Frac { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
        // Round trip through region_in.
        assert_eq!(region_in(f, game), PxRect::new(2560, 360, 1280, 720));
        // Degenerate area doesn't divide by zero.
        assert!(to_frac(PxRect::new(0, 0, 10, 10), PxRect::default()).w.is_finite());
    }

    #[test]
    fn picks_the_monitor_the_game_is_on() {
        let left = PxRect::new(-2560, 0, 2560, 1440);
        let right = PxRect::new(1920, -200, 1920, 1080);
        let mons = [FHD, left, right];
        assert_eq!(monitor_for(PxRect::new(-2000, 100, 1600, 900), &mons), Some(1));
        assert_eq!(monitor_for(PxRect::new(2000, 0, 800, 600), &mons), Some(2));
        // Center in a gap between monitors (offset layouts): most overlap wins.
        let gap = PxRect::new(1700, 900, 600, 400); // center (2000, 1100): below `right`
        assert_eq!(monitor_for(gap, &mons), Some(0));
        assert_eq!(monitor_for(PxRect::new(9000, 9000, 10, 10), &mons), None);
    }

    #[test]
    fn layer_falls_back_to_the_primary_monitor() {
        let game = PxRect::new(1920, 0, 1600, 900);
        assert_eq!(layer_area(Some(game), Some(FHD)), Some(game));
        assert_eq!(layer_area(None, Some(FHD)), Some(FHD));
        // Minimized (-32000) or tiny game windows don't count.
        assert_eq!(layer_area(Some(PxRect::new(-32000, -32000, 160, 28)), Some(FHD)), Some(FHD));
        assert_eq!(layer_area(Some(PxRect::new(0, 0, 100, 50)), Some(FHD)), Some(FHD));
        assert_eq!(layer_area(None, None), None);
        assert_eq!(PxRect::from_ltrb(10, 20, 5, 30), PxRect::new(10, 20, 0, 10));
    }
}
