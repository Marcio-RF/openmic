// Without this, Windows opens a console next to the released app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(test)]
mod access;
mod clipboard;
mod desktop;
mod diagnostics;
mod focused_field;
mod gesture;
mod groq_key;
mod hotkey;
mod http;
mod insertion;
mod insertion_trial;
mod keyboard_hook;
mod language;
mod screens;
mod single_instance;
mod tray;
mod web_content;
#[cfg(test)]
mod wire;

use std::sync::Arc;

use tauri::{App, AppHandle, Manager};

use diagnostics::{Diagnostics, HookStatus};
use groq_key::Vault;
use http::HttpAdapter;
use language::Language;
use single_instance::SingleInstance;

fn main() {
    match SingleInstance::acquire() {
        Ok(Some(instance)) => run(instance),
        Ok(None) => eprintln!("OpenMic is already open: showing its settings instead."),
        Err(error) => {
            eprintln!("Could not check whether OpenMic is already open: {error}");
            std::process::exit(1);
        }
    }
}

fn run(instance: SingleInstance) {
    tauri::Builder::default()
        // `src/native.ts` calls them, in the same order. `build.rs` has the
        // same list, and `capabilities/` which window can call each one.
        .invoke_handler(tauri::generate_handler![
            // Every window
            language::interface_language,
            // Settings window
            groq_key::saved_groq_key,
            groq_key::save_groq_key,
            http::send_http,
            // Diagnostics window
            diagnostics::diagnostics,
            diagnostics::clear_diagnostics,
            diagnostics::set_insert_on_gesture,
            diagnostics::set_paste_with,
            insertion_trial::insert_in_five_seconds,
        ])
        .plugin(tauri_plugin_opener::init())
        .on_window_event(screens::hide_instead_of_closing)
        .setup(|app| set_up(app, instance))
        .run(tauri::generate_context!())
        .expect("OpenMic could not start");
}

fn set_up(app: &App, instance: SingleInstance) -> Result<(), Box<dyn std::error::Error>> {
    // The production app must never insert the test text.
    if is_development(app.handle()) {
        app.manage(Diagnostics::default());
        insertion_trial::set_up(app.handle());
    }
    let vault = Arc::new(Vault::open(&app.config().identifier)?);
    app.manage(vault.clone());
    app.manage(HttpAdapter::new(move || vault.read(), |_| None)?);

    let strings = Language::of_system().strings();
    screens::create(app, &strings)?;
    tray::create(app, &strings)?;

    let handle = app.handle().clone();
    instance.on_second_launch(move || screens::show(&handle, screens::SETTINGS));

    listen_to_hotkey(app.handle());
    Ok(())
}

fn listen_to_hotkey(app: &AppHandle) {
    let on_installed = {
        let app = app.clone();
        move |result: windows::core::Result<()>| {
            let status = match result {
                Ok(()) => HookStatus::Listening,
                Err(error) => {
                    eprintln!("Could not listen to the keyboard: {error}");
                    HookStatus::Failed {
                        message: error.to_string(),
                    }
                }
            };
            diagnostics::record_hook_status(&app, status);
        }
    };
    let app = app.clone();
    hotkey::spawn(on_installed, move |gesture, dictating| {
        insertion_trial::on_gesture(&app, gesture);
        diagnostics::record_gesture(&app, gesture, dictating);
    });
}

/// Whether this is "OpenMic Dev", built with `tauri.dev.conf.json`.
fn is_development(app: &AppHandle) -> bool {
    is_development_identifier(&app.config().identifier)
}

fn is_development_identifier(identifier: &str) -> bool {
    identifier.ends_with(".dev")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_dev_variant_has_the_diagnostics_and_the_test_insertion() {
        for (config, expected) in [
            (include_str!("../tauri.conf.json"), false),
            (include_str!("../tauri.dev.conf.json"), true),
        ] {
            let config: serde_json::Value = serde_json::from_str(config).unwrap();
            let identifier = config["identifier"].as_str().unwrap();
            assert_eq!(
                is_development_identifier(identifier),
                expected,
                "{identifier}"
            );
        }
    }
}
