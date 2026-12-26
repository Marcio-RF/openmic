//! Puts a text in the clipboard.
//!
//! What was there before is lost, and the text goes into the clipboard history
//! (Win+V) like any other.

use std::time::{Duration, Instant};

use windows::{
    Win32::{
        Foundation::{GlobalFree, HANDLE, HWND},
        System::{
            DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData},
            Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock},
            Ole::CF_UNICODETEXT,
        },
        UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, HWND_MESSAGE, WINDOW_EX_STYLE, WINDOW_STYLE,
        },
    },
    core::w,
};

use crate::insertion::CopyError;

const RETRY_INTERVAL: Duration = Duration::from_millis(20);

/// Another app may have the clipboard open, usually for an instant. This tries
/// again for as long as `limit`.
pub fn write(text: &str, limit: Duration) -> Result<(), CopyError> {
    let failed = |error: windows::core::Error| CopyError::Failed(error.to_string());
    let owner = Owner::create().map_err(failed)?;
    let started = Instant::now();
    let _open = loop {
        if let Some(open) = OpenedClipboard::open(Some(owner.0)) {
            break open;
        }
        if started.elapsed() >= limit {
            return Err(CopyError::Busy);
        }
        std::thread::sleep(RETRY_INTERVAL);
    };
    replace(text).map_err(failed)
}

/// An invisible window, only to open the clipboard. Without one, Windows lets
/// it be opened even while another app that also has none is using it.
///
/// It goes as soon as the text is written: the next app to empty the clipboard
/// would wait for an owner that does not answer to messages.
struct Owner(HWND);

impl Owner {
    fn create() -> windows::core::Result<Self> {
        // SAFETY: the class is one of the system's. `drop` destroys the window.
        unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("STATIC"),
                None,
                WINDOW_STYLE(0),
                0,
                0,
                0,
                0,
                Some(HWND_MESSAGE),
                None,
                None,
                None,
            )
        }
        .map(Self)
    }
}

impl Drop for Owner {
    fn drop(&mut self) {
        // SAFETY: the window is of this thread.
        let _ = unsafe { DestroyWindow(self.0) };
    }
}

struct OpenedClipboard;

impl OpenedClipboard {
    fn open(owner: Option<HWND>) -> Option<Self> {
        // SAFETY: `drop` closes it, on this same thread.
        unsafe { OpenClipboard(owner) }.ok().map(|()| Self)
    }
}

impl Drop for OpenedClipboard {
    fn drop(&mut self) {
        // SAFETY: this thread opened it.
        let _ = unsafe { CloseClipboard() };
    }
}

/// The clipboard must be open.
fn replace(text: &str) -> windows::core::Result<()> {
    let utf16: Vec<u16> = text.encode_utf16().chain([0]).collect();
    // SAFETY: the block has the size of `utf16` and is only written while
    // locked. Windows owns it once `SetClipboardData` succeeds, and only then.
    unsafe {
        let block = GlobalAlloc(GMEM_MOVEABLE, size_of_val(utf16.as_slice()))?;
        let copied = (|| {
            let target = GlobalLock(block);
            if target.is_null() {
                return Err(windows::core::Error::from_thread());
            }
            target
                .cast::<u16>()
                .copy_from_nonoverlapping(utf16.as_ptr(), utf16.len());
            // It reports an error even when the lock is simply gone.
            let _ = GlobalUnlock(block);
            EmptyClipboard()?;
            SetClipboardData(CF_UNICODETEXT.0.into(), Some(HANDLE(block.0)))
        })();
        if copied.is_err() {
            let _ = GlobalFree(Some(block));
        }
        copied.map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use std::{process::Command, sync::mpsc::channel};

    use windows::{
        Win32::System::{
            DataExchange::GetClipboardData,
            StationsAndDesktops::{
                CreateDesktopW, CreateWindowStationW, DESKTOP_CONTROL_FLAGS,
                SetProcessWindowStation, SetThreadDesktop,
            },
        },
        core::PCWSTR,
    };

    use super::*;

    const ALL_ACCESS: u32 = 0x000F_037F;
    const DESKTOP_ALL_ACCESS: u32 = 0x000F_01FF;

    /// Each window station has a clipboard. This takes the process to one of
    /// its own, so that the test never touches the user's.
    fn leave_the_clipboard_of_the_user() {
        // SAFETY: the name lives through the call. Both last until the process
        // ends. Without a name, creating the station takes no permission.
        unsafe {
            let station = CreateWindowStationW(PCWSTR::null(), 0, ALL_ACCESS, None).unwrap();
            SetProcessWindowStation(station).unwrap();
            let desktop = CreateDesktopW(
                w!("test"),
                None,
                None,
                DESKTOP_CONTROL_FLAGS(0),
                DESKTOP_ALL_ACCESS,
                None,
            )
            .unwrap();
            SetThreadDesktop(desktop).unwrap();
        }
    }

    fn read() -> String {
        let _open = OpenedClipboard::open(None).unwrap();
        // SAFETY: the clipboard is open, and its text ends in a zero.
        unsafe {
            let data = GetClipboardData(CF_UNICODETEXT.0.into()).unwrap();
            PCWSTR(data.0.cast()).to_string().unwrap()
        }
    }

    /// In a process of its own, because the station changes for all of it.
    #[test]
    fn a_text_is_written_once_the_clipboard_is_free() {
        let output = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "clipboard::tests::in_its_own_process"])
            .args(["--ignored", "--nocapture"])
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success() && stdout.contains("1 passed"),
            "{stdout}{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    #[ignore = "run by a_text_is_written_once_the_clipboard_is_free"]
    fn in_its_own_process() {
        leave_the_clipboard_of_the_user();
        write("ação: “olá” 👋", Duration::ZERO).unwrap();
        assert_eq!(read(), "ação: “olá” 👋");

        let (opened, is_open) = channel();
        let (close, may_close) = channel();
        let other_app = std::thread::spawn(move || {
            let _open = OpenedClipboard::open(None).unwrap();
            opened.send(()).unwrap();
            may_close.recv().unwrap();
            std::thread::sleep(Duration::from_millis(60));
        });
        is_open.recv().unwrap();
        assert_eq!(
            write("depois", Duration::from_millis(50)),
            Err(CopyError::Busy)
        );
        close.send(()).unwrap();
        write("depois", Duration::from_secs(5)).unwrap();
        other_app.join().unwrap();
        assert_eq!(read(), "depois");
    }
}
