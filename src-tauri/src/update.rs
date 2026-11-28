//! Self-update for the portable build: download the new exe from the latest GitHub release next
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

/// Remove the previous exe left by the last update (called at startup).
pub fn cleanup_old() {
    if let Some((_, _, old)) = paths() {
        let _ = std::fs::remove_file(old);
    }
}

/// Swap a staged update in (exe -> .old, .new -> exe). Returns true when it did.
pub fn apply_staged() -> bool {
    let Some((exe, new, old)) = paths() else { return false };
    if !new.exists() {
        return false;
    }
    let _ = std::fs::remove_file(&old);
    if std::fs::rename(&exe, &old).is_err() {
        return false;
    }
    if std::fs::rename(&new, &exe).is_err() {
        let _ = std::fs::rename(&old, &exe); // put the current one back
        return false;
    }
    true
}

/// Download the new exe from a release asset URL and stage it next to this one.
#[tauri::command]
pub async fn stage_update(state: State<'_, AppState>, url: String) -> Result<(), String> {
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
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    if !looks_like_exe(&bytes) {
        return Err("the download isn't a Nexis program".into());
    }
    let (_, new, _) = paths().ok_or("can't find Nexis' own folder")?;
    let tmp = new.with_extension("part");
    tokio::fs::write(&tmp, &bytes).await.map_err(|e| e.to_string())?;
    tokio::fs::rename(&tmp, &new).await.map_err(|e| e.to_string())?;
    Ok(())
}

/// An update is downloaded and waiting for a restart.
#[tauri::command]
pub fn update_staged() -> bool {
    paths().is_some_and(|(_, new, _)| new.exists())
}

/// Swap in the staged update and start the new version.
#[tauri::command]
pub fn restart_to_update(app: AppHandle) {
    if apply_staged() {
        if let Some((exe, _, _)) = paths() {
            let _ = std::process::Command::new(exe).spawn();
        }
    }
    app.exit(0);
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
    fn exe_check() {
        let mut ok = vec![0u8; 600_000];
        ok[0] = b'M';
        ok[1] = b'Z';
        assert!(looks_like_exe(&ok));
        assert!(!looks_like_exe(b"MZ tiny"));
        assert!(!looks_like_exe(&vec![0u8; 600_000]));
    }
}
