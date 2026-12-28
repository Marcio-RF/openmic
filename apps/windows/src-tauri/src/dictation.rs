//! Carries out what `session.rs` decides: ties the gestures, the microphone,
//! the core in the main webview and the insertion together.
//!
//! No message here may have what the user said.

use std::{
    panic::{self, AssertUnwindSafe},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{
    desktop::{self, WindowsDesktop},
    diagnostics,
    gesture::Gesture,
    groq_key::Vault,
    insertion::{self, Origin, Outcome, Refusal, Window},
    keyboard_hook,
    log_file::{self, Line},
    microphone::DefaultMicrophone,
    recorder::{self, Audio, Audios, Recorder},
    screens::{self, SETTINGS},
    session::{Answer, DictatedText, Effect, Failure, Id, Session, WidgetState},
    settings::Settings,
    sounds, tray,
    widget::{Place, Widget},
};

/// Carries a `ToCore`. `onDictation` in `src/native.ts` listens to it.
const TO_CORE: &str = "dictation";
/// Has nothing in it. `onGroqKeyNeeded` in `src/native.ts` listens to it.
const KEY_NEEDED: &str = "groq-key-needed";

/// The page of the Windows settings that says which apps can use the microphone.
const MICROPHONE_SETTINGS: &str = "ms-settings:privacy-microphone";

/// How long to wait for the core, which has its own time limits. This is only
/// for a webview that does not work: without it, Ctrl+Win would stop working.
const ANSWER_LIMIT: Duration = Duration::from_secs(60);

/// How long the Widget says that the text went in. The spec has it under 1 s.
const DONE_TIME: Duration = Duration::from_millis(800);

/// How long the Widget shows a notice: enough to read one line without hurry.
const NOTICE_TIME: Duration = Duration::from_secs(4);

#[derive(Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum ToCore {
    Started {
        id: Id,
    },
    Stopped {
        id: Id,
        recording: RecordingRef,
    },
    /// It may come in any order with the others of the same Ditado.
    Cancelled {
        id: Id,
    },
}

/// `Recording` in `packages/core/src/dictation.ts`.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RecordingRef {
    audio_ref: String,
    duration_ms: u64,
}

const INSERTION_THREAD: &str = "insertion";

pub struct Dictation {
    session: Mutex<Session>,
    recorder: Recorder,
    widget: Widget,
    /// The clock of the session starts here.
    opened: Instant,
}

/// Gives the Widget, which still has to `take_mouse` once its window exists.
pub fn set_up(app: &AppHandle) -> Widget {
    hide_panic_messages_of_insertion();
    let widget = Widget::new(app);
    let on_event = {
        let app = app.clone();
        move |event| on_recorder(&app, event)
    };
    let on_level = {
        let widget = widget.clone();
        move |level| widget.show_level(level)
    };
    let recorder = Recorder::spawn(DefaultMicrophone, on_event, on_level);
    app.manage(Dictation {
        session: Mutex::default(),
        recorder,
        widget: widget.clone(),
        opened: Instant::now(),
    });
    widget
}

pub fn is_recording(app: &AppHandle) -> bool {
    let dictation = app.state::<Dictation>();
    dictation.session.lock().unwrap().is_recording()
}

fn has_key(app: &AppHandle) -> bool {
    app.state::<Arc<Vault>>().has_key().unwrap_or(false)
}

/// It does not take long: the next gesture waits for it.
pub fn on_gesture(app: &AppHandle, gesture: Gesture) {
    let window = desktop::foreground();
    advance(app, |session| {
        session.on_gesture(gesture, window, || has_key(app))
    });
}

/// The FAB was clicked, and not dragged.
pub fn on_fab_click(app: &AppHandle) {
    let window = desktop::foreground();
    advance(app, |session| session.on_fab_click(window, || has_key(app)));
}

pub fn on_settings(app: &AppHandle, Settings { sounds, windows }: Settings) {
    let has_fab = windows.show_fab;
    advance(app, |session| session.on_settings(has_fab, sounds));
    // After the state, so that a FAB that is no longer wanted does not move.
    app.state::<Dictation>().widget.place(if has_fab {
        Place::Fab(windows.fab_position)
    } else {
        Place::AboveTaskbar
    });
}

fn on_recorder(app: &AppHandle, event: recorder::Event) {
    match event {
        recorder::Event::Started(id) => {
            let now = app.state::<Dictation>().opened.elapsed();
            advance(app, |session| session.on_recording_started(id, now));
        }
        recorder::Event::Recorded(id, audio) => {
            let Audio {
                duration,
                loudness_db,
                ref cut_by,
                ..
            } = audio;
            let is_cut = cut_by.is_some();
            if let Some(cause) = cut_by.clone() {
                log_file::log(&Line::RecordingCut(cause));
            }
            app.state::<Arc<Audios>>().keep(id, audio);
            advance(app, |session| {
                if is_cut {
                    session.on_end_missing(id);
                }
                session.on_recorded(id, duration, loudness_db)
            });
        }
        recorder::Event::Lost(id, cause) => {
            log_file::log(&Line::RecordingLost(cause));
            advance(app, |session| session.on_recording_lost(id));
        }
        recorder::Event::Failed(id, cause) => {
            log_file::log(&Line::RecordingFailed(cause));
            advance(app, |session| session.on_recording_failed(id));
        }
    }
}

/// The answer of the core about a Ditado. Not on the main thread, which some
/// effects wait for.
#[tauri::command(async)]
pub fn finish_dictation(app: AppHandle, id: Id, answer: Answer) {
    let now = app.state::<Dictation>().opened.elapsed();
    advance(&app, |session| session.on_answer(id, now, answer));
}

/// What the Widget shows now. From here on, `widget.rs` tells its window.
#[tauri::command]
pub fn widget_state(dictation: State<'_, Dictation>) -> WidgetState {
    dictation.session.lock().unwrap().widget()
}

/// The ✓ of the Widget.
#[tauri::command(async)]
pub fn finish_recording(app: AppHandle) {
    advance(&app, Session::on_finish);
}

/// The ✕ of the Widget.
#[tauri::command(async)]
pub fn cancel_dictation(app: AppHandle) {
    advance(&app, Session::on_cancel);
}

/// The main button of an error in the Widget.
#[tauri::command(async)]
pub fn act_on_error(app: AppHandle) {
    advance(&app, Session::on_error_action);
}

/// "Descartar", in an error in the Widget.
#[tauri::command(async)]
pub fn discard_error(app: AppHandle) {
    advance(&app, Session::on_discard);
}

/// "Tentar de novo o último Ditado", in the tray.
pub fn on_retry(app: &AppHandle) {
    advance(app, Session::on_retry);
}

/// Whether the audio of a Ditado that failed is there to try again.
pub fn has_kept_audio(app: &AppHandle) -> bool {
    let dictation = app.state::<Dictation>();
    dictation.session.lock().unwrap().has_kept_audio()
}

/// The effects run after the session is free, because some of them wait for
/// threads that may need it.
fn advance(app: &AppHandle, event: impl FnOnce(&mut Session) -> Vec<Effect>) {
    let dictation = app.state::<Dictation>();
    let (effects, is_tray_late) = change(&dictation, |session| {
        let had_kept_audio = session.has_kept_audio();
        let effects = event(session);
        (effects, session.has_kept_audio() != had_kept_audio)
    });
    if is_tray_late {
        tray::follow_kept_audio(app);
    }
    for effect in effects {
        carry_out(app, &dictation, effect);
    }
}

/// The Widget and Esc follow the session while nobody else can change it, so
/// that the last state is the one that stays. Neither of them waits.
fn change<T>(dictation: &Dictation, event: impl FnOnce(&mut Session) -> T) -> T {
    let mut session = dictation.session.lock().unwrap();
    let result = event(&mut session);
    keyboard_hook::take_esc(session.takes_esc());
    dictation.widget.show(session.widget());
    result
}

/// Gives the event to the session after that time.
fn advance_later(
    app: &AppHandle,
    time: Duration,
    event: impl FnOnce(&mut Session) -> Vec<Effect> + Send + 'static,
) {
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(time);
        advance(&app, event);
    });
}

fn carry_out(app: &AppHandle, dictation: &State<'_, Dictation>, effect: Effect) {
    match effect {
        Effect::OpenKeySettings => {
            screens::show(app, SETTINGS);
            tell_main_webview(app, KEY_NEEDED, ());
        }
        Effect::OpenMicrophoneSettings => {
            if let Err(error) = tauri_plugin_opener::open_url(MICROPHONE_SETTINGS, None::<&str>) {
                log_file::log(&Line::WindowsSettingsNotOpened(error.into()));
            }
        }
        Effect::StartRecording { id, has_sound } => dictation.recorder.start(id, has_sound),
        Effect::StopRecording(id) => dictation.recorder.stop(id),
        Effect::DiscardRecording(id) => dictation.recorder.discard(id),
        Effect::TellCoreStarted(id) => tell_main_webview(app, TO_CORE, ToCore::Started { id }),
        Effect::TellCoreCancelled(id) => {
            tell_main_webview(app, TO_CORE, ToCore::Cancelled { id });
        }
        Effect::AskCore {
            id,
            audio,
            duration,
        } => {
            let recording = recording_ref(audio, duration);
            tell_main_webview(app, TO_CORE, ToCore::Stopped { id, recording });
            let opened = dictation.opened;
            advance_later(app, ANSWER_LIMIT, move |session| {
                session.on_answer(id, opened.elapsed(), Failure::Silence.into())
            });
        }
        Effect::FindOrigin { id, window } => {
            let app = app.clone();
            spawn_insertion(
                move || insertion::find_origin(&mut WindowsDesktop::new(), window),
                move |end| {
                    let origin = end.unwrap_or(Err(Refusal::NotResponding));
                    advance(&app, |session| session.on_origin(id, origin));
                },
            );
        }
        Effect::CheckForPassword(id) => {
            let app = app.clone();
            spawn_insertion(
                move || insertion::is_password_in_focus(&mut WindowsDesktop::new()),
                move |end| {
                    let is_password = end.unwrap_or(false);
                    advance(&app, |session| session.on_password_check(id, is_password));
                },
            );
        }
        Effect::DeleteAudio(id) => app.state::<Arc<Audios>>().delete(id),
        Effect::Insert {
            id,
            window,
            origin,
            text,
        } => {
            let insertion_app = app.clone();
            let app = app.clone();
            spawn_insertion(
                move || insert(&insertion_app, id, window, &origin, &text),
                move |end| advance(&app, |session| session.on_inserted(id, end)),
            );
        }
        Effect::Copy { id, text } => {
            let app = app.clone();
            spawn_insertion(
                move || desktop::copy_for_the_user(&text.0),
                move |end| {
                    if let Ok(Err(error)) = &end {
                        log_file::log(&Line::TextNotCopied(error));
                    }
                    let is_copied = matches!(end, Ok(Ok(())));
                    advance(&app, |session| session.on_copied(id, is_copied));
                },
            );
        }
        Effect::WakeAt { id, at } => {
            let opened = dictation.opened;
            let time = at.saturating_sub(opened.elapsed());
            advance_later(app, time, move |session| {
                session.on_time(id, opened.elapsed())
            });
        }
        Effect::KeepDone(id) => {
            advance_later(app, DONE_TIME, move |session| session.on_done_seen(id));
        }
        Effect::KeepNotice(id) => {
            advance_later(app, NOTICE_TIME, move |session| session.on_notice_seen(id));
        }
        Effect::ReportNothingHeard {
            duration,
            loudness_db,
        } => log_file::log(&Line::NothingHeard {
            duration,
            loudness_db,
        }),
        Effect::PlaySound(sound) => sounds::play(sound),
        Effect::Warn(warning) => log_file::log(&Line::Warned(warning)),
        Effect::Report(failure) => log_file::log(&Line::DitadoFailed(failure)),
    }
}

fn recording_ref(audio: Id, duration: Duration) -> RecordingRef {
    RecordingRef {
        audio_ref: recorder::reference(audio),
        duration_ms: u64::try_from(duration.as_millis()).unwrap_or(u64::MAX),
    }
}

/// The settings window is the main webview, where the core runs.
pub fn tell_main_webview(app: &AppHandle, event: &str, payload: impl Serialize + Clone) {
    if let Err(error) = app.emit_to(SETTINGS, event, payload) {
        log_file::log(&Line::MainWebviewNotReached(error.into()));
    }
}

/// Rust prints the message of a panic, even of one that is caught. In the
/// insertion it may have the text, so only the place in the code is logged.
fn hide_panic_messages_of_insertion() {
    let print = panic::take_hook();
    panic::set_hook(Box::new(move |panic| {
        if thread::current().name() != Some(INSERTION_THREAD) {
            print(panic);
        } else if let Some(place) = panic.location() {
            log_file::log(&Line::InsertionPanicked(place));
        }
    }));
}

/// For each step of an insertion. It may take seconds, so it has a thread of its
/// own. `on_end` runs there too, even if `step` panics: without it, no other
/// Ditado would start.
fn spawn_insertion<T: 'static>(
    step: impl FnOnce() -> T + Send + 'static,
    on_end: impl FnOnce(Result<T, Failure>) + Send + 'static,
) {
    let run = move || {
        // What it was using goes with it. The message of the panic is not read,
        // because it may have the text.
        let end = panic::catch_unwind(AssertUnwindSafe(step));
        on_end(end.map_err(|_| Failure::InsertionDied));
    };
    thread::Builder::new()
        .name(INSERTION_THREAD.into())
        .spawn(run)
        .expect("Windows gave no thread for the insertion");
}

fn insert(
    app: &AppHandle,
    id: Id,
    window: Option<Window>,
    origin: &Origin,
    text: &DictatedText,
) -> Outcome {
    diagnostics::record_insertion_running(app);
    let may_paste = || change(&app.state::<Dictation>(), |session| session.on_pasting(id));
    let attempt = insertion::insert(
        &mut WindowsDesktop::new(),
        window,
        origin,
        &text.0,
        may_paste,
    );
    let outcome = attempt.outcome.clone();
    if !matches!(
        outcome,
        Outcome::Inserted | Outcome::Refused(Refusal::Cancelled)
    ) {
        log_file::log(&Line::MaybeNotInserted(&outcome));
    }
    diagnostics::record_insertion(app, attempt);
    outcome
}

#[cfg(test)]
mod tests {
    use std::{env, fs, process::Command, sync::mpsc::channel};

    use super::*;
    use crate::{
        gesture::{FinishedBy, Modifier},
        insertion::{CopyError, Desktop, Field, FieldError, Key, Stroke, Target},
        recorder,
        wire::assert_variants,
    };

    const TEXT: &str = "segredo";
    const LOG_FOLDER: &str = "OPENMIC_TEST_LOG_FOLDER";

    /// Panics with the text in the message, as an operation on a string may.
    struct DyingDesktop;

    impl Desktop for DyingDesktop {
        fn target(&mut self, _: Window) -> Option<Target> {
            panic!("not a char boundary in {TEXT:?}")
        }

        fn foreground(&mut self) -> Option<Window> {
            unreachable!()
        }

        fn focused_field(&mut self) -> Result<Field, FieldError> {
            unreachable!()
        }

        fn held_modifiers(&mut self) -> Vec<Key> {
            unreachable!()
        }

        fn copy(&mut self, _: &str) -> Result<(), CopyError> {
            unreachable!()
        }

        fn give_back(&mut self) {
            unreachable!()
        }

        fn send(&mut self, _: &[Stroke]) -> bool {
            unreachable!()
        }

        fn now(&mut self) -> Duration {
            unreachable!()
        }

        fn wait(&mut self, _: Duration) {
            unreachable!()
        }
    }

    #[test]
    fn a_panic_in_the_insertion_is_printed_without_the_text() {
        let test = "a_panic_in_the_insertion_ends_the_ditado_and_leaves_room_for_another";
        let run = Command::new(env::current_exe().unwrap())
            .args([&format!("dictation::tests::{test}"), "--exact"])
            .arg("--nocapture")
            .output()
            .unwrap();
        let printed = String::from_utf8_lossy(&run.stderr);
        assert!(run.status.success(), "{printed}");
        assert!(
            printed.contains("The insertion panicked at src\\dictation.rs:"),
            "{printed}"
        );
        assert!(!printed.contains(TEXT), "{printed}");
    }

    #[test]
    fn a_panic_in_the_insertion_goes_to_the_log_file_without_the_text() {
        let folder = env::temp_dir().join(format!("openmic-log-panic-{}", std::process::id()));
        let run = Command::new(env::current_exe().unwrap())
            .args(["dictation::tests::dies_with_a_log_file", "--exact"])
            .arg("--ignored")
            .env(LOG_FOLDER, &folder)
            .output()
            .unwrap();
        let written = fs::read_to_string(folder.join("openmic.log")).unwrap_or_default();
        let _ = fs::remove_dir_all(&folder);
        assert!(run.status.success());
        assert_eq!(written.lines().count(), 1, "{written}");
        assert!(
            written.contains("The insertion panicked at src\\dictation.rs:"),
            "{written}"
        );
        assert!(!written.contains(TEXT), "{written}");
    }

    /// In a process of its own, because the log file is of the whole process.
    #[test]
    #[ignore = "the test above runs it"]
    fn dies_with_a_log_file() {
        // Without it, who runs the ignored tests has no folder to write to.
        let Some(folder) = env::var_os(LOG_FOLDER) else {
            return;
        };
        log_file::start(folder.into());
        hide_panic_messages_of_insertion();
        let (sender, ends) = channel();
        spawn_insertion(
            || {
                let origin = Ok(vec![1]);
                insertion::insert(&mut DyingDesktop, Some(Window(7)), &origin, TEXT, || true)
                    .outcome
            },
            move |end| sender.send(end).unwrap(),
        );
        let end = ends.recv_timeout(Duration::from_secs(5));
        assert_eq!(end, Ok(Err(Failure::InsertionDied)));
    }

    #[test]
    fn a_panic_in_the_insertion_ends_the_ditado_and_leaves_room_for_another() {
        const STARTED: Gesture = Gesture::Started {
            pressed_last: Modifier::Win,
        };
        const FINISHED: Gesture = Gesture::Finished {
            by: FinishedBy::Hold,
            held_ms: 850,
            released_first: Modifier::Win,
        };
        hide_panic_messages_of_insertion();
        let window = Some(Window(7));
        let audios = Audios::default();
        let audio = recorder::tests::recorded(1);
        let (duration, loudness_db) = (audio.duration, audio.loudness_db);
        audios.keep(1, audio);
        let mut session = Session::default();
        session.on_gesture(STARTED, window, || true);
        session.on_origin(1, Ok(vec![1]));
        session.on_gesture(FINISHED, window, || true);
        session.on_recorded(1, duration, loudness_db);
        let answer = Answer::Text {
            text: DictatedText(TEXT.into()),
            warnings: vec![],
        };

        let (sender, ends) = channel();
        for effect in session.on_answer(1, Duration::ZERO, answer) {
            match effect {
                Effect::Insert {
                    window,
                    origin,
                    text,
                    ..
                } => {
                    let sender = sender.clone();
                    spawn_insertion(
                        move || {
                            insertion::insert(&mut DyingDesktop, window, &origin, &text.0, || true)
                                .outcome
                        },
                        move |end| sender.send(end).unwrap(),
                    );
                }
                other => panic!("unexpected: {other:?}"),
            }
        }
        let end = ends.recv_timeout(Duration::from_secs(5));

        assert_eq!(end, Ok(Err(Failure::InsertionDied)));
        assert_eq!(
            session.on_inserted(1, end.unwrap()),
            [
                Effect::Report(Failure::InsertionDied),
                Effect::Copy {
                    id: 1,
                    text: DictatedText(TEXT.into())
                }
            ]
        );
        for effect in session.on_copied(1, true) {
            if let Effect::DeleteAudio(id) = effect {
                audios.delete(id);
            }
        }
        assert!(audios.read(&recorder::reference(1)).is_none());
        assert_eq!(
            session.on_gesture(STARTED, window, || true),
            [
                Effect::StartRecording {
                    id: 2,
                    has_sound: true
                },
                Effect::FindOrigin { id: 2, window }
            ]
        );
    }

    #[test]
    fn the_core_is_told_in_the_shape_that_the_webview_reads() {
        assert_variants!(include_str!("../../wire/dictation-event.json"), ToCore, {
            ToCore::Started { .. } => "started": ToCore::Started { id: 7 },
            ToCore::Stopped { .. } => "stopped": ToCore::Stopped {
                id: 7,
                recording: recording_ref(7, Duration::from_millis(4200)),
            },
            ToCore::Cancelled { .. } => "cancelled": ToCore::Cancelled { id: 7 },
        });
    }
}
