fn main() {
    // The page may call the app's one command (opening a link in the browser), and only with the
    // capability the app adds for its own site at start (src/lib.rs).
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["open_external"])),
    )
    .expect("tauri build");
}
