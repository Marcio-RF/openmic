//! Decides which presses of Esc are only for the Ditado, and do not reach the
//! app in focus.
//!
//! This is pure logic, for the callback of the keyboard hook: it takes no time.

use std::time::Duration;

/// Windows repeats a key that is held at least this often, even with the
/// slowest setting of its accessibility options (2 s). A press that comes later
/// is a new one, and the release of the last one was lost: it was on another
/// desktop, as with Win+L.
const REPEAT_LIMIT: Duration = Duration::from_secs(3);

/// A press belongs to one side until it ends: the app gets the press, its
/// repeats and its release, or nothing at all.
#[derive(Default)]
pub struct Escape(Option<Press>);

struct Press {
    taken: bool,
    last_seen: Duration,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Decision {
    /// The app must not see this event.
    pub taken: bool,
    /// It is a press, and not a repeat or a release.
    pub is_new: bool,
}

impl Escape {
    /// `held` is whether Windows has it as down before this event, which it
    /// never does for a press that was taken. `can_cancel` is whether there is a
    /// Ditado to cancel.
    pub fn on_event(
        &mut self,
        pressed: bool,
        at: Duration,
        held: bool,
        can_cancel: bool,
    ) -> Decision {
        let current = self
            .0
            .take()
            .filter(|press| !pressed || press.is_repeated(at, held));
        let is_new = pressed && current.is_none();
        let taken = match current {
            Some(press) => press.taken,
            None => is_new && can_cancel,
        };
        if pressed {
            self.0 = Some(Press {
                taken,
                last_seen: at,
            });
        }
        Decision { taken, is_new }
    }
}

impl Press {
    fn is_repeated(&self, at: Duration, held: bool) -> bool {
        if self.taken {
            at.saturating_sub(self.last_seen) < REPEAT_LIMIT
        } else {
            held
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A keyboard with only this key, and an app that gets what is not taken.
    #[derive(Default)]
    struct Keyboard {
        escape: Escape,
        now: Duration,
        /// What Windows has, from what was not taken.
        held: bool,
        can_cancel: bool,
        /// The presses that are for this app to act on, and whether each one
        /// was taken.
        presses: Vec<bool>,
        app_got: Vec<&'static str>,
    }

    impl Keyboard {
        fn during_a_ditado() -> Self {
            Self {
                can_cancel: true,
                ..Self::default()
            }
        }

        fn send(&mut self, pressed: bool) {
            let decision = self
                .escape
                .on_event(pressed, self.now, self.held, self.can_cancel);
            if decision.is_new {
                self.presses.push(decision.taken);
            }
            if !decision.taken {
                self.held = pressed;
                self.app_got.push(if pressed { "down" } else { "up" });
            }
        }

        fn wait(&mut self, ms: u64) {
            self.now += Duration::from_millis(ms);
        }
    }

    #[test]
    fn without_a_ditado_esc_is_for_the_app() {
        let mut keyboard = Keyboard::default();
        keyboard.send(true);
        keyboard.send(false);
        assert_eq!(keyboard.app_got, ["down", "up"]);
        assert_eq!(keyboard.presses, [false]);
    }

    #[test]
    fn during_a_ditado_the_app_gets_neither_the_press_nor_the_release() {
        let mut keyboard = Keyboard::during_a_ditado();
        keyboard.send(true);
        // The press cancelled it.
        keyboard.can_cancel = false;
        keyboard.wait(80);
        keyboard.send(false);
        assert_eq!(keyboard.app_got, [""; 0]);
        assert_eq!(keyboard.presses, [true]);

        keyboard.wait(80);
        keyboard.send(true);
        keyboard.send(false);
        assert_eq!(keyboard.app_got, ["down", "up"]);
    }

    #[test]
    fn the_repeats_of_the_press_that_cancelled_do_not_reach_the_app() {
        let mut keyboard = Keyboard::during_a_ditado();
        keyboard.send(true);
        keyboard.can_cancel = false;
        for wait in [1_000, 30, 30, 2_000] {
            keyboard.wait(wait);
            keyboard.send(true);
        }
        keyboard.send(false);
        assert_eq!(keyboard.app_got, [""; 0]);
        assert_eq!(keyboard.presses, [true]);
    }

    #[test]
    fn a_press_that_began_before_the_ditado_stays_with_the_app() {
        let mut keyboard = Keyboard::default();
        keyboard.send(true);
        keyboard.can_cancel = true;
        keyboard.send(true);
        keyboard.send(false);
        assert_eq!(keyboard.app_got, ["down", "down", "up"]);
        assert_eq!(keyboard.presses, [false]);
    }

    #[test]
    fn a_release_without_a_press_is_for_the_app() {
        let mut keyboard = Keyboard::during_a_ditado();
        keyboard.send(false);
        assert_eq!(keyboard.app_got, ["up"]);
        assert_eq!(keyboard.presses, [false; 0]);
    }

    #[test]
    fn after_a_lost_release_the_next_press_is_a_new_one() {
        let mut taken = Keyboard::during_a_ditado();
        taken.send(true);
        taken.can_cancel = false;
        taken.wait(3_000);
        taken.send(true);
        assert_eq!(taken.app_got, ["down"]);
        assert_eq!(taken.presses, [true, false]);

        let mut passed = Keyboard::default();
        passed.send(true);
        passed.held = false;
        passed.can_cancel = true;
        passed.send(true);
        assert_eq!(passed.app_got, ["down"]);
        assert_eq!(passed.presses, [false, true]);
    }
}
