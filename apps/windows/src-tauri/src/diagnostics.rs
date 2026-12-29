//! What the diagnostics window shows. Only the development variant has it.

use std::{
    collections::VecDeque,
    sync::{Mutex, MutexGuard, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{
    gesture::{Gesture, HOLD_THRESHOLD},
    insertion::Attempt,
    keyboard_hook,
    log_file::{self, Line},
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
    insertion: Option<Insertion>,
}

/// The last attempt to insert the text of a Ditado. The window does not get
/// what is in the field.
#[derive(Clone, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Insertion {
    Running,
    Done { at: u128, attempt: Box<Attempt> },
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
    insertion: Option<Insertion>,
}

#[derive(Clone, Serialize)]
struct GestureEntry {
    id: u64,
    at: u128,
    gesture: Gesture,
}

impl Diagnostics {
    fn log(&self) -> MutexGuard<'_, Log> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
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

pub fn record_hook_status(app: &AppHandle, status: HookStatus) {
    change(app, |log| log.hook = status);
}

/// Does nothing in production, which does not manage a `Diagnostics`.
fn change(app: &AppHandle, change: impl FnOnce(&mut Log)) {
    let Some(diagnostics) = app.try_state::<Diagnostics>() else {
        return;
    };
    let snapshot = {
        let mut log = diagnostics.log();
        change(&mut log);
        log.snapshot()
    };
    if let Err(error) = app.emit_to(DIAGNOSTICS, EVENT, snapshot) {
        log_file::log(&Line::DiagnosticsNotUpdated(error.into()));
    }
}

#[tauri::command]
pub fn diagnostics(diagnostics: State<'_, Diagnostics>) -> Snapshot {
    diagnostics.log().snapshot()
}

#[tauri::command]
pub fn clear_diagnostics(app: AppHandle) {
    change(&app, |log| {
        log.gestures.clear();
        log.insertion = None;
    });
}

#[cfg(test)]
mod tests {
    use std::thread;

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
            insertion: Some(Insertion::Running),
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
            Insertion::Running => "running": Insertion::Running,
            Insertion::Done { .. } => "done": Insertion::Done {
                at: 1_850,
                attempt: Box::new(insertion::tests::inserted()),
            },
        });
    }

    #[test]
    fn a_panic_with_the_log_locked_does_not_stop_the_next_use() {
        let diagnostics = Diagnostics::default();
        thread::scope(|scope| {
            let dies = scope.spawn(|| {
                let _locked = diagnostics.0.lock();
                panic!("with the lock");
            });
            assert!(dies.join().is_err());
        });
        diagnostics.log().record(Gesture::EscPassed, false, 0);
        assert_eq!(diagnostics.log().gestures.len(), 1);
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
