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
    let _open = open_within(
        limit,
        || OpenedClipboard::open(owner.0),
        || started.elapsed(),
        std::thread::sleep,
    )?;
    replace(text).map_err(failed)
}

/// The clipboard and the time come from outside, so that the tests need no
/// real clipboard: a common user only has the one that everybody shares.
fn open_within<T>(
    limit: Duration,
    mut open: impl FnMut() -> Option<T>,
    elapsed: impl Fn() -> Duration,
    wait: impl Fn(Duration),
) -> Result<T, CopyError> {
    loop {
        if let Some(open) = open() {
            return Ok(open);
        }
        if elapsed() >= limit {
            return Err(CopyError::Busy);
        }
        wait(RETRY_INTERVAL);
    }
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
    fn open(owner: HWND) -> Option<Self> {
        // SAFETY: `drop` closes it, on this same thread.
        unsafe { OpenClipboard(Some(owner)) }.ok().map(|()| Self)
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
    use std::cell::Cell;

    use super::*;

    const LIMIT: Duration = Duration::from_millis(500);

    /// Another app has the clipboard open until `free_at`. Gives the result,
    /// and how long it took on a clock that only waiting moves.
    fn open_when_free_at(
        free_at: Duration,
        limit: Duration,
    ) -> (Result<&'static str, CopyError>, Duration) {
        let now = Cell::new(Duration::ZERO);
        let result = open_within(
            limit,
            || (now.get() >= free_at).then_some("opened"),
            || now.get(),
            |duration| now.set(now.get() + duration),
        );
        (result, now.get())
    }

    #[test]
    fn a_free_clipboard_is_opened_without_waiting() {
        for limit in [Duration::ZERO, LIMIT] {
            assert_eq!(
                open_when_free_at(Duration::ZERO, limit),
                (Ok("opened"), Duration::ZERO)
            );
        }
    }

    #[test]
    fn a_clipboard_in_use_is_opened_soon_after_it_is_free() {
        let (result, took) = open_when_free_at(Duration::from_millis(130), LIMIT);
        assert_eq!(result, Ok("opened"));
        assert!(took < Duration::from_millis(200), "{took:?}");
    }

    #[test]
    fn a_clipboard_that_stays_in_use_is_given_up_at_the_limit() {
        let (result, took) = open_when_free_at(Duration::MAX, LIMIT);
        assert_eq!(result, Err(CopyError::Busy));
        assert!(
            (LIMIT..Duration::from_millis(600)).contains(&took),
            "{took:?}"
        );
    }
}
