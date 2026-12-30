//! The low-level keyboard hook: the system side of `gesture.rs`.
//!
//! It only observes: every event goes on to the next hook and to the app in
//! focus, but for the Esc that cancels a Ditado (`escape.rs`). Windows silently removes a hook whose callback is slow, so the
//! callback only reads the state of a few keys and queues the event.

use std::{
    cell::{OnceCell, RefCell},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::Sender,
    },
    time::Instant,
};

use windows::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    System::{
        LibraryLoader::GetModuleHandleW,
        Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_HIGHEST},
    },
    UI::{
        Input::KeyboardAndMouse::{
            GetAsyncKeyState, VIRTUAL_KEY, VK_ESCAPE, VK_LCONTROL, VK_LWIN, VK_MENU, VK_RCONTROL,
            VK_RWIN, VK_SHIFT,
        },
        WindowsAndMessaging::{
            CallNextHookEx, GetMessageW, HC_ACTION, KBDLLHOOKSTRUCT, LLKHF_UP, MSG,
            SetWindowsHookExW, WH_KEYBOARD_LL,
        },
    },
};

use crate::{
    cause::Cause,
    escape::Escape,
    gesture::{HeldKeys, Key, KeyEvent},
    threads::{self, ThreadName},
};

/// Set in the scan code of the left Ctrl that Windows makes up when AltGr is
/// pressed, on layouts that have it, such as ABNT2.
const MADE_UP_SCAN_CODE: u32 = 0x200;

/// Marks the keys that this app itself presses, in the extra information of
/// each one. They are no gesture of the user.
pub const SYNTHESIZED: usize = 0x4F70_4D69;

static SLOWEST_CALLBACK_MICROS: AtomicU64 = AtomicU64::new(0);

static TAKES_ESC: AtomicBool = AtomicBool::new(false);

thread_local! {
    /// Windows runs the callback on the thread that installed the hook.
    static LISTENER: OnceCell<Listener> = const { OnceCell::new() };
}

struct Listener {
    started: Instant,
    events: Sender<KeyEvent>,
    escape: RefCell<Escape>,
}

/// While there is a Ditado to cancel, Esc is only for this app.
pub fn take_esc(takes: bool) {
    TAKES_ESC.store(takes, Ordering::Relaxed);
}

/// Installs the hook on a thread of its own and sends it every key event.
/// `on_installed` tells whether Windows accepted the hook.
pub fn spawn(
    events: Sender<KeyEvent>,
    on_installed: impl FnOnce(windows::core::Result<()>) + Send + 'static,
) -> Result<(), Cause> {
    threads::spawn(ThreadName::KEYBOARD_HOOK, move || {
        LISTENER.with(|listener| {
            let _ = listener.set(Listener {
                started: Instant::now(),
                events,
                escape: RefCell::default(),
            });
        });
        match install() {
            Ok(()) => on_installed(Ok(())),
            Err(error) => return on_installed(Err(error)),
        }
        let mut message = MSG::default();
        // SAFETY: `message` is valid for the call. The loop only exists for
        // Windows to run the callback: nothing posts messages to this thread.
        while unsafe { GetMessageW(&mut message, None, 0, 0) }.as_bool() {}
    })
    .map(drop)
}

/// The slowest that the callback has been since the app opened.
pub fn slowest_callback_micros() -> u64 {
    SLOWEST_CALLBACK_MICROS.load(Ordering::Relaxed)
}

/// The keys that Windows considers down at this moment.
///
/// Inside the callback, the key of the current event still has the state it
/// had before that event.
pub fn held_keys() -> HeldKeys {
    HeldKeys {
        left_ctrl: is_down(VK_LCONTROL),
        right_ctrl: is_down(VK_RCONTROL),
        left_win: is_down(VK_LWIN),
        right_win: is_down(VK_RWIN),
        shift_or_alt: is_down(VK_SHIFT) || is_down(VK_MENU),
    }
}

fn is_down(key: VIRTUAL_KEY) -> bool {
    // SAFETY: no memory is involved. The sign bit means "down".
    unsafe { GetAsyncKeyState(i32::from(key.0)) < 0 }
}

fn install() -> windows::core::Result<()> {
    // SAFETY: `on_keyboard` has the signature of a keyboard hook and lives as
    // long as the process. The hook is never removed: it ends with the process.
    unsafe {
        // Without the priority the hook still works, only with less margin.
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
        let module = GetModuleHandleW(None)?;
        SetWindowsHookExW(WH_KEYBOARD_LL, Some(on_keyboard), Some(module.into()), 0)?;
    }
    Ok(())
}

unsafe extern "system" fn on_keyboard(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let now = Instant::now();
        // SAFETY: with HC_ACTION, Windows passes a valid KBDLLHOOKSTRUCT.
        let info = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
        let taken = queue(info, now);
        let micros = u64::try_from(now.elapsed().as_micros()).unwrap_or(u64::MAX);
        SLOWEST_CALLBACK_MICROS.fetch_max(micros, Ordering::Relaxed);
        if taken {
            return LRESULT(1);
        }
    }
    // SAFETY: the arguments go on exactly as they came.
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

/// Gives whether the event is not to reach the app in focus.
fn queue(info: &KBDLLHOOKSTRUCT, now: Instant) -> bool {
    let Some(mut key) = key_of(info) else {
        return false;
    };
    LISTENER.with(|listener| {
        let Some(listener) = listener.get() else {
            return false;
        };
        let pressed = !info.flags.contains(LLKHF_UP);
        let at = now.duration_since(listener.started);
        if let Key::Esc { taken } = &mut key {
            let decision = listener.escape.borrow_mut().on_event(
                pressed,
                at,
                is_down(VK_ESCAPE),
                TAKES_ESC.load(Ordering::Relaxed),
            );
            *taken = decision.taken;
            if !decision.is_new {
                return decision.taken;
            }
        }
        // It only fails if the receiving thread is gone, with the app.
        let _ = listener.events.send(KeyEvent {
            key,
            pressed,
            at,
            held: held_keys(),
        });
        matches!(key, Key::Esc { taken: true })
    })
}

/// `None` for what the user did not press.
fn key_of(info: &KBDLLHOOKSTRUCT) -> Option<Key> {
    if info.dwExtraInfo == SYNTHESIZED {
        return None;
    }
    classify(info.vkCode, info.scanCode)
}

/// `None` for the Ctrl that nobody pressed. Which key it was, when it is not
/// one of the gesture's, goes no further than here.
fn classify(virtual_key: u32, scan_code: u32) -> Option<Key> {
    let key = u16::try_from(virtual_key).map_or(VIRTUAL_KEY(0), VIRTUAL_KEY);
    Some(match key {
        VK_LCONTROL if scan_code & MADE_UP_SCAN_CODE != 0 => return None,
        VK_LCONTROL => Key::LeftCtrl,
        VK_RCONTROL => Key::RightCtrl,
        VK_LWIN => Key::LeftWin,
        VK_RWIN => Key::RightWin,
        VK_ESCAPE => Key::Esc { taken: false },
        _ => Key::Other,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ctrl_that_windows_makes_up_for_alt_gr_is_not_a_key_press() {
        assert_eq!(classify(0xA2, 0x1D), Some(Key::LeftCtrl));
        assert_eq!(classify(0xA2, 0x21D), None);
    }

    #[test]
    fn both_sides_of_the_shortcut_keys_are_recognized() {
        assert_eq!(classify(0xA3, 0x1D), Some(Key::RightCtrl));
        assert_eq!(classify(0x5B, 0x5B), Some(Key::LeftWin));
        assert_eq!(classify(0x5C, 0x5C), Some(Key::RightWin));
        assert_eq!(classify(0x1B, 0x01), Some(Key::Esc { taken: false }));
        assert_eq!(classify(0x44, 0x20), Some(Key::Other));
    }

    #[test]
    fn the_keys_that_this_app_presses_are_not_seen() {
        let mut info = KBDLLHOOKSTRUCT {
            vkCode: 0xA2,
            scanCode: 0x1D,
            ..KBDLLHOOKSTRUCT::default()
        };
        assert_eq!(key_of(&info), Some(Key::LeftCtrl));
        info.dwExtraInfo = SYNTHESIZED;
        assert_eq!(key_of(&info), None);
    }
}
