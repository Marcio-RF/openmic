//! Follows the field where a Ditado put its text, to see how the user corrects it.
//!
//! This is the decision logic, with Windows behind `Desktop`. The core compares
//! the texts: this only says which one, and when. It can take `LIMIT`, so it has
//! a thread of its own, and nothing waits for it.
//!
//! No message here may have the text of the field.

use std::time::Duration;

use crate::insertion::{
    Content, Desktop, Field, FieldText, RETRY_INTERVAL, ReadError, Window, read_field,
};

/// How long the user has to correct the text.
pub const LIMIT: Duration = Duration::from_secs(30);
/// From the end of a read to the next one. Each read of a long field is work for
/// the app that has it.
const READ_INTERVAL: Duration = Duration::from_millis(400);
/// A text that stays the same for this long has no word that is half typed, as
/// far as can be known. Chosen, and not measured.
const SETTLED_AFTER: Duration = Duration::from_millis(800);

/// The text of the field before and after the user corrected it.
#[derive(Clone, PartialEq, Eq)]
pub struct Corrected {
    /// Right after the text of the Ditado went in, with that text. The core needs
    /// it to tell what was already around.
    pub before: String,
    pub now: String,
}

/// What ended an observation. The log has it, to tell why nothing was learned.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End {
    /// Another window is in front.
    WindowLeft,
    /// The focus is in another field, or the app made the same one again.
    OtherField,
    /// The field takes no text any more.
    NotEditable,
    FieldEmptied,
    /// `goes_on` said no.
    AnotherDitado,
    TimeOver,
    NotReadable,
    Password,
}

pub struct Observed {
    pub end: End,
    /// The texts of the field once the user is done with it, if it changed.
    pub corrected: Option<Corrected>,
}

/// Ends when the focus leaves the field, when `goes_on` says no, or after `LIMIT`.
///
/// Nothing is corrected if the field could not be read or became one of a
/// password. No read comes after one that got no answer: it may still be running,
/// and would hold those of the next Ditado.
pub fn observe(
    desktop: &mut impl Desktop,
    window: Window,
    field: &[i32],
    goes_on: impl Fn() -> bool,
) -> Observed {
    let limit = desktop.now() + LIMIT;
    let mut texts = None;
    let end = loop {
        if !goes_on() {
            break End::AnotherDitado;
        }
        if desktop.now() >= limit {
            break End::TimeOver;
        }
        match look(desktop, window, field) {
            Ok(text) if is_blank(&text) => break End::FieldEmptied,
            Ok(text) => {
                let now = desktop.now();
                texts
                    .get_or_insert_with(|| Texts::new(text.clone(), now))
                    .see(text, now);
            }
            Err(end) => break end,
        }
        // In short waits, so that the next Ditado gets what was learned.
        let next = desktop.now() + READ_INTERVAL;
        while goes_on() && desktop.now() < next {
            desktop.wait(RETRY_INTERVAL);
        }
    };
    let corrected = match end {
        End::NotReadable | End::Password => None,
        _ => texts.and_then(Texts::corrected),
    };
    Observed { end, corrected }
}

fn look(desktop: &mut impl Desktop, window: Window, wanted: &[i32]) -> Result<String, End> {
    match read_field(desktop, window) {
        Err(ReadError::FocusChanged) => Err(End::WindowLeft),
        Err(ReadError::Field(_)) => Err(End::NotReadable),
        Ok(Field { identity, .. }) if identity != wanted => Err(End::OtherField),
        Ok(Field { content, .. }) => match content {
            Content::Editable { text: Some(text) } => Ok(whole_words(text)),
            Content::Editable { text: None } => Err(End::NotReadable),
            Content::Password => Err(End::Password),
            Content::NotEditable => Err(End::NotEditable),
        },
    }
}

/// A long field is only read around the cursor, which may cut the first word and
/// the last one. The core could take what is left of one for a correction.
fn whole_words(field: FieldText) -> String {
    let FieldText {
        text,
        before_cursor,
    } = field;
    if before_cursor.is_none() {
        return text;
    }
    let after_first = text.split_once(char::is_whitespace);
    let words = after_first.and_then(|(_, rest)| rest.rsplit_once(char::is_whitespace));
    words.map(|(words, _)| words.to_owned()).unwrap_or_default()
}

/// A chat empties the field when the message goes. What comes next is another one.
fn is_blank(text: &str) -> bool {
    !text.contains(char::is_alphanumeric)
}

/// What was seen in the field.
struct Texts {
    first: String,
    /// The last one that stayed for `SETTLED_AFTER`, or the first.
    settled: String,
    last: String,
    last_since: Duration,
}

impl Texts {
    fn new(first: String, now: Duration) -> Self {
        Self {
            settled: first.clone(),
            last: first.clone(),
            first,
            last_since: now,
        }
    }

    fn see(&mut self, text: String, now: Duration) {
        if text != self.last {
            self.last = text;
            self.last_since = now;
        } else if now - self.last_since >= SETTLED_AFTER {
            self.settled = text;
        }
    }

    /// The last text may have a word that is half typed, and so may the settled
    /// one, if the user stopped to think. What came next tells.
    fn corrected(self) -> Option<Corrected> {
        let is_done = self.settled != self.first && !goes_on_with_a_word(&self.settled, &self.last);
        is_done.then_some(Corrected {
            before: self.first,
            now: self.settled,
        })
    }
}

/// Whether the change from one text to the other begins or ends inside of a word.
fn goes_on_with_a_word(before: &str, after: &str) -> bool {
    if before == after {
        return false;
    }
    let before: Vec<char> = before.chars().collect();
    let after: Vec<char> = after.chars().collect();
    let shortest = before.len().min(after.len());
    let same = |pairs: &mut dyn Iterator<Item = (&char, &char)>| {
        pairs.take_while(|(one, other)| one == other).count()
    };
    let start = same(&mut before.iter().zip(&after));
    let end = same(&mut before.iter().rev().zip(after.iter().rev())).min(shortest - start);
    let cuts = |text: &[char], at: usize| {
        let is_in_word = |at: Option<usize>| {
            at.and_then(|at| text.get(at))
                .is_some_and(|char| char.is_alphanumeric())
        };
        is_in_word(at.checked_sub(1)) && is_in_word(Some(at))
    };
    [&before, &after]
        .into_iter()
        .any(|text| cuts(text, start) || cuts(text, text.len() - end))
}

#[cfg(test)]
mod tests {
    use std::{
        cell::Cell,
        sync::{
            Arc,
            atomic::{AtomicBool, Ordering},
        },
    };

    use super::*;
    use crate::insertion::{
        FieldError,
        tests::{FakeDesktop, WINDOW, editable},
    };

    const BEFORE: &str = "Oi, Caelite";
    const AFTER: &str = "Oi, Kaelith";

    /// The field where `BEFORE` just went in.
    fn field() -> FakeDesktop {
        FakeDesktop::with(editable(BEFORE))
    }

    /// The text after the correction.
    fn observed(desktop: &mut FakeDesktop) -> Option<String> {
        let observed = observe(desktop, WINDOW, &[1], || true);
        observed.corrected.map(|corrected| corrected.now)
    }

    fn leave(desktop: &mut FakeDesktop) {
        desktop.foreground = Window(8);
    }

    #[test]
    fn the_corrected_text_comes_when_the_focus_leaves_the_field() {
        let ways: [fn(&mut FakeDesktop); 3] = [
            leave,
            |desktop| desktop.identity = vec![2],
            |desktop| desktop.content = Content::NotEditable,
        ];
        for way in ways {
            let mut desktop = field().then_text(3_000, AFTER).then(6_000, way);
            assert_eq!(observed(&mut desktop).as_deref(), Some(AFTER));
            let now = desktop.now();
            assert!(now < Duration::from_secs(7), "{now:?}");
        }
    }

    #[test]
    fn it_tells_what_ended_it() {
        type Way = fn(&mut FakeDesktop);
        let ways: [(Way, End); 8] = [
            (leave, End::WindowLeft),
            (|desktop| desktop.identity = vec![2], End::OtherField),
            (
                |desktop| desktop.content = Content::NotEditable,
                End::NotEditable,
            ),
            (|desktop| desktop.content = editable(""), End::FieldEmptied),
            (|_| {}, End::TimeOver),
            (
                |desktop| desktop.content = Content::Editable { text: None },
                End::NotReadable,
            ),
            (
                |desktop| desktop.field_error = Some(FieldError::NotResponding),
                End::NotReadable,
            ),
            (|desktop| desktop.content = Content::Password, End::Password),
        ];
        for (way, end) in ways {
            let mut desktop = field().then(3_000, way);
            assert_eq!(observe(&mut desktop, WINDOW, &[1], || true).end, end);
        }
    }

    #[test]
    fn the_text_before_is_that_of_right_after_the_ditado() {
        let mut desktop = field()
            .then_text(2_000, "Oi, Zoraide")
            .then_text(5_000, AFTER);
        let observed = observe(&mut desktop, WINDOW, &[1], || true);
        let corrected = observed.corrected.unwrap();
        assert!(corrected.before == BEFORE && corrected.now == AFTER);
    }

    #[test]
    fn it_ends_after_30_seconds() {
        let mut desktop = field()
            .then_text(28_000, AFTER)
            .then_text(30_500, "Oi, Zoraide");
        assert_eq!(observed(&mut desktop).as_deref(), Some(AFTER));
        let now = desktop.now();
        assert!(
            now >= LIMIT && now < LIMIT + Duration::from_secs(1),
            "{now:?}"
        );
    }

    #[test]
    fn it_ends_at_once_when_another_ditado_starts() {
        let mut desktop = field().then_text(1_000, AFTER);
        let asked = Cell::new(0);
        let goes_on = || {
            asked.set(asked.get() + 1);
            asked.get() < 60
        };
        let observed = observe(&mut desktop, WINDOW, &[1], goes_on);
        assert_eq!(observed.end, End::AnotherDitado);
        assert!(observed.corrected.is_some_and(|text| text.now == AFTER));
        assert!(desktop.now() < Duration::from_secs(4));

        // Before the first read, too.
        let mut desktop = field();
        let observed = observe(&mut desktop, WINDOW, &[1], || false);
        assert!(observed.corrected.is_none());
        assert_eq!(desktop.field_reads, 0);
    }

    #[test]
    fn a_read_that_has_the_text_of_the_next_ditado_tells_nothing_of_it() {
        for (before_it, expected) in [(BEFORE, None), (AFTER, Some(AFTER))] {
            let has_ended = Arc::new(AtomicBool::new(false));
            let ends = has_ended.clone();
            let with_both = format!("{before_it}. Vortana chegou");
            // A slow read may only end after the next Ditado started.
            let mut desktop = field()
                .then_text(2_000, before_it)
                .then(5_000, move |desktop| desktop.content = editable(&with_both))
                .then(5_400, move |_| ends.store(true, Ordering::SeqCst));
            let goes_on = || !has_ended.load(Ordering::SeqCst);
            let observed = observe(&mut desktop, WINDOW, &[1], goes_on);
            assert_eq!(
                observed.corrected.map(|texts| texts.now).as_deref(),
                expected
            );
        }
    }

    #[test]
    fn a_text_that_did_not_change_tells_nothing() {
        assert_eq!(observed(&mut field()), None);
        assert_eq!(observed(&mut field().then(3_000, leave)), None);
        // Nor one that is again as it was.
        let mut desktop = field().then_text(3_000, AFTER).then_text(6_000, BEFORE);
        assert_eq!(observed(&mut desktop), None);
    }

    #[test]
    fn a_word_that_is_half_typed_is_never_told() {
        // The user stops to think, and leaves right after the last letter.
        let mut desktop = field()
            .then_text(2_000, "Oi, Kae")
            .then_text(5_000, "Oi, Kaelit")
            .then(5_300, leave);
        assert_eq!(observed(&mut desktop), None);

        // The same, with the beginning of the word typed last.
        let mut desktop = field()
            .then_text(2_000, "Oi, lith")
            .then_text(5_000, "Oi, Kaelith")
            .then(5_300, leave);
        assert_eq!(observed(&mut desktop), None);

        // There was no pause, or a short one.
        for left_at in [5_300, 5_700] {
            let mut desktop = field().then_text(5_000, "Oi, Kae").then(left_at, leave);
            assert_eq!(observed(&mut desktop), None, "{left_at}");
        }
    }

    #[test]
    fn a_corrected_word_is_told_even_if_the_user_goes_on_writing() {
        for more in ["Oi, Kaelith, tudo", "Oi, Kaelith tu", "E a Oi, Kaelith"] {
            let mut desktop = field()
                .then_text(2_000, AFTER)
                .then(5_000, |desktop| desktop.content = editable(more))
                .then(5_300, leave);
            assert_eq!(observed(&mut desktop).as_deref(), Some(AFTER), "{more}");
        }
    }

    #[test]
    fn a_message_that_was_sent_tells_what_it_had() {
        for empty in ["", "\n", "\u{200b} "] {
            let mut desktop = field()
                .then_text(2_000, AFTER)
                .then(5_000, |desktop| desktop.content = editable(empty))
                .then_text(6_000, "Outra mensagem");
            assert_eq!(observed(&mut desktop).as_deref(), Some(AFTER), "{empty:?}");
        }
    }

    #[test]
    fn a_field_that_cannot_be_read_tells_nothing_and_is_not_read_again() {
        let ways: [fn(&mut FakeDesktop); 4] = [
            |desktop| desktop.content = Content::Password,
            |desktop| desktop.content = Content::Editable { text: None },
            |desktop| desktop.field_error = Some(FieldError::NotResponding),
            |desktop| {
                desktop.field_error = Some(FieldError::Failed(crate::cause::Cause::WRITER_PANICKED))
            },
        ];
        for (index, way) in ways.into_iter().enumerate() {
            let mut desktop = field()
                .then_text(2_000, AFTER)
                .then(5_000, way)
                .then(5_001, |desktop| desktop.field_reads = 0);
            assert_eq!(observed(&mut desktop), None, "{index}");
            assert!(desktop.field_reads <= 1, "{index}");
            assert!(desktop.now() < Duration::from_secs(6), "{index}");
        }
    }

    #[test]
    fn the_words_that_the_read_cut_are_left_out() {
        let part = |text: &str| Content::Editable {
            text: Some(FieldText {
                text: text.into(),
                before_cursor: Some(String::new()),
            }),
        };
        let before = part("tes Oi, Caelite, tudo be");
        let whole = "Oi, Caelite, tudo";
        let mut desktop = FakeDesktop::with(before).then(2_000, move |desktop| {
            desktop.content = part("es Oi, Kaelith, tudo bom ho");
        });
        let observed = observe(&mut desktop, WINDOW, &[1], || true);
        let corrected = observed.corrected.unwrap();
        assert!(corrected.before == whole && corrected.now == "Oi, Kaelith, tudo bom");
    }
}
