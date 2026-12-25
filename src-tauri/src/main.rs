#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if hexforge_companion_lib::ocr_helper::run_if_asked() {
        return;
    }
    hexforge_companion_lib::run()
}
