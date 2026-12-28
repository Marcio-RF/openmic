//! Which window was in front before the user went to the tray menu.
//!
//! The menu takes the focus from the app in use, and Windows does not give it
//! back. Without this, no text could go to the field of origin from there.

use std::sync::{Mutex, PoisonError};

use windows::Win32::{
    Foundation::HWND,
    UI::{
        Accessibility::{HWINEVENTHOOK, SetWinEventHook},
        WindowsAndMessaging::{
            EVENT_SYSTEM_FOREGROUND, IsIconic, IsWindowVisible, SetForegroundWindow,
            WINEVENT_OUTOFCONTEXT,
        },
    },
};

use crate::{
    desktop::{self, class_of},
    insertion::Window,
};

/// The windows that are in front from the click on the taskbar until the end of
/// the menu.
const ON_THE_WAY: [&str; 5] = [
    // The taskbars, the first and those of the other screens.
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    // The icons that do not fit in it, in Windows 10 and 11.
    "NotifyIconOverflowWindow",
    "TopLevelWindowForOverflowXamlIsland",
    // The hidden window to which the `tray-icon` crate gives the focus.
    "tray_icon_app",
];

static IN_FRONT: Mutex<InFront> = Mutex::new(InFront(None));

/// The last window in front that is not `ON_THE_WAY`.
struct InFront(Option<Window>);

impl InFront {
    /// `class` is `None` if Windows does not tell it.
    fn on_change(&mut self, window: Window, class: Option<&str>) {
        if !is_on_the_way(class) {
            self.0 = Some(window);
        }
    }

    /// `None` if the user is already in another window, of that class.
    fn before_the_menu(&self, class_now: Option<&str>) -> Option<Window> {
        self.0.filter(|_| is_on_the_way(class_now))
    }
}

fn is_on_the_way(class: Option<&str>) -> bool {
    class.is_some_and(|class| ON_THE_WAY.contains(&class))
}

/// Once, in a thread that handles messages for as long as the app is open.
pub fn follow() {
    if let Some(window) = desktop::foreground() {
        on_change(window);
    }
    // SAFETY: `on_event` has the signature of such a hook, and lives as long as
    // the process. If it fails, the text of a retry is copied, as without it.
    unsafe {
        SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            None,
            Some(on_event),
            0,
            0,
            WINEVENT_OUTOFCONTEXT,
        )
    };
}

unsafe extern "system" fn on_event(
    _: HWINEVENTHOOK,
    _: u32,
    window: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    on_change(Window(window.0 as isize));
}

fn on_change(window: Window) {
    let class = class_of(HWND(window.0 as _));
    in_front().on_change(window, class.as_deref());
}

fn in_front() -> std::sync::MutexGuard<'static, InFront> {
    IN_FRONT.lock().unwrap_or_else(PoisonError::into_inner)
}

/// After a choice in the tray menu: gives the focus back to the window that had
/// it before. It brings forward no window that was not in front.
pub fn give_back() {
    let class_now = desktop::foreground().and_then(|now| class_of(HWND(now.0 as _)));
    let before = in_front().before_the_menu(class_now.as_deref());
    let Some(window) = before.map(|window| HWND(window.0 as _)) else {
        return;
    };
    // The user may have minimized it, or closed it, before going to the tray.
    // SAFETY: no memory is involved. A window that is gone is not visible.
    unsafe {
        if IsWindowVisible(window).as_bool() && !IsIconic(window).as_bool() {
            // If Windows refuses, the text of the retry is copied.
            let _ = SetForegroundWindow(window);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: Window = Window(7);
    const MENU: Option<&str> = Some("tray_icon_app");

    /// The windows that came to the front, in order, by their classes.
    fn after(classes: &[&str]) -> InFront {
        let mut in_front = InFront(None);
        for (window, class) in (7..).zip(classes) {
            in_front.on_change(Window(window), Some(class));
        }
        in_front
    }

    #[test]
    fn the_way_to_the_menu_does_not_hide_the_window_that_was_in_front() {
        for way in [
            &["Notepad", "tray_icon_app"][..],
            &["Notepad", "Shell_TrayWnd", "tray_icon_app"],
            &[
                "Notepad",
                "Shell_TrayWnd",
                "NotifyIconOverflowWindow",
                "tray_icon_app",
            ],
            &[
                "Notepad",
                "Shell_SecondaryTrayWnd",
                "TopLevelWindowForOverflowXamlIsland",
                "tray_icon_app",
            ],
        ] {
            assert_eq!(after(way).before_the_menu(MENU), Some(APP));
        }
    }

    #[test]
    fn a_window_that_was_no_longer_in_front_is_not_the_one() {
        // The desktop is a window too.
        for other in ["Chrome_WidgetWin_1", "Progman", "WorkerW"] {
            let in_front = after(&["Notepad", other, "Shell_TrayWnd", "tray_icon_app"]);
            assert_eq!(in_front.before_the_menu(MENU), Some(Window(8)));
        }
        let mut in_front = after(&["Notepad"]);
        in_front.on_change(Window(8), None);
        assert_eq!(in_front.before_the_menu(MENU), Some(Window(8)));
    }

    #[test]
    fn nothing_changes_if_the_user_already_left_the_menu() {
        let in_front = after(&["Notepad", "tray_icon_app"]);
        assert_eq!(in_front.before_the_menu(Some("Chrome_WidgetWin_1")), None);
        assert_eq!(in_front.before_the_menu(None), None);
    }
}
