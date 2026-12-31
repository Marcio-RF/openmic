//! What a Ditado does, from the gesture that starts it to the text in the field.
//!
//! This is pure logic: each event gives the effects that `effects.rs` carries
//! out. An effect that takes long comes back later as another event, and the
//! Ditado goes on without the one that does not come within its `Step`. What the
//! Widget shows is no effect: it follows from where the Ditado is, in `widget`.

use std::{collections::VecDeque, fmt, time::Duration};

use serde::{Deserialize, Serialize};

use crate::{
    gesture::{CancelledBy, Gesture},
    insertion::{Origin, Outcome, Refusal, Window},
};

// This limit and the next three are the same on Android. They are also in
// `packages/core/wire/dictation-limits.json`, with which a test of each app
// compares its own: change the file and both apps. If a phone and a PC ever need
// different values, the limit leaves the file, and the reason goes here.

/// The longest recording. The Ditado goes on with what was said until then. See
/// `dictation-limits.json`.
const LONGEST_RECORDING: Duration = Duration::from_secs(5 * 60);
/// How long before that the Widget begins to count down. See
/// `dictation-limits.json`.
const COUNTDOWN: Duration = Duration::from_secs(30);

const MINUTE: Duration = Duration::from_secs(60);

/// A shorter recording has no word in it. See `dictation-limits.json`.
const SHORTEST_RECORDING: Duration = Duration::from_millis(500);
/// A recording that is not even this loud, in dBFS, is taken as silence. The
/// noise of a quiet room is at about -60, and someone who speaks low at -45, or
/// at -51 if only one of the two channels of the microphone works.
///
/// Lower it if a Ditado of someone who speaks low ends in "nothing heard": the
/// log has how loud each finished recording was, and which ones were discarded.
/// Raise it only if silence gets to Groq, and never up to the low voices: a lost
/// Ditado is worse than a request in vain. Android has the same value: see
/// `dictation-limits.json`.
const SILENCE_THRESHOLD_DB: i16 = -55;

/// How long each `Step` may take. Each one is longer than the sum of the limits
/// of what the step waits for, so that nothing that keeps to them is cut off. A
/// test has the same accounts. The log waits up to 0.5 s for each line. What has
/// no limit of its own only gets the time that is left over, and may be cut off:
/// the microphone, the disk, and the app that has the clipboard.
///
/// 10 s was chosen and not measured: nobody knows how long Windows may take to
/// open a microphone.
const MICROPHONE_LIMIT: Duration = Duration::from_secs(10);
/// The microphone may still be opening (10 s), and up to 4 lines go to the log
/// (2 s). The other 8 s are for closing it and for the disk, which have no limit
/// of their own.
const RECORDING_LIMIT: Duration = Duration::from_secs(20);
/// The search for a field (1.5 s), a pause (0.05 s) and a last read of it
/// (1.5 s) are 3.05 s, so 1.95 s are left over.
const ORIGIN_LIMIT: Duration = Duration::from_secs(5);
/// One read of the field (1.5 s), so 1.5 s are left over.
const PASSWORD_CHECK_LIMIT: Duration = Duration::from_secs(3);
/// The core has its own time limits. Two transcriptions, each with two models of
/// 15 s, and the Limpeza of 5 minutes of speech (12 s) are 72 s, so 8 s are left
/// over for what it reads and writes. It only runs out for a webview that does not
/// work.
const ANSWER_LIMIT: Duration = Duration::from_secs(80);
/// The release of the keys (1.05 s), the search for the field (3.05 s), the
/// clipboard (0.52 s), another read of the field (1.5 s), the confirmation
/// (3.55 s), the clipboard again (0.52 s) and up to 5 lines in the log (2.5 s)
/// are 12.69 s. The other 7.31 s are for an app that takes long to give what it
/// has in the clipboard, which has no limit of its own. One that takes longer
/// also keeps the clipboard open, so the copy that comes next fails too: the
/// Ditado ends in `TextLost`, with the audio kept. If the paste then goes in after
/// all, a retry puts the text in the field a second time.
const INSERTION_LIMIT: Duration = Duration::from_secs(20);
/// The clipboard (3.02 s) and up to 3 lines in the log (1.5 s) are 4.52 s, so
/// 3.48 s are left over.
const COPY_LIMIT: Duration = Duration::from_secs(8);

/// How long the Widget says that the text went in. The spec has it under 1 s.
pub const DONE_TIME: Duration = Duration::from_millis(800);
/// How long the Widget shows a notice: enough to read one line without hurry.
pub const NOTICE_TIME: Duration = Duration::from_secs(4);

/// Tells one Ditado from another, so that nothing late reaches the next one.
pub type Id = u64;

/// Something out of the session that a Ditado cannot go on without.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    /// To be open.
    Microphone,
    /// The end of the recording.
    Recording,
    Origin,
    PasswordCheck,
    /// Of the core.
    Answer,
    Insertion,
    Copy,
}

impl Step {
    pub fn limit(self) -> Duration {
        match self {
            Self::Microphone => MICROPHONE_LIMIT,
            Self::Recording => RECORDING_LIMIT,
            Self::Origin => ORIGIN_LIMIT,
            Self::PasswordCheck => PASSWORD_CHECK_LIMIT,
            Self::Answer => ANSWER_LIMIT,
            Self::Insertion => INSERTION_LIMIT,
            Self::Copy => COPY_LIMIT,
        }
    }
}

/// A `Step` of one Ditado, which has each of them at most once.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Wait {
    pub id: Id,
    pub step: Step,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Effect {
    /// There is no key that works: the user has to give one.
    OpenKeySettings,
    /// Where Windows lets the user allow the microphone.
    OpenMicrophoneSettings,
    /// Comes back as `on_recording_started` or `on_recording_failed`.
    StartRecording {
        id: Id,
        /// The microphone may hear the sound of the start.
        has_sound: bool,
    },
    /// Looks for the field where the user is. Comes back as `on_origin`.
    FindOrigin {
        id: Id,
        window: Option<Window>,
    },
    /// Comes back as `on_recorded` or `on_recording_lost`.
    StopRecording(Id),
    /// Nothing of it is kept.
    DiscardRecording(Id),
    TellCoreStarted(Id),
    /// Its text is no longer wanted.
    TellCoreCancelled(Id),
    /// Looks once at the field in focus now, because nobody knows the one where
    /// the Ditado started. Comes back as `on_password_check`.
    CheckForPassword(Id),
    /// Comes back as `on_answer`.
    AskCore {
        id: Id,
        /// The Ditado that recorded it. A retry uses the audio of another.
        audio: Id,
        duration: Duration,
    },
    DeleteAudio(Id),
    /// The recording was not worth asking the core. It goes to the log.
    ReportNothingHeard,
    /// Asks `on_pasting` before it changes anything, and comes back as
    /// `on_inserted`.
    Insert {
        id: Id,
        /// The one in front when the Ditado started.
        window: Option<Window>,
        /// The field in it.
        origin: Origin,
        text: DictatedText,
    },
    /// Leaves the text in the clipboard for the user, because it did not go in.
    /// Comes back as `on_copied`.
    Copy {
        id: Id,
        text: DictatedText,
    },
    /// Comes back as `on_time` when the clock of the app is at `at`.
    WakeAt {
        id: Id,
        at: Duration,
    },
    /// Comes back as `on_done_seen`, when the user had the time to see it.
    KeepDone(Id),
    /// Comes back as `on_notice_seen`, when the user had the time to read it.
    KeepNotice(Id),
    /// Follows the field where the text went in, to learn from what the user
    /// corrects there. Nothing waits for it, and it ends once the Ditado is no
    /// longer the last one.
    ObserveField {
        id: Id,
        window: Window,
        field: Vec<i32>,
        text: DictatedText,
    },
    PlaySound(Sound),
    /// The text goes in, but the user has to know this about it.
    Warn(Warning),
    /// The Ditado ended badly, for this reason. It goes to the log.
    Report(Failure),
    /// The Ditado goes on, or ends, without this. It goes to the log.
    ReportNoAnswer(Step),
}

impl Effect {
    /// What the Ditado waits for after this effect, if it promises to come back.
    /// Those of the clock always do.
    pub fn awaited(&self) -> Option<Wait> {
        let (id, step) = match self {
            Self::StartRecording { id, .. } => (id, Step::Microphone),
            Self::StopRecording(id) => (id, Step::Recording),
            Self::FindOrigin { id, .. } => (id, Step::Origin),
            Self::CheckForPassword(id) => (id, Step::PasswordCheck),
            Self::AskCore { id, .. } => (id, Step::Answer),
            Self::Insert { id, .. } => (id, Step::Insertion),
            Self::Copy { id, .. } => (id, Step::Copy),
            Self::OpenKeySettings
            | Self::OpenMicrophoneSettings
            | Self::DiscardRecording(_)
            | Self::TellCoreStarted(_)
            | Self::TellCoreCancelled(_)
            | Self::DeleteAudio(_)
            | Self::ReportNothingHeard
            | Self::WakeAt { .. }
            | Self::KeepDone(_)
            | Self::KeepNotice(_)
            | Self::ObserveField { .. }
            | Self::PlaySound(_)
            | Self::Warn(_)
            | Self::Report(_)
            | Self::ReportNoAnswer(_) => return None,
        };
        Some(Wait { id: *id, step })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sound {
    RecordingStarted,
    RecordingFinished,
}

/// What the Widget shows: `WidgetState` in `src/native.ts`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum WidgetState {
    /// Nothing is on the screen, because the user has no FAB.
    #[default]
    Idle,
    /// At rest, for the user to click.
    Fab,
    Recording,
    /// The last seconds of the longest recording.
    Ending {
        seconds_left: u64,
    },
    Processing {
        /// Whether the ✕ would do something. Too late, it is not there.
        can_cancel: bool,
    },
    /// The text is in the field.
    Done,
    Notice {
        notice: Notice,
    },
    /// It stays until the user does something about it.
    Error {
        problem: Problem,
    },
}

/// Something that the user has to know, but not to act on. The Widget shows it
/// for a while: `Notice` in `src/native.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Notice {
    /// The text is in the clipboard, and not in a field.
    Copied,
    /// The same, and the Limpeza failed.
    CopiedWithoutCleanup,
    /// The recording broke before the end, so the text is only of a part.
    EndMissing,
    /// There is no Ditado in a password field.
    PasswordField,
    /// The recording was too short, or had no voice.
    NothingHeard,
    /// The Limpeza failed, and the text went in as it was heard.
    InsertedWithoutCleanup,
    /// The same, because Groq has no model of the Limpeza any more.
    CleanupUnavailable,
}

/// Something that went wrong, for the user to act on: `Problem` in
/// `src/native.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Problem {
    NoConnection,
    RateLimited {
        /// Until Groq takes requests again. `None` if it did not say, or if it
        /// already does.
        minutes: Option<u64>,
    },
    /// There is no key, or Groq does not take it.
    KeyRefused,
    /// There is no text, for any other reason.
    Unavailable,
    /// There was a text, but it is not in the field nor in the clipboard.
    TextLost,
    /// It did not open, so there is no audio to try again.
    Microphone,
    /// The microphone was fine, but the audio was not kept: the disk may be full.
    /// There is nothing to try again.
    RecordingFailed,
}

/// What the user said. Not even `Debug` shows it, so that no log has it.
#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(transparent)]
pub struct DictatedText(pub String);

impl fmt::Debug for DictatedText {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "DictatedText({} bytes)", self.0.len())
    }
}

/// `DictationWarning` in `packages/core/src/dictation.ts`.
/// In order of how much each one says.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Warning {
    InsertedWithoutCleanup,
    CleanupUnavailable,
}

impl Notice {
    /// Only one of them, because the second warning also says the first.
    fn about(warnings: &[Warning]) -> Option<Self> {
        warnings.iter().max().map(|warning| match warning {
            Warning::InsertedWithoutCleanup => Self::InsertedWithoutCleanup,
            Warning::CleanupUnavailable => Self::CleanupUnavailable,
        })
    }
}

/// `DictationAnswer` in `src/native.ts`.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum Answer {
    Text {
        text: DictatedText,
        warnings: Vec<Warning>,
    },
    #[serde(untagged)]
    Failure(Failure),
}

/// Why a Ditado ended badly: `DictationError` in `packages/core/src/dictation.ts`,
/// and what happens outside of the core. It never has what was said.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum Failure {
    NoConnection,
    RateLimited {
        retry_after_seconds: Option<u64>,
    },
    KeyRefused,
    KeyMissing,
    Unavailable {
        status: u16,
    },
    /// The core could not work, as the webview tells.
    Failed,
    /// The webview did not answer. It never says so itself.
    #[serde(skip)]
    Silence,
    /// The insertion panicked, never began or never ended. The text may be in the
    /// field or not. The webview never says so.
    #[serde(skip)]
    InsertionDied,
}

impl Problem {
    /// Whether the audio of the Ditado is kept while this is on the screen.
    fn has_audio(self) -> bool {
        !matches!(self, Self::Microphone | Self::RecordingFailed)
    }
}

impl Failure {
    /// `limit_left` is the time until Groq takes requests again.
    fn problem(self, limit_left: Option<Duration>) -> Problem {
        match self {
            Self::NoConnection => Problem::NoConnection,
            Self::RateLimited { .. } => Problem::RateLimited {
                minutes: limit_left.and_then(minutes),
            },
            Self::KeyRefused | Self::KeyMissing => Problem::KeyRefused,
            Self::Unavailable { .. } | Self::Failed | Self::Silence | Self::InsertionDied => {
                Problem::Unavailable
            }
        }
    }
}

/// Rounded up, so that nobody tries again too early. `None` if there are none.
fn minutes(left: Duration) -> Option<u64> {
    let minutes = left.as_nanos().div_ceil(MINUTE.as_nanos()) as u64;
    (minutes > 0).then_some(minutes)
}

impl From<Failure> for Answer {
    fn from(failure: Failure) -> Self {
        Self::Failure(failure)
    }
}

#[derive(Default)]
pub struct Session {
    /// Of the current Ditado, or of the last one.
    id: Id,
    phase: Phase,
    /// Whether the microphone of the current Ditado opened.
    is_open: bool,
    /// Whether the Widget is on the screen even at rest.
    has_fab: bool,
    is_silent: bool,
    /// When the recording gets to `LONGEST_RECORDING`, in the clock of the app.
    limit: Duration,
    /// Of the current Ditado, or of the last one.
    speech: Speech,
    /// Kept from the answer of the core until it is in the field.
    text: Option<DictatedText>,
    /// What the user still has to know about that text.
    warning: Option<Notice>,
    /// The notices that come after the one on the screen.
    next_notices: VecDeque<Notice>,
    /// The error that was on the screen when the current Ditado started.
    over: Option<Problem>,
    /// The last speech that did not become a text, for the user to try again. It
    /// only goes away when a Ditado is concluded, or the user discards it.
    kept: Option<Kept>,
}

/// What was recorded, and where its text goes.
#[derive(Clone, Default)]
struct Speech {
    /// The Ditado that recorded it, which `Audios` knows it by.
    audio: Id,
    /// The one in front when the Ditado started.
    window: Option<Window>,
    /// `None` while it is still being looked for.
    origin: Option<Origin>,
    /// `None` until the end of the recording. It waits for `origin`, because the
    /// audio of a password field must not leave this PC.
    duration: Option<Duration>,
    /// Whether the end is missing, because the recording broke.
    is_cut: bool,
    /// Without an origin, whether the field was looked at again before the audio
    /// left this PC.
    is_checked: bool,
}

struct Kept {
    speech: Speech,
    problem: Problem,
    /// When Groq takes requests again, in the clock of the app.
    limit_ends: Option<Duration>,
}

impl Kept {
    fn delete(self) -> Effect {
        Effect::DeleteAudio(self.speech.audio)
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum Phase {
    #[default]
    Idle,
    Recording {
        /// Only during the `COUNTDOWN`.
        seconds_left: Option<u64>,
    },
    /// From the end of the recording to the answer of the core.
    Processing,
    /// The text is ready, and nothing was done with it yet.
    Inserting,
    /// Too late to cancel: the text is on its way to the field.
    Pasting,
    /// The text did not go in, and is on its way to the clipboard.
    Copying,
    /// For the user to see that it went well.
    Done,
    Notice(Notice),
    Failed(Problem),
}

impl Session {
    pub fn is_recording(&self) -> bool {
        matches!(self.phase, Phase::Recording { .. })
    }

    /// Whether Esc is only for the Ditado, and not for the app in focus. It is so
    /// for as long as the Widget shows a Ditado that is not over, even when it is
    /// too late to cancel it.
    pub fn takes_esc(&self) -> bool {
        self.can_cancel() || matches!(self.phase, Phase::Pasting | Phase::Copying)
    }

    /// Whether Esc and the ✕ would do something.
    pub fn can_cancel(&self) -> bool {
        matches!(
            self.phase,
            Phase::Recording { .. } | Phase::Processing | Phase::Inserting
        )
    }

    /// Whether no other Ditado started after this one.
    pub fn is_last(&self, id: Id) -> bool {
        self.id == id
    }

    /// Whether there is something for `on_retry` to try again.
    pub fn has_kept_audio(&self) -> bool {
        self.kept.is_some()
    }

    /// Whether the current Ditado is a retry of the kept speech.
    fn is_retry(&self) -> bool {
        matches!(&self.kept, Some(kept) if kept.speech.audio == self.speech.audio)
    }

    pub fn widget(&self) -> WidgetState {
        match self.phase {
            Phase::Idle if self.has_fab => WidgetState::Fab,
            Phase::Idle => WidgetState::Idle,
            Phase::Recording {
                seconds_left: Some(seconds_left),
                ..
            } => WidgetState::Ending { seconds_left },
            Phase::Recording { .. } => WidgetState::Recording,
            Phase::Processing | Phase::Inserting | Phase::Pasting | Phase::Copying => {
                WidgetState::Processing {
                    can_cancel: self.can_cancel(),
                }
            }
            Phase::Done => WidgetState::Done,
            Phase::Notice(notice) => WidgetState::Notice { notice },
            Phase::Failed(problem) => WidgetState::Error { problem },
        }
    }

    /// What the user chose in the settings, from now on.
    pub fn on_settings(&mut self, has_fab: bool, has_sounds: bool) -> Vec<Effect> {
        self.has_fab = has_fab;
        self.is_silent = !has_sounds;
        vec![]
    }

    /// `window` and `has_key` are as in `on_gesture`. Another click falls on the
    /// Widget, which then calls `on_finish`.
    pub fn on_fab_click(&mut self, window: Option<Window>, has_key: Option<bool>) -> Vec<Effect> {
        if self.click_could_start() {
            self.start(window, has_key)
        } else {
            vec![]
        }
    }

    /// Whether a click on the FAB would start a Ditado now, with a key.
    pub fn click_could_start(&self) -> bool {
        self.phase == Phase::Idle
    }

    fn start(&mut self, window: Option<Window>, has_key: Option<bool>) -> Vec<Effect> {
        match has_key {
            Some(true) => {}
            Some(false) => return vec![Effect::OpenKeySettings],
            // The user did it while the last Ditado was not over.
            None => return vec![],
        }
        self.id += 1;
        let id = self.id;
        self.over = match self.phase {
            Phase::Failed(problem) => Some(problem),
            _ => None,
        };
        self.phase = Phase::Recording { seconds_left: None };
        self.is_open = false;
        self.speech = Speech {
            audio: id,
            window,
            ..Speech::default()
        };
        self.warning = None;
        self.next_notices.clear();
        // The recording does not wait, or the first word could be lost.
        vec![
            Effect::StartRecording {
                id,
                has_sound: !self.is_silent,
            },
            Effect::FindOrigin { id, window },
        ]
    }

    /// Asks the core again about the kept audio. To the core, it is a Ditado as
    /// any other. Only the user does it, never the app by itself.
    pub fn on_retry(&mut self) -> Vec<Effect> {
        if !self.can_start() {
            return vec![];
        }
        let Some(speech) = self.kept.as_ref().map(|kept| kept.speech.clone()) else {
            return vec![];
        };
        self.id += 1;
        self.phase = Phase::Processing;
        self.speech = speech;
        self.over = None;
        self.warning = None;
        self.next_notices.clear();
        self.ask_core().into_iter().collect()
    }

    /// The main button of the error.
    pub fn on_error_action(&mut self) -> Vec<Effect> {
        let Phase::Failed(problem) = self.phase else {
            return vec![];
        };
        let settings = match problem {
            Problem::KeyRefused => Effect::OpenKeySettings,
            Problem::Microphone => Effect::OpenMicrophoneSettings,
            Problem::RecordingFailed => return vec![],
            Problem::NoConnection
            | Problem::RateLimited { .. }
            | Problem::Unavailable
            | Problem::TextLost => return self.on_retry(),
        };
        self.phase = Phase::Idle;
        vec![settings]
    }

    /// The other button of the error.
    pub fn on_discard(&mut self) -> Vec<Effect> {
        let Phase::Failed(problem) = self.phase else {
            return vec![];
        };
        self.phase = Phase::Idle;
        if !problem.has_audio() {
            // The kept audio, if any, is of another error.
            return vec![];
        }
        let discarded = self.kept.take();
        discarded.map(Kept::delete).into_iter().collect()
    }

    /// Whether the last Ditado is over, even if the Widget still tells how.
    fn can_start(&self) -> bool {
        matches!(
            self.phase,
            Phase::Idle | Phase::Done | Phase::Notice(_) | Phase::Failed(_)
        )
    }

    /// Nothing, while it is not known whether the audio may leave this PC.
    fn ask_core(&self) -> Option<Effect> {
        let origin = self.speech.origin.as_ref()?;
        let duration = self.speech.duration?;
        if origin.is_err() && !self.speech.is_checked {
            return Some(Effect::CheckForPassword(self.id));
        }
        Some(Effect::AskCore {
            id: self.id,
            audio: self.speech.audio,
            duration,
        })
    }

    /// Nothing, if the user does not want the sounds.
    fn play(&self, sound: Sound) -> Option<Effect> {
        (!self.is_silent).then_some(Effect::PlaySound(sound))
    }

    /// Whether this gesture would start a Ditado now, with a key.
    pub fn could_start(&self, gesture: Gesture) -> bool {
        matches!(gesture, Gesture::Started { .. }) && self.can_start()
    }

    /// `window` is the one in front now. `has_key` is only asked when a Ditado
    /// could start, before this. If it was not, `None`, no Ditado starts, even if
    /// the last one ended meanwhile.
    pub fn on_gesture(
        &mut self,
        gesture: Gesture,
        window: Option<Window>,
        has_key: Option<bool>,
    ) -> Vec<Effect> {
        match (gesture, self.phase) {
            _ if self.could_start(gesture) => self.start(window, has_key),
            // Only the FAB started it: the shortcut knows of its own Ditados,
            // and finishes them with another gesture.
            (Gesture::Started { .. }, Phase::Recording { .. }) => self.on_finish(),
            (Gesture::Finished { .. }, _) => self.on_finish(),
            // The other ways to cancel are of the shortcut, which only has to do
            // with the recording.
            (Gesture::Cancelled { by, .. }, phase)
                if by == CancelledBy::Esc || matches!(phase, Phase::Recording { .. }) =>
            {
                self.on_cancel()
            }
            _ => vec![],
        }
    }

    /// The ✓ of the Widget.
    pub fn on_finish(&mut self) -> Vec<Effect> {
        if !self.is_recording() {
            return vec![];
        }
        self.phase = Phase::Processing;
        let mut effects = vec![Effect::StopRecording(self.id)];
        effects.extend(self.play(Sound::RecordingFinished));
        effects
    }

    /// The ✕ of the Widget.
    pub fn on_cancel(&mut self) -> Vec<Effect> {
        if !self.can_cancel() {
            return vec![];
        }
        let mut effects = self.drop_ditado();
        let over = self.over.take();
        if self.is_retry() || over.is_some_and(Problem::has_audio) {
            // Only this Ditado is cancelled. The user sees that the audio of the
            // other one is there.
            effects.extend(self.show_kept());
        } else if let Some(problem) = over {
            self.phase = Phase::Failed(problem);
        }
        effects
    }

    /// Ends the current Ditado, which can still be cancelled, without its text.
    fn drop_ditado(&mut self) -> Vec<Effect> {
        let id = self.id;
        self.text = None;
        let phase = std::mem::take(&mut self.phase);
        if let Phase::Recording { .. } = phase {
            return vec![Effect::DiscardRecording(id), Effect::TellCoreCancelled(id)];
        }
        let mut effects = vec![];
        if !self.is_retry() {
            // If it is still to come, `on_recorded` deletes it.
            effects.push(Effect::DeleteAudio(self.speech.audio));
        }
        // If the core is done, `on_pasting` stops the insertion, and the core still
        // has to take the text out of the Histórico.
        effects.push(Effect::TellCoreCancelled(id));
        effects
    }

    /// What the current Ditado waits for now. When this changes, `on_deadline` is to
    /// be called with it after its `limit`.
    pub fn awaits(&self) -> Option<Wait> {
        let speech = &self.speech;
        let step = match self.phase {
            Phase::Recording { .. } if !self.is_open => Step::Microphone,
            // In the order of `ask_core`.
            Phase::Processing if speech.duration.is_none() => Step::Recording,
            Phase::Processing => match &speech.origin {
                None => Step::Origin,
                Some(Err(_)) if !speech.is_checked => Step::PasswordCheck,
                Some(_) => Step::Answer,
            },
            Phase::Inserting | Phase::Pasting => Step::Insertion,
            Phase::Copying => Step::Copy,
            Phase::Recording { .. }
            | Phase::Idle
            | Phase::Done
            | Phase::Notice(_)
            | Phase::Failed(_) => return None,
        };
        Some(Wait { id: self.id, step })
    }

    /// Nothing, if the current Ditado does not wait for that any more. `now` is as
    /// in `on_time`.
    pub fn on_deadline(&mut self, wait: Wait, now: Duration) -> Vec<Effect> {
        if self.awaits() != Some(wait) {
            return vec![];
        }
        let mut effects = vec![Effect::ReportNoAnswer(wait.step)];
        effects.extend(self.on_failed(wait, now));
        effects
    }

    /// The step will not come back by itself. `now` is as in `on_time`.
    pub fn on_failed(&mut self, Wait { id, step }: Wait, now: Duration) -> Vec<Effect> {
        match step {
            // The microphone may still open, or be open.
            Step::Microphone | Step::Recording => {
                let mut effects = vec![Effect::DiscardRecording(id)];
                effects.extend(match step {
                    Step::Microphone => self.on_recording_failed(id),
                    _ => self.on_recording_lost(id),
                });
                effects
            }
            Step::Origin => self.on_origin(id, Err(Refusal::NotResponding)),
            Step::PasswordCheck => self.on_password_check(id, false),
            // The core may still be at work. Its text goes nowhere, so it must not go
            // to the Histórico, and a retry asks for another one.
            Step::Answer => {
                let mut effects = vec![Effect::TellCoreCancelled(id)];
                effects.extend(self.on_answer(id, now, Failure::Silence.into()));
                effects
            }
            Step::Insertion => self.on_inserted(id, Err(Failure::InsertionDied)),
            Step::Copy => self.on_copied(id, false),
        }
    }

    /// `now` is the time since any fixed moment, always the same one.
    pub fn on_time(&mut self, id: Id, now: Duration) -> Vec<Effect> {
        match self.phase_of(id) {
            Phase::Recording { .. } => {}
            Phase::Failed(Problem::RateLimited { .. }) => return self.count_down_limit(now),
            _ => return vec![],
        }
        let left = self.limit.saturating_sub(now);
        if left.is_zero() {
            return self.on_finish();
        }
        // Rounded up, so that the last second does not show a zero.
        let seconds = left.as_nanos().div_ceil(1_000_000_000) as u64;
        let (seconds_left, next) = if left > COUNTDOWN {
            (None, COUNTDOWN)
        } else {
            (Some(seconds), Duration::from_secs(seconds - 1))
        };
        self.phase = Phase::Recording { seconds_left };
        let at = self.limit - next;
        vec![Effect::WakeAt { id, at }]
    }

    fn count_down_limit(&mut self, now: Duration) -> Vec<Effect> {
        if let Some(kept) = &mut self.kept {
            let left = kept.limit_ends.map(|ends| ends.saturating_sub(now));
            kept.problem = Problem::RateLimited {
                minutes: left.and_then(minutes),
            };
        }
        self.show_kept().into_iter().collect()
    }

    /// Shows the error of the kept audio. If it has a time in it, `on_time` is
    /// called when that changes.
    fn show_kept(&mut self) -> Option<Effect> {
        let kept = self.kept.as_ref()?;
        self.phase = Phase::Failed(kept.problem);
        let Problem::RateLimited {
            minutes: Some(minutes),
        } = kept.problem
        else {
            return None;
        };
        let after = MINUTE * u32::try_from(minutes - 1).unwrap_or(u32::MAX);
        Some(Effect::WakeAt {
            id: self.id,
            at: kept.limit_ends?.saturating_sub(after),
        })
    }

    /// Keeps the audio of the current Ditado, in the place of any other, and
    /// shows the error. `limit_ends` is as in `Kept`.
    fn keep(&mut self, problem: Problem, limit_ends: Option<Duration>) -> Vec<Effect> {
        let older = self.take_older();
        self.kept = Some(Kept {
            speech: self.speech.clone(),
            problem,
            limit_ends,
        });
        older.into_iter().chain(self.show_kept()).collect()
    }

    /// The text of the current Ditado is safe: no audio is needed any more.
    fn conclude(&mut self) -> Vec<Effect> {
        let audio = Effect::DeleteAudio(self.speech.audio);
        [audio].into_iter().chain(self.take_older()).collect()
    }

    /// Nothing is kept any more. Gives how to delete it, unless it is the audio
    /// of the current Ditado.
    fn take_older(&mut self) -> Option<Effect> {
        let is_retry = self.is_retry();
        let kept = self.kept.take().filter(|_| !is_retry);
        kept.map(Kept::delete)
    }

    /// `now` is as in `on_time`.
    pub fn on_recording_started(&mut self, id: Id, now: Duration) -> Vec<Effect> {
        match self.phase_of(id) {
            Phase::Recording { .. } => {
                self.is_open = true;
                let mut effects = vec![Effect::TellCoreStarted(id)];
                effects.extend(self.play(Sound::RecordingStarted));
                self.limit = now + LONGEST_RECORDING;
                effects.extend(self.on_time(id, now));
                effects
            }
            // It finished before the microphone opened.
            Phase::Processing => vec![Effect::TellCoreStarted(id)],
            // The Ditado ended before the order to open the microphone got there,
            // so the order to discard it found nothing.
            _ => vec![Effect::DiscardRecording(id)],
        }
    }

    /// The microphone did not open.
    pub fn on_recording_failed(&mut self, id: Id) -> Vec<Effect> {
        if let Phase::Recording { .. } | Phase::Processing = self.phase_of(id) {
            self.phase = Phase::Failed(Problem::Microphone);
        }
        vec![]
    }

    /// The microphone opened, but there is no audio that can be used.
    pub fn on_recording_lost(&mut self, id: Id) -> Vec<Effect> {
        if self.phase_of(id) != Phase::Processing {
            return vec![];
        }
        self.phase = Phase::Failed(Problem::RecordingFailed);
        vec![Effect::TellCoreCancelled(id)]
    }

    /// The recording broke before its end. `on_recorded` comes next, with what
    /// there is.
    pub fn on_end_missing(&mut self, id: Id) {
        if self.phase_of(id) == Phase::Processing {
            self.speech.is_cut = true;
        }
    }

    /// `is_password` is about the field in focus now. It is also `false` if
    /// Windows still does not tell.
    pub fn on_password_check(&mut self, id: Id, is_password: bool) -> Vec<Effect> {
        if self.phase_of(id) != Phase::Processing {
            return vec![];
        }
        if is_password {
            return self.refuse_password();
        }
        if self.awaits()
            != Some(Wait {
                id,
                step: Step::PasswordCheck,
            })
        {
            // Too late: the core was already asked.
            return vec![];
        }
        self.speech.is_checked = true;
        self.ask_core().into_iter().collect()
    }

    fn refuse_password(&mut self) -> Vec<Effect> {
        let mut effects = self.drop_ditado();
        effects.push(self.notify(Notice::PasswordField));
        effects
    }

    pub fn on_origin(&mut self, id: Id, origin: Origin) -> Vec<Effect> {
        let (Phase::Recording { .. } | Phase::Processing) = self.phase_of(id) else {
            return vec![];
        };
        if origin == Err(Refusal::Password) {
            return self.refuse_password();
        }
        if self.speech.origin.is_some() {
            // Too late: the Ditado already goes on without it.
            return vec![];
        }
        self.speech.origin = Some(origin);
        self.ask_core().into_iter().collect()
    }

    /// `loudness_db` is that of `Audio`.
    pub fn on_recorded(&mut self, id: Id, duration: Duration, loudness_db: i16) -> Vec<Effect> {
        match self.phase_of(id) {
            Phase::Processing
                if duration < SHORTEST_RECORDING || loudness_db < SILENCE_THRESHOLD_DB =>
            {
                let mut effects = self.drop_ditado();
                if self.speech.is_cut {
                    // Nobody knows what was said in the part that is missing.
                    self.phase = Phase::Failed(Problem::RecordingFailed);
                    return effects;
                }
                effects.push(Effect::ReportNothingHeard);
                effects.push(self.notify(Notice::NothingHeard));
                effects
            }
            Phase::Processing => {
                self.speech.duration = Some(duration);
                self.ask_core().into_iter().collect()
            }
            _ => vec![Effect::DeleteAudio(id)],
        }
    }

    /// `now` is as in `on_time`.
    pub fn on_answer(&mut self, id: Id, now: Duration, answer: Answer) -> Vec<Effect> {
        if self.phase_of(id) != Phase::Processing {
            return vec![];
        }
        match answer {
            // There was a sound, but no words. Another try would hear the same.
            Answer::Text { text, .. } if text.0.is_empty() => {
                if self.is_retry() {
                    self.kept = None;
                }
                self.next_notices.extend(self.end_missing());
                vec![
                    Effect::DeleteAudio(self.speech.audio),
                    self.notify(Notice::NothingHeard),
                ]
            }
            Answer::Text { text, warnings } => {
                self.phase = Phase::Inserting;
                self.warning = Notice::about(&warnings);
                self.text = Some(text.clone());
                let mut effects: Vec<_> = warnings.into_iter().map(Effect::Warn).collect();
                let Speech { window, origin, .. } = self.speech.clone();
                effects.push(Effect::Insert {
                    id,
                    window,
                    // The core is only asked once it is known.
                    origin: origin.unwrap_or(Err(Refusal::NotResponding)),
                    text,
                });
                effects
            }
            Answer::Failure(failure) => {
                let left = match failure {
                    Failure::RateLimited {
                        retry_after_seconds,
                    } => retry_after_seconds.map(Duration::from_secs),
                    _ => None,
                };
                let limit_ends = left.map(|left| now.saturating_add(left));
                let mut effects = vec![Effect::Report(failure)];
                effects.extend(self.keep(failure.problem(left), limit_ends));
                effects
            }
        }
    }

    /// Whether the text may go to the field. From here on it is too late to
    /// cancel.
    pub fn on_pasting(&mut self, id: Id) -> bool {
        let may_paste = self.phase_of(id) == Phase::Inserting;
        if may_paste {
            self.phase = Phase::Pasting;
        }
        may_paste
    }

    /// `end` is only a failure if the insertion died.
    pub fn on_inserted(&mut self, id: Id, end: Result<Outcome, Failure>) -> Vec<Effect> {
        if !matches!(self.phase_of(id), Phase::Inserting | Phase::Pasting) {
            return vec![];
        }
        let text = self.text.take();
        if matches!(&end, Ok(outcome) if outcome.went_in()) {
            let mut effects = self.conclude();
            self.next_notices.extend(self.end_missing());
            self.next_notices.extend(self.warning.take());
            effects.push(self.notify_next().unwrap_or_else(|| {
                self.phase = Phase::Done;
                Effect::KeepDone(id)
            }));
            if end == Ok(Outcome::Inserted) {
                effects.extend(self.observe(text));
            }
            return effects;
        }
        self.phase = Phase::Copying;
        let failure = end.err().map(Effect::Report);
        let copy = text.map(|text| Effect::Copy { id, text });
        failure.into_iter().chain(copy).collect()
    }

    fn observe(&self, text: Option<DictatedText>) -> Option<Effect> {
        let Speech { window, origin, .. } = &self.speech;
        Some(Effect::ObserveField {
            id: self.id,
            window: (*window)?,
            field: origin.clone()?.ok()?,
            text: text?,
        })
    }

    pub fn on_copied(&mut self, id: Id, is_copied: bool) -> Vec<Effect> {
        if self.phase_of(id) != Phase::Copying {
            return vec![];
        }
        if !is_copied {
            return self.keep(Problem::TextLost, None);
        }
        let mut effects = self.conclude();
        // This warning says that the text was inserted, so the notice of the copy
        // says the rest of it. The core does not give the other one again today.
        let is_uncleaned = |warning: &mut Notice| *warning == Notice::InsertedWithoutCleanup;
        let copied = match self.warning.take_if(is_uncleaned) {
            Some(_) => Notice::CopiedWithoutCleanup,
            None => Notice::Copied,
        };
        self.next_notices.extend(self.end_missing());
        self.next_notices.extend(self.warning.take());
        effects.push(self.notify(copied));
        effects
    }

    /// Shows a notice about the current Ditado, which is over.
    fn notify(&mut self, notice: Notice) -> Effect {
        self.phase = Phase::Notice(notice);
        Effect::KeepNotice(self.id)
    }

    /// Gives `None` if there is nothing else to tell.
    fn notify_next(&mut self) -> Option<Effect> {
        let next = self.next_notices.pop_front()?;
        Some(self.notify(next))
    }

    /// What the user has to know about the text of a recording that broke.
    fn end_missing(&self) -> Option<Notice> {
        self.speech.is_cut.then_some(Notice::EndMissing)
    }

    pub fn on_notice_seen(&mut self, id: Id) -> Vec<Effect> {
        let Phase::Notice(_) = self.phase_of(id) else {
            return vec![];
        };
        self.phase = Phase::Idle;
        self.notify_next().into_iter().collect()
    }

    pub fn on_done_seen(&mut self, id: Id) -> Vec<Effect> {
        if self.phase_of(id) == Phase::Done {
            self.phase = Phase::Idle;
        }
        vec![]
    }

    /// Idle for a Ditado that is not the current one.
    fn phase_of(&self, id: Id) -> Phase {
        if id == self.id {
            self.phase
        } else {
            Phase::Idle
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::{
        clipboard, desktop,
        gesture::{FinishedBy, Modifier},
        insertion::{self, Doubt},
        log_file,
        wire::{assert_same, assert_variants},
    };

    const WINDOW: Option<Window> = Some(Window(7));
    const DURATION: Duration = Duration::from_millis(4200);
    /// How loud a normal voice is, in dBFS.
    const VOICE: i16 = -30;
    /// When the microphone opened, in the clock of the app.
    const OPENED: Duration = Duration::from_secs(1_000);
    /// When the core answered, in the clock of the app.
    const ANSWERED: Duration = Duration::from_secs(1_005);
    const STARTED: Gesture = Gesture::Started {
        pressed_last: Modifier::Win,
    };
    const HANDS_FREE: Gesture = Gesture::HandsFree {
        held_ms: 142,
        released_first: Modifier::Win,
    };

    fn finished(by: FinishedBy) -> Gesture {
        Gesture::Finished {
            by,
            held_ms: 850,
            released_first: Modifier::Win,
        }
    }

    fn origin() -> Origin {
        Ok(vec![4, 2])
    }

    /// The clock of the app, that long after the microphone opened.
    fn after(ms: u64) -> Duration {
        OPENED + Duration::from_millis(ms)
    }

    fn wake(at: Duration) -> Effect {
        Effect::WakeAt { id: 1, at }
    }

    fn started(id: Id) -> [Effect; 2] {
        [
            Effect::StartRecording {
                id,
                has_sound: true,
            },
            Effect::FindOrigin { id, window: WINDOW },
        ]
    }

    fn copy(text: &str) -> Effect {
        Effect::Copy {
            id: 1,
            text: DictatedText(text.into()),
        }
    }

    /// The field of `origin`, in `WINDOW`.
    fn observe(id: Id, text: &str) -> Effect {
        Effect::ObserveField {
            id,
            window: Window(7),
            field: vec![4, 2],
            text: DictatedText(text.into()),
        }
    }

    fn ask(id: Id, audio: Id, duration: Duration) -> Effect {
        Effect::AskCore {
            id,
            audio,
            duration,
        }
    }

    fn error(problem: Problem) -> WidgetState {
        WidgetState::Error { problem }
    }

    fn notice(notice: Notice) -> WidgetState {
        WidgetState::Notice { notice }
    }

    fn cancelled(by: CancelledBy) -> Gesture {
        Gesture::Cancelled { by, held_ms: None }
    }

    fn text(text: &str) -> Answer {
        Answer::Text {
            text: DictatedText(text.into()),
            warnings: vec![],
        }
    }

    impl Session {
        /// With a key, and `WINDOW` in front.
        fn gesture(&mut self, gesture: Gesture) -> Vec<Effect> {
            self.on_gesture(gesture, WINDOW, Some(true))
        }

        /// At `ANSWERED`.
        fn answer(&mut self, id: Id, answer: Answer) -> Vec<Effect> {
            self.on_answer(id, ANSWERED, answer)
        }
    }

    /// Its first Ditado waits for the core.
    fn processing() -> Session {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.on_recording_started(1, OPENED);
        session.on_origin(1, origin());
        session.gesture(finished(FinishedBy::Hold));
        session.on_recorded(1, DURATION, VOICE);
        session
    }

    /// Its first Ditado has a text, and the insertion looks for the field.
    fn inserting() -> Session {
        let mut session = processing();
        session.answer(1, text("Olá!"));
        session
    }

    const PROCESSING: WidgetState = WidgetState::Processing { can_cancel: true };
    /// The text is on its way to the field or to the clipboard.
    const TOO_LATE: WidgetState = WidgetState::Processing { can_cancel: false };

    const STOP: [Effect; 2] = [
        Effect::StopRecording(1),
        Effect::PlaySound(Sound::RecordingFinished),
    ];

    #[test]
    fn holding_to_talk_goes_from_the_key_press_to_the_text_in_the_field() {
        let mut session = Session::default();

        assert_eq!(session.gesture(STARTED), started(1));
        assert!(session.is_recording());
        assert_eq!(
            session.on_recording_started(1, OPENED),
            [
                Effect::TellCoreStarted(1),
                Effect::PlaySound(Sound::RecordingStarted),
                wake(after(270_000))
            ]
        );
        assert_eq!(session.on_origin(1, origin()), []);
        // Another window may be in front by now.
        assert_eq!(
            session.on_gesture(finished(FinishedBy::Hold), Some(Window(8)), Some(true)),
            STOP
        );
        assert!(!session.is_recording());
        assert_eq!(
            session.on_recorded(1, DURATION, VOICE),
            [ask(1, 1, DURATION)]
        );
        assert_eq!(
            session.answer(1, text("Olá!")),
            [Effect::Insert {
                id: 1,
                window: WINDOW,
                origin: origin(),
                text: DictatedText("Olá!".into())
            }]
        );
        assert!(session.on_pasting(1));
        assert_eq!(
            session.on_inserted(1, Ok(Outcome::Inserted)),
            [
                Effect::DeleteAudio(1),
                Effect::KeepDone(1),
                observe(1, "Olá!")
            ]
        );
        session.on_done_seen(1);
        assert_eq!(session.gesture(STARTED), started(2));
    }

    #[test]
    fn a_tap_keeps_recording_until_the_next_tap() {
        let mut session = Session::default();
        session.gesture(STARTED);

        assert_eq!(session.gesture(HANDS_FREE), []);
        assert!(session.is_recording());
        assert_eq!(session.gesture(finished(FinishedBy::Tap)), STOP);
    }

    #[test]
    fn another_key_discards_the_ditado_without_asking_the_core() {
        for by in [
            CancelledBy::OtherKey,
            CancelledBy::Esc,
            CancelledBy::LostRelease,
        ] {
            let mut session = Session::default();
            session.gesture(STARTED);

            assert_eq!(
                session.gesture(cancelled(by)),
                [Effect::DiscardRecording(1), Effect::TellCoreCancelled(1)]
            );
            // It was still starting.
            let discard = [Effect::DiscardRecording(1)];
            assert_eq!(session.on_recording_started(1, OPENED), discard);
            assert_eq!(session.gesture(finished(FinishedBy::Hold)), []);
            assert_eq!(session.gesture(STARTED), started(2));
            assert_eq!(session.on_recording_started(1, OPENED), discard);
            // The microphone of the new one is still opening.
            let (id, step) = (2, Step::Microphone);
            assert_eq!(session.awaits(), Some(Wait { id, step }));
        }
    }

    #[test]
    fn the_widget_goes_from_recording_to_processing_to_done_and_away() {
        let mut session = Session::default();
        assert_eq!(session.widget(), WidgetState::Idle);
        session.gesture(STARTED);
        // Before the microphone is open: the user is already talking.
        assert_eq!(session.widget(), WidgetState::Recording);
        session.on_recording_started(1, OPENED);
        session.on_origin(1, origin());
        session.gesture(HANDS_FREE);
        assert_eq!(session.widget(), WidgetState::Recording);

        session.gesture(finished(FinishedBy::Tap));
        assert_eq!(session.widget(), PROCESSING);
        session.on_recorded(1, DURATION, VOICE);
        session.answer(1, text("Olá!"));
        assert_eq!(session.widget(), PROCESSING);
        session.on_pasting(1);
        assert_eq!(session.widget(), TOO_LATE);

        session.on_inserted(1, Ok(Outcome::Inserted));
        assert_eq!(session.widget(), WidgetState::Done);
        session.on_done_seen(1);
        assert_eq!(session.widget(), WidgetState::Idle);
    }

    #[test]
    fn the_widget_says_done_only_when_the_text_went_in_as_far_as_can_be_known() {
        for (outcome, expected) in [
            (Outcome::Inserted, WidgetState::Done),
            (Outcome::Unconfirmed(Doubt::Unreadable), WidgetState::Done),
            (Outcome::Unconfirmed(Doubt::NotSeen), TOO_LATE),
            (Outcome::Refused(Refusal::NotEditable), TOO_LATE),
        ] {
            let mut session = inserting();
            session.on_inserted(1, Ok(outcome));
            assert_eq!(session.widget(), expected);
        }
    }

    #[test]
    fn only_a_text_that_was_seen_in_the_field_is_observed() {
        for (end, expected) in [
            (Ok(Outcome::Inserted), true),
            // The field cannot be read.
            (Ok(Outcome::Unconfirmed(Doubt::Unreadable)), false),
            (Ok(Outcome::Unconfirmed(Doubt::NotSeen)), false),
            (Ok(Outcome::Refused(Refusal::FocusChanged)), false),
            (Err(Failure::InsertionDied), false),
        ] {
            let mut session = inserting();
            let effects = session.on_inserted(1, end.clone());
            assert_eq!(effects.contains(&observe(1, "Olá!")), expected, "{end:?}");
            assert!(!session.on_copied(1, true).contains(&observe(1, "Olá!")));
        }
    }

    #[test]
    fn a_ditado_is_the_last_one_until_another_starts() {
        let mut session = inserting();
        session.on_inserted(1, Ok(Outcome::Inserted));
        session.on_done_seen(1);
        session.gesture(HANDS_FREE);
        assert!(session.is_last(1));
        session.gesture(STARTED);
        assert!(!session.is_last(1));
        assert!(session.is_last(2));
    }

    #[test]
    fn a_text_that_did_not_go_in_is_copied_with_a_notice_that_goes_away() {
        for outcome in [
            Outcome::Refused(Refusal::NoWindow),
            Outcome::Refused(Refusal::NotEditable),
            Outcome::Refused(Refusal::FocusChanged),
            Outcome::Refused(Refusal::Elevated),
            Outcome::Refused(Refusal::NotResponding),
            Outcome::Refused(Refusal::InputBlocked),
            Outcome::Refused(Refusal::NoShortcut),
            Outcome::Unconfirmed(Doubt::NotSeen),
            Outcome::Unconfirmed(Doubt::NoLongerReadable),
            Outcome::Unconfirmed(Doubt::UnreadableTerminal),
        ] {
            let mut session = inserting();
            assert_eq!(session.on_inserted(1, Ok(outcome)), [copy("Olá!")]);
            assert!(!session.can_cancel());
            assert_eq!(session.gesture(STARTED), []);

            assert_eq!(
                session.on_copied(1, true),
                [Effect::DeleteAudio(1), Effect::KeepNotice(1)]
            );
            assert_eq!(session.widget(), notice(Notice::Copied));
            session.on_notice_seen(1);
            assert_eq!(session.widget(), WidgetState::Idle);
        }
    }

    #[test]
    fn a_text_that_may_have_been_lost_with_the_insertion_is_copied() {
        let mut session = inserting();
        assert_eq!(
            session.on_inserted(1, Err(Failure::InsertionDied)),
            [Effect::Report(Failure::InsertionDied), copy("Olá!")]
        );
    }

    #[test]
    fn a_text_that_could_not_be_copied_is_not_said_to_be() {
        let mut session = inserting();
        session.on_inserted(1, Ok(Outcome::Refused(Refusal::NotEditable)));
        assert_eq!(session.on_copied(1, false), []);
        assert_eq!(session.widget(), error(Problem::TextLost));
    }

    #[test]
    fn in_a_password_field_the_ditado_is_refused_and_its_recording_discarded() {
        let mut session = Session::default();
        session.gesture(STARTED);
        assert_eq!(
            session.on_origin(1, Err(Refusal::Password)),
            [
                Effect::DiscardRecording(1),
                Effect::TellCoreCancelled(1),
                Effect::KeepNotice(1)
            ]
        );
        assert_eq!(session.widget(), notice(Notice::PasswordField));
        assert!(!session.is_recording());
        // The keys are still down, and the microphone was still opening.
        assert_eq!(
            session.on_recording_started(1, OPENED),
            [Effect::DiscardRecording(1)]
        );
        assert_eq!(session.gesture(finished(FinishedBy::Hold)), []);
        assert_eq!(session.widget(), notice(Notice::PasswordField));
    }

    #[test]
    fn nothing_goes_to_the_core_before_the_field_is_known_not_to_be_a_password() {
        let stopped = || {
            let mut session = Session::default();
            session.gesture(STARTED);
            session.gesture(finished(FinishedBy::Hold));
            assert_eq!(session.on_recorded(1, DURATION, VOICE), []);
            session
        };
        assert_eq!(stopped().on_origin(1, origin()), [ask(1, 1, DURATION)]);
        assert_eq!(
            stopped().on_origin(1, Err(Refusal::Password)),
            [
                Effect::DeleteAudio(1),
                Effect::TellCoreCancelled(1),
                Effect::KeepNotice(1)
            ]
        );
    }

    /// Its first recording is over, and nobody knows the field of origin.
    fn without_origin() -> Session {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.on_recording_started(1, OPENED);
        assert_eq!(session.on_origin(1, Err(Refusal::NotResponding)), []);
        session.gesture(finished(FinishedBy::Hold));
        assert_eq!(
            session.on_recorded(1, DURATION, VOICE),
            [Effect::CheckForPassword(1)]
        );
        session
    }

    #[test]
    fn without_an_origin_the_field_is_looked_at_again_before_the_core_is_asked() {
        let mut session = without_origin();
        assert_eq!(session.widget(), PROCESSING);
        assert_eq!(session.on_password_check(1, false), [ask(1, 1, DURATION)]);
        // The text is still not for the field in focus now.
        let effects = session.answer(1, text("Olá!"));
        let [Effect::Insert { origin, .. }] = &effects[..] else {
            panic!("{effects:?}");
        };
        assert_eq!(*origin, Err(Refusal::NotResponding));

        // The answer about the origin may also come after the recording.
        let mut session = Session::default();
        session.gesture(STARTED);
        session.gesture(finished(FinishedBy::Hold));
        assert_eq!(session.on_recorded(1, DURATION, VOICE), []);
        assert_eq!(
            session.on_origin(1, Err(Refusal::NotResponding)),
            [Effect::CheckForPassword(1)]
        );
    }

    #[test]
    fn a_password_field_that_is_only_known_at_the_end_refuses_the_ditado() {
        let mut session = without_origin();
        assert_eq!(
            session.on_password_check(1, true),
            [
                Effect::DeleteAudio(1),
                Effect::TellCoreCancelled(1),
                Effect::KeepNotice(1)
            ]
        );
        assert_eq!(session.widget(), notice(Notice::PasswordField));
        assert!(!session.has_kept_audio());
    }

    #[test]
    fn the_last_look_at_the_field_does_not_reach_a_ditado_that_is_over() {
        for is_password in [false, true] {
            let mut session = without_origin();
            session.on_cancel();
            assert_eq!(session.on_password_check(1, is_password), []);
            assert_eq!(session.widget(), WidgetState::Idle);
            session.gesture(STARTED);
            assert_eq!(session.on_password_check(1, is_password), []);
            assert_eq!(session.widget(), WidgetState::Recording);
        }
    }

    #[test]
    fn a_retry_does_not_look_at_the_field_that_is_in_focus_by_then() {
        let mut session = without_origin();
        session.on_password_check(1, false);
        session.answer(1, Failure::NoConnection.into());
        assert_eq!(session.on_retry(), [ask(2, 1, DURATION)]);
    }

    #[test]
    fn a_recording_that_ends_after_the_refusal_is_deleted() {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.gesture(finished(FinishedBy::Hold));
        session.on_origin(1, Err(Refusal::Password));
        assert_eq!(
            session.on_recorded(1, DURATION, VOICE),
            [Effect::DeleteAudio(1)]
        );
        assert_eq!(session.widget(), notice(Notice::PasswordField));
    }

    #[test]
    fn a_ditado_without_a_field_goes_on_and_keeps_why() {
        let mut session = Session::default();
        session.gesture(STARTED);
        assert_eq!(session.on_origin(1, Err(Refusal::NotEditable)), []);
        assert!(session.is_recording());
        session.gesture(finished(FinishedBy::Hold));
        session.on_recorded(1, DURATION, VOICE);
        session.on_password_check(1, false);
        let effects = session.answer(1, text("Olá!"));
        let Some(Effect::Insert { origin, .. }) = effects.last() else {
            panic!("{effects:?}");
        };
        assert_eq!(*origin, Err(Refusal::NotEditable));
    }

    #[test]
    fn a_new_ditado_does_not_wait_for_a_notice_nor_loses_its_place_to_it() {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.on_origin(1, Err(Refusal::Password));

        assert_eq!(session.gesture(STARTED), started(2));
        session.on_notice_seen(1);
        assert_eq!(session.on_origin(1, Err(Refusal::Password)), []);
        assert_eq!(session.widget(), WidgetState::Recording);
        // The field of the first one says nothing about this one.
        session.gesture(finished(FinishedBy::Hold));
        assert_eq!(session.on_recorded(2, DURATION, VOICE), []);
    }

    #[test]
    fn a_new_ditado_does_not_wait_for_the_done_of_the_last_one() {
        let mut session = inserting();
        session.on_inserted(1, Ok(Outcome::Inserted));

        assert_eq!(session.gesture(STARTED), started(2));
        session.on_done_seen(1);
        assert_eq!(session.widget(), WidgetState::Recording);
    }

    #[test]
    fn the_check_of_the_widget_finishes_the_recording_once() {
        let mut session = Session::default();
        assert_eq!(session.on_finish(), []);
        session.gesture(STARTED);
        session.gesture(HANDS_FREE);

        assert_eq!(session.on_finish(), STOP);
        assert_eq!(session.on_finish(), []);
        assert_eq!(session.gesture(finished(FinishedBy::Tap)), []);
        assert_eq!(session.widget(), PROCESSING);
    }

    type Cancel = fn(&mut Session) -> Vec<Effect>;
    const CANCELS: [Cancel; 2] = [Session::on_cancel, |session| {
        session.gesture(cancelled(CancelledBy::Esc))
    }];

    #[test]
    fn a_recording_is_cancelled_by_the_x_and_by_esc() {
        for cancel in CANCELS {
            let mut session = Session::default();
            session.gesture(STARTED);
            session.on_recording_started(1, OPENED);
            assert!(session.can_cancel());

            assert_eq!(
                cancel(&mut session),
                [Effect::DiscardRecording(1), Effect::TellCoreCancelled(1)]
            );
            assert_eq!(session.widget(), WidgetState::Idle);
            assert!(!session.can_cancel());
            assert_eq!(cancel(&mut session), []);
        }
    }

    #[test]
    fn the_processing_is_cancelled_by_the_x_and_by_esc_and_its_text_goes_nowhere() {
        for cancel in CANCELS {
            let mut session = processing();
            assert!(session.can_cancel());

            assert_eq!(
                cancel(&mut session),
                [Effect::DeleteAudio(1), Effect::TellCoreCancelled(1)]
            );
            assert_eq!(session.widget(), WidgetState::Idle);
            assert_eq!(session.answer(1, text("Olá!")), []);
            assert_eq!(session.gesture(STARTED), started(2));
        }
    }

    #[test]
    fn an_audio_that_comes_after_the_cancellation_is_deleted() {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.gesture(finished(FinishedBy::Hold));
        session.on_cancel();

        assert_eq!(
            session.on_recorded(1, DURATION, VOICE),
            [Effect::DeleteAudio(1)]
        );
    }

    #[test]
    fn a_text_that_is_not_in_the_field_yet_can_still_be_cancelled() {
        for cancel in CANCELS {
            let mut session = inserting();
            assert!(session.can_cancel());
            // The core already has the text in the Histórico.
            assert_eq!(
                cancel(&mut session),
                [Effect::DeleteAudio(1), Effect::TellCoreCancelled(1)]
            );

            assert_eq!(session.widget(), WidgetState::Idle);
            assert!(!session.on_pasting(1));
            let refused = Ok(Outcome::Refused(Refusal::Cancelled));
            assert_eq!(session.on_inserted(1, refused), []);
        }
    }

    #[test]
    fn once_the_text_goes_to_the_field_nothing_cancels_it_and_esc_does_not_reach_the_app() {
        for cancel in CANCELS {
            let mut session = inserting();
            assert!(session.takes_esc());
            assert!(session.on_pasting(1));
            assert_eq!(session.widget(), TOO_LATE);
            assert!(session.takes_esc());
            assert!(!session.can_cancel());
            assert_eq!(cancel(&mut session), []);

            let refused = Outcome::Refused(Refusal::InputBlocked);
            session.on_inserted(1, Ok(refused));
            assert_eq!(session.widget(), TOO_LATE);
            assert!(session.takes_esc());
            assert_eq!(cancel(&mut session), []);

            session.on_copied(1, true);
            assert!(!session.takes_esc());
        }
    }

    #[test]
    fn esc_is_for_the_app_when_the_widget_only_tells_how_the_ditado_ended() {
        let mut done = inserting();
        done.on_inserted(1, Ok(Outcome::Inserted));
        for session in [Session::default(), done, failed()] {
            assert!(!session.takes_esc());
        }
    }

    #[test]
    fn a_click_on_the_fab_starts_a_ditado_and_another_finishes_it() {
        let mut session = Session::default();
        session.on_settings(true, true);
        assert_eq!(session.widget(), WidgetState::Fab);

        assert_eq!(session.on_fab_click(WINDOW, Some(true)), started(1));
        assert_eq!(session.widget(), WidgetState::Recording);
        session.on_origin(1, origin());
        assert_eq!(session.on_finish(), STOP);
        session.on_recorded(1, DURATION, VOICE);
        assert_eq!(session.on_fab_click(WINDOW, Some(true)), []);
        assert_eq!(
            session.answer(1, text("Olá!"))[0],
            Effect::Insert {
                id: 1,
                window: WINDOW,
                origin: origin(),
                text: DictatedText("Olá!".into())
            }
        );
        session.on_inserted(1, Ok(Outcome::Inserted));
        assert_eq!(session.widget(), WidgetState::Done);
        session.on_done_seen(1);
        assert_eq!(session.widget(), WidgetState::Fab);
    }

    #[test]
    fn after_a_notice_the_fab_is_back() {
        let mut session = Session::default();
        session.on_settings(true, true);
        session.on_fab_click(WINDOW, Some(true));
        session.on_origin(1, Err(Refusal::Password));
        assert_eq!(session.widget(), notice(Notice::PasswordField));
        session.on_notice_seen(1);
        assert_eq!(session.widget(), WidgetState::Fab);
    }

    #[test]
    fn without_a_key_the_fab_opens_the_settings() {
        let mut session = Session::default();
        session.on_settings(true, true);
        assert_eq!(
            session.on_fab_click(WINDOW, Some(false)),
            [Effect::OpenKeySettings]
        );
        assert_eq!(session.widget(), WidgetState::Fab);
    }

    #[test]
    fn a_tap_of_the_shortcut_finishes_what_the_fab_started() {
        let mut session = Session::default();
        session.on_fab_click(WINDOW, Some(true));

        assert_eq!(session.gesture(STARTED), STOP);
        assert_eq!(session.gesture(HANDS_FREE), []);
        assert_eq!(session.widget(), PROCESSING);
    }

    #[test]
    fn a_fab_that_is_switched_off_during_a_ditado_is_not_there_after_it() {
        let mut session = processing();
        session.on_settings(true, true);
        assert_eq!(session.widget(), PROCESSING);
        session.on_settings(false, true);
        session.on_cancel();
        assert_eq!(session.widget(), WidgetState::Idle);
    }

    #[test]
    fn without_the_sounds_a_ditado_begins_and_ends_in_silence() {
        let mut session = Session::default();
        session.on_settings(false, false);
        assert_eq!(
            session.gesture(STARTED)[0],
            Effect::StartRecording {
                id: 1,
                has_sound: false
            }
        );
        assert_eq!(
            session.on_recording_started(1, OPENED),
            [Effect::TellCoreStarted(1), wake(after(270_000))]
        );
        assert_eq!(
            session.gesture(finished(FinishedBy::Hold)),
            [Effect::StopRecording(1)]
        );
    }

    #[test]
    fn a_microphone_that_opens_after_the_end_of_the_recording_makes_no_sound() {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.gesture(finished(FinishedBy::Hold));
        assert_eq!(
            session.on_recording_started(1, OPENED),
            [Effect::TellCoreStarted(1)]
        );
    }

    #[test]
    fn the_states_of_the_widget_have_the_shape_that_its_window_reads() {
        assert_variants!(include_str!("../../wire/widget-state.json"), WidgetState, {
            WidgetState::Idle => "idle": WidgetState::Idle,
            WidgetState::Fab => "fab": WidgetState::Fab,
            WidgetState::Recording => "recording": WidgetState::Recording,
            WidgetState::Ending { .. } => "ending": WidgetState::Ending { seconds_left: 30 },
            WidgetState::Processing { .. } => "processing": PROCESSING,
            WidgetState::Done => "done": WidgetState::Done,
            WidgetState::Notice { .. } => "notice": notice(Notice::Copied),
            WidgetState::Error { .. } => "error": error(Problem::NoConnection),
        });
        assert_variants!(include_str!("../../wire/problem.json"), Problem, {
            Problem::NoConnection => "noConnection": Problem::NoConnection,
            Problem::RateLimited { .. } => "rateLimited": Problem::RateLimited { minutes: Some(2) },
            Problem::KeyRefused => "keyRefused": Problem::KeyRefused,
            Problem::Unavailable => "unavailable": Problem::Unavailable,
            Problem::TextLost => "textLost": Problem::TextLost,
            Problem::Microphone => "microphone": Problem::Microphone,
            Problem::RecordingFailed => "recordingFailed": Problem::RecordingFailed,
        });
        assert_variants!(include_str!("../../wire/notice.json"), Notice, {
            Notice::Copied => "copied": Notice::Copied,
            Notice::CopiedWithoutCleanup => "copiedWithoutCleanup": Notice::CopiedWithoutCleanup,
            Notice::EndMissing => "endMissing": Notice::EndMissing,
            Notice::InsertedWithoutCleanup => "insertedWithoutCleanup": Notice::InsertedWithoutCleanup,
            Notice::CleanupUnavailable => "cleanupUnavailable": Notice::CleanupUnavailable,
            Notice::PasswordField => "passwordField": Notice::PasswordField,
            Notice::NothingHeard => "nothingHeard": Notice::NothingHeard,
        });
    }

    #[test]
    fn without_a_key_nothing_is_recorded_and_the_settings_open() {
        let mut session = Session::default();

        assert_eq!(
            session.on_gesture(STARTED, WINDOW, Some(false)),
            [Effect::OpenKeySettings]
        );
        assert!(!session.is_recording());
        assert_eq!(session.gesture(HANDS_FREE), []);
        assert_eq!(session.gesture(finished(FinishedBy::Hold)), []);
        assert_eq!(session.gesture(STARTED), started(1));
    }

    #[test]
    fn nothing_starts_if_the_ditado_ended_after_the_key_was_not_asked() {
        type Activation = fn(&mut Session, Option<bool>) -> Vec<Effect>;
        const ACTIVATIONS: [Activation; 2] = [
            |session, has_key| session.on_gesture(STARTED, WINDOW, has_key),
            |session, has_key| session.on_fab_click(WINDOW, has_key),
        ];
        for activate in ACTIVATIONS {
            let mut session = processing();
            assert!(!session.could_start(STARTED) && !session.click_could_start());
            session.on_cancel();
            assert!(session.could_start(STARTED) && session.click_could_start());
            // Neither a Ditado nor the settings of the key.
            assert_eq!(activate(&mut session, None), []);
            assert_eq!(session.widget(), WidgetState::Idle);
            assert_eq!(activate(&mut session, Some(true)), started(2));
        }
    }

    #[test]
    fn a_recording_too_short_or_too_quiet_is_deleted_with_a_notice_that_goes_away() {
        for (ms, loudness_db, is_heard) in [
            (499, VOICE, false),
            (500, VOICE, true),
            (0, -100, false),
            // The noise of a quiet room.
            (4_200, -60, false),
            // Someone who speaks low.
            (4_200, -45, true),
            // The same, in a microphone with a dead channel.
            (4_200, -51, true),
            (300_000, -60, false),
        ] {
            let mut session = recording();
            session.on_settings(true, true);
            session.on_finish();
            let duration = Duration::from_millis(ms);
            let effects = session.on_recorded(1, duration, loudness_db);
            if is_heard {
                assert_eq!(effects, [ask(1, 1, duration)]);
                continue;
            }
            assert_eq!(
                effects,
                [
                    Effect::DeleteAudio(1),
                    Effect::TellCoreCancelled(1),
                    Effect::ReportNothingHeard,
                    Effect::KeepNotice(1)
                ]
            );
            assert_eq!(session.widget(), notice(Notice::NothingHeard));
            assert!(!session.can_cancel());
            session.on_notice_seen(1);
            assert_eq!(session.widget(), WidgetState::Fab);
        }
    }

    #[test]
    fn a_recording_without_a_voice_does_not_wait_for_the_field() {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.gesture(finished(FinishedBy::Hold));
        session.on_recorded(1, DURATION, -100);
        assert_eq!(session.widget(), notice(Notice::NothingHeard));
        assert_eq!(session.on_origin(1, origin()), []);
        assert_eq!(session.widget(), notice(Notice::NothingHeard));
    }

    #[test]
    fn a_new_activation_during_the_processing_is_ignored_and_the_ditado_goes_on() {
        type Activation = fn(&mut Session) -> Vec<Effect>;
        const ACTIVATIONS: [Activation; 2] = [
            |session| session.gesture(STARTED),
            |session| session.on_fab_click(WINDOW, Some(true)),
        ];
        for activate in ACTIVATIONS {
            let mut session = recording();
            session.on_finish();
            assert_eq!(activate(&mut session), []);
            assert_eq!(session.on_recorded(1, DURATION, VOICE).len(), 1);
            assert_eq!(activate(&mut session), []);
            session.answer(1, text("Olá!"));
            assert_eq!(activate(&mut session), []);
            assert!(session.on_pasting(1));
            assert_eq!(activate(&mut session), []);
            assert_eq!(session.widget(), TOO_LATE);
            assert_eq!(
                session.on_inserted(1, Ok(Outcome::Inserted)),
                [
                    Effect::DeleteAudio(1),
                    Effect::KeepDone(1),
                    observe(1, "Olá!")
                ]
            );
        }
    }

    /// Its first Ditado is being recorded, with no key held.
    fn recording() -> Session {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.on_recording_started(1, OPENED);
        session.on_origin(1, origin());
        session.gesture(HANDS_FREE);
        session
    }

    #[test]
    fn the_last_30_seconds_of_the_5_minutes_are_counted_down() {
        let mut session = recording();
        assert_eq!(session.on_time(1, after(269_999)), [wake(after(270_000))]);
        assert_eq!(session.widget(), WidgetState::Recording);

        for (now, seconds_left, next) in [
            (270_000, 30, 271_000),
            // A timer is always a little late.
            (271_012, 29, 272_000),
            // The PC may have been asleep.
            (290_500, 10, 291_000),
            (299_000, 1, 300_000),
        ] {
            assert_eq!(session.on_time(1, after(now)), [wake(after(next))]);
            assert_eq!(session.widget(), WidgetState::Ending { seconds_left });
            assert!(session.is_recording());
            assert!(session.can_cancel());
        }
    }

    #[test]
    fn at_5_minutes_the_recording_stops_and_the_ditado_is_processed() {
        let mut session = recording();
        session.on_time(1, after(299_000));
        assert_eq!(session.on_time(1, after(300_000)), STOP);
        assert_eq!(session.widget(), PROCESSING);
        let duration = Duration::from_secs(300);
        assert_eq!(
            session.on_recorded(1, duration, VOICE),
            [ask(1, 1, duration)]
        );
    }

    #[test]
    fn a_ditado_ends_once_whatever_else_comes_with_the_limit() {
        type End = fn(&mut Session) -> Vec<Effect>;
        const ENDS: [End; 4] = [
            |session| session.on_time(1, after(300_000)),
            Session::on_finish,
            |session| session.gesture(finished(FinishedBy::Hold)),
            |session| session.gesture(finished(FinishedBy::Tap)),
        ];
        for first in ENDS {
            let mut session = recording();
            session.on_time(1, after(299_000));
            assert_eq!(first(&mut session), STOP);
            for late in ENDS {
                assert_eq!(late(&mut session), []);
            }
            assert_eq!(session.widget(), PROCESSING);
        }
    }

    #[test]
    fn the_time_of_a_ditado_that_is_over_does_not_reach_the_next_one() {
        let mut session = recording();
        session.on_cancel();
        assert_eq!(session.on_time(1, after(270_000)), []);
        assert_eq!(session.widget(), WidgetState::Idle);

        assert_eq!(session.gesture(STARTED), started(2));
        session.on_recording_started(2, after(200_000));
        for now in [270_000, 300_000] {
            assert_eq!(session.on_time(1, after(now)), []);
            assert_eq!(session.widget(), WidgetState::Recording);
        }
        // It has its own 5 minutes.
        session.on_time(2, after(470_000));
        let seconds_left = 30;
        assert_eq!(session.widget(), WidgetState::Ending { seconds_left });
    }

    #[test]
    fn the_last_seconds_can_be_cancelled() {
        let mut session = recording();
        session.on_time(1, after(280_000));
        assert_eq!(
            session.on_cancel(),
            [Effect::DiscardRecording(1), Effect::TellCoreCancelled(1)]
        );
        assert_eq!(session.on_time(1, after(281_000)), []);
        assert_eq!(session.widget(), WidgetState::Idle);
    }

    #[test]
    fn a_gesture_while_the_last_ditado_is_not_over_is_ignored() {
        let mut session = processing();
        for gesture in [
            STARTED,
            finished(FinishedBy::Hold),
            cancelled(CancelledBy::OtherKey),
        ] {
            assert_eq!(session.gesture(gesture), []);
        }

        assert_eq!(session.answer(1, text("Olá!")).len(), 1);
        assert_eq!(session.gesture(STARTED), []);
    }

    #[test]
    fn a_failure_is_reported_and_leaves_room_for_another_ditado() {
        for (failure, problem) in [
            (Failure::NoConnection, Problem::NoConnection),
            (
                Failure::RateLimited {
                    retry_after_seconds: None,
                },
                Problem::RateLimited { minutes: None },
            ),
            (Failure::KeyRefused, Problem::KeyRefused),
            (Failure::KeyMissing, Problem::KeyRefused),
            (Failure::Unavailable { status: 503 }, Problem::Unavailable),
            (Failure::Failed, Problem::Unavailable),
            (Failure::Silence, Problem::Unavailable),
        ] {
            let mut session = processing();
            assert_eq!(session.answer(1, failure.into()), [Effect::Report(failure)]);
            // It stays until the user does something about it.
            assert_eq!(session.widget(), error(problem));
            session.on_notice_seen(1);
            session.on_done_seen(1);
            assert!(!session.can_cancel());
            assert_eq!(session.gesture(cancelled(CancelledBy::Esc)), []);
            assert_eq!(session.widget(), error(problem));
            assert!(session.has_kept_audio());

            assert_eq!(session.gesture(STARTED), started(2));
            assert_eq!(session.widget(), WidgetState::Recording);
        }
    }

    #[test]
    fn a_text_without_the_limpeza_is_inserted_with_a_warning() {
        let mut session = processing();
        let answer = Answer::Text {
            text: DictatedText("é olá".into()),
            warnings: vec![Warning::InsertedWithoutCleanup],
        };
        assert_eq!(
            session.answer(1, answer),
            [
                Effect::Warn(Warning::InsertedWithoutCleanup),
                Effect::Insert {
                    id: 1,
                    window: WINDOW,
                    origin: origin(),
                    text: DictatedText("é olá".into())
                }
            ]
        );
    }

    #[test]
    fn an_empty_text_is_not_inserted_and_says_that_nothing_was_heard() {
        let mut session = processing();
        assert_eq!(
            session.answer(1, text("")),
            [Effect::DeleteAudio(1), Effect::KeepNotice(1)]
        );
        assert_eq!(session.widget(), notice(Notice::NothingHeard));
        assert_eq!(session.gesture(STARTED), started(2));
    }

    #[test]
    fn a_microphone_that_fails_ends_the_ditado() {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.on_recording_failed(1);
        assert!(!session.is_recording());
        assert_eq!(session.widget(), error(Problem::Microphone));
        assert_eq!(session.gesture(finished(FinishedBy::Hold)), []);

        session.gesture(STARTED);
        session.gesture(finished(FinishedBy::Hold));
        session.on_recording_failed(2);
        assert_eq!(session.gesture(STARTED), started(3));
    }

    #[test]
    fn a_recording_that_was_not_kept_is_not_blamed_on_the_microphone() {
        let mut session = failed();
        session.gesture(STARTED);
        session.on_recording_started(2, OPENED);
        session.gesture(finished(FinishedBy::Hold));
        assert_eq!(session.on_recording_lost(2), [Effect::TellCoreCancelled(2)]);
        assert_eq!(session.widget(), error(Problem::RecordingFailed));
        assert_eq!(session.on_origin(2, Err(Refusal::Password)), []);
        // There is no button for it.
        assert_eq!(session.on_error_action(), []);
        assert_eq!(session.widget(), error(Problem::RecordingFailed));
        // The audio of the older failure is still there.
        assert_eq!(session.on_discard(), []);
        assert_eq!(session.widget(), WidgetState::Fab);
        assert_eq!(session.on_retry(), [ask(3, 1, DURATION)]);
    }

    /// The disk was full before the end of its first recording.
    fn cut() -> Session {
        let mut session = recording();
        session.on_finish();
        session.on_end_missing(1);
        assert_eq!(
            session.on_recorded(1, DURATION, VOICE),
            [ask(1, 1, DURATION)]
        );
        session
    }

    #[test]
    fn the_user_knows_when_the_end_of_the_speech_is_missing() {
        let (inserted, copied) = (Outcome::Inserted, Outcome::Refused(Refusal::NotEditable));
        let unavailable = Notice::CleanupUnavailable;
        for (outcome, warnings, expected) in [
            (&inserted, vec![], vec![Notice::EndMissing]),
            (
                &inserted,
                vec![Warning::CleanupUnavailable],
                vec![Notice::EndMissing, unavailable],
            ),
            (&copied, vec![], vec![Notice::Copied, Notice::EndMissing]),
            (
                &copied,
                vec![Warning::CleanupUnavailable],
                vec![Notice::Copied, Notice::EndMissing, unavailable],
            ),
        ] {
            let mut session = cut();
            // It is not forgotten in a retry.
            session.answer(1, Failure::NoConnection.into());
            session.on_retry();
            let text = DictatedText("Olá!".into());
            session.answer(2, Answer::Text { text, warnings });
            session.on_inserted(2, Ok(outcome.clone()));
            session.on_copied(2, true);
            for expected in expected {
                assert_eq!(session.widget(), notice(expected));
                session.on_notice_seen(2);
            }
            assert_eq!(session.widget(), WidgetState::Idle);
        }

        let mut session = cut();
        session.answer(1, text(""));
        assert_eq!(session.widget(), notice(Notice::NothingHeard));
        session.on_notice_seen(1);
        assert_eq!(session.widget(), notice(Notice::EndMissing));

        // Nor is it said of the next one.
        record_another(&mut session);
        session.answer(2, text("Olá!"));
        session.on_inserted(2, Ok(Outcome::Inserted));
        assert_eq!(session.widget(), WidgetState::Done);
    }

    #[test]
    fn a_recording_that_broke_with_no_speech_in_it_failed_and_was_not_silent() {
        for (ms, loudness_db) in [(100, VOICE), (4_200, -100)] {
            let mut session = recording();
            session.on_finish();
            session.on_end_missing(1);
            assert_eq!(
                session.on_recorded(1, Duration::from_millis(ms), loudness_db),
                [Effect::DeleteAudio(1), Effect::TellCoreCancelled(1)]
            );
            assert_eq!(session.widget(), error(Problem::RecordingFailed));
        }
    }

    /// The audio of its first Ditado is kept, and the error is on the screen.
    fn failed() -> Session {
        let mut session = processing();
        session.on_settings(true, true);
        session.answer(1, Failure::NoConnection.into());
        session
    }

    /// The second Ditado of a session, up to the core.
    fn record_another(session: &mut Session) {
        assert_eq!(session.gesture(STARTED), started(2));
        session.on_recording_started(2, OPENED);
        session.on_origin(2, origin());
        session.gesture(finished(FinishedBy::Hold));
        assert_eq!(
            session.on_recorded(2, DURATION, VOICE),
            [ask(2, 2, DURATION)]
        );
    }

    #[test]
    fn a_retry_sends_the_same_audio_and_inserts_into_the_field_of_origin() {
        let mut session = failed();
        assert_eq!(session.on_error_action(), [ask(2, 1, DURATION)]);
        assert_eq!(session.widget(), PROCESSING);
        assert!(session.can_cancel());
        assert!(session.has_kept_audio());
        assert_eq!(
            session.answer(2, text("Olá!")),
            [Effect::Insert {
                id: 2,
                window: WINDOW,
                origin: origin(),
                text: DictatedText("Olá!".into())
            }]
        );
        assert!(session.on_pasting(2));
        assert_eq!(
            session.on_inserted(2, Ok(Outcome::Inserted)),
            [
                Effect::DeleteAudio(1),
                Effect::KeepDone(2),
                observe(2, "Olá!")
            ]
        );
        assert!(!session.has_kept_audio());
        assert_eq!(session.on_retry(), []);
        assert_eq!(session.widget(), WidgetState::Done);
        session.on_done_seen(2);
        assert_eq!(session.widget(), WidgetState::Fab);
    }

    #[test]
    fn a_retry_whose_field_is_gone_leaves_the_text_in_the_clipboard() {
        let mut session = failed();
        session.on_retry();
        session.answer(2, text("Olá!"));
        let id = 2;
        assert_eq!(
            session.on_inserted(2, Ok(Outcome::Refused(Refusal::FocusChanged))),
            [Effect::Copy {
                id,
                text: DictatedText("Olá!".into())
            }]
        );
        // Not before it is there.
        assert!(session.has_kept_audio());
        assert_eq!(
            session.on_copied(2, true),
            [Effect::DeleteAudio(1), Effect::KeepNotice(2)]
        );
        assert!(!session.has_kept_audio());
        assert_eq!(session.widget(), notice(Notice::Copied));
    }

    #[test]
    fn a_retry_that_fails_again_keeps_the_same_audio_and_shows_the_new_error() {
        let mut session = failed();
        session.on_retry();
        assert_eq!(
            session.answer(2, Failure::KeyRefused.into()),
            [Effect::Report(Failure::KeyRefused)]
        );
        assert_eq!(session.widget(), error(Problem::KeyRefused));
        assert_eq!(session.on_retry(), [ask(3, 1, DURATION)]);
    }

    #[test]
    fn a_retry_that_is_cancelled_goes_back_to_the_error_with_its_audio() {
        for cancel in CANCELS {
            for has_text in [false, true] {
                let mut session = failed();
                session.on_retry();
                if has_text {
                    session.answer(2, text("Olá!"));
                }
                assert_eq!(cancel(&mut session), [Effect::TellCoreCancelled(2)]);
                assert_eq!(session.widget(), error(Problem::NoConnection));
                assert!(!session.on_pasting(2));
                assert_eq!(session.answer(2, text("Tarde.")), []);
                assert_eq!(session.on_retry(), [ask(3, 1, DURATION)]);
            }
        }
    }

    #[test]
    fn a_retry_in_which_groq_hears_no_words_ends_with_the_audio_deleted() {
        let mut session = failed();
        session.on_retry();
        assert_eq!(
            session.answer(2, text("")),
            [Effect::DeleteAudio(1), Effect::KeepNotice(2)]
        );
        assert_eq!(session.widget(), notice(Notice::NothingHeard));
        assert!(!session.has_kept_audio());
    }

    #[test]
    fn what_comes_late_from_the_failed_ditado_does_not_reach_its_retry() {
        let mut session = processing();
        session.answer(1, Failure::Silence.into());
        assert_eq!(session.answer(1, text("Tarde.")), []);
        session.on_retry();
        assert_eq!(session.answer(1, text("Tarde.")), []);
        assert_eq!(session.answer(1, Failure::Silence.into()), []);
        assert_eq!(session.widget(), PROCESSING);
        assert_eq!(session.answer(2, text("Olá!")).len(), 1);
    }

    /// Checks that it waits for that, and lets the time of it pass.
    #[track_caller]
    fn let_pass(session: &mut Session, step: Step) -> Vec<Effect> {
        let id = session.id;
        assert_eq!(session.awaits(), Some(Wait { id, step }));
        session.on_deadline(Wait { id, step }, ANSWERED)
    }

    #[test]
    fn a_microphone_that_never_opens_ends_the_ditado() {
        let mut session = Session::default();
        session.gesture(STARTED);
        assert_eq!(
            let_pass(&mut session, Step::Microphone),
            [
                Effect::ReportNoAnswer(Step::Microphone),
                Effect::DiscardRecording(1)
            ]
        );
        assert_eq!(session.widget(), error(Problem::Microphone));
        // It opens after all.
        assert_eq!(
            session.on_recording_started(1, OPENED),
            [Effect::DiscardRecording(1)]
        );
        assert_eq!(session.widget(), error(Problem::Microphone));
        assert_eq!(session.gesture(STARTED), started(2));
    }

    #[test]
    fn a_recording_that_never_ends_ends_the_ditado() {
        let mut session = recording();
        assert_eq!(session.awaits(), None);
        session.on_finish();
        assert_eq!(
            let_pass(&mut session, Step::Recording),
            [
                Effect::ReportNoAnswer(Step::Recording),
                Effect::DiscardRecording(1),
                Effect::TellCoreCancelled(1)
            ]
        );
        assert_eq!(session.widget(), error(Problem::RecordingFailed));
        assert_eq!(
            session.on_recorded(1, DURATION, VOICE),
            [Effect::DeleteAudio(1)]
        );
        assert_eq!(session.gesture(STARTED), started(2));
    }

    #[test]
    fn a_field_of_origin_that_is_never_known_does_not_hold_the_ditado() {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.on_recording_started(1, OPENED);
        session.on_finish();
        session.on_recorded(1, DURATION, VOICE);
        assert_eq!(
            let_pass(&mut session, Step::Origin),
            [
                Effect::ReportNoAnswer(Step::Origin),
                Effect::CheckForPassword(1)
            ]
        );
        session.on_password_check(1, false);
        let effects = session.answer(1, text("Olá!"));
        let [Effect::Insert { origin, .. }] = &effects[..] else {
            panic!("{effects:?}");
        };
        assert_eq!(*origin, Err(Refusal::NotResponding));
    }

    #[test]
    fn a_last_look_at_the_field_that_never_ends_does_not_hold_the_ditado() {
        let mut session = without_origin();
        assert_eq!(
            let_pass(&mut session, Step::PasswordCheck),
            [
                Effect::ReportNoAnswer(Step::PasswordCheck),
                ask(1, 1, DURATION)
            ]
        );
    }

    #[test]
    fn the_core_is_asked_once_even_if_the_field_is_known_too_late() {
        let mut session = Session::default();
        session.gesture(STARTED);
        session.on_recording_started(1, OPENED);
        session.on_finish();
        session.on_recorded(1, DURATION, VOICE);
        let_pass(&mut session, Step::Origin);
        assert_eq!(session.on_origin(1, origin()), []);
        let_pass(&mut session, Step::PasswordCheck);
        assert_eq!(session.on_origin(1, origin()), []);
        assert_eq!(session.on_password_check(1, false), []);

        // Its text must still not go anywhere.
        assert_eq!(
            session.on_password_check(1, true),
            [
                Effect::DeleteAudio(1),
                Effect::TellCoreCancelled(1),
                Effect::KeepNotice(1)
            ]
        );
        assert_eq!(session.widget(), notice(Notice::PasswordField));
    }

    #[test]
    fn a_core_that_never_answers_leaves_the_audio_for_a_retry() {
        let mut session = processing();
        assert_eq!(
            let_pass(&mut session, Step::Answer),
            [
                Effect::ReportNoAnswer(Step::Answer),
                // Or a late text would still go to the Histórico.
                Effect::TellCoreCancelled(1),
                Effect::Report(Failure::Silence)
            ]
        );
        assert_eq!(session.widget(), error(Problem::Unavailable));
        assert_eq!(session.on_retry(), [ask(2, 1, DURATION)]);
        // It has a time of its own.
        let_pass(&mut session, Step::Answer);
        assert_eq!(session.widget(), error(Problem::Unavailable));
    }

    #[test]
    fn a_text_whose_insertion_never_ends_is_copied() {
        for is_pasting in [false, true] {
            let mut session = inserting();
            if is_pasting {
                session.on_pasting(1);
            }
            assert_eq!(
                let_pass(&mut session, Step::Insertion),
                [
                    Effect::ReportNoAnswer(Step::Insertion),
                    Effect::Report(Failure::InsertionDied),
                    copy("Olá!")
                ]
            );
            // It goes on after all, and may still ask.
            assert!(!session.on_pasting(1));
            assert_eq!(session.on_inserted(1, Ok(Outcome::Inserted)), []);
            session.on_copied(1, true);
            assert_eq!(session.widget(), notice(Notice::Copied));
        }
    }

    #[test]
    fn a_copy_that_never_ends_leaves_the_audio_for_a_retry() {
        let mut session = inserting();
        session.on_inserted(1, Ok(Outcome::Refused(Refusal::NotEditable)));
        assert_eq!(
            let_pass(&mut session, Step::Copy),
            [Effect::ReportNoAnswer(Step::Copy)]
        );
        assert_eq!(session.widget(), error(Problem::TextLost));
        assert!(!session.takes_esc());
        assert_eq!(session.on_copied(1, true), []);
        assert_eq!(session.on_retry(), [ask(2, 1, DURATION)]);
    }

    #[test]
    fn a_deadline_that_is_late_does_not_reach_what_the_ditado_waits_for_now() {
        type Next = fn(&mut Session);
        // Each one gets to where the Ditado waits for the next step.
        const ROAD: [(Step, Next); 7] = [
            (Step::Microphone, |session| {
                session.on_recording_started(1, OPENED);
                session.on_finish();
            }),
            (Step::Recording, |session| {
                session.on_recorded(1, DURATION, VOICE);
            }),
            (Step::Origin, |session| {
                session.on_origin(1, Err(Refusal::NotEditable));
            }),
            (Step::PasswordCheck, |session| {
                session.on_password_check(1, false);
            }),
            (Step::Answer, |session| {
                session.answer(1, text("Olá!"));
            }),
            (Step::Insertion, |session| {
                session.on_inserted(1, Ok(Outcome::Refused(Refusal::NotEditable)));
            }),
            (Step::Copy, |session| {
                session.on_copied(1, true);
            }),
        ];
        let mut session = Session::default();
        assert_eq!(session.awaits(), None);
        session.gesture(STARTED);
        let mut passed = vec![];
        for (step, next) in ROAD {
            let current = Some(Wait { id: 1, step });
            assert_eq!(session.awaits(), current);
            for late in &passed {
                assert_eq!(session.on_deadline(*late, ANSWERED), []);
                assert_eq!(session.awaits(), current);
            }
            passed.extend(current);
            next(&mut session);
        }
        assert_eq!(session.awaits(), None);
        for late in passed {
            assert_eq!(session.on_deadline(late, ANSWERED), []);
        }
        assert_eq!(session.widget(), notice(Notice::Copied));

        // Nor does it reach the next Ditado, in the same step.
        session.gesture(STARTED);
        let step = Step::Microphone;
        assert_eq!(session.on_deadline(Wait { id: 1, step }, ANSWERED), []);
        assert_eq!(session.widget(), WidgetState::Recording);
    }

    #[test]
    fn no_deadline_cuts_off_something_that_would_still_answer() {
        const LINE: Duration = Duration::from_millis(log_file::TURN_LIMIT_MS as u64);
        let retry = insertion::RETRY_INTERVAL;
        let field = insertion::FIELD_LIMIT + retry + desktop::FIELD_READ_LIMIT;
        let clipboard = |limit| limit + clipboard::RETRY_INTERVAL;
        let insertion = insertion::RELEASE_LIMIT
            + retry
            + field
            + clipboard(desktop::CLIPBOARD_LIMIT)
            + desktop::FIELD_READ_LIMIT
            + insertion::CONFIRMATION_LIMIT
            + retry
            + desktop::FIELD_READ_LIMIT
            + clipboard(desktop::CLIPBOARD_LIMIT);
        // Those of the core: `TRANSCRIPTION_TIMEOUT_MS` in `transcription.ts`, for
        // two models in each of two transcriptions, and `timeLimitMs` in `cleanup.ts`.
        let cleanup = Duration::from_secs(3) + (LONGEST_RECORDING - Duration::from_secs(30)) / 30;
        let answer = Duration::from_secs(15) * 2 * 2 + cleanup;
        for (step, longest) in [
            (Step::Recording, Step::Microphone.limit() + LINE * 4),
            (Step::Origin, field),
            (Step::PasswordCheck, desktop::FIELD_READ_LIMIT),
            (Step::Answer, answer),
            (Step::Insertion, insertion + LINE * 5),
            (Step::Copy, clipboard(desktop::COPY_LIMIT) + LINE * 3),
        ] {
            let slack = step.limit().saturating_sub(longest);
            assert!(slack >= Duration::from_secs(1), "{step:?}: {longest:?}");
        }
    }

    #[test]
    fn a_retry_only_begins_when_no_ditado_is_going_on() {
        let mut session = failed();
        session.on_retry();
        assert_eq!(session.on_retry(), []);
        assert_eq!(session.on_error_action(), []);
        assert_eq!(session.on_discard(), []);
        assert_eq!(session.gesture(STARTED), []);
        assert_eq!(session.on_fab_click(WINDOW, Some(true)), []);
        assert_eq!(session.widget(), PROCESSING);

        let mut session = failed();
        session.gesture(STARTED);
        assert_eq!(session.on_retry(), []);
        assert!(session.is_recording());
        assert_eq!(Session::default().on_retry(), []);
    }

    #[test]
    fn a_ditado_that_is_cancelled_over_an_error_goes_back_to_it() {
        for cancel in [
            // As Ctrl+Win with an arrow, which is a shortcut of Windows.
            |session: &mut Session| session.gesture(cancelled(CancelledBy::OtherKey)),
            CANCELS[0],
            CANCELS[1],
        ] {
            let mut session = failed();
            // As many times as the user does it.
            for id in [2, 3] {
                session.gesture(STARTED);
                assert_eq!(session.widget(), WidgetState::Recording);
                assert_eq!(
                    cancel(&mut session),
                    [Effect::DiscardRecording(id), Effect::TellCoreCancelled(id)]
                );
                assert_eq!(session.widget(), error(Problem::NoConnection));
            }
            assert_eq!(session.on_error_action(), [ask(4, 1, DURATION)]);
        }

        // Also one without an audio.
        let mut session = Session::default();
        session.gesture(STARTED);
        session.on_recording_failed(1);
        session.gesture(STARTED);
        session.on_cancel();
        assert_eq!(session.widget(), error(Problem::Microphone));
        assert_eq!(session.on_error_action(), [Effect::OpenMicrophoneSettings]);
        // It is no longer over an error.
        session.gesture(STARTED);
        session.on_cancel();
        assert_eq!(session.widget(), WidgetState::Idle);
    }

    #[test]
    fn the_time_in_an_error_goes_on_after_a_ditado_that_was_cancelled_over_it() {
        let failure = Failure::RateLimited {
            retry_after_seconds: Some(121),
        };
        let mut session = processing();
        session.answer(1, failure.into());
        session.gesture(STARTED);
        let at = ANSWERED + Duration::from_secs(1);
        assert_eq!(
            session.on_cancel(),
            [
                Effect::DiscardRecording(2),
                Effect::TellCoreCancelled(2),
                Effect::WakeAt { id: 2, at }
            ]
        );
        session.on_time(2, ANSWERED + Duration::from_secs(70));
        let minutes = Some(1);
        assert_eq!(session.widget(), error(Problem::RateLimited { minutes }));
    }

    #[test]
    fn a_new_ditado_that_is_not_concluded_leaves_the_kept_audio_for_a_retry() {
        type End = fn(&mut Session) -> Vec<Effect>;
        const ENDS: [End; 8] = [
            Session::on_cancel,
            |session| session.on_origin(2, Err(Refusal::Password)),
            |session| session.on_recording_failed(2),
            |session| {
                session.on_finish();
                session.on_cancel()
            },
            |session| {
                session.on_finish();
                session.on_recorded(2, Duration::from_millis(100), VOICE)
            },
            |session| {
                session.on_finish();
                session.on_recorded(2, DURATION, -100)
            },
            |session| {
                session.on_origin(2, origin());
                session.on_finish();
                session.on_recorded(2, DURATION, VOICE);
                session.answer(2, text(""))
            },
            |session| {
                session.on_origin(2, origin());
                session.on_finish();
                session.on_recorded(2, DURATION, VOICE);
                session.answer(2, text("Olá!"));
                session.on_cancel()
            },
        ];
        for end in ENDS {
            let mut session = failed();
            session.gesture(STARTED);
            let effects = end(&mut session);
            assert!(!effects.contains(&Effect::DeleteAudio(1)), "{effects:?}");
            assert!(session.has_kept_audio());
            let retry = session.on_retry();
            assert_eq!(retry, [ask(3, 1, DURATION)]);
            // Into the field of the first one.
            let effects = session.answer(3, text("Olá!"));
            let [Effect::Insert { origin, .. }] = &effects[..] else {
                panic!("{effects:?}");
            };
            assert_eq!(*origin, self::origin());
        }
    }

    #[test]
    fn a_new_ditado_that_is_concluded_deletes_the_kept_audio() {
        let mut session = failed();
        record_another(&mut session);
        session.answer(2, text("Olá!"));
        assert!(session.has_kept_audio());
        assert_eq!(
            session.on_inserted(2, Ok(Outcome::Inserted)),
            [
                Effect::DeleteAudio(2),
                Effect::DeleteAudio(1),
                Effect::KeepDone(2),
                observe(2, "Olá!")
            ]
        );
        assert!(!session.has_kept_audio());

        let mut session = failed();
        record_another(&mut session);
        session.answer(2, text("Olá!"));
        session.on_inserted(2, Ok(Outcome::Refused(Refusal::NoWindow)));
        assert_eq!(
            session.on_copied(2, true),
            [
                Effect::DeleteAudio(2),
                Effect::DeleteAudio(1),
                Effect::KeepNotice(2)
            ]
        );
        assert!(!session.has_kept_audio());
    }

    #[test]
    fn only_the_audio_of_the_last_failure_is_kept() {
        let failure = Failure::Unavailable { status: 503 };
        let mut session = failed();
        record_another(&mut session);
        assert_eq!(
            session.answer(2, failure.into()),
            [Effect::Report(failure), Effect::DeleteAudio(1)]
        );
        assert_eq!(session.widget(), error(Problem::Unavailable));
        assert_eq!(session.on_retry(), [ask(3, 2, DURATION)]);
    }

    #[test]
    fn a_text_that_is_nowhere_leaves_its_audio_for_a_retry() {
        let mut session = failed();
        record_another(&mut session);
        session.answer(2, text("Olá!"));
        session.on_inserted(2, Ok(Outcome::Refused(Refusal::NoWindow)));
        assert_eq!(session.on_copied(2, false), [Effect::DeleteAudio(1)]);
        assert_eq!(session.widget(), error(Problem::TextLost));
        assert_eq!(session.on_error_action(), [ask(3, 2, DURATION)]);
    }

    #[test]
    fn discarding_the_error_deletes_its_audio() {
        let mut session = failed();
        assert_eq!(session.on_discard(), [Effect::DeleteAudio(1)]);
        assert_eq!(session.widget(), WidgetState::Fab);
        assert!(!session.has_kept_audio());
        assert_eq!(session.on_retry(), []);
        assert_eq!(session.on_discard(), []);
    }

    #[test]
    fn a_key_that_does_not_work_leads_to_the_settings_and_the_audio_stays() {
        for failure in [Failure::KeyRefused, Failure::KeyMissing] {
            let mut session = processing();
            session.answer(1, failure.into());
            assert_eq!(session.on_error_action(), [Effect::OpenKeySettings]);
            assert_eq!(session.widget(), WidgetState::Idle);
            assert_eq!(session.on_retry(), [ask(2, 1, DURATION)]);
        }
    }

    #[test]
    fn a_microphone_that_does_not_open_leads_to_the_settings_of_windows() {
        // Also if the keys were released before it failed.
        for is_released in [false, true] {
            let mut session = failed();
            session.gesture(STARTED);
            if is_released {
                session.gesture(finished(FinishedBy::Hold));
            }
            session.on_recording_failed(2);
            assert_eq!(session.widget(), error(Problem::Microphone));
            assert_eq!(session.on_origin(2, Err(Refusal::Password)), []);
            assert_eq!(session.on_error_action(), [Effect::OpenMicrophoneSettings]);
            assert_eq!(session.widget(), WidgetState::Fab);
        }
    }

    #[test]
    fn discarding_the_error_of_the_microphone_leaves_the_audio_of_an_older_failure() {
        let mut session = failed();
        session.gesture(STARTED);
        session.on_recording_failed(2);
        assert_eq!(session.on_discard(), []);
        assert_eq!(session.widget(), WidgetState::Fab);
        assert_eq!(session.on_retry(), [ask(3, 1, DURATION)]);
    }

    #[test]
    fn the_time_until_the_usage_is_back_is_counted_down_in_minutes() {
        let in_minutes = |minutes| error(Problem::RateLimited { minutes });
        let answered = |ms| ANSWERED + Duration::from_millis(ms);
        let failure = Failure::RateLimited {
            retry_after_seconds: Some(121),
        };
        let mut session = processing();
        assert_eq!(
            session.answer(1, failure.into()),
            [Effect::Report(failure), wake(answered(1_000))]
        );
        assert_eq!(session.widget(), in_minutes(Some(3)));
        assert_eq!(
            session.on_time(1, answered(1_010)),
            [wake(answered(61_000))]
        );
        assert_eq!(session.widget(), in_minutes(Some(2)));

        // A cancelled retry goes back to a time that may no longer be right.
        session.on_retry();
        assert_eq!(session.on_time(1, answered(61_000)), []);
        let id = 2;
        let at = answered(61_000);
        assert_eq!(
            session.on_cancel(),
            [Effect::TellCoreCancelled(2), Effect::WakeAt { id, at }]
        );
        let at = answered(121_000);
        assert_eq!(
            session.on_time(2, answered(70_000)),
            [Effect::WakeAt { id, at }]
        );
        assert_eq!(session.widget(), in_minutes(Some(1)));
        // Nothing is tried again by itself.
        assert_eq!(session.on_time(2, answered(121_000)), []);
        assert_eq!(session.widget(), in_minutes(None));
        assert_eq!(session.on_time(2, answered(200_000)), []);
        assert!(session.has_kept_audio());
    }

    fn without_cleanup(warnings: &[Warning]) -> Session {
        let mut session = processing();
        let text = DictatedText("é olá".into());
        let warnings = warnings.to_vec();
        session.answer(1, Answer::Text { text, warnings });
        session
    }

    #[test]
    fn a_text_that_went_in_without_the_limpeza_ends_with_a_notice_that_goes_away() {
        let (inserted, unavailable) =
            (Warning::InsertedWithoutCleanup, Warning::CleanupUnavailable);
        for (warnings, expected) in [
            (vec![inserted], Notice::InsertedWithoutCleanup),
            // It says that too.
            (vec![inserted, unavailable], Notice::CleanupUnavailable),
        ] {
            let mut session = without_cleanup(&warnings);
            assert_eq!(session.widget(), PROCESSING);
            assert_eq!(
                session.on_inserted(1, Ok(Outcome::Inserted)),
                [
                    Effect::DeleteAudio(1),
                    Effect::KeepNotice(1),
                    observe(1, "é olá")
                ]
            );
            assert_eq!(session.widget(), notice(expected));
            assert_eq!(session.on_notice_seen(1), []);
            assert_eq!(session.widget(), WidgetState::Idle);
        }
    }

    #[test]
    fn a_copied_text_is_not_said_to_be_inserted_but_the_daily_notice_is_not_lost() {
        let (inserted, unavailable) =
            (Warning::InsertedWithoutCleanup, Warning::CleanupUnavailable);
        let refused = Outcome::Refused(Refusal::NotEditable);

        let mut session = without_cleanup(&[inserted]);
        session.on_inserted(1, Ok(refused.clone()));
        session.on_copied(1, true);
        assert_eq!(session.widget(), notice(Notice::CopiedWithoutCleanup));
        assert_eq!(session.on_notice_seen(1), []);
        assert_eq!(session.widget(), WidgetState::Idle);

        let mut session = without_cleanup(&[inserted, unavailable]);
        session.on_inserted(1, Ok(refused));
        session.on_copied(1, true);
        assert_eq!(session.widget(), notice(Notice::Copied));
        assert_eq!(session.on_notice_seen(1), [Effect::KeepNotice(1)]);
        assert_eq!(session.widget(), notice(Notice::CleanupUnavailable));
        assert_eq!(session.on_notice_seen(1), []);
        assert_eq!(session.widget(), WidgetState::Idle);
    }

    #[test]
    fn a_warning_is_only_about_its_own_ditado() {
        let mut session = without_cleanup(&[Warning::InsertedWithoutCleanup]);
        session.on_cancel();
        record_another(&mut session);
        session.answer(2, text("Olá!"));
        session.on_inserted(2, Ok(Outcome::Inserted));
        assert_eq!(session.widget(), WidgetState::Done);
    }

    #[test]
    fn what_comes_late_does_not_reach_the_next_ditado() {
        let mut session = processing();
        session.answer(1, Failure::Silence.into());
        session.gesture(STARTED);

        assert_eq!(session.answer(1, text("Tarde.")), []);
        assert_eq!(
            session.on_recorded(1, DURATION, VOICE),
            [Effect::DeleteAudio(1)]
        );
        session.on_recording_failed(1);
        assert_eq!(session.on_inserted(1, Err(Failure::InsertionDied)), []);
        assert!(!session.on_pasting(1));
        assert!(session.is_recording());
    }

    #[test]
    fn the_answers_of_the_webview_are_understood() {
        let results = include_str!("../../../../packages/core/wire/dictation-result.json");
        let mut results: BTreeMap<String, Answer> = serde_json::from_str(results).unwrap();
        let without_result = include_str!("../../wire/dictation-answer.json");
        let without_result: BTreeMap<String, Answer> =
            serde_json::from_str(without_result).unwrap();
        results.extend(without_result);
        let expected = [
            ("failed", Failure::Failed.into()),
            ("key-missing", Failure::KeyMissing.into()),
            ("key-refused", Failure::KeyRefused.into()),
            ("no-connection", Failure::NoConnection.into()),
            (
                "rate-limited",
                Failure::RateLimited {
                    retry_after_seconds: Some(120),
                }
                .into(),
            ),
            (
                "text",
                Answer::Text {
                    text: DictatedText("Olá! Tudo certo?".into()),
                    warnings: vec![Warning::InsertedWithoutCleanup],
                },
            ),
            ("unavailable", Failure::Unavailable { status: 503 }.into()),
        ];
        assert_eq!(
            results,
            expected
                .map(|(name, answer)| (name.to_owned(), answer))
                .into()
        );
    }

    #[test]
    fn every_warning_of_the_core_is_understood() {
        let case =
            include_str!("../../../../packages/core/cases/cleanup-reserve-also-not-found.json");
        let mut case: serde_json::Value = serde_json::from_str(case).unwrap();
        let result = case["expect"]["result"]["value"].take();
        let Answer::Text { warnings, .. } = serde_json::from_value(result).unwrap() else {
            panic!("no text");
        };
        assert_eq!(
            warnings,
            [Warning::InsertedWithoutCleanup, Warning::CleanupUnavailable]
        );
    }

    #[test]
    fn the_limits_of_a_ditado_are_those_of_android() {
        let ms = |limit: Duration| serde_json::json!(limit.as_millis());
        assert_same(
            include_str!("../../../../packages/core/wire/dictation-limits.json"),
            [
                ("longestRecordingMs", ms(LONGEST_RECORDING)),
                ("countdownMs", ms(COUNTDOWN)),
                ("shortestRecordingMs", ms(SHORTEST_RECORDING)),
                ("silenceThresholdDb", SILENCE_THRESHOLD_DB.into()),
            ],
        );
    }

    #[test]
    fn a_dictated_text_is_not_in_what_gets_logged() {
        let mut session = processing();
        let logged = format!("{:?}", session.answer(1, text("segredo")));
        assert!(!logged.contains("segredo"), "{logged}");
    }
}
