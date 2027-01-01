//! Runs `packages/core/wire/dictation-session.json` against the session: the rules
//! of a Ditado that are the same on Android, whose `DictationSessionTest.kt` runs
//! the same cases. A step, a state or a field that is not known here fails.

use std::{collections::BTreeSet, time::Duration};

use serde::Deserialize;

use crate::{
    gesture::{Gesture, Modifier},
    insertion::{Outcome, Refusal, Window},
    session::{
        Answer, DictatedText, Effect, Failure, Id, Notice, Problem, Session, Warning, WidgetState,
    },
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    cases: Vec<Case>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Case {
    /// Its number in the list of the issue #94, which has each rule in words.
    rule: u8,
    description: String,
    steps: Vec<Step>,
    expect: Expected,
}

/// What happens, and what the Widget shows right after it.
#[derive(Deserialize)]
#[serde(
    tag = "do",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Step {
    /// The user starts a Ditado, in a field.
    Start {
        microphone_opens: Option<bool>,
        widget: String,
    },
    /// The user concludes the recording.
    Finish {
        heard: Option<Heard>,
        /// The recording broke before its end.
        is_cut: Option<bool>,
        widget: String,
    },
    Cancel {
        widget: String,
    },
    /// The core answers the last request, even if nobody waits for it any more.
    Answer {
        with: Reply,
        field_takes_it: Option<bool>,
        clipboard_takes_it: Option<bool>,
        widget: String,
    },
    /// The main button of the error.
    Act {
        field_takes_it: Option<bool>,
        clipboard_takes_it: Option<bool>,
        widget: String,
    },
    /// The other button of the error.
    Discard {
        widget: String,
    },
    /// The user had the time to see what goes away by itself.
    Read {
        widget: String,
    },
    Wait {
        seconds: u64,
        widget: String,
    },
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Heard {
    Speech,
    TooShort,
    Silence,
}

/// `DictationResult` of the core. `Answer` would let an unknown field pass.
#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Reply {
    Text {
        text: String,
        warnings: Vec<Warning>,
    },
    // With braces, or serde would let an unknown field pass.
    NoConnection {},
    RateLimited {
        retry_after_seconds: Option<u64>,
    },
    KeyRefused {},
    KeyMissing {},
    Unavailable {
        status: u16,
    },
}

/// At the end of the case. The recordings go by their order, from 1 on.
#[derive(Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Expected {
    core_was_asked_about: Vec<usize>,
    audios_kept: BTreeSet<usize>,
    in_field: Vec<String>,
    in_clipboard: Vec<String>,
}

/// As `widget` has it in the file.
fn name(state: WidgetState) -> String {
    let name = match state {
        WidgetState::Fab => "rest",
        WidgetState::Recording => "recording",
        WidgetState::Processing { .. } => "processing",
        WidgetState::Done => "done",
        WidgetState::Notice { notice } => match notice {
            Notice::Copied => "notice:copied",
            Notice::CopiedWithoutCleanup => "notice:copied-without-cleanup",
            Notice::EndMissing => "notice:end-missing",
            Notice::NothingHeard => "notice:nothing-heard",
            Notice::InsertedWithoutCleanup => "notice:inserted-without-cleanup",
            Notice::CleanupUnavailable => "notice:cleanup-unavailable",
            Notice::PasswordField => "a notice that is not in the cases",
        },
        WidgetState::Error { problem } => match problem {
            Problem::NoConnection => "error:no-connection",
            Problem::RateLimited { minutes: None } => "error:rate-limited",
            Problem::RateLimited {
                minutes: Some(minutes),
            } => return format!("error:rate-limited:{minutes}"),
            Problem::KeyRefused => "error:key-refused",
            Problem::Unavailable => "error:unavailable",
            Problem::TextLost => "error:text-lost",
            Problem::Microphone => "error:microphone",
            Problem::RecordingFailed => "error:recording-failed",
        },
        WidgetState::Idle | WidgetState::Ending { .. } => "a state that is not in the cases",
    };
    name.to_owned()
}

/// The session, and what carries out its effects.
#[derive(Default)]
struct App {
    session: Session,
    now: Duration,
    /// When the session wants to know the time.
    wakes: Vec<(Duration, Id)>,
    /// The Ditado of each recording.
    recordings: Vec<Id>,
    /// Of the next recording.
    microphone_opens: bool,
    heard: Option<Heard>,
    is_cut: bool,
    audios_kept: BTreeSet<usize>,
    core_was_asked_about: Vec<usize>,
    /// The Ditado of the request that the core did not answer yet.
    request: Option<Id>,
    /// Of the next text, if the step says it.
    field_takes_it: Option<bool>,
    clipboard_takes_it: Option<bool>,
    in_field: Vec<String>,
    in_clipboard: Vec<String>,
    /// The Ditado of the notice or of the ✓ on the screen.
    to_read: Option<Id>,
}

impl App {
    /// Its order, or 0 if there never was one.
    fn recording(&self, id: Id) -> usize {
        let index = self.recordings.iter().position(|recorded| *recorded == id);
        index.map_or(0, |index| index + 1)
    }

    /// Gives what the Widget has to show.
    fn step(&mut self, step: Step) -> Result<String, String> {
        (self.field_takes_it, self.clipboard_takes_it) = (None, None);
        let (effects, widget) = match step {
            Step::Start {
                microphone_opens,
                widget,
            } => {
                self.microphone_opens = microphone_opens.unwrap_or(true);
                let pressed_last = Modifier::Win;
                let gesture = Gesture::Started { pressed_last };
                let window = Some(Window(7));
                (self.session.on_gesture(gesture, window, Some(true)), widget)
            }
            Step::Finish {
                heard,
                is_cut,
                widget,
            } => {
                self.heard = heard;
                self.is_cut = is_cut.unwrap_or(false);
                (self.session.on_finish(), widget)
            }
            Step::Cancel { widget } => (self.session.on_cancel(), widget),
            Step::Answer {
                with,
                field_takes_it,
                clipboard_takes_it,
                widget,
            } => {
                self.field_takes_it = field_takes_it;
                self.clipboard_takes_it = clipboard_takes_it;
                let id = self.request.take().ok_or("the core was not asked")?;
                let answer = match with {
                    Reply::Text { text, warnings } => Answer::Text {
                        text: DictatedText(text),
                        warnings,
                    },
                    Reply::NoConnection {} => Failure::NoConnection.into(),
                    Reply::RateLimited {
                        retry_after_seconds,
                    } => Failure::RateLimited {
                        retry_after_seconds,
                    }
                    .into(),
                    Reply::KeyRefused {} => Failure::KeyRefused.into(),
                    Reply::KeyMissing {} => Failure::KeyMissing.into(),
                    Reply::Unavailable { status } => Failure::Unavailable { status }.into(),
                };
                (self.session.on_answer(id, self.now, answer), widget)
            }
            Step::Act {
                field_takes_it,
                clipboard_takes_it,
                widget,
            } => {
                self.field_takes_it = field_takes_it;
                self.clipboard_takes_it = clipboard_takes_it;
                (self.session.on_error_action(), widget)
            }
            Step::Discard { widget } => (self.session.on_discard(), widget),
            Step::Read { widget } => {
                let id = self.to_read.take().ok_or("there is nothing to read")?;
                let effects = match self.session.widget() {
                    WidgetState::Done => self.session.on_done_seen(id),
                    _ => self.session.on_notice_seen(id),
                };
                (effects, widget)
            }
            Step::Wait { seconds, widget } => {
                self.wait(Duration::from_secs(seconds))?;
                (vec![], widget)
            }
        };
        self.carry_out(effects)?;
        Ok(widget)
    }

    fn wait(&mut self, time: Duration) -> Result<(), String> {
        let end = self.now + time;
        loop {
            self.wakes.sort();
            match self.wakes.first() {
                Some((at, _)) if *at <= end => {
                    let (at, id) = self.wakes.remove(0);
                    self.now = self.now.max(at);
                    let effects = self.session.on_time(id, self.now);
                    self.carry_out(effects)?;
                }
                _ => break,
            }
        }
        self.now = end;
        Ok(())
    }

    fn carry_out(&mut self, effects: Vec<Effect>) -> Result<(), String> {
        for effect in effects {
            let next = match effect {
                Effect::StartRecording { id, .. } => {
                    self.recordings.push(id);
                    if self.microphone_opens {
                        self.session.on_recording_started(id, self.now)
                    } else {
                        self.session.on_recording_failed(id)
                    }
                }
                Effect::FindOrigin { id, .. } => self.session.on_origin(id, Ok(vec![4, 2])),
                Effect::StopRecording(id) => {
                    self.audios_kept.insert(self.recording(id));
                    if self.is_cut {
                        self.session.on_end_missing(id);
                    }
                    let (ms, loudness_db) = match self.heard.unwrap_or(Heard::Speech) {
                        Heard::Speech => (4_200, -30),
                        Heard::TooShort => (100, -30),
                        Heard::Silence => (4_200, -100),
                    };
                    let duration = Duration::from_millis(ms);
                    self.session.on_recorded(id, duration, loudness_db)
                }
                Effect::AskCore { id, audio, .. } => {
                    self.core_was_asked_about.push(self.recording(audio));
                    self.request = Some(id);
                    vec![]
                }
                Effect::DeleteAudio(id) => {
                    self.audios_kept.remove(&self.recording(id));
                    vec![]
                }
                Effect::Insert { id, text, .. } => {
                    let takes_it = self
                        .field_takes_it
                        .ok_or("the step does not say whether the field takes the text")?;
                    let outcome = if takes_it && self.session.on_pasting(id) {
                        self.in_field.push(text.0);
                        Outcome::Inserted
                    } else {
                        Outcome::Refused(Refusal::NotEditable)
                    };
                    self.session.on_inserted(id, Ok(outcome))
                }
                Effect::Copy { id, text } => {
                    let takes_it = self
                        .clipboard_takes_it
                        .ok_or("the step does not say whether the clipboard takes the text")?;
                    if takes_it {
                        self.in_clipboard.push(text.0);
                    }
                    self.session.on_copied(id, takes_it)
                }
                Effect::WakeAt { id, at } => {
                    self.wakes.push((at, id));
                    vec![]
                }
                Effect::KeepDone(id) | Effect::KeepNotice(id) => {
                    self.to_read = Some(id);
                    vec![]
                }
                Effect::CheckForPassword(_)
                | Effect::OpenKeySettings
                | Effect::OpenMicrophoneSettings => {
                    return Err(format!("no case has this: {effect:?}"));
                }
                Effect::DiscardRecording(_)
                | Effect::TellCoreStarted(_)
                | Effect::TellCoreCancelled(_)
                | Effect::ReportNothingHeard
                | Effect::ObserveField { .. }
                | Effect::PlaySound(_)
                | Effect::Warn(_)
                | Effect::Report(_)
                | Effect::ReportNoAnswer(_) => vec![],
            };
            self.carry_out(next)?;
        }
        Ok(())
    }
}

/// The error says where the session left the case.
fn run(steps: Vec<Step>, expected: &Expected) -> Result<(), String> {
    let mut app = App::default();
    // At rest, the FAB is on the screen.
    app.session.on_settings(true, true);
    for (index, step) in steps.into_iter().enumerate() {
        let at = |error| format!("step {}: {error}", index + 1);
        let widget = app.step(step).map_err(at)?;
        // What was due by now, such as the minutes of an error that is back.
        app.wait(Duration::ZERO).map_err(at)?;
        let shown = name(app.session.widget());
        if shown != widget {
            return Err(at(format!("the Widget shows {shown}, and not {widget}")));
        }
    }
    // Or the tray would offer to try nothing again.
    let has_kept_audio = app.session.has_kept_audio();
    if has_kept_audio == app.audios_kept.is_empty() {
        return Err(format!("has_kept_audio is {has_kept_audio} at the end"));
    }
    let end = Expected {
        core_was_asked_about: app.core_was_asked_about,
        audios_kept: app.audios_kept,
        in_field: app.in_field,
        in_clipboard: app.in_clipboard,
    };
    if end != *expected {
        return Err(format!("the end is {end:?}, and not {expected:?}"));
    }
    Ok(())
}

#[test]
fn the_rules_of_a_ditado_are_those_of_android() {
    let file = include_str!("../../../../packages/core/wire/dictation-session.json");
    let File { cases } = serde_json::from_str(file).unwrap();
    assert!(!cases.is_empty(), "the file has no cases");
    let failures: Vec<_> = cases
        .into_iter()
        .filter_map(|case| {
            let error = run(case.steps, &case.expect).err()?;
            Some(format!("rule {}, {}: {error}", case.rule, case.description))
        })
        .collect();
    assert!(failures.is_empty(), "\n{}", failures.join("\n"));
}
