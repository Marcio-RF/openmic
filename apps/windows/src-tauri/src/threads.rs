//! The threads of the app, and what a panic in any thread leaves in the log.
//!
//! The message of a panic may have what the user said, the text of a field or
//! the Groq key. So the log only has the place in the code and a fixed name of
//! the thread.

use std::{
    fmt,
    panic::{self, AssertUnwindSafe},
    thread::{self, JoinHandle},
};

use crate::{
    cause::Cause,
    log_file::{self, Line},
};

// Without the unwinding, `catch` would do nothing, and any panic would close the
// app.
#[cfg(panic = "abort")]
compile_error!("the app has to go on after a panic: build it with panic = \"unwind\"");

/// The name of a thread, always written in this file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ThreadName(&'static str);

/// A new thread only needs a line here, and `spawn`.
macro_rules! names {
    ($($(#[$doc:meta])* $constant:ident = $name:literal;)+) => {
        impl ThreadName {
            $($(#[$doc])* pub const $constant: Self = Self($name);)+
        }

        const NAMES: &[ThreadName] = &[$(ThreadName::$constant),+];
    };
}

names! {
    /// The one of `main`, which gets this name from Rust. Not for `spawn`.
    MAIN = "main";
    FIELD_READER = "field reader";
    FILE_DIALOG = "file dialog";
    GESTURES = "gestures";
    INSERTION = "insertion";
    KEYBOARD_HOOK = "keyboard hook";
    LATER = "later";
    MICROPHONE_LOG = "microphone log";
    OBSERVATION = "observation";
    OLD_RECORDINGS = "old recordings";
    RECORDER = "recorder";
    RECORDING_WRITER = "recording writer";
    SECOND_LAUNCH = "second launch";
    SOUNDS = "sounds";
    WIDGET = "widget";
}

impl ThreadName {
    /// `unknown` for a thread without a name, or with one that is not of this
    /// app: those of Tauri and of the libraries.
    pub fn of(name: Option<&str>) -> Self {
        NAMES
            .iter()
            .copied()
            .find(|known| Some(known.0) == name)
            .unwrap_or(Self("unknown"))
    }
}

impl fmt::Display for ThreadName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.0)
    }
}

/// The only way to start a thread, so that the log can tell which one panicked,
/// or that Windows did not give it.
pub fn spawn<T: Send + 'static>(
    name: ThreadName,
    run: impl FnOnce() -> T + Send + 'static,
) -> Result<JoinHandle<T>, Cause> {
    let started = thread::Builder::new().name(name.0.into()).spawn(run);
    started.map_err(|error| {
        let cause = Cause::from(error);
        log_file::log(&Line::ThreadNotStarted(name, cause.clone()));
        cause
    })
}

/// `None` if it panics. What it was using may be left half done. The message of
/// the panic is not read, because it may have the text.
pub fn catch<T>(run: impl FnOnce() -> T) -> Option<T> {
    panic::catch_unwind(AssertUnwindSafe(run)).ok()
}

/// From here on, each panic of any thread leaves a line in the log, even one
/// that is caught.
///
/// Only for `main`, and for a test in a process of its own: it would hide why
/// the other tests fail. Nothing in the hook may panic, which would abort the
/// process.
pub fn log_panics() {
    let print = panic::take_hook();
    panic::set_hook(Box::new(move |panic| {
        let name = ThreadName::of(thread::current().name());
        if let Some(place) = panic.location() {
            log_file::log(&Line::Panicked(name, place));
        }
        if prints_message(name, cfg!(debug_assertions)) {
            print(panic);
        }
    }));
}

/// The other threads may have a secret in the message. Those of Tauri send the
/// requests to Groq and read the key.
fn prints_message(name: ThreadName, is_development: bool) -> bool {
    is_development && name == ThreadName::MAIN
}

#[cfg(test)]
pub mod tests {
    use std::{
        env, fs,
        process::{self, Command},
        sync::atomic::{AtomicU32, Ordering},
    };

    use super::*;

    const LOG_FOLDER: &str = "OPENMIC_TEST_LOG_FOLDER";

    /// What a test left, with the log file and the panics of its own process.
    pub struct Left {
        pub printed: String,
        pub written: String,
    }

    /// Runs an ignored test that begins with `is_alone`, by its full name. It
    /// must pass.
    pub fn run_alone(test: &str) -> Left {
        // Two tests may run the same one at the same time.
        static RUNS: AtomicU32 = AtomicU32::new(0);
        let run = RUNS.fetch_add(1, Ordering::Relaxed);
        let name = format!("openmic-alone-{}-{run}", process::id());
        let folder = env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&folder);
        let run = Command::new(env::current_exe().unwrap())
            .args([test, "--exact", "--ignored", "--nocapture"])
            .env(LOG_FOLDER, &folder)
            .output()
            .unwrap();
        let written = fs::read_to_string(folder.join("openmic.log")).unwrap_or_default();
        let _ = fs::remove_dir_all(&folder);
        let printed = String::from_utf8_lossy(&run.stderr).into_owned();
        assert!(run.status.success(), "{printed}");
        Left { printed, written }
    }

    /// Starts the log file and `log_panics`, in the process of `run_alone`.
    /// Elsewhere it does nothing and gives `false`: the test has to stop there.
    pub fn is_alone() -> bool {
        let Some(folder) = env::var_os(LOG_FOLDER) else {
            return false;
        };
        log_file::start(folder.into());
        log_panics();
        true
    }

    const SECRET: &str = "a senha do cofre";
    const NAME_OF_ANOTHER: &str = "tokio-runtime-worker";

    #[test]
    fn a_panic_in_any_thread_leaves_its_place_and_name_but_not_its_message() {
        let Left { printed, written } = run_alone("threads::tests::panics_in_three_threads");
        let names: Vec<_> = written
            .lines()
            .map(|line| {
                let (_, rest) = line.split_once(" OpenMic panicked at ").unwrap();
                let (place, name) = rest.split_once(", in the thread: ").unwrap();
                assert!(place.starts_with(r"src\threads.rs:"), "{place}");
                name
            })
            .collect();
        assert_eq!(names, ["recorder", "unknown", "unknown"]);
        assert_eq!(printed.matches("OpenMic panicked at ").count(), 3);
        for hidden in [SECRET, NAME_OF_ANOTHER] {
            assert!(!written.contains(hidden), "{written}");
            assert!(!printed.contains(hidden), "{printed}");
        }
    }

    #[test]
    #[ignore = "the test above runs it"]
    #[expect(clippy::disallowed_methods, reason = "threads that are not of the app")]
    fn panics_in_three_threads() {
        if !is_alone() {
            return;
        }
        let die = || -> () { panic!("{SECRET}") };
        let of_another = thread::Builder::new().name(NAME_OF_ANOTHER.into());
        assert!(spawn(ThreadName::RECORDER, die).unwrap().join().is_err());
        assert!(thread::spawn(die).join().is_err());
        assert!(of_another.spawn(die).unwrap().join().is_err());
    }

    #[test]
    fn a_name_that_is_not_of_the_app_is_unknown() {
        for name in [None, Some(""), Some(NAME_OF_ANOTHER), Some("Main")] {
            assert_eq!(ThreadName::of(name).to_string(), "unknown", "{name:?}");
        }
        for name in ["main", "insertion", "field reader"] {
            assert_eq!(ThreadName::of(Some(name)).to_string(), name);
        }
    }

    #[test]
    fn only_the_main_thread_of_a_development_build_prints_the_message() {
        let unknown = ThreadName::of(None);
        for (name, is_development, expected) in [
            (ThreadName::MAIN, true, true),
            (ThreadName::MAIN, false, false),
            (ThreadName::FIELD_READER, true, false),
            (ThreadName::FIELD_READER, false, false),
            (unknown, true, false),
            (unknown, false, false),
        ] {
            let prints = prints_message(name, is_development);
            assert_eq!(prints, expected, "{name}, {is_development}");
        }
    }
}
