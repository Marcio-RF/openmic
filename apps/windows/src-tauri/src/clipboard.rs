//! Puts a text in the clipboard: for the user to paste it, or only for this app
//! to paste it, and then what was there before comes back.
//!
//! Neither goes to the other devices of the user. Only the first one goes into
//! the clipboard history (Win+V).

use std::time::{Duration, Instant};

use windows::{
    Win32::{
        Foundation::{HANDLE, HGLOBAL, HWND},
        System::{
            DataExchange::{
                CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData,
                GetClipboardOwner, IsClipboardFormatAvailable, OpenClipboard,
                RegisterClipboardFormatW, SetClipboardData,
            },
            Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock},
            Ole::{
                CF_BITMAP, CF_DSPBITMAP, CF_DSPENHMETAFILE, CF_DSPMETAFILEPICT, CF_ENHMETAFILE,
                CF_GDIOBJFIRST, CF_GDIOBJLAST, CF_METAFILEPICT, CF_OWNERDISPLAY, CF_PALETTE,
                CF_PRIVATEFIRST, CF_PRIVATELAST, CF_UNICODETEXT,
            },
        },
        UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, HWND_MESSAGE, IsHungAppWindow, WINDOW_EX_STYLE,
            WINDOW_STYLE,
        },
    },
    core::{Owned, PCWSTR, w},
};

use crate::insertion::CopyError;

pub const RETRY_INTERVAL: Duration = Duration::from_millis(20);

/// The formats by which Windows and the clipboard managers know what to keep.
/// The number is a boolean of 4 bytes.
const IN_HISTORY: PCWSTR = w!("CanIncludeInClipboardHistory");
const IN_OTHER_DEVICES: PCWSTR = w!("CanUploadToCloudClipboard");
/// It is enough that it is there.
const NOT_FOR_MONITORS: PCWSTR = w!("ExcludeClipboardContentFromMonitorProcessing");
/// Tells that nobody changed the clipboard since a `lend`.
const LENT: PCWSTR = w!("OpenMic lent text");

/// How OLE finds the app that copied. Without them, it takes the other formats
/// as they are. With them, it would look for something that is gone.
const OF_OLE: [PCWSTR; 2] = [w!("DataObject"), w!("Ole Private Data")];

/// What the clipboard had. It is of the user, and not to be logged: it has no
/// `Debug`.
pub struct Previous(Vec<Entry>);

struct Entry {
    format: u32,
    bytes: Vec<u8>,
}

/// Leaves the text there for the user to paste.
///
/// Another app may have the clipboard open, usually for an instant. This tries
/// again for as long as `limit`, and so do the others.
pub fn write(text: &str, limit: Duration) -> Result<(), CopyError> {
    with_clipboard(limit, || {
        replace(&[text_entry(text), no(IN_OTHER_DEVICES)?])
    })
}

/// Puts the text there only for a paste, and gives what has to go back.
pub fn lend(text: &str, limit: Duration) -> Result<Previous, CopyError> {
    with_clipboard(limit, || {
        let previous = Previous(read());
        let mut entries = vec![text_entry(text), no(LENT)?];
        entries.extend(kept_nowhere()?);
        replace(&entries)?;
        Ok(previous)
    })
}

/// Undoes a `lend`, unless somebody changed the clipboard after it.
pub fn give_back(previous: Previous, limit: Duration) -> Result<(), CopyError> {
    with_clipboard(limit, || {
        // SAFETY: no memory is involved.
        if unsafe { IsClipboardFormatAvailable(format(LENT)?) }.is_err() {
            return Ok(());
        }
        let Previous(mut entries) = previous;
        if !entries.is_empty() {
            // It already went where it had to when the user copied it.
            let marks = kept_nowhere()?;
            entries.retain(|entry| marks.iter().all(|mark| mark.format != entry.format));
            entries.extend(marks);
        }
        replace(&entries)
    })
}

fn with_clipboard<T>(
    limit: Duration,
    work: impl FnOnce() -> windows::core::Result<T>,
) -> Result<T, CopyError> {
    let failed = |error: windows::core::Error| CopyError::Failed(error.into());
    let owner = Owner::create().map_err(failed)?;
    let started = Instant::now();
    let opened = open_within(
        limit,
        || OpenedClipboard::open(owner.0),
        || started.elapsed(),
        std::thread::sleep,
    );
    // `Busy` does not say why. Nothing was called after the last try, so the
    // error is still of it.
    #[cfg(test)]
    if opened.is_err() {
        tests::print_why();
    }
    let _open = opened?;
    work().map_err(failed)
}

fn text_entry(text: &str) -> Entry {
    let utf16 = text.encode_utf16().chain([0]);
    Entry {
        format: CF_UNICODETEXT.0.into(),
        bytes: utf16.flat_map(u16::to_ne_bytes).collect(),
    }
}

fn no(name: PCWSTR) -> windows::core::Result<Entry> {
    Ok(Entry {
        format: format(name)?,
        bytes: 0_u32.to_ne_bytes().into(),
    })
}

fn kept_nowhere() -> windows::core::Result<[Entry; 3]> {
    Ok([
        no(NOT_FOR_MONITORS)?,
        no(IN_HISTORY)?,
        no(IN_OTHER_DEVICES)?,
    ])
}

/// Windows gives the same number to every app that asks with the same name.
fn format(name: PCWSTR) -> windows::core::Result<u32> {
    // SAFETY: the name is a text that ends in 0.
    match unsafe { RegisterClipboardFormatW(name) } {
        0 => Err(windows::core::Error::from_thread()),
        format => Ok(format),
    }
}

/// The clipboard and the time come from outside, so that the tests need no other
/// app to use the clipboard.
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

/// All that can be copied of what is in the clipboard, which must be open.
fn read() -> Vec<Entry> {
    // An app may only make its data when somebody asks for it, and a frozen one
    // would hold this thread for good. So its data is lost.
    // SAFETY: no memory is involved. A window that is gone is not frozen.
    if unsafe { GetClipboardOwner().is_ok_and(|owner| IsHungAppWindow(owner).as_bool()) } {
        return vec![];
    }
    let of_ole = OF_OLE.map(|name| format(name).ok());
    let mut entries = vec![];
    let mut format = 0;
    loop {
        // SAFETY: no memory is involved. After the last one, it gives 0.
        format = unsafe { EnumClipboardFormats(format) };
        if format == 0 {
            return entries;
        }
        if is_memory(format) && !of_ole.contains(&Some(format)) {
            entries.extend(bytes_of(format).map(|bytes| Entry { format, bytes }));
        }
    }
}

/// Whether the data of a format is a block of memory, and not an object of
/// another kind. Windows also gives a picture as a block, in another format.
fn is_memory(format: u32) -> bool {
    let is = |other: windows::Win32::System::Ole::CLIPBOARD_FORMAT| u32::from(other.0) == format;
    let objects = [
        CF_BITMAP,
        CF_PALETTE,
        CF_METAFILEPICT,
        CF_ENHMETAFILE,
        CF_OWNERDISPLAY,
        CF_DSPBITMAP,
        CF_DSPMETAFILEPICT,
        CF_DSPENHMETAFILE,
    ];
    let private = u32::from(CF_PRIVATEFIRST.0)..=u32::from(CF_PRIVATELAST.0);
    let gdi = u32::from(CF_GDIOBJFIRST.0)..=u32::from(CF_GDIOBJLAST.0);
    !objects.into_iter().any(is) && !private.contains(&format) && !gdi.contains(&format)
}

/// The clipboard must be open. `None` if its owner does not give the data.
fn bytes_of(format: u32) -> Option<Vec<u8>> {
    // SAFETY: the block is of the clipboard, which stays open. It is only read
    // while locked, and up to its size.
    unsafe {
        let block = HGLOBAL(GetClipboardData(format).ok()?.0);
        let size = GlobalSize(block);
        let source = GlobalLock(block);
        // An empty block could not be put back.
        if source.is_null() || size == 0 {
            return None;
        }
        let bytes = std::slice::from_raw_parts(source.cast::<u8>(), size).to_vec();
        let _ = GlobalUnlock(block);
        Some(bytes)
    }
}

/// The clipboard must be open. It is only changed once there is memory for all.
fn replace(entries: &[Entry]) -> windows::core::Result<()> {
    let blocks = entries
        .iter()
        .map(|entry| Ok((entry.format, block(&entry.bytes)?)))
        .collect::<windows::core::Result<Vec<_>>>()?;
    // SAFETY: this thread has the clipboard open. Windows owns a block once
    // `SetClipboardData` succeeds, and only then.
    unsafe {
        EmptyClipboard()?;
        for (format, block) in blocks {
            SetClipboardData(format, Some(HANDLE(block.0)))?;
            std::mem::forget(block);
        }
    }
    Ok(())
}

fn block(bytes: &[u8]) -> windows::core::Result<Owned<HGLOBAL>> {
    // SAFETY: the block has the size of `bytes`, is only written while locked,
    // and belongs to nobody else.
    unsafe {
        let block = Owned::new(GlobalAlloc(GMEM_MOVEABLE, bytes.len())?);
        let target = GlobalLock(*block);
        if target.is_null() {
            return Err(windows::core::Error::from_thread());
        }
        target
            .cast::<u8>()
            .copy_from_nonoverlapping(bytes.as_ptr(), bytes.len());
        // It reports an error even when the lock is simply gone.
        let _ = GlobalUnlock(*block);
        Ok(block)
    }
}

#[cfg(test)]
mod tests {
    use std::{cell::Cell, env, process::Command};

    use windows::Win32::{
        Foundation::{GetLastError, WAIT_ABANDONED, WAIT_OBJECT_0},
        System::{
            DataExchange::GetOpenClipboardWindow,
            StationsAndDesktops::{
                CreateDesktopW, CreateWindowStationW, DESKTOP_CONTROL_FLAGS,
                GetProcessWindowStation, GetUserObjectInformationW, SetProcessWindowStation,
                SetThreadDesktop, UOI_NAME,
            },
            Threading::{CreateMutexW, WaitForSingleObject},
        },
    };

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

    const OWN_CLIPBOARD: &str = "OPENMIC_TEST_OWN_CLIPBOARD";

    /// Runs one of the ignored tests below in a process of its own, away from
    /// the clipboard of whoever is using this PC.
    #[track_caller]
    fn run_with_own_clipboard(test: &str) {
        let run = Command::new(env::current_exe().unwrap())
            .args([&format!("clipboard::tests::{test}"), "--exact"])
            .args(["--ignored", "--nocapture"])
            .env(OWN_CLIPBOARD, "1")
            .output()
            .unwrap();
        let printed = String::from_utf8_lossy(&run.stdout);
        let errors = String::from_utf8_lossy(&run.stderr);
        assert!(run.status.success(), "{printed}{errors}");
        assert!(printed.contains("1 passed"), "{printed}");
    }

    /// Every window station of Windows has a clipboard. `false` in a process
    /// that is not only for this test: whoever runs the ignored ones keeps
    /// what they have copied.
    #[must_use]
    fn take_own_clipboard() -> bool {
        if env::var_os(OWN_CLIPBOARD).is_none() {
            return false;
        }
        const ALL_OF_STATION: u32 = 0x37F;
        const ALL_OF_DESKTOP: u32 = 0x1FF;
        let mut name = [0_u16; 256];
        // SAFETY: the names live through the calls, and Windows gets the size of
        // `name`. All that is open here stays so until the process ends.
        unsafe {
            // The station has the name of the session of the user, so these
            // tests share it, and take turns.
            let turn = CreateMutexW(None, false, w!(r"Local\openmic-test-clipboard")).unwrap();
            let taken = WaitForSingleObject(turn, 20_000);
            assert!([WAIT_OBJECT_0, WAIT_ABANDONED].contains(&taken));

            let station = CreateWindowStationW(None, 0, ALL_OF_STATION, None).unwrap();
            SetProcessWindowStation(station).unwrap();
            let flags = DESKTOP_CONTROL_FLAGS(0);
            let desktop =
                CreateDesktopW(w!("Default"), None, None, flags, ALL_OF_DESKTOP, None).unwrap();
            SetThreadDesktop(desktop).unwrap();

            let current = GetProcessWindowStation().unwrap();
            GetUserObjectInformationW(
                HANDLE(current.0),
                UOI_NAME,
                Some(name.as_mut_ptr().cast()),
                size_of_val(&name) as u32,
                None,
            )
            .unwrap();
        }
        let name = String::from_utf16_lossy(&name);
        assert!(name.starts_with("Service-"), "it may be that of the user");
        put(&[]);
        true
    }

    /// Another app that has the clipboard open usually shows here, by its window.
    #[allow(clippy::print_stderr)]
    pub fn print_why() {
        // SAFETY: no memory is involved.
        let (error, window) = unsafe { (GetLastError(), GetOpenClipboardWindow().ok()) };
        eprintln!("OpenClipboard failed: {error:?}. The window that has it open: {window:?}");
    }

    fn all() -> Vec<Entry> {
        with_clipboard(LIMIT, || Ok(read())).unwrap()
    }

    fn put(entries: &[Entry]) {
        with_clipboard(LIMIT, || replace(entries)).unwrap();
    }

    fn bytes(name: PCWSTR) -> Option<Vec<u8>> {
        let format = format(name).unwrap();
        let entry = all().into_iter().find(|entry| entry.format == format)?;
        Some(entry.bytes)
    }

    fn text() -> Option<String> {
        let format = u32::from(CF_UNICODETEXT.0);
        let entry = all().into_iter().find(|entry| entry.format == format)?;
        let (units, _) = entry.bytes.as_chunks::<2>();
        let units: Vec<u16> = units.iter().map(|unit| u16::from_ne_bytes(*unit)).collect();
        let text = units.split(|unit| *unit == 0).next().unwrap_or_default();
        Some(String::from_utf16(text).unwrap())
    }

    const NO: Option<[u8; 4]> = Some([0; 4]);

    /// A block may be a little larger than what was asked for.
    fn number(name: PCWSTR) -> Option<[u8; 4]> {
        bytes(name).map(|bytes| *bytes.first_chunk().unwrap())
    }

    #[test]
    fn a_text_for_the_user_stays_in_the_history_and_in_this_pc() {
        run_with_own_clipboard("writes_for_the_user");
    }

    #[test]
    #[ignore = "the test above runs it"]
    fn writes_for_the_user() {
        if !take_own_clipboard() {
            return;
        }
        crate::desktop::copy_text("Olá! Tudo certo?").unwrap();
        assert_eq!(text().as_deref(), Some("Olá! Tudo certo?"));
        assert_eq!(number(IN_OTHER_DEVICES), NO);
        assert_eq!(number(IN_HISTORY), None);
        assert_eq!(number(NOT_FOR_MONITORS), None);
    }

    #[test]
    fn a_text_for_a_paste_leaves_no_trace_and_gives_back_all_the_formats() {
        run_with_own_clipboard("lends_and_gives_back");
    }

    #[test]
    #[ignore = "the test above runs it"]
    fn lends_and_gives_back() {
        if !take_own_clipboard() {
            return;
        }
        let html = Entry {
            format: format(w!("HTML Format")).unwrap(),
            bytes: "<b>coração</b>".into(),
        };
        let of_ole = no(OF_OLE[0]).unwrap();
        put(&[text_entry("coração"), html, of_ole]);

        let previous = lend("ditado", LIMIT).unwrap();
        assert_eq!(text().as_deref(), Some("ditado"));
        assert_eq!(bytes(w!("HTML Format")), None);
        for mark in [NOT_FOR_MONITORS, IN_HISTORY, IN_OTHER_DEVICES] {
            assert_eq!(number(mark), NO);
        }

        give_back(previous, LIMIT).unwrap();
        assert_eq!(text().as_deref(), Some("coração"));
        let html = bytes(w!("HTML Format")).unwrap();
        assert!(html.starts_with("<b>coração</b>".as_bytes()));
        assert_eq!(bytes(OF_OLE[0]), None);
        assert_eq!(bytes(LENT), None);
        // It is in the history already.
        assert_eq!(number(IN_HISTORY), NO);
    }

    #[test]
    fn a_clipboard_that_somebody_changed_or_that_was_empty_gets_nothing_back() {
        run_with_own_clipboard("gives_back_only_what_is_still_its_turn");
    }

    #[test]
    #[ignore = "the test above runs it"]
    fn gives_back_only_what_is_still_its_turn() {
        if !take_own_clipboard() {
            return;
        }
        let previous = lend("ditado", LIMIT).unwrap();
        give_back(previous, LIMIT).unwrap();
        assert!(all().is_empty());

        put(&[text_entry("antes")]);
        let previous = lend("ditado", LIMIT).unwrap();
        put(&[text_entry("copiado depois")]);
        give_back(previous, LIMIT).unwrap();
        assert_eq!(text().as_deref(), Some("copiado depois"));
    }

    #[test]
    fn a_paste_that_ends_late_does_not_take_back_the_text_left_for_the_user() {
        run_with_own_clipboard("ends_a_paste_after_the_text_was_left_for_the_user");
    }

    /// Each order of a paste and of the copy that its deadline makes.
    #[test]
    #[ignore = "the test above runs it"]
    fn ends_a_paste_after_the_text_was_left_for_the_user() {
        if !take_own_clipboard() {
            return;
        }
        // The paste was stuck between the two.
        put(&[text_entry("antes")]);
        let previous = lend("ditado", LIMIT).unwrap();
        write("ditado", LIMIT).unwrap();
        give_back(previous, LIMIT).unwrap();
        assert_eq!(text().as_deref(), Some("ditado"));
        assert_eq!(number(IN_HISTORY), None);

        // It was stuck before the first one.
        put(&[text_entry("antes")]);
        write("ditado", LIMIT).unwrap();
        let previous = lend("ditado", LIMIT).unwrap();
        assert_eq!(text().as_deref(), Some("ditado"));
        give_back(previous, LIMIT).unwrap();
        assert_eq!(text().as_deref(), Some("ditado"));

        // It ended just before the copy.
        put(&[text_entry("antes")]);
        let previous = lend("ditado", LIMIT).unwrap();
        give_back(previous, LIMIT).unwrap();
        write("ditado", LIMIT).unwrap();
        assert_eq!(text().as_deref(), Some("ditado"));
    }

    #[test]
    fn only_blocks_of_memory_are_copied() {
        let picture = windows::Win32::System::Ole::CF_DIB;
        for format in [CF_UNICODETEXT, picture] {
            assert!(is_memory(format.0.into()));
        }
        assert!(is_memory(0xC123));
        for format in [CF_BITMAP, CF_ENHMETAFILE, CF_PRIVATEFIRST, CF_GDIOBJLAST] {
            assert!(!is_memory(format.0.into()));
        }
    }
}
