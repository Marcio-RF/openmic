//! Inserts a fixed text to find out in which apps the insertion and the reading
//! of the field work: when a Ditado finishes, if the switch in the diagnostics
//! is on, or when the user asks there.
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
    if asks_for_insertion(gesture, diagnostics::insert_on_gesture(app)) {
        ask(app);
    }
}

fn asks_for_insertion(gesture: Gesture, switched_on: bool) -> bool {
    switched_on && matches!(gesture, Gesture::Finished { .. })
}

fn ask(app: &AppHandle) {
    if let Some(trial) = app.try_state::<InsertionTrial>() {
        // It only fails if the thread is gone, with the app.
        let _ = trial.0.send(desktop::foreground());
    }
}

/// Whatever the switch says. For the windows where the gesture does not work,
/// such as elevated ones: the user has the time to go there.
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gesture::{FinishedBy, Modifier};

    #[test]
    fn only_a_finished_gesture_with_the_switch_on_inserts() {
        let finished = Gesture::Finished {
            by: FinishedBy::Hold,
            held_ms: 850,
            released_first: Modifier::Ctrl,
        };
        assert!(!asks_for_insertion(finished, false));
        assert!(asks_for_insertion(finished, true));
        assert!(!asks_for_insertion(Gesture::EscPassed, true));
    }
}
