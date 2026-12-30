//! Windows, as `insertion.rs` sees it.

use std::{
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    time::{Duration, Instant},
};

use windows::{
    Win32::{
        Foundation::{E_ACCESSDENIED, HANDLE, HWND},
        Security::{
            GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation,
            TOKEN_MANDATORY_LABEL, TOKEN_QUERY, TokenIntegrityLevel,
        },
        System::Threading::{
            GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
        },
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT,
                KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, MapVirtualKeyW, SendInput,
                VIRTUAL_KEY, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_RCONTROL, VK_RMENU,
                VK_RSHIFT, VK_RWIN, VK_V,
            },
            WindowsAndMessaging::{
                FindWindowExW, GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId,
                MB_ICONWARNING, MB_OK, MB_SETFOREGROUND, MB_TOPMOST, MessageBoxW,
            },
        },
    },
    core::{HSTRING, PCWSTR, PWSTR, Result, w},
};

use crate::{
    clipboard, focused_field,
    insertion::{CopyError, Desktop, Field, FieldError, Key, Stroke, Target, Window},
    keyboard_hook::SYNTHESIZED,
    log_file::{self, Line},
};

pub const FIELD_READ_LIMIT: Duration = Duration::from_millis(1500);
pub const CLIPBOARD_LIMIT: Duration = Duration::from_millis(500);
/// Longer, because the text has nowhere else to go.
pub const COPY_LIMIT: Duration = Duration::from_secs(3);

/// The integrity level of a program that runs as administrator.
const HIGH_INTEGRITY: u32 = 0x3000;

/// The window of an app from the Store may belong to this system process, with
/// the real one inside.
const STORE_APP_FRAME: &str = "ApplicationFrameWindow";
const STORE_APP_WINDOW: PCWSTR = w!("Windows.UI.Core.CoreWindow");

const MODIFIERS: [Key; 8] = [
    Key::LeftCtrl,
    Key::RightCtrl,
    Key::LeftShift,
    Key::RightShift,
    Key::LeftAlt,
    Key::RightAlt,
    Key::LeftWin,
    Key::RightWin,
];

/// The window that has the focus of the user. It returns at once, even if the
/// app is frozen.
pub fn foreground() -> Option<Window> {
    // SAFETY: no memory is involved.
    let window = unsafe { GetForegroundWindow() };
    (!window.is_invalid()).then_some(Window(window.0 as isize))
}

/// Leaves a text in the clipboard for the user to paste.
pub fn copy_for_the_user(text: &str) -> std::result::Result<(), CopyError> {
    clipboard::write(text, COPY_LIMIT)
}

/// "Copiar", in the Histórico. Not on the main thread: another app may have the
/// clipboard open. The webview only gets to know that it failed.
#[tauri::command(async)]
pub fn copy_text(text: &str) -> std::result::Result<(), ()> {
    copy_for_the_user(text).map_err(|error| log_file::log(&Line::TextNotCopied(&error)))
}

/// Shows a message, and returns once the user closes it. It needs no webview.
pub fn warn(title: &str, text: &str) {
    // SAFETY: both texts live through the call.
    unsafe {
        MessageBoxW(
            None,
            &HSTRING::from(text),
            &HSTRING::from(title),
            // On top, because Windows may not give it the focus.
            MB_OK | MB_ICONWARNING | MB_SETFOREGROUND | MB_TOPMOST,
        );
    }
}

pub struct WindowsDesktop {
    started: Instant,
    /// What the clipboard had before `copy`.
    previous: Option<clipboard::Previous>,
}

impl WindowsDesktop {
    pub fn new() -> Self {
        Self {
            started: Instant::now(),
            previous: None,
        }
    }
}

impl Desktop for WindowsDesktop {
    fn foreground(&mut self) -> Option<Window> {
        foreground()
    }

    fn target(&mut self, window: Window) -> Option<Target> {
        let window = HWND(window.0 as _);
        let window_class = class_of(window)?;
        let process = if window_class == STORE_APP_FRAME {
            // SAFETY: the name lives through the call.
            unsafe { FindWindowExW(Some(window), None, STORE_APP_WINDOW, None) }
                .ok()
                .and_then(process_of)
        } else {
            None
        }
        .or_else(|| process_of(window))?;
        let process = open(process);
        Some(Target {
            app: process
                .as_ref()
                .ok()
                .and_then(|process| name_of(process).ok()),
            window_class,
            elevated: is_elevated(
                process.and_then(|process| integrity(HANDLE(process.as_raw_handle()))),
                // SAFETY: it is not a real handle, so nobody closes it.
                integrity(unsafe { GetCurrentProcess() }),
            ),
        })
    }

    fn focused_field(&mut self) -> std::result::Result<Field, FieldError> {
        focused_field::read(FIELD_READ_LIMIT)
    }

    fn held_modifiers(&mut self) -> Vec<Key> {
        MODIFIERS
            .into_iter()
            // SAFETY: no memory is involved. The sign bit means "down".
            .filter(|key| unsafe { GetAsyncKeyState(i32::from(virtual_key(*key).0)) } < 0)
            .collect()
    }

    fn copy(&mut self, text: &str) -> std::result::Result<(), CopyError> {
        self.previous = Some(clipboard::lend(text, CLIPBOARD_LIMIT)?);
        Ok(())
    }

    fn give_back(&mut self) {
        if let Some(previous) = self.previous.take()
            && let Err(error) = clipboard::give_back(previous, CLIPBOARD_LIMIT)
        {
            log_file::log(&Line::ClipboardNotGivenBack(&error));
        }
    }

    fn send(&mut self, strokes: &[Stroke]) -> bool {
        let inputs: Vec<INPUT> = strokes.iter().map(input).collect();
        // SAFETY: the size is that of each input. In a single call, no key of
        // the user gets in between.
        let taken = unsafe { SendInput(&inputs, size_of::<INPUT>() as i32) };
        taken as usize == inputs.len()
    }

    fn now(&mut self) -> Duration {
        self.started.elapsed()
    }

    fn wait(&mut self, duration: Duration) {
        std::thread::sleep(duration);
    }
}

fn virtual_key(key: Key) -> VIRTUAL_KEY {
    match key {
        Key::LeftCtrl => VK_LCONTROL,
        Key::RightCtrl => VK_RCONTROL,
        Key::LeftShift => VK_LSHIFT,
        Key::RightShift => VK_RSHIFT,
        Key::LeftAlt => VK_LMENU,
        Key::RightAlt => VK_RMENU,
        Key::LeftWin => VK_LWIN,
        Key::RightWin => VK_RWIN,
        Key::V => VK_V,
    }
}

fn input(stroke: &Stroke) -> INPUT {
    let key = virtual_key(stroke.key);
    let mut flags = KEYBD_EVENT_FLAGS(0);
    if !stroke.pressed {
        flags |= KEYEVENTF_KEYUP;
    }
    if matches!(
        stroke.key,
        Key::RightCtrl | Key::RightAlt | Key::LeftWin | Key::RightWin
    ) {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    // SAFETY: no memory is involved.
    let scan_code = unsafe { MapVirtualKeyW(u32::from(key.0), MAPVK_VK_TO_VSC) };
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                wScan: scan_code as u16,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: SYNTHESIZED,
            },
        },
    }
}

/// `None` if the window is gone.
pub fn class_of(window: HWND) -> Option<String> {
    let mut name = [0; 256];
    // SAFETY: the buffer is valid for the call, which knows its size.
    let length = unsafe { GetClassNameW(window, &mut name) };
    (length > 0).then(|| String::from_utf16_lossy(&name[..length as usize]))
}

pub fn process_of(window: HWND) -> Option<u32> {
    let mut process = 0;
    // SAFETY: `process` is valid for the call.
    unsafe { GetWindowThreadProcessId(window, Some(&mut process)) };
    (process != 0).then_some(process)
}

pub fn open(process: u32) -> Result<OwnedHandle> {
    // SAFETY: the handle that comes back belongs to nobody else.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process)?;
        Ok(OwnedHandle::from_raw_handle(handle.0))
    }
}

/// Only the name of the file: its folder may have the name of the user.
fn name_of(process: &OwnedHandle) -> Result<String> {
    let mut path = [0; 1024];
    let mut length = path.len() as u32;
    // SAFETY: the buffer has the size in `length`, which becomes what was used.
    unsafe {
        QueryFullProcessImageNameW(
            HANDLE(process.as_raw_handle()),
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &mut length,
        )?;
    }
    let path = String::from_utf16_lossy(&path[..length as usize]);
    Ok(path.rsplit('\\').next().unwrap_or_default().to_owned())
}

fn integrity(process: HANDLE) -> Result<u32> {
    // Room for the label and its SID, aligned for both.
    let mut buffer = [0_u64; 16];
    // SAFETY: the buffer has the size that the call gets. Windows fills it with
    // a label whose SID points inside it and has at least one part.
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(process, TOKEN_QUERY, &mut token)?;
        let token = OwnedHandle::from_raw_handle(token.0);
        let mut length = 0;
        GetTokenInformation(
            HANDLE(token.as_raw_handle()),
            TokenIntegrityLevel,
            Some(buffer.as_mut_ptr().cast()),
            size_of_val(&buffer) as u32,
            &mut length,
        )?;
        let label = &*buffer.as_ptr().cast::<TOKEN_MANDATORY_LABEL>();
        let parts = *GetSidSubAuthorityCount(label.Label.Sid);
        Ok(*GetSidSubAuthority(label.Label.Sid, u32::from(parts) - 1))
    }
}

/// Windows silently drops the input for a process of higher integrity, and
/// does not even let a common one look at the token of an elevated one.
fn is_elevated(target: Result<u32>, own: Result<u32>) -> Option<bool> {
    match (target, own) {
        (Ok(target), _) if target >= HIGH_INTEGRITY => Some(true),
        (Ok(target), Ok(own)) => Some(target > own),
        (Err(error), _) if error.code() == E_ACCESSDENIED => Some(true),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use windows::{Win32::Foundation::E_FAIL, core::Error};

    use super::*;

    const MEDIUM: u32 = 0x2000;

    #[test]
    fn a_window_that_this_app_cannot_type_in_counts_as_elevated() {
        assert_eq!(is_elevated(Ok(MEDIUM), Ok(MEDIUM)), Some(false));
        assert_eq!(is_elevated(Ok(0x1000), Ok(MEDIUM)), Some(false));
        assert_eq!(is_elevated(Ok(MEDIUM + 0x10), Ok(MEDIUM)), Some(true));
        assert_eq!(is_elevated(Ok(0x3000), Ok(0x3000)), Some(true));
        let denied = Err(Error::from_hresult(E_ACCESSDENIED));
        assert_eq!(is_elevated(denied, Ok(MEDIUM)), Some(true));
        let unknown = Err(Error::from_hresult(E_FAIL));
        assert_eq!(is_elevated(unknown, Ok(MEDIUM)), None);
    }

    #[test]
    fn a_process_tells_its_name_and_integrity() {
        let process = open(std::process::id()).unwrap();
        let name = name_of(&process).unwrap();
        assert!(name.starts_with("openmic") && name.ends_with(".exe"));
        let integrity = integrity(HANDLE(process.as_raw_handle())).unwrap();
        assert!((0x1000..=0x4000).contains(&integrity), "{integrity:#x}");
    }

    #[test]
    fn every_synthesized_key_is_marked_as_ours() {
        let release = input(&Stroke {
            key: Key::RightWin,
            pressed: false,
        });
        // SAFETY: `input` only makes keyboard inputs.
        let release = unsafe { release.Anonymous.ki };
        assert_eq!(release.wVk, VK_RWIN);
        assert_eq!(release.dwFlags, KEYEVENTF_KEYUP | KEYEVENTF_EXTENDEDKEY);
        assert_eq!(release.dwExtraInfo, SYNTHESIZED);
    }
}
