//! Recognizes the Ctrl+Win gestures and Esc from a stream of key events.
//!
//! This is pure logic: the time and the state of the keyboard arrive with each
//! event, so nothing here reads a clock or calls the system.

use std::time::Duration;

use serde::Serialize;

/// Ctrl+Win released before this is a tap. From here on it is a hold.
pub const HOLD_THRESHOLD: Duration = Duration::from_millis(300);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
    LeftCtrl,
    RightCtrl,
    LeftWin,
    RightWin,
    /// Only a press, and not its repeats or its release: see `escape.rs`.
    Esc {
        /// It was kept from the app in focus, because there was a Ditado.
        taken: bool,
    },
    /// Any other key. Which one is deliberately not known here.
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Modifier {
    Ctrl,
    Win,
}

#[derive(Clone, Copy, Debug)]
pub struct KeyEvent {
    pub key: Key,
    pub pressed: bool,
    pub at: Duration,
    /// The keys that the system had as down just before this event.
    pub held: HeldKeys,
}

/// Used to notice the releases that never arrive as events: with Win+L or a
/// UAC prompt, the keys go up on another desktop.
#[derive(Clone, Copy, Debug, Default)]
pub struct HeldKeys {
    pub left_ctrl: bool,
    pub right_ctrl: bool,
    pub left_win: bool,
    pub right_win: bool,
    pub shift_or_alt: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Gesture {
    /// Ctrl+Win went down and a Ditado began.
    Started { pressed_last: Modifier },
    /// A tap: the Ditado goes on with no key held, until the next tap.
    HandsFree {
        held_ms: u64,
        released_first: Modifier,
    },
    /// The Ditado is complete.
    Finished {
        by: FinishedBy,
        held_ms: u64,
        released_first: Modifier,
    },
    /// The Ditado is to be discarded.
    Cancelled {
        by: CancelledBy,
        /// `None` if Ctrl+Win was not held.
        held_ms: Option<u64>,
    },
    /// Esc with no Ditado to cancel, which means nothing here.
    EscPassed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CancelledBy {
    /// Ctrl+Win was the beginning of another shortcut.
    OtherKey,
    Esc,
    /// Ctrl+Win went up without an event, so nobody knows when.
    LostRelease,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FinishedBy {
    /// Another tap, after `HandsFree`.
    Tap,
    /// The release of the keys that were held to talk.
    Hold,
}

#[derive(Default)]
pub struct Recognizer {
    down: HeldKeys,
    dictating: bool,
    /// Ctrl+Win, from the moment both are down until one of them goes up or
    /// the Ditado is cancelled.
    shortcut: Option<Shortcut>,
}

struct Shortcut {
    since: Duration,
    /// Whether this press began the Ditado, or came to finish it.
    began: bool,
}

impl Recognizer {
    /// For a Ditado that did not start after all, or that ended without a
    /// gesture. Otherwise the next tap would finish it instead of starting one,
    /// and the release of the keys could finish a Ditado of the FAB.
    pub fn end_dictation(&mut self) {
        self.dictating = false;
        self.shortcut = None;
    }

    /// While this is true, call `on_held_keys` from time to time.
    pub fn shortcut_held(&self) -> bool {
        self.shortcut.is_some()
    }

    pub fn on_key(&mut self, event: KeyEvent) -> Vec<Gesture> {
        let mut gestures = self.on_held_keys(event.held);
        gestures.extend(match event.key {
            Key::LeftCtrl | Key::RightCtrl => self.on_modifier(event, Modifier::Ctrl),
            Key::LeftWin | Key::RightWin => self.on_modifier(event, Modifier::Win),
            Key::Esc { taken } => Some(self.on_esc(taken, event.at)),
            Key::Other if event.pressed && self.shortcut_held() => {
                Some(self.cancel(CancelledBy::OtherKey, event.at))
            }
            Key::Other => None,
        });
        gestures
    }

    /// Forgets the keys that went up without an event.
    ///
    /// It never takes a key as down: AltGr also holds a left Ctrl that nobody
    /// pressed, and the hook hides only its events.
    pub fn on_held_keys(&mut self, held: HeldKeys) -> Vec<Gesture> {
        self.down.left_ctrl &= held.left_ctrl;
        self.down.right_ctrl &= held.right_ctrl;
        self.down.left_win &= held.left_win;
        self.down.right_win &= held.right_win;
        if self.down.has_shortcut() || self.shortcut.take().is_none() {
            return vec![];
        }
        self.dictating = false;
        vec![Gesture::Cancelled {
            by: CancelledBy::LostRelease,
            held_ms: None,
        }]
    }

    fn on_modifier(&mut self, event: KeyEvent, modifier: Modifier) -> Option<Gesture> {
        let was_down = self.down.has_shortcut();
        match event.key {
            Key::LeftCtrl => self.down.left_ctrl = event.pressed,
            Key::RightCtrl => self.down.right_ctrl = event.pressed,
            Key::LeftWin => self.down.left_win = event.pressed,
            _ => self.down.right_win = event.pressed,
        }
        match (was_down, self.down.has_shortcut()) {
            (false, true) if !event.held.shift_or_alt => self.on_shortcut_down(event.at, modifier),
            (true, false) => self.on_shortcut_up(event.at, modifier),
            _ => None,
        }
    }

    fn on_shortcut_down(&mut self, at: Duration, pressed_last: Modifier) -> Option<Gesture> {
        let began = !self.dictating;
        self.dictating = true;
        self.shortcut = Some(Shortcut { since: at, began });
        began.then_some(Gesture::Started { pressed_last })
    }

    fn on_shortcut_up(&mut self, at: Duration, released_first: Modifier) -> Option<Gesture> {
        let Shortcut { since, began } = self.shortcut.take()?;
        let held = at.saturating_sub(since);
        let held_ms = millis(held);
        if began && held < HOLD_THRESHOLD {
            return Some(Gesture::HandsFree {
                held_ms,
                released_first,
            });
        }
        self.dictating = false;
        Some(Gesture::Finished {
            by: if began {
                FinishedBy::Hold
            } else {
                FinishedBy::Tap
            },
            held_ms,
            released_first,
        })
    }

    /// The Ditado may still be there to cancel after the last gesture of it,
    /// while its text is made. It may also be so new that Esc was not taken.
    fn on_esc(&mut self, taken: bool, at: Duration) -> Gesture {
        if taken || self.dictating {
            self.cancel(CancelledBy::Esc, at)
        } else {
            Gesture::EscPassed
        }
    }

    fn cancel(&mut self, by: CancelledBy, at: Duration) -> Gesture {
        self.dictating = false;
        let shortcut = self.shortcut.take();
        Gesture::Cancelled {
            by,
            held_ms: shortcut.map(|shortcut| millis(at.saturating_sub(shortcut.since))),
        }
    }
}

impl HeldKeys {
    fn has_shortcut(self) -> bool {
        (self.left_ctrl || self.right_ctrl) && (self.left_win || self.right_win)
    }
}

fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::assert_variants;

    #[test]
    fn gestures_have_the_shape_that_the_window_reads() {
        assert_variants!(include_str!("../../wire/gesture.json"), Gesture, {
            Gesture::Started { .. } => "started": Gesture::Started {
                pressed_last: Modifier::Win,
            },
            Gesture::HandsFree { .. } => "handsFree": Gesture::HandsFree {
                held_ms: 142,
                released_first: Modifier::Win,
            },
            Gesture::Finished { .. } => "finished": Gesture::Finished {
                by: FinishedBy::Hold,
                held_ms: 850,
                released_first: Modifier::Ctrl,
            },
            Gesture::Cancelled { .. } => "cancelled": Gesture::Cancelled {
                by: CancelledBy::Esc,
                held_ms: None,
            },
            Gesture::EscPassed => "escPassed": Gesture::EscPassed,
        });
        assert_variants!(include_str!("../../wire/modifier.json"), Modifier, {
            Modifier::Ctrl => "ctrl": Modifier::Ctrl,
            Modifier::Win => "win": Modifier::Win,
        });
        assert_variants!(include_str!("../../wire/finished-by.json"), FinishedBy, {
            FinishedBy::Tap => "tap": FinishedBy::Tap,
            FinishedBy::Hold => "hold": FinishedBy::Hold,
        });
        assert_variants!(include_str!("../../wire/cancelled-by.json"), CancelledBy, {
            CancelledBy::OtherKey => "otherKey": CancelledBy::OtherKey,
            CancelledBy::Esc => "esc": CancelledBy::Esc,
            CancelledBy::LostRelease => "lostRelease": CancelledBy::LostRelease,
        });
    }

    const ESC: Key = Key::Esc { taken: true };
    const PASSED_ESC: Key = Key::Esc { taken: false };

    /// A keyboard under the test's control, with its own clock.
    #[derive(Default)]
    struct Keyboard {
        recognizer: Recognizer,
        now: Duration,
        held: HeldKeys,
    }

    impl Keyboard {
        /// Also what Windows sends when a held key repeats.
        fn press(&mut self, key: Key) -> Vec<Gesture> {
            self.send(key, true)
        }

        fn release(&mut self, key: Key) -> Vec<Gesture> {
            self.send(key, false)
        }

        fn hold_shortcut(&mut self) {
            self.press(Key::LeftCtrl);
            self.press(Key::LeftWin);
        }

        fn release_shortcut(&mut self) -> Vec<Gesture> {
            let gestures = self.release(Key::LeftWin);
            self.release(Key::LeftCtrl);
            gestures
        }

        /// The key goes up where the hook does not see it.
        fn lose_release(&mut self, key: Key) {
            self.set_held(key, false);
        }

        fn wait(&mut self, ms: u64) {
            self.now += Duration::from_millis(ms);
        }

        fn send(&mut self, key: Key, pressed: bool) -> Vec<Gesture> {
            let gestures = self.recognizer.on_key(KeyEvent {
                key,
                pressed,
                at: self.now,
                held: self.held,
            });
            self.set_held(key, pressed);
            gestures
        }

        fn set_held(&mut self, key: Key, held: bool) {
            match key {
                Key::LeftCtrl => self.held.left_ctrl = held,
                Key::RightCtrl => self.held.right_ctrl = held,
                Key::LeftWin => self.held.left_win = held,
                Key::RightWin => self.held.right_win = held,
                Key::Esc { .. } | Key::Other => {}
            }
        }
    }

    fn cancelled(by: CancelledBy, held_ms: Option<u64>) -> [Gesture; 1] {
        [Gesture::Cancelled { by, held_ms }]
    }

    fn started(pressed_last: Modifier) -> [Gesture; 1] {
        [Gesture::Started { pressed_last }]
    }

    #[test]
    fn a_ditado_starts_when_the_second_key_goes_down() {
        let mut keyboard = Keyboard::default();

        assert_eq!(keyboard.press(Key::LeftCtrl), []);
        assert_eq!(
            keyboard.press(Key::LeftWin),
            [Gesture::Started {
                pressed_last: Modifier::Win
            }]
        );
    }

    #[test]
    fn a_tap_leaves_the_ditado_running_and_another_tap_finishes_it() {
        let mut keyboard = Keyboard::default();

        keyboard.press(Key::LeftCtrl);
        keyboard.press(Key::LeftWin);
        keyboard.wait(299);
        assert_eq!(
            keyboard.release(Key::LeftWin),
            [Gesture::HandsFree {
                held_ms: 299,
                released_first: Modifier::Win
            }]
        );
        assert_eq!(keyboard.release(Key::LeftCtrl), []);

        keyboard.wait(5_000);
        assert_eq!(keyboard.press(Key::LeftWin), []);
        assert_eq!(keyboard.press(Key::LeftCtrl), []);
        keyboard.wait(80);
        assert_eq!(
            keyboard.release(Key::LeftCtrl),
            [Gesture::Finished {
                by: FinishedBy::Tap,
                held_ms: 80,
                released_first: Modifier::Ctrl
            }]
        );
        assert_eq!(keyboard.release(Key::LeftWin), []);
    }

    #[test]
    fn after_a_ditado_that_ended_without_a_gesture_a_tap_starts_another() {
        let mut keyboard = Keyboard::default();
        keyboard.hold_shortcut();
        // As when there is no key: the shortcut is still down.
        keyboard.recognizer.end_dictation();
        keyboard.release_shortcut();
        keyboard.press(Key::LeftCtrl);
        assert_eq!(keyboard.press(Key::LeftWin), started(Modifier::Win));

        keyboard.release_shortcut();
        keyboard.recognizer.end_dictation();
        keyboard.press(Key::LeftCtrl);
        assert_eq!(keyboard.press(Key::LeftWin), started(Modifier::Win));
    }

    #[test]
    fn the_release_of_a_shortcut_whose_ditado_already_ended_means_nothing() {
        for held_ms in [100, 5_000] {
            let mut keyboard = Keyboard::default();
            keyboard.hold_shortcut();
            keyboard.wait(held_ms);
            // As at the longest duration, or in a tap during the processing.
            keyboard.recognizer.end_dictation();
            assert_eq!(keyboard.press(Key::LeftWin), [], "a repeat");
            assert_eq!(keyboard.release_shortcut(), []);

            keyboard.press(Key::LeftCtrl);
            assert_eq!(keyboard.press(Key::LeftWin), started(Modifier::Win));
        }
    }

    #[test]
    fn holding_to_talk_finishes_on_release() {
        let mut keyboard = Keyboard::default();

        keyboard.press(Key::LeftWin);
        keyboard.press(Key::LeftCtrl);
        keyboard.wait(300);
        assert_eq!(
            keyboard.release(Key::LeftCtrl),
            [Gesture::Finished {
                by: FinishedBy::Hold,
                held_ms: 300,
                released_first: Modifier::Ctrl
            }]
        );
        assert_eq!(keyboard.release(Key::LeftWin), []);
    }

    #[test]
    fn either_side_of_ctrl_and_win_works() {
        let mut keyboard = Keyboard::default();

        keyboard.press(Key::RightWin);
        assert_eq!(keyboard.press(Key::RightCtrl), started(Modifier::Ctrl));
        assert_eq!(keyboard.press(Key::LeftCtrl), []);
        assert_eq!(keyboard.release(Key::RightCtrl), []);
        keyboard.wait(400);
        assert_eq!(
            keyboard.release(Key::LeftCtrl),
            [Gesture::Finished {
                by: FinishedBy::Hold,
                held_ms: 400,
                released_first: Modifier::Ctrl
            }]
        );
    }

    #[test]
    fn another_key_with_the_shortcut_held_cancels_once() {
        let mut keyboard = Keyboard::default();

        keyboard.hold_shortcut();
        keyboard.wait(120);
        assert_eq!(
            keyboard.press(Key::Other),
            cancelled(CancelledBy::OtherKey, Some(120))
        );
        assert_eq!(keyboard.press(Key::Other), []);
        assert_eq!(keyboard.release(Key::Other), []);
        assert_eq!(keyboard.release_shortcut(), []);

        assert!(!keyboard.recognizer.dictating);
        keyboard.press(Key::LeftCtrl);
        assert_eq!(keyboard.press(Key::LeftWin), started(Modifier::Win));
    }

    #[test]
    fn another_key_during_the_second_tap_cancels_instead_of_finishing() {
        let mut keyboard = Keyboard::default();
        keyboard.hold_shortcut();
        keyboard.release_shortcut();

        keyboard.hold_shortcut();
        keyboard.wait(50);
        assert_eq!(
            keyboard.press(Key::Other),
            cancelled(CancelledBy::OtherKey, Some(50))
        );
        assert_eq!(keyboard.release_shortcut(), []);
    }

    #[test]
    fn typing_does_not_disturb_a_hands_free_ditado() {
        let mut keyboard = Keyboard::default();
        keyboard.hold_shortcut();
        keyboard.release_shortcut();

        assert_eq!(keyboard.press(Key::Other), []);
        assert_eq!(keyboard.release(Key::Other), []);
        assert_eq!(keyboard.press(Key::LeftCtrl), []);
        assert_eq!(keyboard.press(Key::Other), []);
        assert!(keyboard.recognizer.dictating);
    }

    #[test]
    fn releasing_a_key_that_was_already_down_does_not_cancel() {
        let mut keyboard = Keyboard::default();

        keyboard.press(Key::Other);
        keyboard.hold_shortcut();
        assert_eq!(keyboard.release(Key::Other), []);
        assert!(keyboard.recognizer.dictating);
    }

    #[test]
    fn a_shortcut_that_already_has_shift_or_alt_is_not_ours() {
        let mut keyboard = Keyboard::default();
        keyboard.held.shift_or_alt = true;

        keyboard.press(Key::LeftCtrl);
        assert_eq!(keyboard.press(Key::LeftWin), []);
        assert_eq!(keyboard.press(Key::Other), []);
        assert_eq!(keyboard.release_shortcut(), []);
        assert!(!keyboard.recognizer.dictating);
    }

    #[test]
    fn automatic_repeat_is_not_a_new_press() {
        let mut keyboard = Keyboard::default();

        keyboard.press(Key::LeftCtrl);
        assert_eq!(keyboard.press(Key::LeftCtrl), []);
        assert_eq!(keyboard.press(Key::LeftWin), started(Modifier::Win));
        for _ in 0..20 {
            keyboard.wait(30);
            assert_eq!(keyboard.press(Key::LeftWin), []);
        }
        assert_eq!(
            keyboard.release(Key::LeftWin),
            [Gesture::Finished {
                by: FinishedBy::Hold,
                held_ms: 600,
                released_first: Modifier::Win
            }]
        );
    }

    #[test]
    fn a_repeat_after_a_cancellation_does_not_start_again() {
        let mut keyboard = Keyboard::default();

        keyboard.hold_shortcut();
        keyboard.press(ESC);
        assert_eq!(keyboard.press(Key::LeftWin), []);
        assert_eq!(keyboard.release_shortcut(), []);
    }

    #[test]
    fn esc_cancels_a_hands_free_ditado() {
        let mut keyboard = Keyboard::default();
        keyboard.hold_shortcut();
        keyboard.release_shortcut();

        assert_eq!(keyboard.press(ESC), cancelled(CancelledBy::Esc, None));
        assert!(!keyboard.recognizer.dictating);
    }

    #[test]
    fn esc_cancels_a_ditado_after_its_last_gesture() {
        let mut keyboard = Keyboard::default();
        keyboard.hold_shortcut();
        keyboard.wait(500);
        keyboard.release_shortcut();

        assert_eq!(keyboard.press(ESC), cancelled(CancelledBy::Esc, None));
    }

    #[test]
    fn esc_cancels_a_ditado_that_the_hook_did_not_know_of_yet() {
        let mut keyboard = Keyboard::default();
        keyboard.hold_shortcut();

        assert_eq!(
            keyboard.press(PASSED_ESC),
            cancelled(CancelledBy::Esc, Some(0))
        );
    }

    #[test]
    fn esc_cancels_a_ditado_while_holding_to_talk() {
        let mut keyboard = Keyboard::default();
        keyboard.hold_shortcut();
        keyboard.wait(900);

        assert_eq!(keyboard.press(ESC), cancelled(CancelledBy::Esc, Some(900)));
        assert_eq!(keyboard.release_shortcut(), []);
    }

    #[test]
    fn esc_outside_a_ditado_is_passed_over() {
        let mut keyboard = Keyboard::default();

        assert_eq!(keyboard.press(PASSED_ESC), [Gesture::EscPassed]);

        keyboard.hold_shortcut();
        keyboard.wait(500);
        keyboard.release_shortcut();
        assert_eq!(keyboard.press(PASSED_ESC), [Gesture::EscPassed]);
    }

    #[test]
    fn a_win_key_left_down_by_the_lock_screen_does_not_complete_the_shortcut() {
        let mut keyboard = Keyboard::default();
        keyboard.press(Key::LeftWin);
        keyboard.press(Key::Other);
        keyboard.lose_release(Key::LeftWin);

        assert_eq!(keyboard.press(Key::LeftCtrl), []);
        assert_eq!(keyboard.press(Key::LeftWin), started(Modifier::Win));
    }

    #[test]
    fn a_ditado_does_not_go_on_when_the_release_of_the_shortcut_is_lost() {
        let mut keyboard = Keyboard::default();
        keyboard.hold_shortcut();

        assert!(keyboard.recognizer.shortcut_held());
        assert_eq!(keyboard.recognizer.on_held_keys(keyboard.held), []);

        keyboard.lose_release(Key::LeftWin);
        keyboard.lose_release(Key::LeftCtrl);
        assert_eq!(
            keyboard.recognizer.on_held_keys(keyboard.held),
            cancelled(CancelledBy::LostRelease, None)
        );
        assert!(!keyboard.recognizer.dictating);
        assert!(!keyboard.recognizer.shortcut_held());
        assert_eq!(keyboard.recognizer.on_held_keys(keyboard.held), []);
    }

    #[test]
    fn the_next_key_also_reveals_a_lost_release() {
        let mut keyboard = Keyboard::default();
        keyboard.hold_shortcut();
        keyboard.lose_release(Key::LeftWin);
        keyboard.lose_release(Key::LeftCtrl);

        assert_eq!(
            keyboard.press(Key::Other),
            cancelled(CancelledBy::LostRelease, None)
        );
    }

    #[test]
    fn the_ctrl_of_alt_gr_is_not_taken_from_the_system_state() {
        let mut keyboard = Keyboard::default();
        // The hook drops its event, but Windows has it as down.
        keyboard.held.left_ctrl = true;

        assert_eq!(keyboard.press(Key::LeftWin), []);
    }
}
