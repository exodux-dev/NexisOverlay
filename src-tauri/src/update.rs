//! Self-update for the portable build: download the latest GitHub release's zip and put its exe next
//! to this one (`Nexis Overlay.exe.new`), then swap it in when Nexis quits or restarts. Windows
//! lets a running exe be renamed (not deleted), so the swap is: exe -> .old, .new -> exe.
//! The .old copy is removed on the next start.

use std::path::PathBuf;
use tauri::{AppHandle, State};

use crate::{store, AppState};

/// Where release downloads may come from (GitHub redirects release assets to its CDN).
const HOSTS: &[&str] = &["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"];

/// (running exe, staged new exe, previous exe) paths.
fn paths() -> Option<(PathBuf, PathBuf, PathBuf)> {
    let exe = std::env::current_exe().ok()?;
    let name = exe.file_name()?.to_string_lossy().to_string();
    let dir = exe.parent()?.to_path_buf();
    Some((exe, dir.join(format!("{name}.new")), dir.join(format!("{name}.old"))))
}

fn host_ok(url: &str) -> bool {
    store::https_host(url).is_some_and(|h| HOSTS.contains(&h.as_str()))
}

/// True when bytes look like a Windows program (and aren't a tiny error page).
fn looks_like_exe(bytes: &[u8]) -> bool {
    bytes.len() > 500_000 && bytes.starts_with(b"MZ")
}

/// The program inside a release zip (its largest .exe), or the bytes as they are when they
/// aren't a zip (a bare exe).
fn exe_from_download(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if !bytes.starts_with(b"PK") {
        return Ok(bytes.to_vec());
    }
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| format!("can't open the download: {e}"))?;
    let mut best: Option<(usize, u64)> = None;
    for i in 0..zip.len() {
        let f = zip.by_index_raw(i).map_err(|e| e.to_string())?;
        if f.is_file() && f.name().to_ascii_lowercase().ends_with(".exe") && best.map_or(true, |(_, size)| f.size() > size) {
            best = Some((i, f.size()));
        }
    }
    let (i, size) = best.ok_or("the download has no Nexis program in it")?;
    if size > 200 * 1024 * 1024 {
        return Err("the download is too large".into());
    }
    let mut out = Vec::with_capacity(size as usize);
    std::io::Read::read_to_end(&mut zip.by_index(i).map_err(|e| e.to_string())?, &mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

/// Remove the previous exe left by the last update (called at startup).
pub fn cleanup_old() {
    if let Some((_, _, old)) = paths() {
        let _ = std::fs::remove_file(old);
    }
}

fn version_file(new: &std::path::Path) -> PathBuf {
    let mut p = new.as_os_str().to_owned();
    p.push(".version");
    PathBuf::from(p)
}

/// "1.10.0" > "1.9.2"? (major.minor.patch, a leading "v" is ignored)
fn newer(candidate: &str, current: &str) -> bool {
    let parse = |v: &str| -> Vec<u64> { v.trim_start_matches('v').split('.').map(|x| x.parse().unwrap_or(0)).collect() };
    let (a, b) = (parse(candidate), parse(current));
    for i in 0..3 {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y {
            return x > y;
        }
    }
    false
}

/// Version of the downloaded update, when one is waiting.
fn staged_version() -> Option<String> {
    let (_, new, _) = paths()?;
    if !new.exists() {
        return None;
    }
    std::fs::read_to_string(version_file(&new)).ok().map(|v| v.trim().to_string())
}

fn discard_staged() {
    if let Some((_, new, _)) = paths() {
        let _ = std::fs::remove_file(version_file(&new));
        let _ = std::fs::remove_file(new);
    }
}

/// Swap a staged update in (exe -> .old, .new -> exe), only when it is newer than `current`
/// (a stale or older download is thrown away). Ok(true) when the swap happened.
pub fn apply_staged(current: &str) -> Result<bool, String> {
    let Some((exe, new, old)) = paths() else { return Ok(false) };
    if !new.exists() {
        return Ok(false);
    }
    match staged_version() {
        Some(v) if newer(&v, current) => {}
        _ => {
            discard_staged();
            return Ok(false);
        }
    }
    let _ = std::fs::remove_file(&old);
    std::fs::rename(&exe, &old).map_err(|e| format!("couldn't move the current Nexis aside: {e}"))?;
    if let Err(e) = std::fs::rename(&new, &exe) {
        let _ = std::fs::rename(&old, &exe); // put the current one back
        return Err(format!("couldn't put the new Nexis in place: {e}"));
    }
    let _ = std::fs::remove_file(version_file(&new));
    Ok(true)
}

/// Download the release (the portable zip, or a bare exe) and stage its exe next to this one.
#[tauri::command]
pub async fn stage_update(state: State<'_, AppState>, url: String, version: String) -> Result<(), String> {
    if !host_ok(&url) {
        return Err("updates only come from GitHub releases".into());
    }
    let res = state.http.get(&url).timeout(std::time::Duration::from_secs(120)).send().await.map_err(|e| e.to_string())?;
    if !host_ok(res.url().as_str()) {
        return Err("unexpected download host".into());
    }
    if !res.status().is_success() {
        return Err(format!("download failed (HTTP {})", res.status().as_u16()));
    }
    let bytes = exe_from_download(&res.bytes().await.map_err(|e| e.to_string())?)?;
    if !looks_like_exe(&bytes) {
        return Err("the download isn't a Nexis program".into());
    }
    let (_, new, _) = paths().ok_or("can't find Nexis' own folder")?;
    let tmp = new.with_extension("part");
    tokio::fs::write(&tmp, &bytes).await.map_err(|e| e.to_string())?;
    tokio::fs::rename(&tmp, &new).await.map_err(|e| e.to_string())?;
    tokio::fs::write(version_file(&new), version.trim_start_matches('v')).await.map_err(|e| e.to_string())?;
    Ok(())
}

/// The version of the update that's downloaded and waiting for a restart, if any.
#[tauri::command]
pub fn update_staged() -> Option<String> {
    staged_version()
}

/// Swap in the staged update and start the new version (it waits for this one to exit).
/// If the swap fails, Nexis keeps running and the error is returned.
#[tauri::command]
pub fn restart_to_update(app: AppHandle) -> Result<(), String> {
    let current = app.package_info().version.to_string();
    if !apply_staged(&current)? {
        return Err("no newer update is ready".into());
    }
    let (exe, _, _) = paths().ok_or("can't find Nexis' own folder")?;
    std::process::Command::new(exe)
        .args(["--after-update", &std::process::id().to_string()])
        .spawn()
        .map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

/// Started by `restart_to_update`: wait (up to 10 s) for the previous Nexis to exit first, so
/// its hotkeys and tray icon are gone before this one registers its own.
pub fn wait_for_previous() {
    let args: Vec<String> = std::env::args().collect();
    let Some(pid) = args.iter().position(|a| a == "--after-update").and_then(|i| args.get(i + 1)).and_then(|p| p.parse::<u32>().ok()) else {
        return;
    };
    #[cfg(windows)]
    unsafe {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};
        if let Ok(h) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            let _ = WaitForSingleObject(h, 10_000);
            let _ = CloseHandle(h);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = pid;
        std::thread::sleep(std::time::Duration::from_millis(1500));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_github_release_hosts() {
        assert!(host_ok("https://github.com/exodux-dev/NexisOverlay/releases/download/v1.2.0/Nexis.Overlay.exe"));
        assert!(host_ok("https://objects.githubusercontent.com/x"));
        assert!(!host_ok("http://github.com/x"));
        assert!(!host_ok("https://evil.com/x.exe"));
        assert!(!host_ok("https://github.com.evil.com/x.exe"));
    }

    #[test]
    fn versions() {
        assert!(newer("1.2.0", "1.1.0"));
        assert!(newer("v1.10.0", "1.9.9"));
        assert!(!newer("1.1.0", "1.1.0"));
        assert!(!newer("1.0.9", "1.1.0"));
    }

    #[test]
    fn exe_check() {
        let mut ok = vec![0u8; 600_000];
        ok[0] = b'M';
        ok[1] = b'Z';
        assert!(looks_like_exe(&ok));
        assert!(!looks_like_exe(b"MZ tiny"));
        assert!(!looks_like_exe(&vec![0u8; 600_000]));
    }

    #[test]
    fn exe_from_zip() {
        use std::io::Write;
        let mut exe = vec![7u8; 600_000];
        exe[0] = b'M';
        exe[1] = b'Z';
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut w = zip::ZipWriter::new(&mut buf);
            let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            w.start_file("README.txt", opts).unwrap();
            w.write_all(b"hello").unwrap();
            w.start_file("Nexis Overlay.exe", opts).unwrap();
            w.write_all(&exe).unwrap();
            w.finish().unwrap();
        }
        assert_eq!(exe_from_download(&buf.into_inner()).unwrap(), exe);
        assert_eq!(exe_from_download(&exe).unwrap(), exe);
        assert!(exe_from_download(b"PK not really a zip").is_err());
    }
}
