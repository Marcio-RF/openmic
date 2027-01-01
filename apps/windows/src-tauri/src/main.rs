// Without this, Windows opens a console next to the released app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(test)]
mod access;
mod autostart;
mod cause;
mod clipboard;
mod core_diagnosis;
mod desktop;
mod diagnostics;
mod dictation;
mod dictionary_file;
mod effects;
mod escape;
mod file_dialog;
mod focused_field;
mod gesture;
mod groq_key;
mod hotkey;
mod http;
mod in_front;
mod insertion;
mod keyboard_hook;
mod language;
mod level;
mod log_file;
mod microphone;
mod observation;
mod recorder;
mod resampler;
mod screens;
mod session;
#[cfg(test)]
mod session_cases;
mod settings;
mod single_instance;
mod sounds;
mod storage;
mod threads;
mod tray;
mod web_content;
mod widget;
#[cfg(test)]
mod wire;

use std::{error::Error, sync::Arc};

use tauri::{App, AppHandle, Context, Manager};

use cause::Cause;
use diagnostics::{Diagnostics, HookStatus};
use groq_key::Vault;
use http::HttpAdapter;
use language::Language;
use log_file::Line;
use recorder::Audios;
use single_instance::SingleInstance;
use storage::Documents;

fn main() {
    threads::log_panics();
    let context = tauri::generate_context!();
    if let Some(folder) = log_file::folder(&context.config().identifier) {
        log_file::start(folder);
    }
    match SingleInstance::acquire() {
        Ok(Some(instance)) => run(instance, context),
        Ok(None) => log_file::log(&Line::AlreadyOpen),
        Err(error) => {
            log_file::log(&Line::OpenCheckFailed(error.into()));
            std::process::exit(1);
        }
    }
}

fn run(instance: SingleInstance, context: Context) {
    let end = tauri::Builder::default()
        // `src/native.ts` calls them, in the same order. `build.rs` has the
        // same list, and `capabilities/` which window can call each one.
        .invoke_handler(tauri::generate_handler![
            // Every window
            language::interface_language,
            // Settings window
            groq_key::saved_groq_key,
            groq_key::save_groq_key,
            http::send_http,
            language::system_language,
            storage::read_document,
            storage::write_document,
            desktop::copy_text,
            dictionary_file::save_dictionary_file,
            dictionary_file::open_dictionary_file,
            settings::apply_settings,
            dictation::finish_dictation,
            diagnostics::record_diagnosis,
            // Widget
            dictation::widget_state,
            dictation::finish_recording,
            dictation::cancel_dictation,
            dictation::act_on_error,
            dictation::discard_error,
            // Diagnostics window
            diagnostics::diagnostics,
            diagnostics::clear_diagnostics,
        ])
        .plugin(tauri_plugin_opener::init())
        .on_window_event(screens::hide_instead_of_closing)
        .setup(|app| set_up(app, instance))
        .run(context);
    if let Err(error) = end {
        log_failed_start(&error);
        std::process::exit(1);
    }
}

fn log_failed_start(error: &(dyn Error + 'static)) {
    log_file::log(&Line::NotStarted(Cause::of_start(error)));
}

/// Tauri panics with the error, and that line of the log only has its place.
fn set_up(app: &App, instance: SingleInstance) -> Result<(), Box<dyn Error>> {
    prepare(app, instance).inspect_err(|error| log_failed_start(error.as_ref()))
}

fn prepare(app: &App, instance: SingleInstance) -> Result<(), Box<dyn Error>> {
    if is_development(app.handle()) {
        app.manage(Diagnostics::default());
    }
    let vault = Arc::new(Vault::open(&app.config().identifier)?);
    app.manage(vault.clone());
    let audios = Arc::new(Audios::default());
    app.manage(audios.clone());
    app.manage(HttpAdapter::new(
        move || vault.read(),
        move |reference| audios.read(reference),
    )?);
    // Not the roaming folder, which goes to the other PCs of a company user.
    let data = app.path().app_local_data_dir()?;
    app.manage(Documents::new(data.join("documents")));
    recorder::delete_left_behind();
    let widget = dictation::set_up(app.handle())?;

    let strings = Language::of_system().strings();
    screens::create(app, &strings)?;
    widget.take_mouse(app.handle())?;
    in_front::follow();
    tray::create(app, &strings)?;
    screens::create_main(app, &strings)?;

    let handle = app.handle().clone();
    instance.on_second_launch(move || screens::show(&handle, screens::SETTINGS))?;

    listen_to_hotkey(app.handle())?;
    Ok(())
}

fn listen_to_hotkey(app: &AppHandle) -> Result<(), Cause> {
    let on_installed = {
        let app = app.clone();
        move |result: windows::core::Result<()>| {
            let Err(error) = result else {
                return diagnostics::record_hook_status(&app, HookStatus::Listening);
            };
            let message = error.to_string();
            log_file::log(&Line::KeyboardFailed(error.into()));
            diagnostics::record_hook_status(&app, HookStatus::Failed { message });
            // It waits for the user. The thread of the hook has nothing to do.
            desktop::warn(
                &app.package_info().name,
                Language::of_system().strings().keyboard_failed,
            );
        }
    };
    let is_recording = {
        let app = app.clone();
        move || dictation::is_recording(&app)
    };
    let app = app.clone();
    hotkey::spawn(on_installed, is_recording, move |gesture| {
        dictation::on_gesture(&app, gesture);
        diagnostics::record_gesture(&app, gesture, dictation::is_recording(&app));
    })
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
    use crate::threads::tests::{is_alone, run_alone};

    #[test]
    fn a_failed_start_leaves_its_cause_in_the_log() {
        let left = run_alone("tests::fails_to_start");
        let end = " OpenMic could not start: Credential Manager failed\n";
        assert!(left.written.ends_with(end), "{}", left.written);
        assert_eq!(left.written.lines().count(), 1);
    }

    #[test]
    #[ignore = "the test above runs it"]
    fn fails_to_start() {
        if is_alone() {
            log_failed_start(&groq_key::KeyError::Vault);
        }
    }

    #[test]
    fn only_the_dev_variant_has_the_diagnostics() {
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
