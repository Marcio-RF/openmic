//! What the diagnostics window shows. Only the development variant has it.

use std::{
    collections::VecDeque,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{
    gesture::{Gesture, HOLD_THRESHOLD},
    insertion::{Attempt, PasteWith},
    keyboard_hook,
    screens::DIAGNOSTICS,
};

/// Carries a whole `Snapshot` each time something changes. `onDiagnostics` in
/// `src/native.ts` listens to it.
const EVENT: &str = "diagnostics";

const KEPT_GESTURES: usize = 100;

#[derive(Default)]
pub struct Diagnostics(Mutex<Log>);

#[derive(Default)]
struct Log {
    hook: HookStatus,
    dictating: bool,
    last_id: u64,
    gestures: VecDeque<GestureEntry>,
    insert_on_gesture: bool,
    paste_with: PasteWith,
    insertion: Option<Insertion>,
}

/// The last attempt to insert the test text. The text of the field that it
/// read lives only here and in the window: it is never logged or stored.
#[derive(Clone, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Insertion {
    /// Giving the user time to go to the target app.
    Waiting,
    Running,
    Done {
        at: u128,
        attempt: Box<Attempt>,
    },
}

#[derive(Clone, Default, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum HookStatus {
    #[default]
    Starting,
    Listening,
    Failed {
        message: String,
    },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    hold_threshold_ms: u128,
    hook: HookStatus,
    slowest_callback_micros: u64,
    dictating: bool,
    gestures: VecDeque<GestureEntry>,
    insert_on_gesture: bool,
    paste_with: PasteWith,
    insertion: Option<Insertion>,
}

#[derive(Clone, Serialize)]
struct GestureEntry {
    id: u64,
    at: u128,
    gesture: Gesture,
}

impl Log {
    fn record(&mut self, gesture: Gesture, dictating: bool, at: u128) {
        self.dictating = dictating;
        self.last_id += 1;
        self.gestures.push_front(GestureEntry {
            id: self.last_id,
            at,
            gesture,
        });
        self.gestures.truncate(KEPT_GESTURES);
    }

    fn snapshot(&self) -> Snapshot {
        Snapshot {
            hold_threshold_ms: HOLD_THRESHOLD.as_millis(),
            hook: self.hook.clone(),
            slowest_callback_micros: keyboard_hook::slowest_callback_micros(),
            dictating: self.dictating,
            gestures: self.gestures.clone(),
            insert_on_gesture: self.insert_on_gesture,
            paste_with: self.paste_with,
            insertion: self.insertion.clone(),
        }
    }
}

pub fn record_gesture(app: &AppHandle, gesture: Gesture, dictating: bool) {
    let at = now();
    change(app, |log| log.record(gesture, dictating, at));
}

fn now() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

pub fn record_insertion_waiting(app: &AppHandle) {
    change(app, |log| log.insertion = Some(Insertion::Waiting));
}

pub fn record_insertion_running(app: &AppHandle) {
    change(app, |log| log.insertion = Some(Insertion::Running));
}

pub fn record_insertion(app: &AppHandle, attempt: Attempt) {
    let at = now();
    change(app, |log| {
        log.insertion = Some(Insertion::Done {
            at,
            attempt: Box::new(attempt),
        });
    });
}

/// Whether a finished gesture inserts the test text. It is off at each start:
/// the app is also opened for other checks, while the user works.
pub fn insert_on_gesture(app: &AppHandle) -> bool {
    app.try_state::<Diagnostics>()
        .is_some_and(|diagnostics| diagnostics.0.lock().unwrap().insert_on_gesture)
}

/// The shortcut that the user chose for the test text.
pub fn paste_with(app: &AppHandle) -> PasteWith {
    app.try_state::<Diagnostics>()
        .map(|diagnostics| diagnostics.0.lock().unwrap().paste_with)
        .unwrap_or_default()
}

pub fn record_hook_status(app: &AppHandle, status: HookStatus) {
    change(app, |log| log.hook = status);
}

/// Does nothing in production, which does not manage a `Diagnostics`.
fn change(app: &AppHandle, change: impl FnOnce(&mut Log)) {
    let Some(diagnostics) = app.try_state::<Diagnostics>() else {
        return;
    };
    let snapshot = {
        let mut log = diagnostics.0.lock().unwrap();
        change(&mut log);
        log.snapshot()
    };
    if let Err(error) = app.emit_to(DIAGNOSTICS, EVENT, snapshot) {
        eprintln!("Could not update the diagnostics window: {error}");
    }
}

#[tauri::command]
pub fn diagnostics(diagnostics: State<'_, Diagnostics>) -> Snapshot {
    diagnostics.0.lock().unwrap().snapshot()
}

#[tauri::command]
pub fn clear_diagnostics(app: AppHandle) {
    change(&app, |log| {
        log.gestures.clear();
        log.insertion = None;
    });
}

#[tauri::command]
pub fn set_insert_on_gesture(app: AppHandle, on: bool) {
    change(&app, |log| log.insert_on_gesture = on);
}

#[tauri::command]
pub fn set_paste_with(app: AppHandle, paste_with: PasteWith) {
    change(&app, |log| log.paste_with = paste_with);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        gesture::Modifier,
        insertion,
        wire::{assert_same, assert_variants},
    };

    #[test]
    fn the_snapshot_has_the_shape_that_the_window_reads() {
        let mut in_use = Log {
            hook: HookStatus::Listening,
            insert_on_gesture: true,
            paste_with: PasteWith::CtrlShiftV,
            insertion: Some(Insertion::Waiting),
            ..Log::default()
        };
        let started = Gesture::Started {
            pressed_last: Modifier::Win,
        };
        in_use.record(started, true, 1_000);
        let hands_free = Gesture::HandsFree {
            held_ms: 142,
            released_first: Modifier::Win,
        };
        in_use.record(hands_free, true, 1_850);

        // The real one is of the whole process.
        let sent = |log: &Log, slowest_callback_micros| {
            serde_json::to_value(Snapshot {
                slowest_callback_micros,
                ..log.snapshot()
            })
            .unwrap()
        };
        assert_same(
            include_str!("../../wire/snapshot.json"),
            [
                ("atStart", sent(&Log::default(), 0)),
                ("inUse", sent(&in_use, 42)),
            ],
        );
    }

    #[test]
    fn the_status_of_the_hook_has_the_shape_that_the_window_reads() {
        assert_variants!(include_str!("../../wire/hook-status.json"), HookStatus, {
            HookStatus::Starting => "starting": HookStatus::Starting,
            HookStatus::Listening => "listening": HookStatus::Listening,
            HookStatus::Failed { .. } => "failed": HookStatus::Failed {
                message: "access denied".into(),
            },
        });
    }

    #[test]
    fn an_insertion_has_the_shape_that_the_window_reads() {
        assert_variants!(include_str!("../../wire/insertion.json"), Insertion, {
            Insertion::Waiting => "waiting": Insertion::Waiting,
            Insertion::Running => "running": Insertion::Running,
            Insertion::Done { .. } => "done": Insertion::Done {
                at: 1_850,
                attempt: Box::new(insertion::tests::inserted()),
            },
        });
    }

    #[test]
    fn only_the_latest_gestures_are_kept() {
        let mut log = Log::default();
        for _ in 0..150 {
            log.record(Gesture::EscPassed, false, 0);
        }
        let ids: Vec<u64> = log.gestures.iter().map(|entry| entry.id).collect();
        assert_eq!((ids.len(), ids[0], ids[99]), (100, 150, 51));
    }
}
