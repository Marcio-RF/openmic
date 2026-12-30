//! What the diagnostics window shows. Only the development variant has it.

use std::{
    collections::VecDeque,
    ops::Deref,
    sync::{Mutex, MutexGuard, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{
    cause::Cause,
    core_diagnosis::{Diagnosis, DictationDiagnosis, ModelsFileDiagnosis},
    gesture::{Gesture, HOLD_THRESHOLD},
    insertion::Attempt,
    keyboard_hook,
    log_file::{self, Line},
    screens::DIAGNOSTICS,
    session::Id,
    threads,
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
    insertion: LastInsertion,
    dictation: Option<DictationDiagnosis>,
    models_file: Option<ModelsFileDiagnosis>,
}

/// The last attempt to insert the text of a Ditado. The window does not get
/// what is in the field.
#[derive(Clone, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Insertion {
    Running,
    Done { at: u128, attempt: Box<Attempt> },
}

/// Which insertion the window shows, so that what comes late from one does not
/// hide a newer one. Each Ditado has at most one, and a newer one has a higher
/// `Id`.
#[derive(Default)]
struct LastInsertion {
    /// The newest one that began.
    begun: Id,
    /// The newest one that the session gave up.
    given_up: Id,
    shown: Option<(Id, Insertion)>,
}

impl LastInsertion {
    fn begin(&mut self, id: Id) {
        if id <= self.begun {
            return;
        }
        self.begun = id;
        if id > self.given_up {
            self.shown = Some((id, Insertion::Running));
        }
    }

    /// Also for one that was given up: it is what came of it after all.
    fn end(&mut self, id: Id, at: u128, attempt: Attempt) {
        if id < self.begun {
            return;
        }
        let attempt = Box::new(attempt);
        self.shown = Some((id, Insertion::Done { at, attempt }));
    }

    /// There may never be a result. One that is already there stays.
    fn give_up(&mut self, id: Id) {
        self.given_up = self.given_up.max(id);
        if matches!(self.shown, Some((shown, Insertion::Running)) if shown == id) {
            self.shown = None;
        }
    }

    /// One that is running shows up again with its result.
    fn clear(&mut self) {
        self.shown = None;
    }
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
    dictation: Option<DictationDiagnosis>,
    models_file: Option<ModelsFileDiagnosis>,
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

    /// The core tells of the Ditados in order, and `src/diagnosis.ts` keeps it.
    fn on_diagnosis(&mut self, diagnosis: Diagnosis) {
        match diagnosis {
            Diagnosis::Dictation { dictation } => self.dictation = Some(dictation),
            Diagnosis::ModelsFile { models_file } => self.models_file = Some(models_file),
        }
    }

    /// Only what already happened. The models file is still the one in use.
    fn clear(&mut self) {
        self.gestures.clear();
        self.insertion.clear();
        self.dictation = None;
    }

    fn snapshot(&self) -> Snapshot {
        Snapshot {
            hold_threshold_ms: HOLD_THRESHOLD.as_millis(),
            hook: self.hook.clone(),
            slowest_callback_micros: keyboard_hook::slowest_callback_micros(),
            dictating: self.dictating,
            gestures: self.gestures.clone(),
            insertion: self.insertion.shown.as_ref().map(|(_, last)| last.clone()),
            dictation: self.dictation.clone(),
            models_file: self.models_file.clone(),
        }
    }
}

/// What this needs from the app.
pub trait App: Clone + Send + 'static {
    /// `None` in production, which does not manage a `Diagnostics`.
    fn diagnostics(&self) -> Option<impl Deref<Target = Diagnostics>>;
    /// Later, or at once if it is already there.
    fn on_main_thread(&self, run: impl FnOnce() + Send + 'static) -> Result<(), Cause>;
    /// To the window.
    fn emit(&self, snapshot: Snapshot) -> Result<(), Cause>;
}

impl App for AppHandle {
    fn diagnostics(&self) -> Option<impl Deref<Target = Diagnostics>> {
        self.try_state::<Diagnostics>()
    }

    fn on_main_thread(&self, run: impl FnOnce() + Send + 'static) -> Result<(), Cause> {
        Ok(self.run_on_main_thread(run)?)
    }

    fn emit(&self, snapshot: Snapshot) -> Result<(), Cause> {
        Ok(self.emit_to(DIAGNOSTICS, EVENT, snapshot)?)
    }
}

pub fn record_gesture(app: &impl App, gesture: Gesture, dictating: bool) {
    let at = now();
    change(app, |log| log.record(gesture, dictating, at));
}

fn now() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

pub fn record_insertion_running(app: &impl App, id: Id) {
    change(app, |log| log.insertion.begin(id));
}

pub fn record_insertion(app: &impl App, id: Id, attempt: Attempt) {
    let at = now();
    change(app, |log| log.insertion.end(id, at, attempt));
}

pub fn record_insertion_given_up(app: &impl App, id: Id) {
    change(app, |log| log.insertion.give_up(id));
}

pub fn record_hook_status(app: &impl App, status: HookStatus) {
    change(app, |log| log.hook = status);
}

/// Does nothing in production. The window follows what is true once the main
/// thread gets there, and only that thread tells it, so that the last change is
/// the one that stays. The log is free by then: this may already run there.
fn change(app: &impl App, change: impl FnOnce(&mut Log)) {
    let Some(diagnostics) = app.diagnostics() else {
        return;
    };
    change(&mut diagnostics.log());
    let shown = app.clone();
    let asked = app.on_main_thread(move || {
        threads::catch(|| show(&shown));
    });
    if let Err(cause) = asked {
        log_file::log(&Line::DiagnosticsNotUpdated(cause));
    }
}

fn show(app: &impl App) {
    let Some(diagnostics) = app.diagnostics() else {
        return;
    };
    let snapshot = diagnostics.log().snapshot();
    if let Err(cause) = app.emit(snapshot) {
        log_file::log(&Line::DiagnosticsNotUpdated(cause));
    }
}

#[tauri::command]
pub fn diagnostics(diagnostics: State<'_, Diagnostics>) -> Snapshot {
    diagnostics.log().snapshot()
}

#[tauri::command]
pub fn clear_diagnostics(app: AppHandle) {
    change(&app, Log::clear);
}

/// The core told something of the models. On the main thread, which takes the
/// calls in order.
#[tauri::command]
pub fn record_diagnosis(app: AppHandle, diagnosis: Diagnosis) {
    on_diagnosis(&app, diagnosis);
}

fn on_diagnosis(app: &impl App, diagnosis: Diagnosis) {
    change(app, |log| log.on_diagnosis(diagnosis));
}

#[cfg(test)]
mod tests {
    use std::{
        mem,
        sync::{Arc, TryLockError},
        thread,
    };

    use serde_json::Value;

    use super::*;
    use crate::{
        core_diagnosis::tests::told,
        gesture::Modifier,
        insertion,
        wire::{assert_same, assert_variants},
    };

    #[test]
    fn the_snapshot_has_the_shape_that_the_window_reads() {
        let mut in_use = Log {
            hook: HookStatus::Listening,
            ..Log::default()
        };
        in_use.insertion.begin(1);
        let started = Gesture::Started {
            pressed_last: Modifier::Win,
        };
        in_use.record(started, true, 1_000);
        let hands_free = Gesture::HandsFree {
            held_ms: 142,
            released_first: Modifier::Win,
        };
        in_use.record(hands_free, true, 1_850);
        in_use.on_diagnosis(told("models-file"));
        in_use.on_diagnosis(told("dictation"));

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

    fn end(last: &mut LastInsertion, id: Id, at: u128) {
        last.end(id, at, insertion::tests::inserted());
    }

    #[track_caller]
    fn assert_running(last: &LastInsertion) {
        assert!(matches!(last.shown, Some((_, Insertion::Running))));
    }

    #[track_caller]
    fn assert_done(last: &LastInsertion, wanted: u128) {
        let Some((_, Insertion::Done { at, .. })) = last.shown else {
            panic!("there is no result");
        };
        assert_eq!(at, wanted);
    }

    #[track_caller]
    fn assert_nothing(last: &LastInsertion) {
        assert!(last.shown.is_none());
    }

    #[test]
    fn an_insertion_that_ends_without_a_result_is_no_longer_shown() {
        let mut last = LastInsertion::default();
        last.begin(1);
        assert_running(&last);
        last.give_up(1);
        assert_nothing(&last);
        last.begin(2);
        assert_running(&last);
    }

    #[test]
    fn a_result_stays_when_its_insertion_is_given_up() {
        let mut last = LastInsertion::default();
        last.begin(1);
        end(&mut last, 1, 10);
        last.give_up(1);
        assert_done(&last, 10);
    }

    #[test]
    fn the_late_end_of_an_older_insertion_does_not_change_a_newer_one() {
        let ends: [fn(&mut LastInsertion); 2] = [|last| last.give_up(1), |last| end(last, 1, 10)];
        for late_end in ends {
            let mut last = LastInsertion::default();
            last.begin(1);
            last.begin(2);
            late_end(&mut last);
            assert_running(&last);
            end(&mut last, 2, 20);
            late_end(&mut last);
            assert_done(&last, 20);
        }
    }

    #[test]
    fn the_late_beginning_of_an_older_insertion_does_not_change_a_newer_one() {
        let mut last = LastInsertion::default();
        last.begin(2);
        end(&mut last, 2, 20);
        last.begin(1);
        assert_done(&last, 20);
    }

    #[test]
    fn an_insertion_that_begins_after_it_was_given_up_is_not_shown_as_running() {
        let mut last = LastInsertion::default();
        last.give_up(1);
        last.begin(1);
        assert_nothing(&last);

        last.begin(2);
        end(&mut last, 2, 20);
        last.give_up(3);
        last.give_up(1);
        last.begin(3);
        assert_done(&last, 20);
    }

    #[test]
    fn a_late_result_is_shown_if_no_other_insertion_began() {
        let mut last = LastInsertion::default();
        last.begin(1);
        last.give_up(1);
        end(&mut last, 1, 10);
        assert_done(&last, 10);

        // Neither of these two began in time, and the third one never did.
        last.give_up(2);
        last.begin(2);
        last.give_up(3);
        end(&mut last, 2, 20);
        assert_done(&last, 20);
    }

    #[test]
    fn a_clear_hides_a_running_insertion_only_until_its_result() {
        let mut last = LastInsertion::default();
        last.begin(1);
        last.begin(2);
        last.clear();
        assert_nothing(&last);
        end(&mut last, 1, 10);
        assert_nothing(&last);
        last.give_up(2);
        assert_nothing(&last);
        end(&mut last, 2, 20);
        assert_done(&last, 20);
    }

    #[test]
    fn a_clear_leaves_only_the_models_file_and_the_order_of_the_insertions() {
        let mut log = Log::default();
        log.record(Gesture::EscPassed, false, 0);
        log.insertion.begin(1);
        log.insertion.begin(2);
        end(&mut log.insertion, 2, 20);
        log.on_diagnosis(told("models-file"));
        log.on_diagnosis(told("dictation"));

        log.clear();
        let cleared = log.snapshot();
        assert!(cleared.gestures.is_empty());
        assert!(cleared.insertion.is_none());
        assert!(cleared.dictation.is_none());
        assert!(cleared.models_file.is_some());
        end(&mut log.insertion, 1, 10);
        assert_nothing(&log.insertion);
    }

    type Asked = Box<dyn FnOnce() + Send>;

    /// Its main thread only gets to what was asked of it in `run_main_thread`.
    #[derive(Clone, Default)]
    struct FakeApp {
        diagnostics: Option<Arc<Diagnostics>>,
        /// The caller is already in the main thread, as some commands are.
        is_main_thread: bool,
        emission_panics: bool,
        asked: Arc<Mutex<Vec<Asked>>>,
        emitted: Arc<Mutex<Vec<Value>>>,
        /// What ran with the log locked, which could wait for good.
        locked: Arc<Mutex<Vec<&'static str>>>,
    }

    impl FakeApp {
        fn of_development() -> Self {
            Self {
                diagnostics: Some(Arc::default()),
                ..Self::default()
            }
        }

        fn is_free(&self, name: &'static str) -> bool {
            let log = &self.diagnostics.as_ref().unwrap().0;
            let is_free = !matches!(log.try_lock(), Err(TryLockError::WouldBlock));
            if !is_free {
                self.locked.lock().unwrap().push(name);
            }
            is_free
        }

        fn run_main_thread(&self) {
            let asked = mem::take(&mut *self.asked.lock().unwrap());
            asked.into_iter().for_each(|run| run());
        }

        /// The status of the insertion in each snapshot that the window got.
        fn insertions(&self) -> Vec<Value> {
            let emitted = self.emitted.lock().unwrap();
            let of = |snapshot: &Value| snapshot["insertion"]["status"].clone();
            emitted.iter().map(of).collect()
        }
    }

    impl App for FakeApp {
        fn diagnostics(&self) -> Option<impl Deref<Target = Diagnostics>> {
            self.diagnostics.clone()
        }

        fn on_main_thread(&self, run: impl FnOnce() + Send + 'static) -> Result<(), Cause> {
            if !self.is_main_thread {
                self.asked.lock().unwrap().push(Box::new(run));
            } else if self.is_free("the request") {
                run();
            }
            Ok(())
        }

        fn emit(&self, snapshot: Snapshot) -> Result<(), Cause> {
            self.is_free("the emission");
            assert!(!self.emission_panics, "no window");
            let snapshot = serde_json::to_value(snapshot).unwrap();
            self.emitted.lock().unwrap().push(snapshot);
            Ok(())
        }
    }

    #[test]
    fn the_window_gets_what_is_true_when_the_main_thread_tells_it() {
        let app = FakeApp::of_development();
        record_insertion_running(&app, 1);
        record_insertion(&app, 1, insertion::tests::inserted());
        assert!(app.insertions().is_empty());
        app.run_main_thread();
        // Never "running", which could get there after "done".
        assert_eq!(app.insertions(), ["done", "done"]);
        assert!(app.locked.lock().unwrap().is_empty());
    }

    #[test]
    fn each_moment_of_an_insertion_gets_to_the_window() {
        let app = FakeApp {
            is_main_thread: true,
            ..FakeApp::of_development()
        };
        record_insertion_running(&app, 1);
        record_insertion_given_up(&app, 1);
        record_insertion_running(&app, 2);
        record_insertion(&app, 2, insertion::tests::inserted());
        let expected = [
            "running".into(),
            Value::Null,
            "running".into(),
            "done".into(),
        ];
        assert_eq!(app.insertions(), expected);
        assert_eq!(*app.locked.lock().unwrap(), [""; 0]);
    }

    #[test]
    fn a_window_that_panics_does_not_stop_the_main_thread() {
        let app = FakeApp {
            is_main_thread: true,
            emission_panics: true,
            ..FakeApp::of_development()
        };
        record_insertion_running(&app, 1);
        let diagnostics = app.diagnostics.unwrap();
        assert_running(&diagnostics.log().insertion);
    }

    #[test]
    fn production_records_nothing_and_asks_nothing_of_the_main_thread() {
        let app = FakeApp::default();
        record_gesture(&app, Gesture::EscPassed, false);
        record_hook_status(&app, HookStatus::Listening);
        record_insertion_running(&app, 1);
        record_insertion(&app, 1, insertion::tests::inserted());
        record_insertion_given_up(&app, 1);
        on_diagnosis(&app, told("dictation"));
        assert!(app.asked.lock().unwrap().is_empty());
        app.run_main_thread();
        assert!(app.emitted.lock().unwrap().is_empty());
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
