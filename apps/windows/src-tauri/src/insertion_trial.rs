//! Inserts a fixed text when a Ditado finishes, to find out in which apps the
//! insertion and the reading of the field work.
//!
//! Only the development variant sets it up. Without that, nothing here does
//! anything.

use std::{
    sync::mpsc::{Sender, channel},
    time::Duration,
};

use tauri::{AppHandle, Manager};

use crate::{
    desktop::{self, WindowsDesktop},
    diagnostics,
    gesture::Gesture,
    insertion::{self, Window},
};

const TEXT: &str = "Olá! Este é um teste de inserção do OpenMic. \
    Às três, a avó trouxe pêssego, açaí e coração de maçã. Deu certo?";

const DELAY: Duration = Duration::from_secs(5);

/// Asks for one insertion, with the window that was in front at that moment.
struct InsertionTrial(Sender<Option<Window>>);

pub fn set_up(app: &AppHandle) {
    let (sender, windows) = channel();
    app.manage(InsertionTrial(sender));
    let app = app.clone();
    // Each attempt may take seconds, so they have a thread of their own. One
    // that had to wait is refused if its window is no longer in front.
    std::thread::spawn(move || {
        let mut desktop = WindowsDesktop::new();
        for window in windows {
            diagnostics::record_insertion_running(&app);
            let paste_with = diagnostics::paste_with(&app);
            let attempt = insertion::insert(&mut desktop, window, paste_with, TEXT);
            diagnostics::record_insertion(&app, attempt);
        }
    });
}

/// It returns at once: the next gesture waits for it.
pub fn on_gesture(app: &AppHandle, gesture: Gesture) {
    if matches!(gesture, Gesture::Finished { .. }) {
        ask(app);
    }
}

fn ask(app: &AppHandle) {
    if let Some(trial) = app.try_state::<InsertionTrial>() {
        // It only fails if the thread is gone, with the app.
        let _ = trial.0.send(desktop::foreground());
    }
}

/// For the windows where the gesture does not work, such as elevated ones: the
/// user has the time to go there.
#[tauri::command]
pub fn insert_in_five_seconds(app: AppHandle) {
    if app.try_state::<InsertionTrial>().is_none() {
        return;
    }
    diagnostics::record_insertion_waiting(&app);
    std::thread::spawn(move || {
        std::thread::sleep(DELAY);
        ask(&app);
    });
}
