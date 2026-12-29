//! Connects the keyboard hook to the gesture recognizer.

use std::{
    sync::mpsc::{Receiver, RecvTimeoutError, channel},
    time::Duration,
};

use crate::{
    cause::Cause,
    gesture::{Gesture, KeyEvent, Recognizer},
    keyboard_hook,
    threads::{self, ThreadName},
};

/// How often to check, while Ctrl+Win is held, that it really still is.
const RELEASE_CHECK_INTERVAL: Duration = Duration::from_millis(200);

/// Listens to Ctrl+Win and Esc until the app closes. `on_gesture` receives each
/// gesture. It runs outside the hook, but should not take long: the next
/// gesture waits for it. `is_recording` tells whether the Ditado that a gesture
/// started is still being recorded.
pub fn spawn(
    on_installed: impl FnOnce(windows::core::Result<()>) + Send + 'static,
    is_recording: impl Fn() -> bool + Send + 'static,
    on_gesture: impl Fn(Gesture) + Send + 'static,
) -> Result<(), Cause> {
    let (sender, events) = channel();
    keyboard_hook::spawn(sender, on_installed)?;
    let run = move || listen(&events, is_recording, on_gesture);
    threads::spawn(ThreadName::GESTURES, run).map(drop)
}

/// Until the hook is gone.
fn listen(
    events: &Receiver<KeyEvent>,
    is_recording: impl Fn() -> bool,
    on_gesture: impl Fn(Gesture),
) {
    let mut recognizer = Recognizer::default();
    loop {
        match threads::catch(|| next(events, &mut recognizer, &is_recording)) {
            Some(Some(gestures)) => {
                for gesture in gestures {
                    threads::catch(|| on_gesture(gesture));
                }
            }
            Some(None) => return,
            // What it knew about the keys may be wrong. A recording that they
            // hold then ends with the next press, or at its limit.
            None => recognizer = Recognizer::default(),
        }
    }
}

/// Waits for the next key event. `None` when the hook is gone.
fn next(
    events: &Receiver<KeyEvent>,
    recognizer: &mut Recognizer,
    is_recording: impl Fn() -> bool,
) -> Option<Vec<Gesture>> {
    let follow_dictation = |recognizer: &mut Recognizer| {
        if !is_recording() {
            recognizer.end_dictation();
        }
    };
    let on_key = |recognizer: &mut Recognizer, event| {
        follow_dictation(recognizer);
        recognizer.on_key(event)
    };
    if !recognizer.shortcut_held() {
        return Some(on_key(recognizer, events.recv().ok()?));
    }
    match events.recv_timeout(RELEASE_CHECK_INTERVAL) {
        Ok(event) => Some(on_key(recognizer, event)),
        Err(RecvTimeoutError::Disconnected) => None,
        Err(RecvTimeoutError::Timeout) => {
            let held = keyboard_hook::held_keys();
            // Windows changes the state of a key only after the hook has
            // queued its event. So a release that `held` shows and the queue
            // does not have is one that the hook never saw.
            Some(match events.try_recv() {
                Ok(event) => on_key(recognizer, event),
                Err(_) => {
                    follow_dictation(recognizer);
                    recognizer.on_held_keys(held)
                }
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;
    use crate::gesture::{HeldKeys, Key};

    fn key(key: Key) -> KeyEvent {
        KeyEvent {
            key,
            pressed: true,
            at: Duration::ZERO,
            held: HeldKeys::default(),
        }
    }

    #[test]
    fn a_panic_with_a_gesture_does_not_stop_the_next_ones() {
        let (sender, events) = channel();
        let esc = Key::Esc { taken: true };
        for _ in 0..5 {
            sender.send(key(esc)).unwrap();
        }
        drop(sender);
        let (asked, received) = (Cell::new(0), Cell::new(0));
        let is_recording = || {
            asked.set(asked.get() + 1);
            assert!(asked.get() != 3, "with the third key");
            true
        };
        listen(&events, is_recording, |_| {
            received.set(received.get() + 1);
            assert!(received.get() != 1, "with the first gesture");
        });
        // The third one was lost before it was a gesture.
        assert_eq!((asked.get(), received.get()), (5, 4));
    }

    #[test]
    fn a_ditado_that_ends_with_the_shortcut_held_ends_for_the_shortcut_too() {
        let (sender, events) = channel();
        let mut recognizer = Recognizer::default();
        for key in [Key::LeftCtrl, Key::LeftWin] {
            let event = KeyEvent {
                key,
                pressed: true,
                at: Duration::ZERO,
                held: HeldKeys {
                    left_ctrl: true,
                    ..HeldKeys::default()
                },
            };
            sender.send(event).unwrap();
        }
        next(&events, &mut recognizer, || false);
        next(&events, &mut recognizer, || true);
        assert!(recognizer.shortcut_held());

        // No key goes up or down. Another Ditado, of the FAB, may begin before
        // the user releases these.
        assert_eq!(next(&events, &mut recognizer, || false), Some(vec![]));
        assert!(!recognizer.shortcut_held());
    }
}
