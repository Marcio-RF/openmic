//! What a Ditado does, from the gesture that starts it to the text in the field.
//!
//! This is pure logic: each event gives the effects that `dictation.rs` carries
//! out. An effect that takes long comes back later as another event.

use std::{fmt, time::Duration};

use serde::Deserialize;

use crate::{gesture::Gesture, insertion::Window};

/// Tells one Ditado from another, so that nothing late reaches the next one.
pub type Id = u64;

#[derive(Debug, PartialEq, Eq)]
pub enum Effect {
    /// There is no key: the user has to give one.
    OpenKeySettings,
    /// Comes back as `on_recording_started` or `on_recording_failed`.
    StartRecording(Id),
    /// Comes back as `on_recorded` or `on_recording_failed`.
    StopRecording(Id),
    /// Nothing of it is kept.
    DiscardRecording(Id),
    TellCoreStarted(Id),
    /// Comes back as `on_answer`, always.
    AskCore {
        id: Id,
        duration: Duration,
    },
    DeleteAudio(Id),
    /// Comes back as `on_inserted`.
    Insert {
        id: Id,
        /// The one in front when the Ditado started.
        window: Option<Window>,
        text: DictatedText,
    },
    /// The text goes in, but the user has to know this about it.
    Warn(Warning),
    /// The Ditado ended badly, for this reason. It goes to the log.
    Report(Failure),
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
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum Phase {
    #[default]
    Idle,
    Recording {
        window: Option<Window>,
    },
    /// From the end of the recording to the answer of the core.
    Processing {
        window: Option<Window>,
    },
    Inserting,
}

impl Session {
    pub fn is_recording(&self) -> bool {
        matches!(self.phase, Phase::Recording { .. })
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
            (Gesture::Started { .. }, Phase::Idle) => {
                if !has_key() {
                    return vec![Effect::OpenKeySettings];
                }
                self.id += 1;
                self.phase = Phase::Recording { window };
                vec![Effect::StartRecording(self.id)]
            }
            (Gesture::Finished { .. }, Phase::Recording { window }) => {
                self.phase = Phase::Processing { window };
                vec![Effect::StopRecording(self.id)]
            }
            (Gesture::Cancelled { .. }, Phase::Recording { .. }) => {
                self.phase = Phase::Idle;
                vec![Effect::DiscardRecording(self.id)]
            }
            _ => vec![],
        }
    }

    pub fn on_recording_started(&mut self, id: Id) -> Vec<Effect> {
        match self.phase_of(id) {
            Phase::Recording { .. } | Phase::Processing { .. } => {
                vec![Effect::TellCoreStarted(id)]
            }
            _ => vec![],
        }
    }

    pub fn on_recording_failed(&mut self, id: Id) {
        if let Phase::Recording { .. } | Phase::Processing { .. } = self.phase_of(id) {
            self.phase = Phase::Idle;
        }
    }

    pub fn on_recorded(&mut self, id: Id, duration: Duration) -> Vec<Effect> {
        match self.phase_of(id) {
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
            Answer::Text { text, .. } if text.0.is_empty() => {}
            Answer::Text { text, warnings } => {
                self.phase = Phase::Inserting;
                effects.extend(warnings.into_iter().map(Effect::Warn));
                effects.push(Effect::Insert { id, window, text });
            }
            Answer::Failure(failure) => effects.push(Effect::Report(failure)),
        }
        effects
    }

    /// `end` is only a failure if the insertion died. What came of one that did
    /// not is no matter of the session.
    pub fn on_inserted(&mut self, id: Id, end: Result<(), Failure>) -> Vec<Effect> {
        if self.phase_of(id) != Phase::Inserting {
            return vec![];
        }
        self.phase = Phase::Idle;
        end.err().map(Effect::Report).into_iter().collect()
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
    use crate::gesture::{CancelledBy, FinishedBy, Modifier};

    const WINDOW: Option<Window> = Some(Window(7));
    const DURATION: Duration = Duration::from_millis(4200);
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
        session.on_recording_started(1);
        session.gesture(finished(FinishedBy::Hold));
        session.on_recorded(1, DURATION);
        session
    }

    #[test]
    fn holding_to_talk_goes_from_the_key_press_to_the_text_in_the_field() {
        let mut session = Session::default();

        assert_eq!(session.gesture(STARTED), [Effect::StartRecording(1)]);
        assert!(session.is_recording());
        assert_eq!(
            session.on_recording_started(1),
            [Effect::TellCoreStarted(1)]
        );
        // Another window may be in front by now.
        assert_eq!(
            session.on_gesture(finished(FinishedBy::Hold), Some(Window(8)), || true),
            [Effect::StopRecording(1)]
        );
        assert!(!session.is_recording());
        assert_eq!(
            session.on_recorded(1, DURATION),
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
                    text: DictatedText("Olá!".into())
                }
            ]
        );
        assert_eq!(session.on_inserted(1, Ok(())), []);
        assert_eq!(session.gesture(STARTED), [Effect::StartRecording(2)]);
    }

    #[test]
    fn a_tap_keeps_recording_until_the_next_tap() {
        let mut session = Session::default();
        session.gesture(STARTED);

        assert_eq!(session.gesture(HANDS_FREE), []);
        assert!(session.is_recording());
        assert_eq!(
            session.gesture(finished(FinishedBy::Tap)),
            [Effect::StopRecording(1)]
        );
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
                [Effect::DiscardRecording(1)]
            );
            // It was still starting.
            assert_eq!(session.on_recording_started(1), []);
            assert_eq!(session.gesture(finished(FinishedBy::Hold)), []);
            assert_eq!(session.gesture(STARTED), [Effect::StartRecording(2)]);
        }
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
        assert_eq!(session.gesture(STARTED), [Effect::StartRecording(1)]);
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
            assert_eq!(session.gesture(STARTED), [Effect::StartRecording(2)]);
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
                    text: DictatedText("é olá".into())
                }
            ]
        );
    }

    #[test]
    fn an_empty_text_is_not_inserted() {
        let mut session = processing();
        assert_eq!(session.on_answer(1, text("")), [Effect::DeleteAudio(1)]);
        assert_eq!(session.gesture(STARTED), [Effect::StartRecording(2)]);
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
        assert_eq!(session.gesture(STARTED), [Effect::StartRecording(3)]);
    }

    #[test]
    fn what_comes_late_does_not_reach_the_next_ditado() {
        let mut session = processing();
        session.on_answer(1, Failure::Silence.into());
        session.gesture(STARTED);

        assert_eq!(session.on_answer(1, text("Tarde.")), []);
        assert_eq!(session.on_recorded(1, DURATION), [Effect::DeleteAudio(1)]);
        session.on_recording_failed(1);
        assert_eq!(session.on_inserted(1, Err(Failure::InsertionDied)), []);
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
