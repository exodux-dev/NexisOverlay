//! On-demand screen capture + OCR of the augment selection cards.
//!
//! Passive and Vanguard-friendly: it takes a screenshot of the monitor (the same
//! way OBS / Discord / the Snipping Tool do) only when you press the scan hotkey,
//! then runs Windows' built-in OCR engine on it. Nothing is injected or read from
//! game memory, and no extra OCR model is bundled (keeps memory tiny).

use crate::geom::{self, Frac, PxRect};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct Region {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Default for Region {
    /// The band where ARAM Mayhem shows its augment cards (fractions of the game window's client
    /// area, which is the whole screen in fullscreen / borderless).
    fn default() -> Self {
        Region { x: 0.14, y: 0.16, w: 0.72, h: 0.46 }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct OcrLine {
    pub text: String,
    /// Bounding box, normalised 0..1 relative to the scanned region.
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Clone, Debug, Serialize)]
pub struct ScanResult {
    pub lines: Vec<OcrLine>,
    pub width: u32,
    pub height: u32,
    pub millis: u128,
    /// Debug scans only (Settings → Diagnostics → Test augment detection): a downscaled PNG of the
    /// game window (or the whole primary screen without one) as a data URL, so the user can see
    /// where the scan region sits. Never stored.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
    /// Size of the previewed area (game window / screen) in pixels (debug scans only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub screen: Option<(u32, u32)>,
    /// Average brightness (0..255) of BRIGHT_STRIPS vertical strips across the scanned region,
    /// left to right. The card you pick flashes white while the others go dark, so pick detection
    /// can tell which card was taken even when no card text is readable.
    pub bright: Vec<u8>,
}

/// The band where League's shop window draws its tab row (RECOMMENDED · ALL ITEMS · ITEM SETS),
/// as fractions of the game window's client area. The shop is centered, so this holds across
/// resolutions and window sizes.
pub const SHOP_BAND: Region = Region { x: 0.2, y: 0.11, w: 0.62, h: 0.15 };

/// Whether OCR text from the shop band shows the shop's tab row (English, Spanish, Portuguese).
pub fn shop_header_seen<S: AsRef<str>>(lines: &[S]) -> bool {
    const TABS: &[&str] = &[
        "RECOMMENDED", "ALLITEMS", "ITEMSETS", "BUILDSINTO",
        "RECOMENDADO", "TODOSLOSOBJETOS", "CONJUNTOSDEOBJETOS",
        "TODOSOSITENS", "CONJUNTOSDEITENS",
    ];
    let text: String = lines
        .iter()
        .flat_map(|l| l.as_ref().chars())
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_uppercase())
        .collect();
    TABS.iter().filter(|t| text.contains(*t)).count() >= 1
}

/// Number of vertical brightness strips per scan (see ScanResult::bright).
pub const BRIGHT_STRIPS: usize = 24;

/// Mean brightness of `n` vertical strips of an RGBA image (every 4th pixel, cheap).
pub fn strip_brightness(img: &image::RgbaImage, n: usize) -> Vec<u8> {
    let (w, h) = (img.width() as usize, img.height() as usize);
    if w == 0 || h == 0 || n == 0 {
        return vec![];
    }
    let mut sum = vec![0u64; n];
    let mut cnt = vec![0u64; n];
    for y in (0..h).step_by(4) {
        for x in (0..w).step_by(4) {
            let p = img.get_pixel(x as u32, y as u32);
            let luma = (p[0] as u64 * 299 + p[1] as u64 * 587 + p[2] as u64 * 114) / 1000;
            let i = (x * n / w).min(n - 1);
            sum[i] += luma;
            cnt[i] += 1;
        }
    }
    sum.iter().zip(&cnt).map(|(s, c)| s.checked_div(*c).unwrap_or(0) as u8).collect()
}

/// Width of the debug preview image.
#[cfg_attr(not(windows), allow(dead_code))]
pub const PREVIEW_WIDTH: u32 = 960;

impl From<Region> for Frac {
    fn from(r: Region) -> Frac {
        Frac { x: r.x, y: r.y, w: r.w, h: r.h }
    }
}

/// Screen capture + OCR of `region` of `area`.
///
/// `area` is the League game window's client rectangle in screen pixels (see gamewin.rs); the scan
/// region and the `mask` rectangles are fractions of it, the same space the HUD layer (placed over
/// that area) reports its drawn boxes in. Without a game window, the primary monitor is the area.
#[cfg(windows)]
pub fn scan(region: Region, mask: &[Region], debug: bool, area: Option<PxRect>) -> Result<ScanResult, String> {
    use image::imageops;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;

    let started = std::time::Instant::now();
    unsafe {
        // Make sure this worker thread can activate WinRT classes.
        let _ = windows::Win32::System::WinRT::RoInitialize(windows::Win32::System::WinRT::RO_INIT_MULTITHREADED);
    }

    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    // Monitor rectangles in virtual-desktop pixels (the same space as the game's client rect).
    let rects: Vec<PxRect> = monitors
        .iter()
        .map(|m| {
            let (w, h) = (m.width().unwrap_or(0), m.height().unwrap_or(0));
            PxRect::new(m.x().unwrap_or(0), m.y().unwrap_or(0), w.min(i32::MAX as u32) as i32, h.min(i32::MAX as u32) as i32)
        })
        .collect();
    let primary = monitors.iter().position(|m| m.is_primary().unwrap_or(false)).or((!monitors.is_empty()).then_some(0));
    // The game's monitor (when the game window is known), else the primary one.
    let (index, area) = match area.and_then(|a| geom::monitor_for(a, &rects).map(|i| (i, a))) {
        Some(found) => found,
        None => {
            let i = primary.ok_or("no monitor found")?;
            (i, rects[i])
        }
    };
    let monitor = &monitors[index];
    let mon = rects[index];
    // Everything below is monitor-local (what xcap's capture_region takes).
    let local_mon = PxRect::new(0, 0, mon.w, mon.h);
    let area = area.relative_to(mon.x, mon.y);
    let crop_r = geom::scan_crop(region.into(), area, local_mon).ok_or("the League window is not on screen")?;
    // Capture only the card band instead of the whole screen and cropping afterwards: this runs
    // every ~0.6 s while auto-detect is on, and a full 4K grab is ~33 MB per shot.
    let full_crop = |preview: &mut Option<String>, screen: &mut Option<(u32, u32)>| -> Result<image::RgbaImage, String> {
        let shot = monitor.capture_image().map_err(|e| e.to_string())?;
        let shot_rect = PxRect::new(0, 0, shot.width() as i32, shot.height() as i32);
        if debug {
            // The preview shows the game area (the space the region fractions are in).
            let visible = area.intersect(&shot_rect).unwrap_or(shot_rect);
            let view = imageops::crop_imm(&shot, visible.x as u32, visible.y as u32, visible.w as u32, visible.h as u32).to_image();
            *screen = Some((view.width(), view.height()));
            *preview = Some(preview_png(&view)?);
        }
        let c = crop_r.intersect(&shot_rect).ok_or("the capture is smaller than the monitor")?;
        Ok(imageops::crop_imm(&shot, c.x as u32, c.y as u32, c.w as u32, c.h as u32).to_image())
    };
    let (mut preview, mut screen) = (None, None);
    let mut crop = if debug {
        // Debug: one full shot (for the preview) and the region cropped out of it.
        full_crop(&mut preview, &mut screen)?
    } else {
        match monitor.capture_region(crop_r.x as u32, crop_r.y as u32, crop_r.w as u32, crop_r.h as u32) {
            Ok(img) => img,
            // Fallback (e.g. a capture backend that rejects regions): full shot, then crop.
            Err(_) => full_crop(&mut preview, &mut screen)?,
        }
    };

    // Black out our own overlay (badges, HUD panel, the open main window) so OCR only sees the game.
    let mask: Vec<Frac> = mask.iter().map(|m| Frac::from(*m)).collect();
    for m in geom::mask_in_crop(&mask, area, crop_r) {
        let (iw, ih) = (crop.width(), crop.height());
        let (px, py, pw, ph) = (m.x as u32, m.y as u32, m.w as u32, m.h as u32);
        for yy in py.min(ih)..py.saturating_add(ph).min(ih) {
            for xx in px.min(iw)..px.saturating_add(pw).min(iw) {
                crop.put_pixel(xx, yy, image::Rgba([0, 0, 0, 255]));
            }
        }
    }

    let bright = strip_brightness(&crop, BRIGHT_STRIPS);

    let max_dim = OcrEngine::MaxImageDimension().map_err(|e| e.to_string())?;
    if crop.width() > max_dim || crop.height() > max_dim {
        let scale = max_dim as f32 / crop.width().max(crop.height()) as f32;
        crop = imageops::resize(
            &crop,
            // At least 1 px each way: a zero-sized bitmap only makes the OCR call fail.
            ((crop.width() as f32 * scale) as u32).max(1),
            ((crop.height() as f32 * scale) as u32).max(1),
            imageops::FilterType::Triangle,
        );
    }
    let (cw, ch) = (crop.width(), crop.height());

    // RGBA -> BGRA for SoftwareBitmap.
    let mut bgra = crop.into_raw();
    for px in bgra.chunks_exact_mut(4) {
        px.swap(0, 2);
    }

    let writer = DataWriter::new().map_err(|e| e.to_string())?;
    writer.WriteBytes(&bgra).map_err(|e| e.to_string())?;
    let buffer = writer.DetachBuffer().map_err(|e| e.to_string())?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(&buffer, BitmapPixelFormat::Bgra8, cw as i32, ch as i32)
        .map_err(|e| e.to_string())?;

    let engine = ocr_engine()?;

    // The engine is shared: a manual / debug scan can overlap an auto-detect scan, so one
    // recognition runs at a time (each takes ~50 ms; this runs on the blocking pool).
    static RECOGNIZE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let result = {
        let _guard = RECOGNIZE.lock().unwrap_or_else(|e| e.into_inner());
        engine
            .RecognizeAsync(&bitmap)
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?
    };

    let mut lines = Vec::new();
    for line in result.Lines().map_err(|e| e.to_string())? {
        let text = line.Text().map_err(|e| e.to_string())?.to_string();
        let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
        for word in line.Words().map_err(|e| e.to_string())? {
            let r = word.BoundingRect().map_err(|e| e.to_string())?;
            x0 = x0.min(r.X);
            y0 = y0.min(r.Y);
            x1 = x1.max(r.X + r.Width);
            y1 = y1.max(r.Y + r.Height);
        }
        if x0 == f32::MAX {
            continue;
        }
        lines.push(OcrLine {
            text,
            x: x0 / cw as f32,
            y: y0 / ch as f32,
            w: (x1 - x0) / cw as f32,
            h: (y1 - y0) / ch as f32,
        });
    }

    Ok(ScanResult { lines, width: cw, height: ch, millis: started.elapsed().as_millis(), preview, screen, bright })
}

/// Downscaled PNG (data URL) of a screenshot, for the calibration preview.
#[cfg(windows)]
fn preview_png(shot: &image::RgbaImage) -> Result<String, String> {
    use base64::Engine;
    use image::{imageops, ExtendedColorType, ImageEncoder};
    let scale = (PREVIEW_WIDTH as f32 / shot.width().max(1) as f32).min(1.0);
    let (pw, ph) = (((shot.width() as f32 * scale) as u32).max(1), ((shot.height() as f32 * scale) as u32).max(1));
    let small = imageops::resize(shot, pw, ph, imageops::FilterType::Triangle);
    let rgb: Vec<u8> = small.pixels().flat_map(|p| [p[0], p[1], p[2]]).collect();
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(&rgb, pw, ph, ExtendedColorType::Rgb8)
        .map_err(|e| e.to_string())?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
}

/// The OCR engine is created once and reused (creating it loads the language model each time).
/// `OcrEngine` is an agile WinRT object, usable from any of the blocking-pool threads.
#[cfg(windows)]
fn ocr_engine() -> Result<windows::Media::Ocr::OcrEngine, String> {
    use std::sync::Mutex;
    use windows::Globalization::Language;
    use windows::Media::Ocr::OcrEngine;
    static ENGINE: Mutex<Option<OcrEngine>> = Mutex::new(None);
    let mut slot = ENGINE.lock().map_err(|e| e.to_string())?;
    if let Some(e) = slot.as_ref() {
        return Ok(e.clone());
    }
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .or_else(|_| {
            let lang = Language::CreateLanguage(&windows::core::HSTRING::from("en-US"))?;
            OcrEngine::TryCreateFromLanguage(&lang)
        })
        .map_err(|e| format!("Windows OCR unavailable ({e}). Install an OCR language pack in Windows Settings."))?;
    *slot = Some(engine.clone());
    Ok(engine)
}

#[cfg(not(windows))]
pub fn scan(_region: Region, _mask: &[Region], _debug: bool, _area: Option<PxRect>) -> Result<ScanResult, String> {
    Err("Screen scanning uses the built-in Windows OCR engine and is only available on Windows. Pick your augments manually instead.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shop_tabs_are_recognized() {
        assert!(shop_header_seen(&["RECOMMENDED", "ALL ITEMS", "ITEM SETS"]));
        assert!(shop_header_seen(&["Recommended   All Items"]));
        assert!(shop_header_seen(&["TODOS LOS OBJETOS"]));
        assert!(shop_header_seen(&["TODOS OS ITENS"]));
        assert!(!shop_header_seen(&["DOUBLE KILL", "Ally slain"]));
        assert!(!shop_header_seen::<&str>(&[]));
    }

    #[test]
    fn strips_follow_brightness_left_to_right() {
        let mut img = image::RgbaImage::from_pixel(240, 40, image::Rgba([20, 20, 20, 255]));
        for y in 0..40 {
            for x in 160..240 {
                img.put_pixel(x, y, image::Rgba([240, 240, 240, 255]));
            }
        }
        let b = strip_brightness(&img, 3);
        assert_eq!(b.len(), 3);
        assert!(b[0] < 30 && b[1] < 30 && b[2] > 200);
    }
}
