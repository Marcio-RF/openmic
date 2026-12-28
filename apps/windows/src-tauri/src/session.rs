//! What a Ditado does, from the gesture that starts it to the text in the field.
//!
//! This is pure logic: each event gives the effects that `dictation.rs` carries
//! out. An effect that takes long comes back later as another event. What the
//! Widget shows is no effect: it follows from where the Ditado is, in `widget`.

use std::{fmt, time::Duration};

use serde::{Deserialize, Serialize};

use crate::{
    gesture::{CancelledBy, Gesture},
    insertion::{Origin, Outcome, Refusal, Window},
};

/// The longest recording. The Ditado goes on with what was said until then.
const LONGEST_RECORDING: Duration = Duration::from_secs(5 * 60);
/// How long before that the Widget begins to count down.
const COUNTDOWN: Duration = Duration::from_secs(30);

/// A shorter recording has no word in it.
const SHORTEST_RECORDING: Duration = Duration::from_millis(500);
/// A recording that is not even this loud, in dBFS, is taken as silence. The
/// noise of a quiet room is at about -60, and someone who speaks low at -45, or
/// at -51 if only one of the two channels of the microphone works.
///
/// Lower it if a Ditado of someone who speaks low ends in "nothing heard": the
/// log has how loud each discarded recording was. Raise it only if silence gets
/// to Groq, and never up to the low voices: a lost Ditado is worse than a
/// request in vain.
const SILENCE_THRESHOLD_DB: i16 = -55;

/// Tells one Ditado from another, so that nothing late reaches the next one.
pub type Id = u64;

#[derive(Debug, PartialEq, Eq)]
pub enum Effect {
    /// There is no key: the user has to give one.
    OpenKeySettings,
    /// Comes back as `on_recording_started` or `on_recording_failed`.
    StartRecording(Id),
    /// Looks for the field where the user is. Comes back as `on_origin`, always.
    FindOrigin {
        id: Id,
        window: Option<Window>,
    },
    /// Comes back as `on_recorded` or `on_recording_failed`.
    StopRecording(Id),
    /// Nothing of it is kept.
    DiscardRecording(Id),
    TellCoreStarted(Id),
    /// Its text is no longer wanted.
    TellCoreCancelled(Id),
    /// Comes back as `on_answer`, always.
    AskCore {
        id: Id,
        duration: Duration,
    },
    DeleteAudio(Id),
    /// The recording was not worth asking the core. It goes to the log, to
    /// adjust `SILENCE_THRESHOLD_DB`.
    ReportNothingHeard {
        duration: Duration,
        loudness_db: i16,
    },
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
    /// Comes back as `on_copied`, always.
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
    PlaySound(Sound),
    /// The text goes in, but the user has to know this about it.
    Warn(Warning),
    /// The Ditado ended badly, for this reason. It goes to the log.
    Report(Failure),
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
    /// Nothing, for now.
    #[default]
    Idle,
    /// At rest, for the user to click.
    Fab,
    Recording,
    /// The last seconds of the longest recording.
    Ending {
        seconds_left: u64,
    },
    Processing,
    /// The text is in the field.
    Done,
    Notice {
        notice: Notice,
    },
}

/// Something that the user has to know, but not to act on. The Widget shows it
/// for a while: `Notice` in `src/native.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Notice {
    /// The text is in the clipboard, and not in a field.
    Copied,
    /// Not even in the clipboard.
    NotCopied,
    /// There is no Ditado in a password field.
    PasswordField,
    /// The recording was too short, or had no voice.
    NothingHeard,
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
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Warning {
    InsertedWithoutCleanup,
    CleanupUnavailable,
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
    /// The insertion panicked. The text may be in the field or not. The webview
    /// never says so.
    #[serde(skip)]
    InsertionDied,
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
    /// Whether the Widget is on the screen even at rest.
    has_fab: bool,
    is_silent: bool,
    /// When the recording gets to `LONGEST_RECORDING`, in the clock of the app.
    limit: Duration,
    /// `None` while it is still being looked for.
    origin: Option<Origin>,
    /// The end of a recording that waits for `origin`: that of a password field
    /// must not leave this PC.
    recorded: Option<Duration>,
    /// Kept from the answer of the core until it is in the field.
    text: Option<DictatedText>,
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum Phase {
    #[default]
    Idle,
    Recording {
        window: Option<Window>,
        /// Only during the `COUNTDOWN`.
        seconds_left: Option<u64>,
    },
    /// From the end of the recording to the answer of the core.
    Processing {
        window: Option<Window>,
    },
    /// The text is ready, and nothing was done with it yet.
    Inserting,
    /// Too late to cancel: the text is on its way to the field.
    Pasting,
    /// The text did not go in, and is on its way to the clipboard.
    Copying,
    /// For the user to see that it went well.
    Done,
    Notice(Notice),
}

impl Session {
    pub fn is_recording(&self) -> bool {
        matches!(self.phase, Phase::Recording { .. })
    }

    /// Whether Esc and the ✕ would do something. If so, Esc is only for the
    /// Ditado, and not for the app in focus.
    pub fn can_cancel(&self) -> bool {
        matches!(
            self.phase,
            Phase::Recording { .. } | Phase::Processing { .. } | Phase::Inserting
        )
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
            Phase::Processing { .. } | Phase::Inserting | Phase::Pasting | Phase::Copying => {
                WidgetState::Processing
            }
            Phase::Done => WidgetState::Done,
            Phase::Notice(notice) => WidgetState::Notice { notice },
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
    pub fn on_fab_click(
        &mut self,
        window: Option<Window>,
        has_key: impl FnOnce() -> bool,
    ) -> Vec<Effect> {
        match self.phase {
            Phase::Idle => self.start(window, has_key),
            _ => vec![],
        }
    }

    fn start(&mut self, window: Option<Window>, has_key: impl FnOnce() -> bool) -> Vec<Effect> {
        if !has_key() {
            return vec![Effect::OpenKeySettings];
        }
        self.id += 1;
        self.phase = Phase::Recording {
            window,
            seconds_left: None,
        };
        self.origin = None;
        self.recorded = None;
        let id = self.id;
        // The recording does not wait, or the first word could be lost.
        vec![
            Effect::StartRecording(id),
            Effect::FindOrigin { id, window },
        ]
    }

    /// Nothing, if the user does not want the sounds.
    fn play(&self, sound: Sound) -> Option<Effect> {
        (!self.is_silent).then_some(Effect::PlaySound(sound))
    }

    /// `window` is the one in front now. `has_key` is only asked when a Ditado
    /// would start.
    pub fn on_gesture(
        &mut self,
        gesture: Gesture,
        window: Option<Window>,
        has_key: impl FnOnce() -> bool,
    ) -> Vec<Effect> {
        match (gesture, self.phase) {
            (Gesture::Started { .. }, Phase::Idle | Phase::Done | Phase::Notice(_)) => {
                self.start(window, has_key)
            }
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
        let Phase::Recording { window, .. } = self.phase else {
            return vec![];
        };
        self.phase = Phase::Processing { window };
        let mut effects = vec![Effect::StopRecording(self.id)];
        effects.extend(self.play(Sound::RecordingFinished));
        effects
    }

    /// The ✕ of the Widget.
    pub fn on_cancel(&mut self) -> Vec<Effect> {
        if !self.can_cancel() {
            return vec![];
        }
        let id = self.id;
        self.text = None;
        match std::mem::take(&mut self.phase) {
            Phase::Recording { .. } => {
                vec![Effect::DiscardRecording(id), Effect::TellCoreCancelled(id)]
            }
            // If the audio is still to come, `on_recorded` deletes it.
            Phase::Processing { .. } => {
                vec![Effect::DeleteAudio(id), Effect::TellCoreCancelled(id)]
            }
            // The core is done, and `on_pasting` stops the insertion.
            _ => vec![],
        }
    }

    /// `now` is the time since any fixed moment, always the same one.
    pub fn on_time(&mut self, id: Id, now: Duration) -> Vec<Effect> {
        let Phase::Recording { window, .. } = self.phase_of(id) else {
            return vec![];
        };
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
        self.phase = Phase::Recording {
            window,
            seconds_left,
        };
        let at = self.limit - next;
        vec![Effect::WakeAt { id, at }]
    }

    /// `now` is as in `on_time`.
    pub fn on_recording_started(&mut self, id: Id, now: Duration) -> Vec<Effect> {
        match self.phase_of(id) {
            Phase::Recording { .. } => {
                let mut effects = vec![Effect::TellCoreStarted(id)];
                effects.extend(self.play(Sound::RecordingStarted));
                self.limit = now + LONGEST_RECORDING;
                effects.extend(self.on_time(id, now));
                effects
            }
            // It finished before the microphone opened.
            Phase::Processing { .. } => vec![Effect::TellCoreStarted(id)],
            _ => vec![],
        }
    }

    pub fn on_recording_failed(&mut self, id: Id) {
        if let Phase::Recording { .. } | Phase::Processing { .. } = self.phase_of(id) {
            self.phase = Phase::Idle;
        }
    }

    pub fn on_origin(&mut self, id: Id, origin: Origin) -> Vec<Effect> {
        let (Phase::Recording { .. } | Phase::Processing { .. }) = self.phase_of(id) else {
            return vec![];
        };
        if origin == Err(Refusal::Password) {
            let mut effects = self.on_cancel();
            effects.push(self.notify(Notice::PasswordField));
            return effects;
        }
        self.origin = Some(origin);
        match self.recorded.take() {
            Some(duration) => vec![Effect::AskCore { id, duration }],
            None => vec![],
        }
    }

    /// `loudness_db` is that of `Audio`.
    pub fn on_recorded(&mut self, id: Id, duration: Duration, loudness_db: i16) -> Vec<Effect> {
        match self.phase_of(id) {
            Phase::Processing { .. }
                if duration < SHORTEST_RECORDING || loudness_db < SILENCE_THRESHOLD_DB =>
            {
                let mut effects = self.on_cancel();
                effects.push(Effect::ReportNothingHeard {
                    duration,
                    loudness_db,
                });
                effects.push(self.notify(Notice::NothingHeard));
                effects
            }
            Phase::Processing { .. } if self.origin.is_none() => {
                self.recorded = Some(duration);
                vec![]
            }
            Phase::Processing { .. } => vec![Effect::AskCore { id, duration }],
            _ => vec![Effect::DeleteAudio(id)],
        }
    }

    pub fn on_answer(&mut self, id: Id, answer: Answer) -> Vec<Effect> {
        let Phase::Processing { window } = self.phase_of(id) else {
            return vec![];
        };
        self.phase = Phase::Idle;
        let mut effects = vec![Effect::DeleteAudio(id)];
        match answer {
            // There was a sound, but no words.
            Answer::Text { text, .. } if text.0.is_empty() => {
                effects.push(self.notify(Notice::NothingHeard));
            }
            Answer::Text { text, warnings } => {
                self.phase = Phase::Inserting;
                effects.extend(warnings.into_iter().map(Effect::Warn));
                self.text = Some(text.clone());
                effects.push(Effect::Insert {
                    id,
                    window,
                    // The core is only asked once it is known.
                    origin: self.origin.take().unwrap_or(Err(Refusal::NotResponding)),
                    text,
                });
            }
            Answer::Failure(failure) => effects.push(Effect::Report(failure)),
        }
        effects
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
            self.phase = Phase::Done;
            return vec![Effect::KeepDone(id)];
        }
        self.phase = Phase::Copying;
        let failure = end.err().map(Effect::Report);
        let copy = text.map(|text| Effect::Copy { id, text });
        failure.into_iter().chain(copy).collect()
    }

    pub fn on_copied(&mut self, id: Id, is_copied: bool) -> Vec<Effect> {
        if self.phase_of(id) != Phase::Copying {
            return vec![];
        }
        vec![self.notify(if is_copied {
            Notice::Copied
        } else {
            Notice::NotCopied
        })]
    }

    /// Shows a notice about the current Ditado, which is over.
    fn notify(&mut self, notice: Notice) -> Effect {
        self.phase = Phase::Notice(notice);
        Effect::KeepNotice(self.id)
    }

    pub fn on_notice_seen(&mut self, id: Id) -> Vec<Effect> {
        if let Phase::Notice(_) = self.phase_of(id) {
            self.phase = Phase::Idle;
        }
        vec![]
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
        gesture::{FinishedBy, Modifier},
        insertion::Doubt,
        wire::assert_variants,
    };

    const WINDOW: Option<Window> = Some(Window(7));
    const DURATION: Duration = Duration::from_millis(4200);
    /// How loud a normal voice is, in dBFS.
    const VOICE: i16 = -30;
    /// When the microphone opened, in the clock of the app.
    const OPENED: Duration = Duration::from_secs(1_000);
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
            Effect::StartRecording(id),
            Effect::FindOrigin { id, window: WINDOW },
        ]
    }

    fn copy(text: &str) -> Effect {
        Effect::Copy {
            id: 1,
            text: DictatedText(text.into()),
        }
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
            self.on_gesture(gesture, WINDOW, || true)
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
        session.on_answer(1, text("Olá!"));
        session
    }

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
            session.on_gesture(finished(FinishedBy::Hold), Some(Window(8)), || true),
            STOP
        );
        assert!(!session.is_recording());
        assert_eq!(
            session.on_recorded(1, DURATION, VOICE),
            [Effect::AskCore {
                id: 1,
                duration: DURATION
            }]
        );
        assert_eq!(
            session.on_answer(1, text("Olá!")),
            [
                Effect::DeleteAudio(1),
                Effect::Insert {
                    id: 1,
                    window: WINDOW,
                    origin: origin(),
                    text: DictatedText("Olá!".into())
                }
            ]
        );
        assert!(session.on_pasting(1));
        assert_eq!(
            session.on_inserted(1, Ok(Outcome::Inserted)),
            [Effect::KeepDone(1)]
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
            assert_eq!(session.on_recording_started(1, OPENED), []);
            assert_eq!(session.gesture(finished(FinishedBy::Hold)), []);
            assert_eq!(session.gesture(STARTED), started(2));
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
        assert_eq!(session.widget(), WidgetState::Processing);
        session.on_recorded(1, DURATION, VOICE);
        session.on_answer(1, text("Olá!"));
        assert_eq!(session.widget(), WidgetState::Processing);
        session.on_pasting(1);
        assert_eq!(session.widget(), WidgetState::Processing);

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
            (
                Outcome::Unconfirmed(Doubt::NotSeen),
                WidgetState::Processing,
            ),
            (
                Outcome::Refused(Refusal::NotEditable),
                WidgetState::Processing,
            ),
        ] {
            let mut session = inserting();
            session.on_inserted(1, Ok(outcome));
            assert_eq!(session.widget(), expected);
        }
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
            Outcome::Unconfirmed(Doubt::UnreadableTerminal),
        ] {
            let mut session = inserting();
            assert_eq!(session.on_inserted(1, Ok(outcome)), [copy("Olá!")]);
            assert!(!session.can_cancel());
            assert_eq!(session.gesture(STARTED), []);

            assert_eq!(session.on_copied(1, true), [Effect::KeepNotice(1)]);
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
        assert_eq!(session.on_copied(1, false), [Effect::KeepNotice(1)]);
        assert_eq!(session.widget(), notice(Notice::NotCopied));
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
        assert_eq!(session.on_recording_started(1, OPENED), []);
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
        let (id, duration) = (1, DURATION);
        for origin in [origin(), Err(Refusal::NotResponding)] {
            assert_eq!(
                stopped().on_origin(1, origin),
                [Effect::AskCore { id, duration }]
            );
        }
        assert_eq!(
            stopped().on_origin(1, Err(Refusal::Password)),
            [
                Effect::DeleteAudio(1),
                Effect::TellCoreCancelled(1),
                Effect::KeepNotice(1)
            ]
        );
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
        let effects = session.on_answer(1, text("Olá!"));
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
        assert_eq!(session.widget(), WidgetState::Processing);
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
            assert_eq!(session.on_answer(1, text("Olá!")), []);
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
            assert_eq!(cancel(&mut session), []);

            assert_eq!(session.widget(), WidgetState::Idle);
            assert!(!session.on_pasting(1));
            let refused = Ok(Outcome::Refused(Refusal::Cancelled));
            assert_eq!(session.on_inserted(1, refused), []);
        }
    }

    #[test]
    fn once_the_text_goes_to_the_field_esc_is_for_the_app_again() {
        let mut session = inserting();
        assert!(session.on_pasting(1));

        assert!(!session.can_cancel());
        assert_eq!(session.on_cancel(), []);
        assert_eq!(
            session.on_inserted(1, Ok(Outcome::Inserted)),
            [Effect::KeepDone(1)]
        );
        assert!(!session.can_cancel());
    }

    #[test]
    fn a_click_on_the_fab_starts_a_ditado_and_another_finishes_it() {
        let mut session = Session::default();
        session.on_settings(true, true);
        assert_eq!(session.widget(), WidgetState::Fab);

        assert_eq!(session.on_fab_click(WINDOW, || true), started(1));
        assert_eq!(session.widget(), WidgetState::Recording);
        session.on_origin(1, origin());
        assert_eq!(session.on_finish(), STOP);
        session.on_recorded(1, DURATION, VOICE);
        assert_eq!(session.on_fab_click(WINDOW, || true), []);
        assert_eq!(
            session.on_answer(1, text("Olá!"))[1],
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
        session.on_fab_click(WINDOW, || true);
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
            session.on_fab_click(WINDOW, || false),
            [Effect::OpenKeySettings]
        );
        assert_eq!(session.widget(), WidgetState::Fab);
    }

    #[test]
    fn a_tap_of_the_shortcut_finishes_what_the_fab_started() {
        let mut session = Session::default();
        session.on_fab_click(WINDOW, || true);

        assert_eq!(session.gesture(STARTED), STOP);
        assert_eq!(session.gesture(HANDS_FREE), []);
        assert_eq!(session.widget(), WidgetState::Processing);
    }

    #[test]
    fn a_fab_that_is_switched_off_during_a_ditado_is_not_there_after_it() {
        let mut session = processing();
        session.on_settings(true, true);
        assert_eq!(session.widget(), WidgetState::Processing);
        session.on_settings(false, true);
        session.on_cancel();
        assert_eq!(session.widget(), WidgetState::Idle);
    }

    #[test]
    fn without_the_sounds_a_ditado_begins_and_ends_in_silence() {
        let mut session = Session::default();
        session.on_settings(false, false);
        session.gesture(STARTED);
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
            WidgetState::Processing => "processing": WidgetState::Processing,
            WidgetState::Done => "done": WidgetState::Done,
            WidgetState::Notice { .. } => "notice": notice(Notice::Copied),
        });
        assert_variants!(include_str!("../../wire/notice.json"), Notice, {
            Notice::Copied => "copied": Notice::Copied,
            Notice::NotCopied => "notCopied": Notice::NotCopied,
            Notice::PasswordField => "passwordField": Notice::PasswordField,
            Notice::NothingHeard => "nothingHeard": Notice::NothingHeard,
        });
    }

    #[test]
    fn without_a_key_nothing_is_recorded_and_the_settings_open() {
        let mut session = Session::default();

        assert_eq!(
            session.on_gesture(STARTED, WINDOW, || false),
            [Effect::OpenKeySettings]
        );
        assert!(!session.is_recording());
        assert_eq!(session.gesture(HANDS_FREE), []);
        assert_eq!(session.gesture(finished(FinishedBy::Hold)), []);
        assert_eq!(session.gesture(STARTED), started(1));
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
                assert_eq!(effects, [Effect::AskCore { id: 1, duration }]);
                continue;
            }
            assert_eq!(
                effects,
                [
                    Effect::DeleteAudio(1),
                    Effect::TellCoreCancelled(1),
                    Effect::ReportNothingHeard {
                        duration,
                        loudness_db
                    },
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
            |session| session.on_fab_click(WINDOW, || true),
        ];
        for activate in ACTIVATIONS {
            let mut session = recording();
            session.on_finish();
            assert_eq!(activate(&mut session), []);
            assert_eq!(session.on_recorded(1, DURATION, VOICE).len(), 1);
            assert_eq!(activate(&mut session), []);
            session.on_answer(1, text("Olá!"));
            assert_eq!(activate(&mut session), []);
            assert!(session.on_pasting(1));
            assert_eq!(activate(&mut session), []);
            assert_eq!(session.widget(), WidgetState::Processing);
            assert_eq!(
                session.on_inserted(1, Ok(Outcome::Inserted)),
                [Effect::KeepDone(1)]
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
        assert_eq!(session.widget(), WidgetState::Processing);
        let (id, duration) = (1, Duration::from_secs(300));
        assert_eq!(
            session.on_recorded(1, duration, VOICE),
            [Effect::AskCore { id, duration }]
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
            assert_eq!(session.widget(), WidgetState::Processing);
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

        assert_eq!(session.on_answer(1, text("Olá!")).len(), 2);
        assert_eq!(session.gesture(STARTED), []);
    }

    #[test]
    fn a_failure_is_reported_and_leaves_room_for_another_ditado() {
        for failure in [
            Failure::NoConnection,
            Failure::RateLimited {
                retry_after_seconds: Some(120),
            },
            Failure::KeyRefused,
            Failure::Silence,
        ] {
            let mut session = processing();
            assert_eq!(
                session.on_answer(1, failure.into()),
                [Effect::DeleteAudio(1), Effect::Report(failure)]
            );
            assert_eq!(session.gesture(STARTED), started(2));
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
            session.on_answer(1, answer),
            [
                Effect::DeleteAudio(1),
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
            session.on_answer(1, text("")),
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
        assert_eq!(session.gesture(finished(FinishedBy::Hold)), []);

        session.gesture(STARTED);
        session.gesture(finished(FinishedBy::Hold));
        session.on_recording_failed(2);
        assert_eq!(session.gesture(STARTED), started(3));
    }

    #[test]
    fn what_comes_late_does_not_reach_the_next_ditado() {
        let mut session = processing();
        session.on_answer(1, Failure::Silence.into());
        session.gesture(STARTED);

        assert_eq!(session.on_answer(1, text("Tarde.")), []);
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
    fn a_dictated_text_is_not_in_what_gets_logged() {
        let mut session = processing();
        let logged = format!("{:?}", session.on_answer(1, text("segredo")));
        assert!(!logged.contains("segredo"), "{logged}");
    }
}
