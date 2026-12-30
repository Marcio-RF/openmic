//! Pastes a text into the field in focus, and says honestly what came of it.
//!
//! This is the decision logic. Windows is behind `Desktop`, so nothing here
//! calls the system. It can take a few seconds: never call it from the
//! keyboard hook or from the thread that receives gestures.

use std::{fmt, time::Duration};

use serde::{Serialize, Serializer};

use crate::cause::Cause;

/// How long to wait for the user to let go of the modifiers.
pub const RELEASE_LIMIT: Duration = Duration::from_secs(1);
/// How long to look for an editable field. Browsers only build their tree of
/// elements when first asked for it, and until then the focus is on no field.
pub const FIELD_LIMIT: Duration = Duration::from_millis(1500);
/// How long to wait for the text to show up in the field.
pub const CONFIRMATION_LIMIT: Duration = Duration::from_secs(2);
pub const RETRY_INTERVAL: Duration = Duration::from_millis(50);
/// How much of the end of a long text is enough to know it by, in bytes and
/// without spaces. What is read before the cursor is longer.
const ENOUGH_TO_KNOW: usize = 1_000;

/// The window class of Windows Terminal.
const WINDOWS_TERMINAL: &str = "CASCADIA_HOSTING_WINDOW_CLASS";
/// Of the console that comes with Windows, where Ctrl+Shift+V does not paste.
const CLASSIC_CONSOLE: &str = "ConsoleWindowClass";
/// Of Git Bash, where neither of the two shortcuts pastes.
const MINTTY: &str = "mintty";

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
    /// Replaces what is in the clipboard, only for the paste.
    fn copy(&mut self, text: &str) -> Result<(), CopyError>;
    /// Puts back what `copy` replaced, unless somebody changed the clipboard.
    fn give_back(&mut self);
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
    /// `text` is `None` when the app does not let it be read. The webview only
    /// gets to know whether it could be.
    Editable {
        #[serde(rename = "readable", serialize_with = "is_some")]
        text: Option<FieldText>,
    },
}

/// What the user has in a field. It stays in memory: it is not to be logged,
/// so not even `Debug` shows it.
#[derive(Clone, PartialEq, Eq)]
pub struct FieldText {
    /// All of it, or only what is around the cursor.
    pub text: String,
    /// The end of what is before the cursor. Only for a field that is too long
    /// to be read whole.
    pub before_cursor: Option<String>,
}

impl FieldText {
    pub fn whole(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            before_cursor: None,
        }
    }
}

fn is_some<S: Serializer>(text: &Option<FieldText>, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_bool(text.is_some())
}

impl fmt::Debug for FieldText {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "FieldText({} bytes)", self.text.len())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FieldError {
    NotResponding,
    Failed(Cause),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CopyError {
    /// Another app keeps the clipboard open.
    Busy,
    Failed(Cause),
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Shortcut {
    CtrlV,
    CtrlShiftV,
}

/// The identity of the field where the user was when the Ditado started, or why
/// the text cannot go into any.
pub type Origin = Result<Vec<i32>, Refusal>;

/// What came of an insertion, for the diagnostics window.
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
    /// The field could be read before the paste, and no longer after it.
    NoLongerReadable,
    /// The field can be read, and the text did not show up in it.
    NotSeen,
    /// The focus went elsewhere before the text was seen.
    FocusChanged,
    NotResponding,
    /// A terminal that does not let its text be read. Whether the shortcut
    /// pastes in it is not known either.
    UnreadableTerminal,
}

impl Outcome {
    /// Whether the text is in the field, as far as can be known. If not, it has
    /// to go to the clipboard, or it could be lost.
    pub fn went_in(&self) -> bool {
        // Many apps do not let their text be read, so it is as good as it gets
        // in them.
        matches!(self, Self::Inserted | Self::Unconfirmed(Doubt::Unreadable))
    }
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
    FieldFailed(Cause),
    NotEditable,
    Password,
    ClipboardBusy,
    ClipboardFailed(Cause),
    FocusChanged,
    /// Windows did not take the keys.
    InputBlocked,
    /// By the user, before anything was changed.
    Cancelled,
    /// No shortcut is known to paste in this app.
    NoShortcut,
}

/// Looks for the field in focus in `window`, for `insert` to find it again.
pub fn find_origin(desktop: &mut impl Desktop, window: Option<Window>) -> Origin {
    let window = window.ok_or(Refusal::NoWindow)?;
    let target = desktop.target(window).ok_or(Refusal::NoWindow)?;
    check_not_elevated(&target)?;
    find_field(desktop, window, None, &mut None)
}

/// Whether the field in focus, in any window, is known to be of a password. It
/// looks only once, because the user is waiting for the text.
pub fn is_password_in_focus(desktop: &mut impl Desktop) -> bool {
    matches!(
        desktop.focused_field(),
        Ok(Field {
            content: Content::Password,
            ..
        })
    )
}

/// `window` is the one where the user wants the text, and `origin` the field in
/// it. `may_paste` is asked once, before anything is changed, and `false` gives
/// up. If the text did not go in, it may still be in the clipboard.
pub fn insert(
    desktop: &mut impl Desktop,
    window: Option<Window>,
    origin: &Origin,
    text: &str,
    may_paste: impl FnOnce() -> bool,
) -> Attempt {
    let mut attempt = Attempt {
        target: window.and_then(|window| desktop.target(window)),
        field: None,
        shortcut: None,
        outcome: Outcome::Refused(Refusal::NoWindow),
    };
    if let (Some(window), Some(target)) = (window, attempt.target.clone()) {
        let pasted = origin.clone().and_then(|origin| {
            let place = Place {
                window,
                target: &target,
                origin: &origin,
            };
            paste(desktop, &place, text, may_paste, &mut attempt)
        });
        attempt.outcome = match pasted {
            Ok(()) => match confirm(desktop, window, text, &mut attempt) {
                Outcome::Unconfirmed(Doubt::Unreadable) if is_terminal(&target) => {
                    Outcome::Unconfirmed(Doubt::UnreadableTerminal)
                }
                outcome => outcome,
            },
            Err(refusal) => Outcome::Refused(refusal),
        };
        if attempt.outcome.went_in() {
            desktop.give_back();
        }
    }
    attempt
}

/// Where the text goes.
struct Place<'a> {
    window: Window,
    target: &'a Target,
    origin: &'a [i32],
}

fn check_not_elevated(target: &Target) -> Result<(), Refusal> {
    match target.elevated {
        Some(false) => Ok(()),
        Some(true) => Err(Refusal::Elevated),
        None => Err(Refusal::ElevationUnknown),
    }
}

/// Sends the shortcut, or does not and says why.
fn paste(
    desktop: &mut impl Desktop,
    place: &Place,
    text: &str,
    may_paste: impl FnOnce() -> bool,
    attempt: &mut Attempt,
) -> Result<(), Refusal> {
    let window = place.window;
    check_not_elevated(place.target)?;
    let shortcut = Shortcut::to_paste_in(place.target).ok_or(Refusal::NoShortcut)?;
    wait_for_release(desktop)?;
    let found = find_field(desktop, window, Some(place.origin), &mut attempt.field)?;
    if !may_paste() {
        return Err(Refusal::Cancelled);
    }
    desktop.copy(text).map_err(|error| match error {
        CopyError::Busy => Refusal::ClipboardBusy,
        CopyError::Failed(cause) => Refusal::ClipboardFailed(cause),
    })?;

    // The focus may have moved in the meantime, even inside the same window.
    // Between this read and `send` it still can, and nothing closes that gap:
    // Windows has no way to send keys to a given field. So only what returns at
    // once comes after it. The modifiers do, because the read may take a while
    // and a gesture may have started during it.
    check_still_there(desktop, window, &found, &mut attempt.field)?;
    let held = desktop.held_modifiers();
    if is_gesture(&held) {
        return Err(Refusal::ShortcutHeld);
    }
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

/// Why there is no field of the target to look at.
pub enum ReadError {
    /// Another window is in front.
    FocusChanged,
    Field(FieldError),
}

impl From<ReadError> for Refusal {
    fn from(error: ReadError) -> Self {
        match error {
            ReadError::FocusChanged => Self::FocusChanged,
            ReadError::Field(FieldError::NotResponding) => Self::NotResponding,
            ReadError::Field(FieldError::Failed(cause)) => Self::FieldFailed(cause),
        }
    }
}

/// The field in focus, only if `window` is in front before and after the read.
/// The focus is that of the whole system, so what was read could otherwise be
/// of another app, and it is thrown away.
pub fn read_field(desktop: &mut impl Desktop, window: Window) -> Result<Field, ReadError> {
    if desktop.foreground() != Some(window) {
        return Err(ReadError::FocusChanged);
    }
    let field = desktop.focused_field();
    if desktop.foreground() != Some(window) {
        return Err(ReadError::FocusChanged);
    }
    field.map_err(ReadError::Field)
}

/// Waits for an editable field, and gives its identity. With a `wanted` one, no
/// other will do. Leaves in `seen` the last element of the window that had the
/// focus.
fn find_field(
    desktop: &mut impl Desktop,
    window: Window,
    wanted: Option<&[i32]>,
    seen: &mut Option<Field>,
) -> Result<Vec<i32>, Refusal> {
    let deadline = desktop.now() + FIELD_LIMIT;
    loop {
        let refusal = match read_field(desktop, window) {
            Ok(field) => {
                let field = seen.insert(field);
                let is_other = wanted.is_some_and(|wanted| field.identity != wanted);
                match field.content {
                    Content::Password => return Err(Refusal::Password),
                    Content::Editable { .. } if is_other => return Err(Refusal::FocusChanged),
                    Content::Editable { .. } => return Ok(field.identity.clone()),
                    Content::NotEditable if is_other => Refusal::FocusChanged,
                    Content::NotEditable => Refusal::NotEditable,
                }
            }
            Err(error @ ReadError::Field(FieldError::Failed(_))) => error.into(),
            Err(error) => return Err(error.into()),
        };
        if desktop.now() >= deadline {
            return Err(refusal);
        }
        desktop.wait(RETRY_INTERVAL);
    }
}

/// Reads the field once more, and refuses anything but `found`, still editable.
fn check_still_there(
    desktop: &mut impl Desktop,
    window: Window,
    found: &[i32],
    seen: &mut Option<Field>,
) -> Result<(), Refusal> {
    let field = read_field(desktop, window)?;
    if field.identity != found && field.content != Content::Password {
        return Err(Refusal::FocusChanged);
    }
    match seen.insert(field).content {
        Content::Editable { .. } => Ok(()),
        Content::Password => Err(Refusal::Password),
        Content::NotEditable => Err(Refusal::NotEditable),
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
    let lost = if times_before.is_some() {
        Doubt::NoLongerReadable
    } else {
        Doubt::Unreadable
    };
    let deadline = desktop.now() + CONFIRMATION_LIMIT;
    loop {
        desktop.wait(RETRY_INTERVAL);
        let doubt = match read_field(desktop, window) {
            Ok(field)
                if field.identity != before.identity || field.content == Content::Password =>
            {
                Doubt::FocusChanged
            }
            Ok(field) => {
                let times = field.times(text);
                let is_before_cursor = field.has_new_before_cursor(text, &before);
                attempt.field = Some(field);
                match (times_before, times) {
                    (Some(before), Some(now)) if now > before || is_before_cursor => {
                        return Outcome::Inserted;
                    }
                    (Some(_), Some(_)) => Doubt::NotSeen,
                    _ => lost.clone(),
                }
            }
            Err(ReadError::FocusChanged) => {
                return Outcome::Unconfirmed(Doubt::FocusChanged);
            }
            Err(ReadError::Field(FieldError::NotResponding)) => {
                return Outcome::Unconfirmed(Doubt::NotResponding);
            }
            Err(ReadError::Field(FieldError::Failed(_))) => lost.clone(),
        };
        if desktop.now() >= deadline {
            return Outcome::Unconfirmed(doubt);
        }
    }
}

impl Field {
    /// How many times `text` is in it. `None` if it cannot be read.
    fn times(&self, text: &str) -> Option<usize> {
        let all = without_spaces(&self.text()?.text);
        Some(all.matches(&without_spaces(text)).count())
    }

    /// Whether `text` ends at the cursor, and did not in `before`. A field that
    /// is not read whole may only show the end of a long text.
    fn has_new_before_cursor(&self, text: &str, before: &Self) -> bool {
        let before_cursor =
            |field: &Self| Some(without_spaces(field.text()?.before_cursor.as_ref()?));
        let Some(now) = before_cursor(self) else {
            return false;
        };
        let text = without_spaces(text);
        let is_end_of_text = now.len() >= ENOUGH_TO_KNOW && text.ends_with(&now);
        (now.ends_with(&text) || is_end_of_text) && before_cursor(before) != Some(now)
    }

    fn text(&self) -> Option<&FieldText> {
        match &self.content {
            Content::Editable { text } => text.as_ref(),
            _ => None,
        }
    }
}

/// Terminals break lines and web pages change spaces.
fn without_spaces(text: &str) -> String {
    text.split_whitespace().collect()
}

impl Shortcut {
    /// `None` where neither of them pastes.
    fn to_paste_in(target: &Target) -> Option<Self> {
        match target.window_class.as_str() {
            WINDOWS_TERMINAL => Some(Self::CtrlShiftV),
            MINTTY => None,
            _ => Some(Self::CtrlV),
        }
    }
}

fn is_terminal(target: &Target) -> bool {
    [WINDOWS_TERMINAL, CLASSIC_CONSOLE, MINTTY].contains(&target.window_class.as_str())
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
pub mod tests {
    use std::collections::VecDeque;

    use windows::core::HRESULT;

    use super::*;
    use crate::wire::{assert_same, assert_variants};

    const TEXT: &str = "Olá! Tudo certo?";
    pub const WINDOW: Window = Window(7);

    /// With a code that Windows has no message for, which would be in the
    /// language of the system.
    fn cause(code: u32) -> Cause {
        windows::core::Error::from_hresult(HRESULT(code.cast_signed())).into()
    }

    type Change = Box<dyn FnOnce(&mut FakeDesktop) + Send>;

    /// An app with one field, which pastes what is in the clipboard.
    pub struct FakeDesktop {
        pub foreground: Window,
        target: Target,
        pub content: Content,
        pub identity: Vec<i32>,
        pub field_error: Option<FieldError>,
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
        /// Where the focus goes, in the same window, while the text is copied.
        after_copy: Option<(Vec<i32>, Content)>,
        /// What the read of the field gives after the text is copied.
        error_after_copy: Option<FieldError>,
        /// Where the focus goes after the paste.
        after_paste: Option<(Vec<i32>, Content)>,
        /// What the read of the field gives after the paste.
        error_after_paste: Option<FieldError>,
        /// The read, counted from 1, during which another app comes to front.
        other_app_at_read: Option<usize>,
        /// What the user does later, in the order of the times.
        later: VecDeque<(Duration, Change)>,
        now: Duration,
        clipboard: Option<String>,
        given_back: bool,
        sent: Vec<Stroke>,
        pending: Option<(Duration, String)>,
        pub field_reads: usize,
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
                after_copy: None,
                error_after_copy: None,
                after_paste: None,
                error_after_paste: None,
                other_app_at_read: None,
                later: VecDeque::new(),
                now: Duration::ZERO,
                clipboard: None,
                given_back: false,
                sent: vec![],
                pending: None,
                field_reads: 0,
            }
        }
    }

    impl FakeDesktop {
        pub fn with(content: Content) -> Self {
            Self {
                content,
                ..Self::default()
            }
        }

        pub fn not_editable() -> Self {
            Self::with(Content::NotEditable)
        }

        pub fn without_input() -> Self {
            Self {
                takes_input: false,
                ..Self::default()
            }
        }

        /// The changes come in the order of their times.
        pub fn then(mut self, ms: u64, change: impl FnOnce(&mut Self) + Send + 'static) -> Self {
            let at = Duration::from_millis(ms);
            self.later.push_back((at, Box::new(change)));
            self
        }

        pub fn then_text(self, ms: u64, text: &'static str) -> Self {
            self.then(ms, |desktop| desktop.content = editable(text))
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
            if self.other_app_at_read == Some(self.field_reads) {
                self.foreground = Window(8);
                self.identity = vec![8];
                self.content = editable("de outro app");
            }
            if let Some(error) = &self.field_error {
                return Err(error.clone());
            }
            if let Some((_, pasted)) = self.pending.take_if(|(at, _)| *at <= self.now)
                && let Content::Editable { text: Some(text) } = &mut self.content
            {
                text.text.push_str(&pasted);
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
            if let Some((identity, content)) = self.after_copy.take() {
                self.identity = identity;
                self.content = content;
            }
            if let Some(error) = self.error_after_copy.take() {
                self.field_error = Some(error);
            }
            Ok(())
        }

        fn give_back(&mut self) {
            self.given_back = true;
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
            if let Some(error) = self.error_after_paste.take() {
                self.field_error = Some(error);
            }
            self.takes_input
        }

        fn now(&mut self) -> Duration {
            self.now
        }

        fn wait(&mut self, duration: Duration) {
            self.now += duration;
            while self.later.front().is_some_and(|(at, _)| *at <= self.now) {
                let (_, change) = self.later.pop_front().unwrap();
                change(self);
            }
        }
    }

    pub fn editable(text: &str) -> Content {
        Content::Editable {
            text: Some(FieldText::whole(text)),
        }
    }

    fn insert_into(desktop: &mut FakeDesktop) -> Attempt {
        let origin = Ok(desktop.identity.clone());
        insert(desktop, Some(WINDOW), &origin, TEXT, || true)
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

    /// The entry `inserted` of `wire/attempt.json`.
    pub fn inserted() -> Attempt {
        Attempt {
            target: Some(Target {
                app: Some("chrome.exe".into()),
                window_class: "Chrome_WidgetWin_1".into(),
                elevated: Some(false),
            }),
            field: Some(Field {
                identity: vec![1],
                control_type: "Edit".into(),
                class_name: "box".into(),
                content: editable("Olá! Deu certo?"),
            }),
            shortcut: Some(Shortcut::CtrlV),
            outcome: Outcome::Inserted,
        }
    }

    #[test]
    fn an_attempt_has_the_shape_that_the_window_reads() {
        let refused = |target, refusal| Attempt {
            target,
            field: None,
            shortcut: None,
            outcome: Outcome::Refused(refusal),
        };
        let unknown_app = Target {
            app: None,
            window_class: "Shell".into(),
            elevated: None,
        };
        let sent = |attempt: Attempt| serde_json::to_value(attempt).unwrap();
        assert_same(
            include_str!("../../wire/attempt.json"),
            [
                ("inserted", sent(inserted())),
                (
                    "unknownApp",
                    sent(refused(Some(unknown_app), Refusal::ElevationUnknown)),
                ),
                ("noWindow", sent(refused(None, Refusal::NoWindow))),
            ],
        );
    }

    #[test]
    fn the_parts_of_an_attempt_have_the_shape_that_the_window_reads() {
        assert_variants!(include_str!("../../wire/shortcut.json"), Shortcut, {
            Shortcut::CtrlV => "ctrlV": Shortcut::CtrlV,
            Shortcut::CtrlShiftV => "ctrlShiftV": Shortcut::CtrlShiftV,
        });
        assert_variants!(include_str!("../../wire/field-content.json"), Content, {
            Content::Password => "password": Content::Password,
            Content::NotEditable => "notEditable": Content::NotEditable,
            Content::Editable { .. } => "editable": editable("Olá! Deu certo?"),
        });
        assert_variants!(include_str!("../../wire/outcome.json"), Outcome, {
            Outcome::Inserted => "inserted": Outcome::Inserted,
            Outcome::Unconfirmed(_) => "unconfirmed": Outcome::Unconfirmed(Doubt::NotSeen),
            Outcome::Refused(_) => "refused": Outcome::Refused(
                Refusal::FieldFailed(cause(0xA000_0001))
            ),
        });
        assert_variants!(include_str!("../../wire/doubt.json"), Doubt, {
            Doubt::Unreadable => "unreadable": Doubt::Unreadable,
            Doubt::NoLongerReadable => "noLongerReadable": Doubt::NoLongerReadable,
            Doubt::NotSeen => "notSeen": Doubt::NotSeen,
            Doubt::FocusChanged => "focusChanged": Doubt::FocusChanged,
            Doubt::NotResponding => "notResponding": Doubt::NotResponding,
            Doubt::UnreadableTerminal => "unreadableTerminal": Doubt::UnreadableTerminal,
        });
        assert_variants!(include_str!("../../wire/refusal.json"), Refusal, {
            Refusal::NoWindow => "noWindow": Refusal::NoWindow,
            Refusal::Elevated => "elevated": Refusal::Elevated,
            Refusal::ElevationUnknown => "elevationUnknown": Refusal::ElevationUnknown,
            Refusal::ShortcutHeld => "shortcutHeld": Refusal::ShortcutHeld,
            Refusal::NotResponding => "notResponding": Refusal::NotResponding,
            Refusal::FieldFailed(_) => "fieldFailed": Refusal::FieldFailed(cause(0xA000_0001)),
            Refusal::NotEditable => "notEditable": Refusal::NotEditable,
            Refusal::Password => "password": Refusal::Password,
            Refusal::ClipboardBusy => "clipboardBusy": Refusal::ClipboardBusy,
            Refusal::ClipboardFailed(_) => "clipboardFailed": Refusal::ClipboardFailed(cause(0xA000_0002)),
            Refusal::FocusChanged => "focusChanged": Refusal::FocusChanged,
            Refusal::InputBlocked => "inputBlocked": Refusal::InputBlocked,
            Refusal::Cancelled => "cancelled": Refusal::Cancelled,
            Refusal::NoShortcut => "noShortcut": Refusal::NoShortcut,
        });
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
        let attempt = insert(&mut desktop, None, &Ok(vec![1]), TEXT, || true);
        assert_untouched(&desktop, &attempt, Refusal::NoWindow);
        let attempt = insert(&mut desktop, Some(Window(8)), &Ok(vec![1]), TEXT, || true);
        assert_untouched(&desktop, &attempt, Refusal::NoWindow);
    }

    #[test]
    fn a_ditado_cancelled_until_the_paste_changes_nothing() {
        let mut desktop = FakeDesktop::default();
        let attempt = insert(&mut desktop, Some(WINDOW), &Ok(vec![1]), TEXT, || false);
        assert_untouched(&desktop, &attempt, Refusal::Cancelled);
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
            field_error: Some(FieldError::Failed(cause(0xA000_0001))),
            ..FakeDesktop::default()
        };
        let attempt = insert_into(&mut desktop);
        assert_untouched(&desktop, &attempt, Refusal::FieldFailed(cause(0xA000_0001)));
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
    fn windows_terminal_gets_ctrl_shift_v() {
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
    }

    #[test]
    fn a_terminal_that_no_shortcut_is_known_to_paste_in_is_refused() {
        let mut desktop = FakeDesktop::default();
        desktop.target.window_class = "mintty".into();
        let attempt = insert_into(&mut desktop);
        assert_untouched(&desktop, &attempt, Refusal::NoShortcut);
    }

    #[test]
    fn a_terminal_that_cannot_be_read_does_not_count_as_inserted() {
        for class in ["CASCADIA_HOSTING_WINDOW_CLASS", "ConsoleWindowClass"] {
            let mut desktop = FakeDesktop {
                content: Content::Editable { text: None },
                ..FakeDesktop::default()
            };
            desktop.target.window_class = class.into();
            let outcome = insert_into(&mut desktop).outcome;
            assert_eq!(outcome, Outcome::Unconfirmed(Doubt::UnreadableTerminal));
            assert!(!outcome.went_in());
        }
    }

    #[test]
    fn the_classic_console_gets_ctrl_v() {
        let mut desktop = FakeDesktop::default();
        desktop.target.window_class = "ConsoleWindowClass".into();
        let attempt = insert_into(&mut desktop);
        assert_eq!(attempt.shortcut, Some(Shortcut::CtrlV));
        assert_eq!(attempt.outcome, Outcome::Inserted);
    }

    #[test]
    fn the_origin_is_the_editable_field_in_focus() {
        let mut desktop = FakeDesktop {
            identity: vec![4, 2],
            // A browser that was not asked for its elements before.
            field_ready_at: Duration::from_millis(900),
            ..FakeDesktop::default()
        };
        assert_eq!(find_origin(&mut desktop, Some(WINDOW)), Ok(vec![4, 2]));
        assert_eq!(desktop.clipboard, None);
        assert_eq!(desktop.sent, []);
    }

    #[test]
    fn a_password_field_is_no_origin_even_if_it_takes_long_to_show() {
        for ready_at in [0, 900] {
            let mut desktop = FakeDesktop {
                content: Content::Password,
                field_ready_at: Duration::from_millis(ready_at),
                ..FakeDesktop::default()
            };
            let origin = find_origin(&mut desktop, Some(WINDOW));
            assert_eq!(origin, Err(Refusal::Password));
        }
    }

    #[test]
    fn only_a_field_that_is_known_to_be_of_a_password_is_one() {
        for (content, field_error, expected) in [
            (Content::Password, None, true),
            (Content::Password, Some(FieldError::NotResponding), false),
            (editable("Antes. "), None, false),
            (Content::NotEditable, None, false),
        ] {
            let mut desktop = FakeDesktop {
                // Wherever the user is now.
                foreground: Window(8),
                content,
                field_error,
                ..FakeDesktop::default()
            };
            assert_eq!(is_password_in_focus(&mut desktop), expected);
            assert_eq!(desktop.field_reads, 1);
        }
    }

    #[test]
    fn the_origin_is_unknown_where_there_is_no_field_to_insert_into() {
        let with = |change: fn(&mut FakeDesktop)| {
            let mut desktop = FakeDesktop::default();
            change(&mut desktop);
            find_origin(&mut desktop, Some(WINDOW))
        };
        for (origin, refusal) in [
            (
                with(|desktop| desktop.target.elevated = Some(true)),
                Refusal::Elevated,
            ),
            (
                with(|desktop| desktop.target.elevated = None),
                Refusal::ElevationUnknown,
            ),
            (
                with(|desktop| desktop.content = Content::NotEditable),
                Refusal::NotEditable,
            ),
            (
                with(|desktop| desktop.field_error = Some(FieldError::NotResponding)),
                Refusal::NotResponding,
            ),
            (
                with(|desktop| desktop.foreground = Window(8)),
                Refusal::FocusChanged,
            ),
            (
                find_origin(&mut FakeDesktop::default(), None),
                Refusal::NoWindow,
            ),
        ] {
            assert_eq!(origin, Err(refusal));
        }
    }

    #[test]
    fn a_text_for_another_field_of_the_same_window_is_refused() {
        for (content, refusal) in [
            (editable("Outra conversa. "), Refusal::FocusChanged),
            (Content::NotEditable, Refusal::FocusChanged),
            (Content::Password, Refusal::Password),
        ] {
            let mut desktop = FakeDesktop {
                identity: vec![2],
                content,
                ..FakeDesktop::default()
            };
            let attempt = insert(&mut desktop, Some(WINDOW), &Ok(vec![1]), TEXT, || true);
            assert_untouched(&desktop, &attempt, refusal);
        }
    }

    #[test]
    fn without_an_origin_nothing_is_inserted_even_if_there_is_a_field_now() {
        for refusal in [
            Refusal::Elevated,
            Refusal::NotEditable,
            Refusal::NotResponding,
        ] {
            let mut desktop = FakeDesktop::default();
            let origin = Err(refusal.clone());
            let attempt = insert(&mut desktop, Some(WINDOW), &origin, TEXT, || true);
            assert_untouched(&desktop, &attempt, refusal);
            assert_eq!(attempt.target, Some(desktop.target.clone()));
            assert_eq!(desktop.field_reads, 0);
        }
    }

    #[test]
    fn the_clipboard_is_given_back_only_once_the_text_went_in() {
        let mut inserted = FakeDesktop::default();
        insert_into(&mut inserted);
        assert!(inserted.given_back);

        let mut unreadable = FakeDesktop {
            content: Content::Editable { text: None },
            ..FakeDesktop::default()
        };
        insert_into(&mut unreadable);
        assert!(unreadable.given_back);
        // Not while the app may still be about to paste.
        assert!(unreadable.now >= Duration::from_secs(2));

        let mut not_seen = FakeDesktop {
            pastes: false,
            ..FakeDesktop::default()
        };
        insert_into(&mut not_seen);
        assert!(!not_seen.given_back);
    }

    #[test]
    fn only_a_text_that_is_in_the_field_as_far_as_can_be_known_went_in() {
        assert!(Outcome::Inserted.went_in());
        assert!(Outcome::Unconfirmed(Doubt::Unreadable).went_in());
        for doubt in [
            Doubt::NoLongerReadable,
            Doubt::NotSeen,
            Doubt::FocusChanged,
            Doubt::NotResponding,
            Doubt::UnreadableTerminal,
        ] {
            assert!(!Outcome::Unconfirmed(doubt).went_in());
        }
        for refusal in [
            Refusal::NoWindow,
            Refusal::Elevated,
            Refusal::NotEditable,
            Refusal::NotResponding,
            Refusal::FocusChanged,
            Refusal::InputBlocked,
            Refusal::Password,
        ] {
            assert!(!Outcome::Refused(refusal).went_in());
        }
    }

    #[test]
    fn a_clipboard_that_cannot_be_written_stops_the_paste() {
        for (error, refusal) in [
            (CopyError::Busy, Refusal::ClipboardBusy),
            (
                CopyError::Failed(cause(0xA000_0002)),
                Refusal::ClipboardFailed(cause(0xA000_0002)),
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
    fn a_focus_that_moves_while_the_text_is_copied_stops_the_paste() {
        for (identity, content, refusal) in [
            (vec![2], Content::Password, Refusal::Password),
            (vec![1], Content::Password, Refusal::Password),
            (vec![2], editable("Outro. "), Refusal::FocusChanged),
            (vec![2], Content::NotEditable, Refusal::FocusChanged),
            (vec![1], Content::NotEditable, Refusal::NotEditable),
        ] {
            let mut desktop = FakeDesktop {
                after_copy: Some((identity, content)),
                ..FakeDesktop::default()
            };
            let attempt = insert_into(&mut desktop);
            assert_eq!(attempt.outcome, Outcome::Refused(refusal));
            assert_eq!(attempt.shortcut, None);
            assert_eq!(desktop.sent, []);
        }
    }

    #[test]
    fn a_field_that_can_no_longer_be_read_stops_the_paste() {
        for (error, refusal) in [
            (FieldError::NotResponding, Refusal::NotResponding),
            (
                FieldError::Failed(cause(0xA000_0003)),
                Refusal::FieldFailed(cause(0xA000_0003)),
            ),
        ] {
            let mut desktop = FakeDesktop {
                error_after_copy: Some(error),
                ..FakeDesktop::default()
            };
            let attempt = insert_into(&mut desktop);
            assert_eq!(attempt.outcome, Outcome::Refused(refusal));
            assert_eq!(desktop.sent, []);
        }
    }

    #[test]
    fn the_field_of_an_app_that_comes_to_front_is_never_shown() {
        // The reads: to find the field, right before the paste, and to confirm.
        for (read, outcome, seen) in [
            (1, Outcome::Refused(Refusal::FocusChanged), None),
            (
                2,
                Outcome::Refused(Refusal::FocusChanged),
                Some(editable("Antes. ")),
            ),
            (
                3,
                Outcome::Unconfirmed(Doubt::FocusChanged),
                Some(editable("Antes. ")),
            ),
        ] {
            for identity_is_shared in [false, true] {
                let mut desktop = FakeDesktop {
                    other_app_at_read: Some(read),
                    ..FakeDesktop::default()
                };
                if identity_is_shared {
                    desktop.identity = vec![8];
                }
                let attempt = insert_into(&mut desktop);
                assert_eq!(attempt.field.map(|field| field.content), seen);
                assert_eq!(attempt.outcome, outcome);
            }
        }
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
    fn a_field_that_could_be_read_and_no_longer_can_does_not_count_as_inserted() {
        let failed = || Some(FieldError::Failed(cause(0xA000_0004)));
        let unreadable = || Content::Editable { text: None };
        for (content, error) in [
            (unreadable(), None),
            (Content::NotEditable, None),
            (editable("Antes. "), failed()),
        ] {
            let mut desktop = FakeDesktop {
                pastes: false,
                after_paste: Some((vec![1], content)),
                error_after_paste: error,
                ..FakeDesktop::default()
            };
            let outcome = insert_into(&mut desktop).outcome;
            assert_eq!(outcome, Outcome::Unconfirmed(Doubt::NoLongerReadable));
            assert!(!desktop.given_back);
        }

        // One that never could stays as good as it gets.
        let mut never = FakeDesktop {
            content: unreadable(),
            error_after_paste: failed(),
            ..FakeDesktop::default()
        };
        let outcome = insert_into(&mut never).outcome;
        assert_eq!(outcome, Outcome::Unconfirmed(Doubt::Unreadable));
    }

    /// A field too long to be read whole, with the cursor between these two.
    fn around_cursor(before: &str, after: &str) -> Content {
        let characters: Vec<char> = before.chars().collect();
        let start = characters.len().saturating_sub(2_000);
        let before: String = characters[start..].iter().collect();
        Content::Editable {
            text: Some(FieldText {
                text: format!("{before}{after}"),
                before_cursor: Some(before),
            }),
        }
    }

    #[test]
    fn a_long_text_in_a_long_field_is_known_by_what_is_before_the_cursor() {
        let long: String = (0..600)
            .map(|number| format!("palavra {number} "))
            .collect();
        let antes = "Antes. ".repeat(3_000);
        let pasted = |text: &str| around_cursor(&format!("{antes}{text}"), "Depois.");
        let not_seen = Outcome::Unconfirmed(Doubt::NotSeen);
        for (before, text, after, expected) in [
            (pasted(""), &long, pasted(&long), Outcome::Inserted),
            (pasted(""), &long, pasted(""), not_seen.clone()),
            // It got too long with the paste.
            (editable("Antes. "), &long, pasted(&long), Outcome::Inserted),
            // The end of another text.
            (pasted(""), &long, pasted("palavra 599 "), not_seen.clone()),
            (pasted(""), &long, pasted("599 "), not_seen.clone()),
            // The cursor went to the beginning.
            (
                pasted(""),
                &long,
                around_cursor("", &antes),
                not_seen.clone(),
            ),
            // It was already there, and the paste did nothing.
            (pasted(&long), &long, pasted(&long), not_seen),
        ] {
            let mut desktop = FakeDesktop {
                content: before,
                pastes: false,
                after_paste: Some((vec![1], after)),
                ..FakeDesktop::default()
            };
            let origin = Ok(vec![1]);
            let attempt = insert(&mut desktop, Some(WINDOW), &origin, text, || true);
            assert_eq!(attempt.outcome, expected);
        }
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
