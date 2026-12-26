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

/// Carries a whole `Snapshot` each time something changes.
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

/// `src/diagnostics/snapshot.ts` describes the same shape.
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
    use serde_json::json;

    use super::*;
    use crate::{
        gesture::{FinishedBy, Modifier},
        insertion::{Content, Doubt, Field, FieldText, Outcome, Refusal, Shortcut, Target},
    };

    #[test]
    fn the_snapshot_has_the_shape_that_the_window_reads() {
        let mut log = Log {
            hook: HookStatus::Listening,
            ..Log::default()
        };
        log.record(
            Gesture::Started {
                pressed_last: Modifier::Win,
            },
            true,
            1_000,
        );
        log.record(
            Gesture::Finished {
                by: FinishedBy::Hold,
                held_ms: 850,
                released_first: Modifier::Ctrl,
            },
            false,
            1_850,
        );

        let mut snapshot = serde_json::to_value(log.snapshot()).unwrap();
        snapshot["slowestCallbackMicros"].take();
        assert_eq!(
            snapshot,
            json!({
                "holdThresholdMs": 300,
                "hook": { "status": "listening" },
                "slowestCallbackMicros": null,
                "dictating": false,
                "gestures": [
                    {
                        "id": 2,
                        "at": 1850,
                        "gesture": {
                            "kind": "finished",
                            "by": "hold",
                            "heldMs": 850,
                            "releasedFirst": "ctrl",
                        },
                    },
                    {
                        "id": 1,
                        "at": 1000,
                        "gesture": { "kind": "started", "pressedLast": "win" },
                    },
                ],
                "insertOnGesture": false,
                "pasteWith": "automatic",
                "insertion": null,
            })
        );
    }

    #[test]
    fn an_insertion_has_the_shape_that_the_window_reads() {
        let shape = |insertion: Insertion| serde_json::to_value(insertion).unwrap();
        let attempt = Attempt {
            target: Some(Target {
                app: Some("chrome.exe".into()),
                window_class: "Chrome_WidgetWin_1".into(),
                elevated: Some(false),
            }),
            field: Some(Field {
                identity: vec![1],
                control_type: "Edit".into(),
                class_name: "box".into(),
                content: Content::Editable {
                    text: Some(FieldText("Olá".into())),
                },
            }),
            shortcut: Some(Shortcut::CtrlShiftV),
            outcome: Outcome::Unconfirmed(Doubt::NotSeen),
        };
        assert_eq!(
            shape(Insertion::Done {
                at: 5,
                attempt: Box::new(attempt),
            }),
            json!({
                "status": "done",
                "at": 5,
                "attempt": {
                    "target": {
                        "app": "chrome.exe",
                        "windowClass": "Chrome_WidgetWin_1",
                        "elevated": false,
                    },
                    "field": {
                        "controlType": "Edit",
                        "className": "box",
                        "content": { "kind": "editable", "text": "Olá" },
                    },
                    "shortcut": "ctrlShiftV",
                    "outcome": {
                        "kind": "unconfirmed",
                        "because": { "reason": "notSeen" },
                    },
                },
            })
        );
        let outcome = |outcome| serde_json::to_value(outcome).unwrap();
        assert_eq!(outcome(Outcome::Inserted), json!({ "kind": "inserted" }));
        assert_eq!(
            outcome(Outcome::Refused(Refusal::FieldFailed("x".into()))),
            json!({
                "kind": "refused",
                "because": { "reason": "fieldFailed", "message": "x" },
            })
        );
        assert_eq!(shape(Insertion::Waiting), json!({ "status": "waiting" }));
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
