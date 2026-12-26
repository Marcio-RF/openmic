//! Pastes a text into the field in focus, and says honestly what came of it.
//!
//! This is the decision logic. Windows is behind `Desktop`, so nothing here
//! calls the system. It can take a few seconds: never call it from the
//! keyboard hook or from the thread that receives gestures.

use std::{fmt, time::Duration};

use serde::{Deserialize, Serialize};

/// How long to wait for the user to let go of the modifiers.
const RELEASE_LIMIT: Duration = Duration::from_secs(1);
/// How long to look for an editable field. Browsers only build their tree of
/// elements when first asked for it, and until then the focus is on no field.
const FIELD_LIMIT: Duration = Duration::from_millis(1500);
/// How long to wait for the text to show up in the field.
const CONFIRMATION_LIMIT: Duration = Duration::from_secs(2);
const RETRY_INTERVAL: Duration = Duration::from_millis(50);

/// The window class of Windows Terminal.
const WINDOWS_TERMINAL: &str = "CASCADIA_HOSTING_WINDOW_CLASS";

/// The system, as seen by an insertion.
pub trait Desktop {
    fn foreground(&mut self) -> Option<Window>;
    /// `None` if the window is gone.
    fn target(&mut self, window: Window) -> Option<Target>;
    /// The element in focus. It must return in a limited time even if the app
    /// does not answer, and must not read the text of a password field.
    fn focused_field(&mut self) -> Result<Field, FieldError>;
    /// The modifiers that are down at this moment.
    fn held_modifiers(&mut self) -> Vec<Key>;
    /// Replaces what is in the clipboard.
    fn copy(&mut self, text: &str) -> Result<(), CopyError>;
    /// `false` if Windows did not take every stroke. `true` proves nothing:
    /// Windows does not tell when the target is not allowed to receive them.
    fn send(&mut self, strokes: &[Stroke]) -> bool;
    fn now(&mut self) -> Duration;
    fn wait(&mut self, duration: Duration);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Window(pub isize);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    /// The name of the executable. The window title would say too much.
    pub app: Option<String>,
    pub window_class: String,
    /// Whether this app is not allowed to send input to it. `None` if unknown.
    pub elevated: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    /// Tells this element from the others that are open.
    #[serde(skip)]
    pub identity: Vec<i32>,
    pub control_type: String,
    pub class_name: String,
    pub content: Content,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Content {
    /// Its text is never read.
    Password,
    /// The focus is on something that does not take text, as far as it tells.
    NotEditable,
    /// `text` is `None` when the app does not let it be read.
    Editable { text: Option<FieldText> },
}

/// What the user has in a field. It stays in memory: it is not to be logged,
/// so not even `Debug` shows it.
#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct FieldText(pub String);

impl fmt::Debug for FieldText {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "FieldText({} bytes)", self.0.len())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FieldError {
    NotResponding,
    Failed(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CopyError {
    /// Another app keeps the clipboard open.
    Busy,
    Failed(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
    LeftCtrl,
    RightCtrl,
    LeftShift,
    RightShift,
    LeftAlt,
    RightAlt,
    LeftWin,
    RightWin,
    V,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stroke {
    pub key: Key,
    pub pressed: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PasteWith {
    /// Ctrl+Shift+V in Windows Terminal, and Ctrl+V elsewhere.
    #[default]
    Automatic,
    CtrlV,
    CtrlShiftV,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Shortcut {
    CtrlV,
    CtrlShiftV,
}

/// `src/diagnostics/snapshot.ts` describes the same shape.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Attempt {
    pub target: Option<Target>,
    /// As it was last seen.
    pub field: Option<Field>,
    /// `None` if it did not get to the point of pasting.
    pub shortcut: Option<Shortcut>,
    pub outcome: Outcome,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", content = "because", rename_all = "camelCase")]
pub enum Outcome {
    /// The text was seen in the field.
    Inserted,
    /// The shortcut was sent, but nobody knows whether the text went in.
    Unconfirmed(Doubt),
    /// The shortcut was not sent.
    Refused(Refusal),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "reason", rename_all = "camelCase")]
pub enum Doubt {
    /// The app does not let the text of the field be read.
    Unreadable,
    /// The field can be read, and the text did not show up in it.
    NotSeen,
    /// The focus went elsewhere before the text was seen.
    FocusChanged,
    NotResponding,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "reason", content = "message", rename_all = "camelCase")]
pub enum Refusal {
    NoWindow,
    Elevated,
    ElevationUnknown,
    /// Ctrl+Win is down again: another gesture is in progress.
    ShortcutHeld,
    NotResponding,
    FieldFailed(String),
    NotEditable,
    Password,
    ClipboardBusy,
    ClipboardFailed(String),
    FocusChanged,
    /// Windows did not take the keys.
    InputBlocked,
}

/// `window` is the one that was in front when the user asked for the text.
pub fn insert(
    desktop: &mut impl Desktop,
    window: Option<Window>,
    paste_with: PasteWith,
    text: &str,
) -> Attempt {
    let mut attempt = Attempt {
        target: window.and_then(|window| desktop.target(window)),
        field: None,
        shortcut: None,
        outcome: Outcome::Refused(Refusal::NoWindow),
    };
    if let (Some(window), Some(target)) = (window, attempt.target.clone()) {
        attempt.outcome = match paste(desktop, window, &target, paste_with, text, &mut attempt) {
            Ok(()) => confirm(desktop, window, text, &mut attempt),
            Err(refusal) => Outcome::Refused(refusal),
        };
    }
    attempt
}

/// Sends the shortcut, or does not and says why.
fn paste(
    desktop: &mut impl Desktop,
    window: Window,
    target: &Target,
    paste_with: PasteWith,
    text: &str,
    attempt: &mut Attempt,
) -> Result<(), Refusal> {
    match target.elevated {
        Some(false) => {}
        Some(true) => return Err(Refusal::Elevated),
        None => return Err(Refusal::ElevationUnknown),
    }
    wait_for_release(desktop)?;
    check_in_front(desktop, window)?;
    find_field(desktop, &mut attempt.field)?;
    desktop.copy(text).map_err(|error| match error {
        CopyError::Busy => Refusal::ClipboardBusy,
        CopyError::Failed(message) => Refusal::ClipboardFailed(message),
    })?;

    // The clipboard may have taken a while, so both are checked again.
    check_in_front(desktop, window)?;
    let held = desktop.held_modifiers();
    if is_gesture(&held) {
        return Err(Refusal::ShortcutHeld);
    }
    let shortcut = paste_with.shortcut_for(target);
    if !desktop.send(&strokes(shortcut, &held)) {
        return Err(Refusal::InputBlocked);
    }
    attempt.shortcut = Some(shortcut);
    Ok(())
}

/// Gives up waiting after `RELEASE_LIMIT`: the paste itself releases what is
/// still down. It never does that to a Ctrl+Win, which would cancel a gesture.
///
/// Waiting comes first because Windows repeats a key that is really held, and
/// it would then be down again.
fn wait_for_release(desktop: &mut impl Desktop) -> Result<(), Refusal> {
    let deadline = desktop.now() + RELEASE_LIMIT;
    loop {
        let held = desktop.held_modifiers();
        if held.is_empty() {
            return Ok(());
        }
        if desktop.now() >= deadline {
            return if is_gesture(&held) {
                Err(Refusal::ShortcutHeld)
            } else {
                Ok(())
            };
        }
        desktop.wait(RETRY_INTERVAL);
    }
}

fn check_in_front(desktop: &mut impl Desktop, window: Window) -> Result<(), Refusal> {
    if desktop.foreground() == Some(window) {
        Ok(())
    } else {
        Err(Refusal::FocusChanged)
    }
}

/// Leaves in `found` the last element that had the focus.
fn find_field(desktop: &mut impl Desktop, found: &mut Option<Field>) -> Result<(), Refusal> {
    let deadline = desktop.now() + FIELD_LIMIT;
    loop {
        let refusal = match desktop.focused_field() {
            Ok(field) => match found.insert(field).content {
                Content::Editable { .. } => return Ok(()),
                Content::Password => return Err(Refusal::Password),
                Content::NotEditable => Refusal::NotEditable,
            },
            Err(FieldError::NotResponding) => return Err(Refusal::NotResponding),
            Err(FieldError::Failed(message)) => Refusal::FieldFailed(message),
        };
        if desktop.now() >= deadline {
            return Err(refusal);
        }
        desktop.wait(RETRY_INTERVAL);
    }
}

/// Reads the field until the text is there once more than before the paste.
fn confirm(
    desktop: &mut impl Desktop,
    window: Window,
    text: &str,
    attempt: &mut Attempt,
) -> Outcome {
    let Some(before) = attempt.field.clone() else {
        return Outcome::Unconfirmed(Doubt::Unreadable);
    };
    let times_before = before.times(text);
    let deadline = desktop.now() + CONFIRMATION_LIMIT;
    loop {
        desktop.wait(RETRY_INTERVAL);
        if desktop.foreground() != Some(window) {
            return Outcome::Unconfirmed(Doubt::FocusChanged);
        }
        let doubt = match desktop.focused_field() {
            Ok(field)
                if field.identity != before.identity || field.content == Content::Password =>
            {
                Doubt::FocusChanged
            }
            Ok(field) => {
                let times = field.times(text);
                attempt.field = Some(field);
                match (times_before, times) {
                    (Some(before), Some(now)) if now > before => return Outcome::Inserted,
                    (Some(_), Some(_)) => Doubt::NotSeen,
                    _ => Doubt::Unreadable,
                }
            }
            Err(FieldError::NotResponding) => {
                return Outcome::Unconfirmed(Doubt::NotResponding);
            }
            Err(FieldError::Failed(_)) => Doubt::Unreadable,
        };
        if desktop.now() >= deadline {
            return Outcome::Unconfirmed(doubt);
        }
    }
}

impl Field {
    /// How many times `text` is in it. `None` if it cannot be read.
    fn times(&self, text: &str) -> Option<usize> {
        // Terminals break lines and web pages change spaces.
        let without_spaces = |text: &str| text.split_whitespace().collect::<String>();
        match &self.content {
            Content::Editable { text: Some(all) } => Some(
                without_spaces(&all.0)
                    .matches(&without_spaces(text))
                    .count(),
            ),
            _ => None,
        }
    }
}

impl PasteWith {
    fn shortcut_for(self, target: &Target) -> Shortcut {
        match self {
            Self::Automatic if target.window_class == WINDOWS_TERMINAL => Shortcut::CtrlShiftV,
            Self::Automatic | Self::CtrlV => Shortcut::CtrlV,
            Self::CtrlShiftV => Shortcut::CtrlShiftV,
        }
    }
}

/// Ctrl+Win, with either key of each side.
fn is_gesture(held: &[Key]) -> bool {
    let any = |keys: [Key; 2]| keys.iter().any(|key| held.contains(key));
    any([Key::LeftCtrl, Key::RightCtrl]) && any([Key::LeftWin, Key::RightWin])
}

/// The shortcut, with the `held` modifiers released first. With a Win down,
/// Ctrl+V would be another shortcut.
fn strokes(shortcut: Shortcut, held: &[Key]) -> Vec<Stroke> {
    let down = |key| Stroke { key, pressed: true };
    let up = |key| Stroke {
        key,
        pressed: false,
    };
    let (shifts, others): (Vec<Key>, Vec<Key>) = held
        .iter()
        .filter(|key| **key != Key::LeftCtrl)
        .partition(|key| matches!(key, Key::LeftShift | Key::RightShift));

    // Shift goes before Ctrl comes down, because Ctrl+Shift alone may change
    // the keyboard layout. Alt and Win go after, so that they open no menu.
    let mut strokes: Vec<Stroke> = shifts.into_iter().map(up).collect();
    strokes.push(down(Key::LeftCtrl));
    strokes.extend(others.into_iter().map(up));
    let shift = shortcut == Shortcut::CtrlShiftV;
    strokes.extend(shift.then(|| down(Key::LeftShift)));
    strokes.extend([down(Key::V), up(Key::V)]);
    strokes.extend(shift.then(|| up(Key::LeftShift)));
    strokes.push(up(Key::LeftCtrl));
    strokes
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEXT: &str = "Olá! Tudo certo?";
    const WINDOW: Window = Window(7);

    /// An app with one field, which pastes what is in the clipboard.
    struct FakeDesktop {
        foreground: Window,
        target: Target,
        content: Content,
        identity: Vec<i32>,
        field_error: Option<FieldError>,
        /// Until then, the focus is on nothing editable.
        field_ready_at: Duration,
        copy_error: Option<CopyError>,
        takes_input: bool,
        /// Whether the app pastes with the shortcut that it gets.
        pastes: bool,
        /// How long the app takes to show the pasted text.
        paste_delay: Duration,
        held: Vec<Key>,
        released_at: Duration,
        /// Where the focus goes after the paste.
        after_paste: Option<(Vec<i32>, Content)>,
        now: Duration,
        clipboard: Option<String>,
        sent: Vec<Stroke>,
        pending: Option<(Duration, String)>,
        field_reads: usize,
    }

    impl Default for FakeDesktop {
        fn default() -> Self {
            Self {
                foreground: WINDOW,
                target: Target {
                    app: Some("notepad.exe".into()),
                    window_class: "Notepad".into(),
                    elevated: Some(false),
                },
                content: editable("Antes. "),
                identity: vec![1],
                field_error: None,
                field_ready_at: Duration::ZERO,
                copy_error: None,
                takes_input: true,
                pastes: true,
                paste_delay: Duration::from_millis(120),
                held: vec![],
                released_at: Duration::ZERO,
                after_paste: None,
                now: Duration::ZERO,
                clipboard: None,
                sent: vec![],
                pending: None,
                field_reads: 0,
            }
        }
    }

    impl Desktop for FakeDesktop {
        fn foreground(&mut self) -> Option<Window> {
            Some(self.foreground)
        }

        fn target(&mut self, window: Window) -> Option<Target> {
            (window == WINDOW).then(|| self.target.clone())
        }

        fn focused_field(&mut self) -> Result<Field, FieldError> {
            self.field_reads += 1;
            if let Some(error) = &self.field_error {
                return Err(error.clone());
            }
            if let Some((_, pasted)) = self.pending.take_if(|(at, _)| *at <= self.now)
                && let Content::Editable { text: Some(text) } = &mut self.content
            {
                text.0.push_str(&pasted);
            }
            Ok(Field {
                identity: self.identity.clone(),
                control_type: "Edit".into(),
                class_name: String::new(),
                content: if self.now < self.field_ready_at {
                    Content::NotEditable
                } else {
                    self.content.clone()
                },
            })
        }

        fn held_modifiers(&mut self) -> Vec<Key> {
            if self.now < self.released_at {
                self.held.clone()
            } else {
                vec![]
            }
        }

        fn copy(&mut self, text: &str) -> Result<(), CopyError> {
            if let Some(error) = &self.copy_error {
                return Err(error.clone());
            }
            self.clipboard = Some(text.into());
            Ok(())
        }

        fn send(&mut self, strokes: &[Stroke]) -> bool {
            self.sent.extend(strokes);
            if self.takes_input && self.pastes {
                self.pending = Some((
                    self.now + self.paste_delay,
                    self.clipboard.clone().unwrap_or_default(),
                ));
            }
            if let Some((identity, content)) = self.after_paste.take() {
                self.identity = identity;
                self.content = content;
            }
            self.takes_input
        }

        fn now(&mut self) -> Duration {
            self.now
        }

        fn wait(&mut self, duration: Duration) {
            self.now += duration;
        }
    }

    fn editable(text: &str) -> Content {
        Content::Editable {
            text: Some(FieldText(text.into())),
        }
    }

    fn insert_into(desktop: &mut FakeDesktop) -> Attempt {
        insert(desktop, Some(WINDOW), PasteWith::Automatic, TEXT)
    }

    fn down(key: Key) -> Stroke {
        Stroke { key, pressed: true }
    }

    fn up(key: Key) -> Stroke {
        Stroke {
            key,
            pressed: false,
        }
    }

    /// It was refused, with no key sent and the clipboard as it was.
    #[track_caller]
    fn assert_untouched(desktop: &FakeDesktop, attempt: &Attempt, refusal: Refusal) {
        assert_eq!(attempt.outcome, Outcome::Refused(refusal));
        assert_eq!(attempt.shortcut, None);
        assert_eq!(desktop.sent, []);
        assert_eq!(desktop.clipboard, None);
    }

    #[test]
    fn a_text_that_shows_up_in_the_field_was_inserted() {
        let mut desktop = FakeDesktop::default();

        let attempt = insert_into(&mut desktop);

        assert_eq!(attempt.outcome, Outcome::Inserted);
        assert_eq!(attempt.target, Some(desktop.target.clone()));
        assert_eq!(
            attempt.field.unwrap().content,
            editable("Antes. Olá! Tudo certo?")
        );
        assert_eq!(attempt.shortcut, Some(Shortcut::CtrlV));
        assert_eq!(
            desktop.sent,
            [
                down(Key::LeftCtrl),
                down(Key::V),
                up(Key::V),
                up(Key::LeftCtrl)
            ]
        );
    }

    #[test]
    fn a_password_field_is_refused_and_nothing_is_touched() {
        let mut desktop = FakeDesktop {
            content: Content::Password,
            ..FakeDesktop::default()
        };
        let attempt = insert_into(&mut desktop);
        assert_untouched(&desktop, &attempt, Refusal::Password);
        assert_eq!(attempt.field.unwrap().content, Content::Password);
    }

    #[test]
    fn a_password_field_that_the_browser_takes_long_to_show_is_refused() {
        let mut desktop = FakeDesktop {
            content: Content::Password,
            field_ready_at: Duration::from_millis(900),
            ..FakeDesktop::default()
        };
        let attempt = insert_into(&mut desktop);
        assert_untouched(&desktop, &attempt, Refusal::Password);
    }

    #[test]
    fn an_elevated_window_is_refused_without_looking_at_its_fields() {
        for (elevated, refusal) in [
            (Some(true), Refusal::Elevated),
            (None, Refusal::ElevationUnknown),
        ] {
            let mut desktop = FakeDesktop::default();
            desktop.target.elevated = elevated;
            let attempt = insert_into(&mut desktop);
            assert_untouched(&desktop, &attempt, refusal);
            assert_eq!(desktop.field_reads, 0);
            assert_eq!(attempt.target.unwrap().elevated, elevated);
        }
    }

    #[test]
    fn without_a_window_there_is_nowhere_to_insert() {
        let mut desktop = FakeDesktop::default();
        let attempt = insert(&mut desktop, None, PasteWith::Automatic, TEXT);
        assert_untouched(&desktop, &attempt, Refusal::NoWindow);
        let attempt = insert(&mut desktop, Some(Window(8)), PasteWith::Automatic, TEXT);
        assert_untouched(&desktop, &attempt, Refusal::NoWindow);
    }

    #[test]
    fn an_app_that_does_not_answer_is_refused_at_once() {
        let mut desktop = FakeDesktop {
            field_error: Some(FieldError::NotResponding),
            ..FakeDesktop::default()
        };
        let attempt = insert_into(&mut desktop);
        assert_untouched(&desktop, &attempt, Refusal::NotResponding);
        assert_eq!(desktop.field_reads, 1);
    }

    #[test]
    fn a_field_that_cannot_be_identified_is_refused() {
        let mut desktop = FakeDesktop {
            field_error: Some(FieldError::Failed("no element".into())),
            ..FakeDesktop::default()
        };
        let attempt = insert_into(&mut desktop);
        assert_untouched(
            &desktop,
            &attempt,
            Refusal::FieldFailed("no element".into()),
        );
    }

    #[test]
    fn a_focus_outside_any_editable_field_is_refused_after_a_while() {
        let mut desktop = FakeDesktop {
            content: Content::NotEditable,
            ..FakeDesktop::default()
        };
        let attempt = insert_into(&mut desktop);
        assert_untouched(&desktop, &attempt, Refusal::NotEditable);
        assert_eq!(attempt.field.unwrap().content, Content::NotEditable);
        assert!(desktop.now < Duration::from_secs(3));
    }

    #[test]
    fn the_paste_waits_for_the_user_to_release_the_keys_of_the_gesture() {
        let mut desktop = FakeDesktop {
            held: vec![Key::LeftWin],
            released_at: Duration::from_millis(400),
            ..FakeDesktop::default()
        };
        let attempt = insert_into(&mut desktop);
        assert_eq!(attempt.outcome, Outcome::Inserted);
        assert!(desktop.now >= Duration::from_millis(400));
        assert_eq!(desktop.sent.len(), 4);
    }

    #[test]
    fn modifiers_that_stay_down_are_released_before_the_paste() {
        let mut desktop = FakeDesktop {
            held: vec![Key::RightCtrl, Key::LeftShift, Key::LeftAlt],
            released_at: Duration::MAX,
            ..FakeDesktop::default()
        };
        assert_eq!(insert_into(&mut desktop).outcome, Outcome::Inserted);
        assert_eq!(
            desktop.sent,
            [
                // Before Ctrl: Ctrl+Shift alone may change the keyboard layout.
                up(Key::LeftShift),
                // With Ctrl down, so that Alt and Win open no menu.
                down(Key::LeftCtrl),
                up(Key::RightCtrl),
                up(Key::LeftAlt),
                down(Key::V),
                up(Key::V),
                up(Key::LeftCtrl),
            ]
        );
    }

    #[test]
    fn a_new_gesture_in_progress_is_not_disturbed() {
        let mut desktop = FakeDesktop {
            held: vec![Key::LeftCtrl, Key::RightWin],
            released_at: Duration::MAX,
            ..FakeDesktop::default()
        };
        let attempt = insert_into(&mut desktop);
        assert_untouched(&desktop, &attempt, Refusal::ShortcutHeld);
    }

    #[test]
    fn windows_terminal_gets_ctrl_shift_v_unless_told_otherwise() {
        let mut desktop = FakeDesktop::default();
        desktop.target.window_class = "CASCADIA_HOSTING_WINDOW_CLASS".into();
        let attempt = insert_into(&mut desktop);
        assert_eq!(attempt.shortcut, Some(Shortcut::CtrlShiftV));
        assert_eq!(
            desktop.sent,
            [
                down(Key::LeftCtrl),
                down(Key::LeftShift),
                down(Key::V),
                up(Key::V),
                up(Key::LeftShift),
                up(Key::LeftCtrl),
            ]
        );

        desktop.sent.clear();
        let attempt = insert(&mut desktop, Some(WINDOW), PasteWith::CtrlV, TEXT);
        assert_eq!(attempt.shortcut, Some(Shortcut::CtrlV));
        assert_eq!(desktop.sent.len(), 4);

        let mut other = FakeDesktop::default();
        let attempt = insert(&mut other, Some(WINDOW), PasteWith::CtrlShiftV, TEXT);
        assert_eq!(attempt.shortcut, Some(Shortcut::CtrlShiftV));
    }

    #[test]
    fn a_clipboard_that_cannot_be_written_stops_the_paste() {
        for (error, refusal) in [
            (CopyError::Busy, Refusal::ClipboardBusy),
            (
                CopyError::Failed("full".into()),
                Refusal::ClipboardFailed("full".into()),
            ),
        ] {
            let mut desktop = FakeDesktop {
                copy_error: Some(error),
                ..FakeDesktop::default()
            };
            let attempt = insert_into(&mut desktop);
            assert_untouched(&desktop, &attempt, refusal);
        }
    }

    #[test]
    fn a_window_that_is_no_longer_in_front_is_refused() {
        let mut desktop = FakeDesktop {
            foreground: Window(8),
            ..FakeDesktop::default()
        };
        let attempt = insert_into(&mut desktop);
        assert_untouched(&desktop, &attempt, Refusal::FocusChanged);
        assert_eq!(desktop.field_reads, 0);
    }

    #[test]
    fn keys_that_windows_did_not_take_are_reported() {
        let mut desktop = FakeDesktop {
            takes_input: false,
            ..FakeDesktop::default()
        };
        assert_eq!(
            insert_into(&mut desktop).outcome,
            Outcome::Refused(Refusal::InputBlocked)
        );
    }

    #[test]
    fn a_text_that_does_not_show_up_is_not_called_inserted() {
        let mut desktop = FakeDesktop {
            // Left there by an earlier attempt.
            content: editable("Olá! Tudo certo?"),
            pastes: false,
            ..FakeDesktop::default()
        };
        assert_eq!(
            insert_into(&mut desktop).outcome,
            Outcome::Unconfirmed(Doubt::NotSeen)
        );

        let mut slow = FakeDesktop {
            content: editable("Olá! Tudo certo?"),
            paste_delay: Duration::from_millis(1_800),
            ..FakeDesktop::default()
        };
        assert_eq!(insert_into(&mut slow).outcome, Outcome::Inserted);
    }

    #[test]
    fn a_field_that_cannot_be_read_leaves_the_result_unconfirmed() {
        let mut desktop = FakeDesktop {
            content: Content::Editable { text: None },
            ..FakeDesktop::default()
        };
        assert_eq!(
            insert_into(&mut desktop).outcome,
            Outcome::Unconfirmed(Doubt::Unreadable)
        );
    }

    #[test]
    fn the_same_text_in_another_field_does_not_confirm() {
        for content in [editable("Olá! Tudo certo?"), Content::Password] {
            let mut desktop = FakeDesktop {
                pastes: false,
                after_paste: Some((vec![2], content.clone())),
                ..FakeDesktop::default()
            };
            let attempt = insert_into(&mut desktop);
            assert_eq!(attempt.outcome, Outcome::Unconfirmed(Doubt::FocusChanged));
            assert_eq!(attempt.field.unwrap().content, editable("Antes. "));
        }
    }

    #[test]
    fn line_breaks_and_special_spaces_do_not_hide_the_text() {
        let mut desktop = FakeDesktop {
            pastes: false,
            after_paste: Some((vec![1], editable("Olá!\u{a0}Tudo cer\r\nto?"))),
            ..FakeDesktop::default()
        };
        assert_eq!(insert_into(&mut desktop).outcome, Outcome::Inserted);
    }

    #[test]
    fn the_text_of_a_field_is_not_in_what_gets_logged() {
        let logged = format!("{:?}", editable("segredo"));
        assert!(!logged.contains("segredo"), "{logged}");
    }
}
