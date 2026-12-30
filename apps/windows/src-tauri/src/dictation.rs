//! The Ditado in the real app: ties the gestures, the microphone, the core in the
//! main webview and Windows to `effects.rs`, which carries out what `session.rs`
//! decides.
//!
//! No message here may have what the user said.

use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{
    cause::Cause,
    desktop::{self, WindowsDesktop},
    diagnostics,
    effects::{self, Platform},
    gesture::Gesture,
    groq_key::Vault,
    insertion::{Attempt, CopyError},
    keyboard_hook,
    log_file::{self, Line},
    microphone::DefaultMicrophone,
    observation::Corrected,
    recorder::{self, Audios, Recorder},
    screens::{self, SETTINGS},
    session::{Answer, DictatedText, Id, Session, Sound, WidgetState},
    settings::Settings,
    sounds::Sounds,
    tray,
    widget::{Place, Widget},
};

/// Carries a `ToCore`. `onDictation` in `src/native.ts` listens to it.
const TO_CORE: &str = "dictation";
/// Has nothing in it. `onGroqKeyNeeded` in `src/native.ts` listens to it.
const KEY_NEEDED: &str = "groq-key-needed";

/// The page of the Windows settings that says which apps can use the microphone.
const MICROPHONE_SETTINGS: &str = "ms-settings:privacy-microphone";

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
    /// The user changed the field where a Ditado put its text, and is done with it.
    Corrected {
        correction: Correction,
    },
}

/// `Correction` in `packages/core/src/correction.ts`.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Correction {
    inserted_text: String,
    field_text_before: String,
    field_text: String,
}

/// `Recording` in `packages/core/src/dictation.ts`.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RecordingRef {
    audio_ref: String,
    duration_ms: u64,
}

type Dictation = Arc<effects::Dictation<Windows>>;

/// The real app, as `effects.rs` sees it.
pub struct Windows {
    app: AppHandle,
    recorder: Recorder,
    widget: Widget,
    sounds: Sounds,
    /// The clock of the session starts here.
    opened: Instant,
}

/// Gives the Widget, which still has to `take_mouse` once its window exists.
pub fn set_up(app: &AppHandle) -> Result<Widget, Cause> {
    let widget = Widget::new(app)?;
    let on_event = {
        let app = app.clone();
        move |event| app.state::<Dictation>().on_recorder(event)
    };
    let on_level = {
        let widget = widget.clone();
        move |level| widget.show_level(level)
    };
    let recorder = Recorder::spawn(DefaultMicrophone, on_event, on_level)?;
    let windows = Windows {
        app: app.clone(),
        recorder,
        widget: widget.clone(),
        sounds: Sounds::new(),
        opened: Instant::now(),
    };
    let audios = app.state::<Arc<Audios>>().inner().clone();
    app.manage(effects::Dictation::start(windows, audios)?);
    Ok(widget)
}

pub fn is_recording(app: &AppHandle) -> bool {
    app.state::<Dictation>().is_recording()
}

/// It does not take long: the next gesture waits for it.
pub fn on_gesture(app: &AppHandle, gesture: Gesture) {
    let window = desktop::foreground();
    app.state::<Dictation>().on_gesture(gesture, window);
}

/// The FAB was clicked, and not dragged.
pub fn on_fab_click(app: &AppHandle) {
    let window = desktop::foreground();
    app.state::<Dictation>().on_fab_click(window);
}

pub fn on_settings(app: &AppHandle, Settings { sounds, windows }: Settings) {
    let has_fab = windows.show_fab;
    let dictation = app.state::<Dictation>();
    dictation.advance(|session| session.on_settings(has_fab, sounds));
    // After the state, so that a FAB that is no longer wanted does not move.
    dictation.platform().widget.place(if has_fab {
        Place::Fab(windows.fab_position)
    } else {
        Place::AboveTaskbar
    });
}

/// The answer of the core about a Ditado. Not on the main thread, which some
/// effects wait for.
#[tauri::command(async)]
pub fn finish_dictation(dictation: State<'_, Dictation>, id: Id, answer: Answer) {
    let now = dictation.platform().now();
    dictation.advance(|session| session.on_answer(id, now, answer));
}

/// What the Widget shows now. From here on, `widget.rs` tells its window.
#[tauri::command]
pub fn widget_state(dictation: State<'_, Dictation>) -> WidgetState {
    dictation.widget()
}

/// The ✓ of the Widget.
#[tauri::command(async)]
pub fn finish_recording(dictation: State<'_, Dictation>) {
    dictation.advance(Session::on_finish);
}

/// The ✕ of the Widget.
#[tauri::command(async)]
pub fn cancel_dictation(dictation: State<'_, Dictation>) {
    dictation.advance(Session::on_cancel);
}

/// The main button of an error in the Widget.
#[tauri::command(async)]
pub fn act_on_error(dictation: State<'_, Dictation>) {
    dictation.advance(Session::on_error_action);
}

/// "Descartar", in an error in the Widget.
#[tauri::command(async)]
pub fn discard_error(dictation: State<'_, Dictation>) {
    dictation.advance(Session::on_discard);
}

/// "Tentar de novo o último Ditado", in the tray.
pub fn on_retry(app: &AppHandle) {
    app.state::<Dictation>().advance(Session::on_retry);
}

/// Whether the audio of a Ditado that failed is there to try again.
pub fn has_kept_audio(app: &AppHandle) -> bool {
    app.state::<Dictation>().has_kept_audio()
}

impl Platform for Windows {
    type Desktop = WindowsDesktop;

    fn now(&self) -> Duration {
        self.opened.elapsed()
    }

    fn take_esc(&self, takes: bool) {
        keyboard_hook::take_esc(takes);
    }

    fn show(&self, state: WidgetState) {
        self.widget.show(state);
    }

    fn follow_kept_audio(&self) {
        tray::follow_kept_audio(&self.app);
    }

    fn has_key(&self) -> bool {
        self.app.state::<Arc<Vault>>().has_key().unwrap_or(false)
    }

    fn open_key_settings(&self) {
        screens::show(&self.app, SETTINGS);
        tell_main_webview(&self.app, KEY_NEEDED, ());
    }

    fn open_microphone_settings(&self) {
        if let Err(error) = tauri_plugin_opener::open_url(MICROPHONE_SETTINGS, None::<&str>) {
            log_file::log(&Line::WindowsSettingsNotOpened(error.into()));
        }
    }

    fn start_recording(&self, id: Id, has_sound: bool) {
        self.recorder.start(id, has_sound);
    }

    fn stop_recording(&self, id: Id) {
        self.recorder.stop(id);
    }

    fn discard_recording(&self, id: Id) {
        self.recorder.discard(id);
    }

    fn play(&self, sound: Sound) {
        self.sounds.play(sound);
    }

    fn tell_core_started(&self, id: Id) {
        tell_main_webview(&self.app, TO_CORE, ToCore::Started { id });
    }

    fn tell_core_cancelled(&self, id: Id) {
        tell_main_webview(&self.app, TO_CORE, ToCore::Cancelled { id });
    }

    /// The answer comes in `finish_dictation`.
    fn ask_core(&self, id: Id, audio: Id, duration: Duration) {
        let recording = recording_ref(audio, duration);
        tell_main_webview(&self.app, TO_CORE, ToCore::Stopped { id, recording });
    }

    fn tell_core_corrected(&self, inserted: DictatedText, field: Corrected) {
        let correction = correction(inserted, field);
        tell_main_webview(&self.app, TO_CORE, ToCore::Corrected { correction });
    }

    fn desktop(&self) -> WindowsDesktop {
        WindowsDesktop::new()
    }

    fn on_insertion_started(&self, id: Id) {
        diagnostics::record_insertion_running(&self.app, id);
    }

    fn on_insertion_ended(&self, id: Id, attempt: Attempt) {
        diagnostics::record_insertion(&self.app, id, attempt);
    }

    fn on_insertion_given_up(&self, id: Id) {
        diagnostics::record_insertion_given_up(&self.app, id);
    }

    fn copy_for_the_user(&self, text: &str) -> Result<(), CopyError> {
        desktop::copy_for_the_user(text)
    }
}

fn recording_ref(audio: Id, duration: Duration) -> RecordingRef {
    RecordingRef {
        audio_ref: recorder::reference(audio),
        duration_ms: u64::try_from(duration.as_millis()).unwrap_or(u64::MAX),
    }
}

fn correction(inserted: DictatedText, field: Corrected) -> Correction {
    Correction {
        inserted_text: inserted.0,
        field_text_before: field.before,
        field_text: field.now,
    }
}

/// The settings window is the main webview, where the core runs.
pub fn tell_main_webview(app: &AppHandle, event: &str, payload: impl Serialize + Clone) {
    if let Err(error) = app.emit_to(SETTINGS, event, payload) {
        log_file::log(&Line::MainWebviewNotReached(error.into()));
    }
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
            ToCore::Cancelled { .. } => "cancelled": ToCore::Cancelled { id: 7 },
            ToCore::Corrected { .. } => "corrected": ToCore::Corrected {
                correction: correction(
                    DictatedText("Fala com a Caelite.".into()),
                    Corrected {
                        before: "Oi! Fala com a Caelite.".into(),
                        now: "Oi! Fala com a Kaelith.".into(),
                    },
                ),
            },
        });
    }
}
