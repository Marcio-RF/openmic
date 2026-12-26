// Without this, Windows opens a console next to the released app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod clipboard;
mod desktop;
mod diagnostics;
mod focused_field;
mod gesture;
mod hotkey;
mod insertion;
mod insertion_trial;
mod keyboard_hook;
mod language;
mod screens;
mod single_instance;
mod tray;

use tauri::{App, AppHandle, Manager};

use diagnostics::{Diagnostics, HookStatus};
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
        .invoke_handler(tauri::generate_handler![
            // Every window
            language::interface_language,
            // Settings window
            //
            // Diagnostics window
            diagnostics::diagnostics,
            diagnostics::clear_diagnostics,
            diagnostics::set_paste_with,
            insertion_trial::insert_in_five_seconds,
        ])
        .on_window_event(screens::hide_instead_of_closing)
        .setup(|app| Ok(set_up(app, instance)?))
        .run(tauri::generate_context!())
        .expect("OpenMic could not start");
}

fn set_up(app: &App, instance: SingleInstance) -> tauri::Result<()> {
    if is_development(app.handle()) {
        app.manage(Diagnostics::default());
        insertion_trial::set_up(app.handle());
    }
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
    app.config().identifier.ends_with(".dev")
}
