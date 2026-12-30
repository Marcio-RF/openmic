//! The log: what goes wrong, and how loud each recording was. It is in the
//! terminal and in a file, because the released app has no terminal.
//!
//! A `Line` is all that it takes. No variant has a `String`, so that it cannot
//! have what the user said, the text of a field or the Groq key.

use std::{
    fmt,
    fs::{self, OpenOptions},
    hash::{DefaultHasher, Hash, Hasher},
    io::{self, Write},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    panic::Location,
    path::{Path, PathBuf},
    sync::OnceLock,
    time::Duration,
};

use windows::{
    Win32::{
        Foundation::{HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0},
        System::{
            SystemInformation::GetLocalTime,
            Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
        },
    },
    core::HSTRING,
};

use crate::{
    cause::Cause,
    insertion::{CopyError, Outcome},
    observation::End,
    screens,
    session::{Failure, Step, Warning},
    threads::ThreadName,
};

pub enum Line<'a> {
    AlreadyOpen,
    OpenCheckFailed(Cause),
    NotStarted(Cause),
    /// Never its message, which may have a secret.
    Panicked(ThreadName, &'a Location<'a>),
    ThreadNotStarted(ThreadName, Cause),
    KeyboardFailed(Cause),
    RecordingFailed(Cause),
    RecordingCut(Cause),
    RecordingLost(Cause),
    MicrophoneFailed(Cause),
    AudioNotRead(Cause),
    AudioLeftBehind(Cause),
    /// Each finished recording, to adjust `SILENCE_THRESHOLD_DB`.
    Recorded {
        duration: Duration,
        /// In dBFS.
        loudness_db: i16,
    },
    NothingHeard,
    Warned(Warning),
    DitadoFailed(Failure),
    NoAnswer(Step),
    MaybeNotInserted(&'a Outcome),
    /// Each field that was observed after a Ditado, to tell why nothing was learned.
    Observed {
        end: End,
        /// Whether the core got a text to compare. It may still learn nothing.
        is_corrected: bool,
    },
    TextNotCopied(&'a CopyError),
    ClipboardNotGivenBack(&'a CopyError),
    MainWebviewNotReached(Cause),
    DiagnosticsNotUpdated(Cause),
    KeyNotKept,
    /// Without a cause, it is an error that may have a part of the key.
    VaultFailed(Option<Cause>),
    WindowsSettingsNotOpened(Cause),
    WindowNotShown(Label, Cause),
    WindowNotHidden(Label, Cause),
    WidgetNotUpdated(Cause),
    WidgetNotMoved(Cause),
    SoundNotPlayed,
    TrayNotUpdated(Cause),
    AutostartNotChanged(Cause),
    /// Never its path, which has the name of the user.
    DictionaryFileFailed(Cause),
}

impl fmt::Display for Line<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AlreadyOpen => {
                f.write_str("OpenMic is already open: showing its settings instead.")
            }
            Self::OpenCheckFailed(cause) => {
                write!(
                    f,
                    "Could not check whether OpenMic is already open: {cause}"
                )
            }
            Self::NotStarted(cause) => write!(f, "OpenMic could not start: {cause}"),
            Self::Panicked(thread, place) => {
                write!(f, "OpenMic panicked at {place}, in the thread: {thread}")
            }
            Self::ThreadNotStarted(thread, cause) => {
                write!(f, "Windows gave no thread for: {thread}: {cause}")
            }
            Self::KeyboardFailed(cause) => write!(f, "Could not listen to the keyboard: {cause}"),
            Self::RecordingFailed(cause) => write!(f, "Could not record: {cause}"),
            Self::RecordingCut(cause) => {
                write!(f, "A recording has no end, because it broke: {cause}")
            }
            Self::RecordingLost(cause) => write!(f, "A recording was lost: {cause}"),
            Self::MicrophoneFailed(cause) => write!(f, "The microphone had a problem: {cause}"),
            Self::AudioNotRead(cause) => write!(f, "Could not read a recording: {cause}"),
            Self::AudioLeftBehind(cause) => {
                write!(f, "Could not delete an old recording: {cause}")
            }
            Self::Recorded {
                duration,
                loudness_db,
            } => write!(
                f,
                "Recorded {} ms, at {loudness_db} dBFS",
                duration.as_millis()
            ),
            Self::NothingHeard => {
                f.write_str("Discarded that recording, as too short or too quiet")
            }
            Self::Warned(warning) => write!(f, "About the text of the Ditado: {warning:?}"),
            Self::DitadoFailed(failure) => write!(f, "The Ditado failed: {failure:?}"),
            Self::NoAnswer(step) => {
                write!(f, "The Ditado gave up waiting for a step: {step:?}")
            }
            Self::MaybeNotInserted(outcome) => {
                write!(f, "The text may not be in the field: {outcome:?}")
            }
            Self::Observed { end, is_corrected } => {
                let told = if *is_corrected { "a" } else { "no" };
                write!(
                    f,
                    "Stopped looking at the field: {end:?}, with {told} correction for the core"
                )
            }
            Self::TextNotCopied(error) => {
                write!(f, "Could not leave the text in the clipboard: {error:?}")
            }
            Self::ClipboardNotGivenBack(error) => {
                write!(f, "Could not put back what was in the clipboard: {error:?}")
            }
            Self::MainWebviewNotReached(cause) => {
                write!(f, "Could not reach the main webview: {cause}")
            }
            Self::DiagnosticsNotUpdated(cause) => {
                write!(f, "Could not update the diagnostics window: {cause}")
            }
            Self::KeyNotKept => {
                f.write_str("Credential Manager accepted the Groq key and did not keep it")
            }
            Self::VaultFailed(Some(cause)) => write!(f, "Credential Manager failed: {cause}"),
            Self::VaultFailed(None) => f.write_str("Credential Manager failed"),
            Self::WindowsSettingsNotOpened(cause) => {
                write!(f, "Could not open the settings of Windows: {cause}")
            }
            Self::WindowNotShown(Label(label), cause) => {
                write!(f, "Could not show the {label} window: {cause}")
            }
            Self::WindowNotHidden(Label(label), cause) => {
                write!(f, "Could not hide the {label} window: {cause}")
            }
            Self::WidgetNotUpdated(cause) => write!(f, "Could not update the Widget: {cause}"),
            Self::WidgetNotMoved(cause) => write!(f, "Could not move the Widget: {cause}"),
            Self::SoundNotPlayed => f.write_str("Windows did not play a sound"),
            Self::TrayNotUpdated(cause) => write!(f, "Could not update the tray menu: {cause}"),
            Self::AutostartNotChanged(cause) => {
                write!(f, "Could not change the start with Windows: {cause}")
            }
            Self::DictionaryFileFailed(cause) => {
                write!(
                    f,
                    "Could not open or save a file of the Dicionário: {cause}"
                )
            }
        }
    }
}

/// The label of a window of this app.
pub struct Label(&'static str);

impl Label {
    pub fn of(label: &str) -> Self {
        let known = [screens::SETTINGS, screens::WIDGET, screens::DIAGNOSTICS];
        Self(
            known
                .into_iter()
                .find(|known| *known == label)
                .unwrap_or("unknown"),
        )
    }
}

static FILE: OnceLock<LogFile> = OnceLock::new();

/// From here on, the lines also go to the file in `folder`. Without this, as in
/// the tests, they only go to the terminal.
pub fn start(folder: PathBuf) {
    let _ = FILE.set(LogFile::new(folder));
}

/// Beside the folder of the documents, which stays in this PC. `None` if
/// Windows does not tell where that is.
pub fn folder(identifier: &str) -> Option<PathBuf> {
    Some(dirs::data_local_dir()?.join(identifier).join("logs"))
}

/// It never panics, because it also runs while a thread is panicking.
pub fn log(line: &Line) {
    write_to(line, io::stderr(), FILE.get());
}

/// A log that does not work is no reason to stop anything.
fn write_to(line: &Line, mut terminal: impl Write, file: Option<&LogFile>) {
    let _ = terminal.write_all(format!("{line}\n").as_bytes());
    if let Some(file) = file {
        let _ = file.write(line);
    }
}

/// Of each of the two files.
const MAX_BYTES: u64 = 1_000_000;
/// A write takes much less. The Ditado waits for it.
pub const TURN_LIMIT_MS: u32 = 500;

struct LogFile {
    folder: PathBuf,
    turns: Turns,
}

impl LogFile {
    fn new(folder: PathBuf) -> Self {
        let turns = Turns::of(&folder);
        Self { folder, turns }
    }

    fn write(&self, line: &Line) -> io::Result<()> {
        let turn = self.turns.take();
        let entry = format!("{} {line}\n", now());
        fs::create_dir_all(&self.folder)?;
        let path = self.folder.join("openmic.log");
        let size = fs::metadata(&path).map_or(0, |file| file.len());
        if size + entry.len() as u64 > MAX_BYTES {
            if turn.is_none() {
                return Err(io::ErrorKind::TimedOut.into());
            }
            fs::rename(&path, self.folder.join("openmic.log.1"))?;
        }
        let mut file = OpenOptions::new().append(true).create(true).open(path)?;
        file.write_all(entry.as_bytes())
    }
}

/// Lets one thread at a time write to a folder, among all the open OpenMics: a
/// second launch writes too, and could change the files at the same time.
///
/// It is a named mutex of Windows. The thread that has it can take it again, and
/// it is free again if its app dies. `None` if Windows does not give one.
struct Turns(Option<OwnedHandle>);

struct Turn<'a>(&'a OwnedHandle);

impl Turns {
    fn of(folder: &Path) -> Self {
        let mut hasher = DefaultHasher::new();
        folder.hash(&mut hasher);
        let name = HSTRING::from(format!(r"Local\openmic-log-{:016x}", hasher.finish()));
        // SAFETY: the name is valid for the call, and the handle that comes
        // back belongs to nobody else.
        let mutex = unsafe {
            CreateMutexW(None, false, &name).map(|mutex| OwnedHandle::from_raw_handle(mutex.0))
        };
        Self(mutex.ok())
    }

    /// `None` if it takes too long. A line may still go to the end of the file
    /// then, but nothing else can change.
    fn take(&self) -> Option<Turn<'_>> {
        let mutex = self.0.as_ref()?;
        // SAFETY: the handle is open.
        let taken = unsafe { WaitForSingleObject(HANDLE(mutex.as_raw_handle()), TURN_LIMIT_MS) };
        [WAIT_OBJECT_0, WAIT_ABANDONED]
            .contains(&taken)
            .then_some(Turn(mutex))
    }
}

impl Drop for Turn<'_> {
    fn drop(&mut self) {
        // SAFETY: the handle is open, and this thread has the mutex: `Turn`
        // stays in the function that took it.
        let _ = unsafe { ReleaseMutex(HANDLE(self.0.as_raw_handle())) };
    }
}

/// In the time zone of the user, who knows when something went wrong.
fn now() -> String {
    // SAFETY: no memory is involved.
    let now = unsafe { GetLocalTime() };
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}.{:03}",
        now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond, now.wMilliseconds
    )
}

#[cfg(test)]
mod tests {
    use std::{sync::Barrier, thread};

    use windows::core::HRESULT;

    use super::*;
    use crate::{groq_key::tests::FAKE_KEY, insertion::Refusal};

    /// A folder that does not exist yet, and goes away at the end of the test.
    struct Fixture(PathBuf);

    impl Fixture {
        fn new(test: &str) -> Self {
            let name = format!("openmic-log-{test}-{}", std::process::id());
            let folder = std::env::temp_dir().join(name);
            let _ = fs::remove_dir_all(&folder);
            Self(folder)
        }

        fn log(&self) -> LogFile {
            LogFile::new(self.0.join("logs"))
        }

        fn read(&self, name: &str) -> String {
            fs::read_to_string(self.0.join("logs").join(name)).unwrap_or_default()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn each_line_goes_to_the_file_with_its_date_and_time() {
        let fixture = Fixture::new("lines");
        fixture.log().write(&Line::AlreadyOpen).unwrap();
        let failure = Failure::Unavailable { status: 503 };
        fixture.log().write(&Line::DitadoFailed(failure)).unwrap();
        let recorded = Line::Recorded {
            duration: Duration::from_millis(4_200),
            loudness_db: -51,
        };
        fixture.log().write(&recorded).unwrap();
        for (end, is_corrected) in [(End::OtherField, false), (End::WindowLeft, true)] {
            let observed = Line::Observed { end, is_corrected };
            fixture.log().write(&observed).unwrap();
        }

        let written = fixture.read("openmic.log");
        let lines: Vec<_> = written
            .lines()
            .map(|line| line.split_at_checked(24).unwrap_or_default())
            .collect();
        let texts: Vec<_> = lines.iter().map(|(_, text)| *text).collect();
        assert_eq!(
            texts,
            [
                "OpenMic is already open: showing its settings instead.",
                "The Ditado failed: Unavailable { status: 503 }",
                "Recorded 4200 ms, at -51 dBFS",
                "Stopped looking at the field: OtherField, with no correction for the core",
                "Stopped looking at the field: WindowLeft, with a correction for the core",
            ]
        );
        for (time, _) in lines {
            let shape = time.replace(|digit: char| digit.is_ascii_digit(), "0");
            assert_eq!(shape, "0000-00-00 00:00:00.000 ");
            assert!(time.starts_with("20"), "{time}");
        }
    }

    #[test]
    fn a_full_file_takes_the_place_of_the_previous_one() {
        let fixture = Fixture::new("full");
        let log = fixture.log();
        let folder = fixture.0.join("logs");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("openmic.log.1"), "the oldest").unwrap();
        let full = "x".repeat(999_990);
        fs::write(folder.join("openmic.log"), &full).unwrap();

        log.write(&Line::AlreadyOpen).unwrap();
        log.write(&Line::KeyNotKept).unwrap();

        assert_eq!(fixture.read("openmic.log.1"), full);
        let current = fixture.read("openmic.log");
        assert!(current.contains("already open"), "{current}");
        assert_eq!(current.lines().count(), 2);
        assert_eq!(fs::read_dir(folder).unwrap().count(), 2);
    }

    /// A second launch writes from another process, with a `LogFile` of its own.
    #[test]
    fn no_line_is_lost_when_two_apps_write_to_a_full_file() {
        for round in 0..20 {
            let fixture = Fixture::new(&format!("two-{round}"));
            let folder = fixture.0.join("logs");
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join("openmic.log"), "x".repeat(999_900) + "\n").unwrap();
            let start = Barrier::new(4);
            thread::scope(|scope| {
                for _ in 0..4 {
                    scope.spawn(|| {
                        let log = fixture.log();
                        start.wait();
                        for _ in 0..5 {
                            let _ = log.write(&Line::AlreadyOpen);
                        }
                    });
                }
            });

            let previous = fixture.read("openmic.log.1");
            assert!(previous.starts_with("xxx"), "round {round}");
            assert!(previous.len() <= 1_000_000, "round {round}");
            let lines = previous.lines().count() + fixture.read("openmic.log").lines().count();
            assert_eq!(lines, 21, "round {round}");
        }
    }

    #[test]
    fn an_app_that_keeps_its_turn_does_not_stop_the_others() {
        let fixture = Fixture::new("stuck");
        let stuck = fixture.log();
        let _turn = stuck.turns.take();
        thread::scope(|scope| {
            scope.spawn(|| {
                let log = fixture.log();
                log.write(&Line::AlreadyOpen).unwrap();
                assert_eq!(fixture.read("openmic.log").lines().count(), 1);

                let full = "x".repeat(1_000_000);
                fs::write(fixture.0.join("logs/openmic.log"), &full).unwrap();
                assert!(log.write(&Line::AlreadyOpen).is_err());
                assert!(fixture.read("openmic.log") == full);
                assert_eq!(fixture.read("openmic.log.1"), "");
            });
        });
    }

    /// As the terminal of the released app, in the worst case.
    struct NoTerminal;

    impl Write for NoTerminal {
        fn write(&mut self, _: &[u8]) -> io::Result<usize> {
            Err(io::ErrorKind::BrokenPipe.into())
        }

        fn flush(&mut self) -> io::Result<()> {
            Err(io::ErrorKind::BrokenPipe.into())
        }
    }

    #[test]
    fn a_line_that_cannot_be_written_in_one_place_still_goes_to_the_other() {
        let fixture = Fixture::new("failure");
        write_to(&Line::AlreadyOpen, NoTerminal, Some(&fixture.log()));
        assert_eq!(fixture.read("openmic.log").lines().count(), 1);

        // Its folder cannot be created: there is a file with that name.
        let blocked = LogFile::new(fixture.0.join("logs/openmic.log"));
        assert!(blocked.write(&Line::AlreadyOpen).is_err());
        let mut terminal = vec![];
        write_to(&Line::AlreadyOpen, &mut terminal, Some(&blocked));
        assert_eq!(
            String::from_utf8(terminal).unwrap(),
            "OpenMic is already open: showing its settings instead.\n"
        );
        write_to(&Line::AlreadyOpen, NoTerminal, Some(&blocked));
    }

    #[test]
    fn the_file_is_beside_the_documents_of_each_variant() {
        let local = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap());
        assert_eq!(
            folder("io.github.marciorf.openmic.dev"),
            Some(local.join(r"io.github.marciorf.openmic.dev\logs"))
        );
    }

    /// The name of a line, and all the names. It does not compile while a variant
    /// is not here. The test below then asks for a sample of it.
    macro_rules! variants {
        ($($name:ident)+) => {(
            |line: &Line| match line { $(Line::$name { .. } => stringify!($name),)+ },
            [$(stringify!($name)),+],
        )};
    }

    /// Everything that comes from outside has the three of them in its message.
    #[test]
    fn no_line_has_the_dictated_text_the_text_of_the_field_or_the_groq_key() {
        const DICTATED: &str = "ligar para a Dona Benta";
        const IN_FIELD: &str = "a senha do cofre";
        let secret = format!("{DICTATED} {IN_FIELD} {FAKE_KEY}");
        let secret = secret.as_str();
        // As an app that has the field gives it: with a message of its own.
        let of_windows =
            || windows::core::Error::new(HRESULT(0x8004_0201_u32.cast_signed()), secret);
        assert!(of_windows().to_string().contains(secret));
        let of_tauri = || {
            [
                tauri::Error::IllegalEventName(secret.into()),
                tauri::Error::AssetNotFound(secret.into()),
                tauri::Error::Io(io::Error::other(secret)),
                tauri::Error::WebviewNotFound,
            ]
        };
        let of_vault: Box<dyn std::error::Error + Send + Sync> = secret.into();
        let of_start: Box<dyn std::error::Error> = secret.into();
        let place = Location::caller();
        let outcomes = [
            Refusal::FieldFailed(of_windows().into()),
            Refusal::ClipboardFailed(of_windows().into()),
        ]
        .map(Outcome::Refused);
        let copy_error = CopyError::Failed(of_windows().into());

        let mut lines = vec![
            Line::AlreadyOpen,
            Line::OpenCheckFailed(of_windows().into()),
            Line::NotStarted(Cause::of_start(of_start.as_ref())),
            Line::Panicked(ThreadName::of(Some(secret)), place),
            Line::ThreadNotStarted(
                ThreadName::of(Some(secret)),
                io::Error::other(secret).into(),
            ),
            Line::KeyboardFailed(of_windows().into()),
            Line::RecordingFailed(io::Error::other(secret).into()),
            Line::RecordingFailed(hound::Error::IoError(io::Error::other(secret)).into()),
            Line::RecordingCut(io::Error::other(secret).into()),
            Line::RecordingLost(io::Error::other(secret).into()),
            Line::MicrophoneFailed(
                cpal::Error::with_message(cpal::ErrorKind::DeviceBusy, secret.to_owned()).into(),
            ),
            Line::AudioNotRead(io::Error::other(secret).into()),
            Line::AudioLeftBehind(io::Error::other(secret).into()),
            Line::WindowsSettingsNotOpened(
                tauri_plugin_opener::Error::UnknownProgramName(secret.into()).into(),
            ),
            Line::Recorded {
                duration: Duration::from_millis(4_200),
                loudness_db: -51,
            },
            Line::NothingHeard,
            Line::Warned(Warning::CleanupUnavailable),
            Line::DitadoFailed(Failure::InsertionDied),
            Line::NoAnswer(Step::Insertion),
            Line::Observed {
                end: End::WindowLeft,
                is_corrected: true,
            },
            Line::TextNotCopied(&copy_error),
            Line::ClipboardNotGivenBack(&copy_error),
            Line::KeyNotKept,
            Line::VaultFailed(Some(Cause::of_credential_manager(of_vault.as_ref()))),
            Line::VaultFailed(None),
            Line::SoundNotPlayed,
            Line::WidgetNotMoved(of_windows().into()),
            Line::AutostartNotChanged(of_windows().into()),
            Line::DictionaryFileFailed(of_windows().into()),
            Line::DictionaryFileFailed(io::Error::other(secret).into()),
            Line::WindowNotShown(Label::of(secret), of_windows().into()),
        ];
        lines.extend(outcomes.iter().map(Line::MaybeNotInserted));
        for of_tauri in [
            of_tauri().map(|error| Line::MainWebviewNotReached(error.into())),
            of_tauri().map(|error| Line::DiagnosticsNotUpdated(error.into())),
            of_tauri().map(|error| Line::WidgetNotUpdated(error.into())),
            of_tauri().map(|error| Line::TrayNotUpdated(error.into())),
            of_tauri().map(|error| Line::WindowNotShown(Label::of("settings"), error.into())),
            of_tauri().map(|error| Line::WindowNotHidden(Label::of("diagnostics"), error.into())),
        ] {
            lines.extend(of_tauri);
        }
        let (name_of, names) = variants!(
            AlreadyOpen OpenCheckFailed NotStarted Panicked ThreadNotStarted KeyboardFailed
            RecordingFailed RecordingCut
            RecordingLost MicrophoneFailed AudioNotRead AudioLeftBehind Recorded
            NothingHeard Warned DitadoFailed NoAnswer MaybeNotInserted Observed
            TextNotCopied ClipboardNotGivenBack MainWebviewNotReached
            DiagnosticsNotUpdated KeyNotKept VaultFailed WindowsSettingsNotOpened
            WindowNotShown WindowNotHidden WidgetNotUpdated WidgetNotMoved
            SoundNotPlayed TrayNotUpdated AutostartNotChanged DictionaryFileFailed
        );
        for name in names {
            let has_sample = lines.iter().any(|line| name_of(line) == name);
            assert!(has_sample, "{name} has no sample in `lines`");
        }
        let fixture = Fixture::new("secrets");
        for line in &lines {
            fixture.log().write(line).unwrap();
        }

        let written = fixture.read("openmic.log");
        assert_eq!(written.lines().count(), lines.len());
        for secret in [DICTATED, IN_FIELD, FAKE_KEY] {
            assert!(!written.contains(secret), "{written}");
        }
    }
}
