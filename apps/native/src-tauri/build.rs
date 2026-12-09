fn main() {
    // The page may call the app's commands (opening a link in the browser, the iPhone's status bar
    // colour), and only with the
    // capability the app adds for its own site at start (src/lib.rs).
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["open_external", "set_status_bar_colour"])),
    )
    .expect("tauri build");
    // The notifications plugin's Swift half links the Swift runtime (libswift_Concurrency and
    // others) by @rpath; on macOS that runtime lives in the OS at /usr/lib/swift.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
}
