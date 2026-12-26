//! Connects the keyboard hook to the gesture recognizer.

use std::{
    sync::mpsc::{Receiver, RecvTimeoutError, channel},
    time::Duration,
};

use crate::{
    gesture::{Gesture, KeyEvent, Recognizer},
    keyboard_hook,
};

/// How often to check, while Ctrl+Win is held, that it really still is.
const RELEASE_CHECK_INTERVAL: Duration = Duration::from_millis(200);

/// Listens to Ctrl+Win and Esc until the app closes. `on_gesture` receives each
/// gesture and whether a Ditado is in progress after it. It runs outside the
/// hook, but should not take long: the next gesture waits for it.
pub fn spawn(
    on_installed: impl FnOnce(windows::core::Result<()>) + Send + 'static,
    on_gesture: impl Fn(Gesture, bool) + Send + 'static,
) {
    let (sender, events) = channel();
    keyboard_hook::spawn(sender, on_installed);
    std::thread::spawn(move || {
        let mut recognizer = Recognizer::default();
        while let Some(gestures) = next(&events, &mut recognizer) {
            for gesture in gestures {
                on_gesture(gesture, recognizer.dictating());
            }
        }
    });
}

/// Waits for the next key event. `None` when the hook is gone.
fn next(events: &Receiver<KeyEvent>, recognizer: &mut Recognizer) -> Option<Vec<Gesture>> {
    if !recognizer.shortcut_held() {
        return Some(recognizer.on_key(events.recv().ok()?));
    }
    match events.recv_timeout(RELEASE_CHECK_INTERVAL) {
        Ok(event) => Some(recognizer.on_key(event)),
        Err(RecvTimeoutError::Disconnected) => None,
        Err(RecvTimeoutError::Timeout) => {
            let held = keyboard_hook::held_keys();
            // Windows changes the state of a key only after the hook has
            // queued its event. So a release that `held` shows and the queue
            // does not have is one that the hook never saw.
            Some(match events.try_recv() {
                Ok(event) => recognizer.on_key(event),
                Err(_) => recognizer.on_held_keys(held),
            })
        }
    }
}
