//! Carries out what `session.rs` decides: ties the gestures, the microphone,
//! the core in the main webview and the insertion together.
//!
//! No message here may have what the user said.

use std::{
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{
    desktop::{self, WindowsDesktop},
    diagnostics,
    gesture::Gesture,
    groq_key::Vault,
    insertion::{self, Outcome, Window},
    microphone::DefaultMicrophone,
    recorder::{self, Audios, Recorder},
    screens::{self, SETTINGS},
    session::{Answer, DictatedText, Effect, Failure, Id, Session},
};

/// Carries a `ToCore`. `onDictation` in `src/native.ts` listens to it.
const TO_CORE: &str = "dictation";
/// Has nothing in it. `onGroqKeyNeeded` in `src/native.ts` listens to it.
const KEY_NEEDED: &str = "groq-key-needed";

/// How long to wait for the core, which has its own time limits. This is only
/// for a webview that does not work: without it, Ctrl+Win would stop working.
const ANSWER_LIMIT: Duration = Duration::from_secs(60);

#[derive(Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum ToCore {
    Started { id: Id },
    Stopped { id: Id, recording: RecordingRef },
}

/// `Recording` in `packages/core/src/dictation.ts`.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RecordingRef {
    audio_ref: String,
    duration_ms: u64,
}

struct Dictation {
    session: Mutex<Session>,
    recorder: Recorder,
}

pub fn set_up(app: &AppHandle) {
    let recorder = Recorder::spawn(DefaultMicrophone, {
        let app = app.clone();
        move |event| on_recorder(&app, event)
    });
    app.manage(Dictation {
        session: Mutex::default(),
        recorder,
    });
}

pub fn is_recording(app: &AppHandle) -> bool {
    let dictation = app.state::<Dictation>();
    dictation.session.lock().unwrap().is_recording()
}

/// It does not take long: the next gesture waits for it.
pub fn on_gesture(app: &AppHandle, gesture: Gesture) {
    let window = desktop::foreground();
    let has_key = || app.state::<Arc<Vault>>().has_key().unwrap_or(false);
    advance(app, |session| session.on_gesture(gesture, window, has_key));
}

fn on_recorder(app: &AppHandle, event: recorder::Event) {
    match event {
        recorder::Event::Started(id) => advance(app, |session| session.on_recording_started(id)),
        recorder::Event::Recorded(id, audio) => {
            let duration = audio.duration;
            app.state::<Arc<Audios>>().keep(id, audio);
            advance(app, |session| session.on_recorded(id, duration));
        }
        recorder::Event::Failed(id, error) => {
            eprintln!("Could not record: {error}");
            advance(app, |session| {
                session.on_recording_failed(id);
                vec![]
            });
        }
    }
}

/// The answer of the core about a Ditado. Not on the main thread, which some
/// effects wait for.
#[tauri::command(async)]
pub fn finish_dictation(app: AppHandle, id: Id, answer: Answer) {
    advance(&app, |session| session.on_answer(id, answer));
}

/// The effects run after the session is free, because some of them wait for
/// threads that may need it.
fn advance(app: &AppHandle, event: impl FnOnce(&mut Session) -> Vec<Effect>) {
    let dictation = app.state::<Dictation>();
    let effects = event(&mut dictation.session.lock().unwrap());
    for effect in effects {
        carry_out(app, &dictation, effect);
    }
}

fn carry_out(app: &AppHandle, dictation: &State<'_, Dictation>, effect: Effect) {
    match effect {
        Effect::OpenKeySettings => {
            screens::show(app, SETTINGS);
            tell_main_webview(app, KEY_NEEDED, ());
        }
        Effect::StartRecording(id) => dictation.recorder.start(id),
        Effect::StopRecording(id) => dictation.recorder.stop(id),
        Effect::DiscardRecording(id) => dictation.recorder.discard(id),
        Effect::TellCoreStarted(id) => tell_main_webview(app, TO_CORE, ToCore::Started { id }),
        Effect::AskCore { id, duration } => {
            let recording = recording_ref(id, duration);
            tell_main_webview(app, TO_CORE, ToCore::Stopped { id, recording });
            let app = app.clone();
            thread::spawn(move || {
                thread::sleep(ANSWER_LIMIT);
                advance(&app, |session| {
                    session.on_answer(id, Failure::Silence.into())
                });
            });
        }
        Effect::DeleteAudio(id) => app.state::<Arc<Audios>>().delete(id),
        Effect::Insert { id, window, text } => {
            let app = app.clone();
            // It may take seconds.
            thread::spawn(move || {
                insert(&app, window, &text);
                advance(&app, |session| {
                    session.on_inserted(id);
                    vec![]
                });
            });
        }
        Effect::Warn(warning) => eprintln!("About the text of the Ditado: {warning:?}"),
        Effect::Report(failure) => eprintln!("The Ditado gave no text: {failure:?}"),
    }
}

fn recording_ref(id: Id, duration: Duration) -> RecordingRef {
    RecordingRef {
        audio_ref: recorder::reference(id),
        duration_ms: u64::try_from(duration.as_millis()).unwrap_or(u64::MAX),
    }
}

/// The settings window is the main webview, where the core runs.
fn tell_main_webview(app: &AppHandle, event: &str, payload: impl Serialize + Clone) {
    if let Err(error) = app.emit_to(SETTINGS, event, payload) {
        eprintln!("Could not reach the main webview: {error}");
    }
}

fn insert(app: &AppHandle, window: Option<Window>, text: &DictatedText) {
    diagnostics::record_insertion_running(app);
    let attempt = insertion::insert(&mut WindowsDesktop::new(), window, &text.0);
    if attempt.outcome != Outcome::Inserted {
        eprintln!("The text may not be in the field: {:?}", attempt.outcome);
    }
    diagnostics::record_insertion(app, attempt);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::assert_variants;

    #[test]
    fn the_core_is_told_in_the_shape_that_the_webview_reads() {
        assert_variants!(include_str!("../../wire/dictation-event.json"), ToCore, {
            ToCore::Started { .. } => "started": ToCore::Started { id: 7 },
            ToCore::Stopped { .. } => "stopped": ToCore::Stopped {
                id: 7,
                recording: recording_ref(7, Duration::from_millis(4200)),
            },
        });
    }
}
