// No console window on Windows in release builds (the app is built for macOS and iOS only).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    darkbeacon_lib::run()
}
