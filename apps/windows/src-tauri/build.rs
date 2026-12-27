use tauri_build::{AppManifest, Attributes};

/// Every command of the app. With this list, a window can only call those that
/// its file in `capabilities/` grants, and the others fail when called.
const COMMANDS: &[&str] = &[
    // Every window
    "interface_language",
    // Settings window
    "saved_groq_key",
    "save_groq_key",
    "send_http",
    // Diagnostics window
    "diagnostics",
    "clear_diagnostics",
    "set_insert_on_gesture",
    "set_paste_with",
    "insert_in_five_seconds",
];

fn main() {
    let attributes = Attributes::new().app_manifest(AppManifest::new().commands(COMMANDS));
    tauri_build::try_build(attributes).expect("could not prepare the build of the app");
}
