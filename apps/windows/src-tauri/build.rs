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
    "system_language",
    "read_document",
    "write_document",
    "finish_dictation",
    // Diagnostics window
    "diagnostics",
    "clear_diagnostics",
];

fn main() {
    let attributes = Attributes::new().app_manifest(AppManifest::new().commands(COMMANDS));
    tauri_build::try_build(attributes).expect("could not prepare the build of the app");
}
