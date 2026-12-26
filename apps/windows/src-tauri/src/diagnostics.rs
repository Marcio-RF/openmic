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
        }
    }
}

pub fn record_gesture(app: &AppHandle, gesture: Gesture, dictating: bool) {
    let at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    change(app, |log| log.record(gesture, dictating, at));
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
    change(&app, |log| log.gestures.clear());
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::gesture::{FinishedBy, Modifier};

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
            })
        );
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
