fn main() {
    let mut windows = tauri_build::WindowsAttributes::new();
    // Windows (MSVC): every exe this crate links gets the application manifest (Common Controls
    // v6) from the linker, the unit-test exe included; without it the test exe can't even start.
    // tauri-build's resource file (which would carry a second copy) only reaches the app's exe, so
    // it is left without a manifest and still adds the icon and version info.
    let target = |key: &str| std::env::var(key).unwrap_or_default();
    if target("CARGO_CFG_TARGET_OS") == "windows" && target("CARGO_CFG_TARGET_ENV") == "msvc" {
        windows = tauri_build::WindowsAttributes::new_without_app_manifest();
        let manifest = std::path::Path::new(&target("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).expect("failed to run tauri-build");
}
