//! The file with which the user takes the Dicionário from one device to another.
//! What it has is for the core to know, and its path never leaves Rust.

use std::{
    fs::File,
    io::{self, Read},
    path::Path,
};

use serde::Serialize;
use serde_json::Value;
use tauri::{WebviewWindow, async_runtime};

use crate::{
    cause::Cause,
    file_dialog::{self, Owner},
    language::Language,
    log_file::{self, Line},
    storage,
    threads::{self, ThreadName},
};

/// The Dicionário has no limit, so this is only for a file that is of something
/// else: a Termo takes some 200 bytes, so 150,000 of them still fit.
const MAX_BYTES: u64 = 32_000_000;

/// What came of the dialog to open a file.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum OpenedFile {
    /// The user chose none.
    Cancelled,
    /// Any JSON: only the core knows if it is of a Dicionário.
    Opened {
        content: Value,
    },
    NotJson,
    TooLarge,
}

/// Asks the user where to save the file. Gives whether it was saved: `false` if
/// the user cancelled. The webview only gets to know that it failed.
#[tauri::command(async)]
pub async fn save_dictionary_file(document: Value, window: WebviewWindow) -> Result<bool, ()> {
    let owner = owner(&window)?;
    let name = Language::of_system().strings().dictionary_file;
    in_a_thread(move || {
        let Some(path) = file_dialog::save_json(owner, name)? else {
            return Ok(false);
        };
        write(&path, &document)?;
        Ok(true)
    })
    .await
}

/// Asks the user which file to open, and reads it. As above, if it fails.
#[tauri::command(async)]
pub async fn open_dictionary_file(window: WebviewWindow) -> Result<OpenedFile, ()> {
    let owner = owner(&window)?;
    in_a_thread(move || match file_dialog::open_json(owner)? {
        Some(path) => Ok(read(&path)?),
        None => Ok(OpenedFile::Cancelled),
    })
    .await
}

fn owner(window: &WebviewWindow) -> Result<Owner, ()> {
    match window.hwnd() {
        Ok(window) => Ok(window.into()),
        Err(error) => {
            failed(error.into());
            Err(())
        }
    }
}

fn failed(cause: Cause) {
    log_file::log(&Line::DictionaryFileFailed(cause));
}

/// A dialog is open for as long as the user wants, so it has a thread of its own.
async fn in_a_thread<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, Cause> + Send + 'static,
) -> Result<T, ()> {
    let (sender, mut receiver) = async_runtime::channel(1);
    let started = threads::spawn(ThreadName::FILE_DIALOG, move || {
        // Nobody waits any more if the window is gone.
        let _ = sender.blocking_send(run());
    });
    // Both a panic and a thread that did not start are already in the log.
    started.map_err(|_| ())?;
    receiver.recv().await.ok_or(())?.map_err(failed)
}

fn read(path: &Path) -> io::Result<OpenedFile> {
    let mut bytes = vec![];
    File::open(path)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Ok(OpenedFile::TooLarge);
    }
    // Some editors leave it at the start.
    let json = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    Ok(match serde_json::from_slice(json) {
        Ok(content) => OpenedFile::Opened { content },
        Err(_) => OpenedFile::NotJson,
    })
}

/// A file that was already there is whole or as it was.
fn write(path: &Path, document: &Value) -> io::Result<()> {
    let mut temporary = path.as_os_str().to_owned();
    temporary.push(format!(".{}.tmp", std::process::id()));
    let mut json = serde_json::to_vec_pretty(document)?;
    json.push(b'\n');
    storage::replace(path, temporary.as_ref(), &json)
}

#[cfg(test)]
mod tests {
    use std::{fs, path::PathBuf};

    use serde_json::json;

    use super::*;
    use crate::wire::assert_variants;

    /// An empty folder, which goes away at the end of the test.
    struct Folder(PathBuf);

    impl Folder {
        fn new(test: &str) -> Self {
            let name = format!("openmic-file-{test}-{}", std::process::id());
            let folder = std::env::temp_dir().join(name);
            let _ = fs::remove_dir_all(&folder);
            fs::create_dir(&folder).unwrap();
            Self(folder)
        }

        fn names(&self) -> Vec<String> {
            let entries = fs::read_dir(&self.0).unwrap();
            entries
                .map(|entry| entry.unwrap().file_name().into_string().unwrap())
                .collect()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn what_was_saved_is_opened_and_replaces_the_file_that_was_there() {
        let folder = Folder::new("saved");
        let path = folder.0.join("Dicionário.json");
        let long = json!({ "terms": ["Kaelith", "Vortana", "Conceição"] });
        let short = json!({ "terms": ["Conceição"] });
        for document in [long, short] {
            write(&path, &document).unwrap();
            let content = document.clone();
            assert_eq!(read(&path).unwrap(), OpenedFile::Opened { content });
        }
        assert_eq!(folder.names(), ["Dicionário.json"]);
    }

    /// The core and Android test the same file, so each app reads what the other wrote.
    #[test]
    fn the_file_that_the_two_apps_exchange_is_opened_and_saved_as_it_is() {
        let shared = include_str!("../../../../packages/core/wire/dictionary-file.json");
        let folder = Folder::new("shared");
        let path = folder.0.join("a.json");
        fs::write(&path, shared).unwrap();
        let OpenedFile::Opened { content } = read(&path).unwrap() else {
            panic!("not opened");
        };
        assert_eq!(content["terms"][0]["spelling"], "Kaelith Conceição");
        write(&path, &content).unwrap();
        assert_eq!(read(&path).unwrap(), OpenedFile::Opened { content });
    }

    #[test]
    fn a_dicionario_larger_than_any_user_has_is_opened_again() {
        let folder = Folder::new("large");
        let path = folder.0.join("a.json");
        let term = |number: usize| {
            let forms = ["a", "b", "c"].map(|form| format!("forma ouvida {number} {form}"));
            let spelling = format!("Termo do usuário {number}");
            json!({ "spelling": spelling, "heardForms": forms, "origin": "manual" })
        };
        let content = json!({ "terms": (0..50_000).map(term).collect::<Vec<_>>() });
        write(&path, &content).unwrap();
        // Without the text of the file in the failure.
        assert!(read(&path).unwrap() == OpenedFile::Opened { content });
    }

    #[test]
    fn a_file_that_cannot_be_replaced_stays_as_it_was_with_nothing_beside_it() {
        let folder = Folder::new("in-use");
        let path = folder.0.join("a.json");
        write(&path, &json!(1)).unwrap();
        let in_use = {
            use std::os::windows::fs::OpenOptionsExt;
            // Other programs may read it, and not replace it.
            let mut options = fs::OpenOptions::new();
            options.read(true).share_mode(1).open(&path).unwrap()
        };
        assert!(write(&path, &json!(2)).is_err());
        drop(in_use);
        let content = json!(1);
        assert_eq!(read(&path).unwrap(), OpenedFile::Opened { content });
        assert_eq!(folder.names(), ["a.json"]);
    }

    #[test]
    fn a_file_that_is_not_json_or_is_too_large_is_told_apart() {
        let folder = Folder::new("content");
        let path = folder.0.join("a.json");
        let opened = |bytes: &[u8]| {
            fs::write(&path, bytes).unwrap();
            read(&path).unwrap()
        };
        assert_eq!(opened(b""), OpenedFile::NotJson);
        assert_eq!(opened(b"{} and more"), OpenedFile::NotJson);
        assert_eq!(opened(b"\"\xFF\""), OpenedFile::NotJson);
        let content = json!({});
        assert_eq!(
            opened(b"\xEF\xBB\xBF{}"),
            OpenedFile::Opened { content },
            "with the mark that Notepad leaves"
        );

        let mut largest = vec![b' '; MAX_BYTES as usize];
        largest[0] = b'7';
        let content = json!(7);
        assert_eq!(opened(&largest), OpenedFile::Opened { content });
        largest.push(b' ');
        assert_eq!(opened(&largest), OpenedFile::TooLarge);
    }

    #[test]
    fn a_file_that_is_gone_is_an_error() {
        let folder = Folder::new("gone");
        assert!(read(&folder.0.join("a.json")).is_err());
    }

    #[test]
    fn what_the_thread_gives_comes_back_and_a_failure_too() {
        let run = |result: Result<i32, Cause>| async_runtime::block_on(in_a_thread(move || result));
        assert_eq!(run(Ok(7)), Ok(7));
        assert_eq!(run(Err(io::Error::other("a path").into())), Err(()));
        let panicked = async_runtime::block_on(in_a_thread::<()>(|| panic!("on purpose")));
        assert_eq!(panicked, Err(()));
    }

    #[test]
    fn an_opened_file_has_the_shape_that_the_interface_reads() {
        assert_variants!(include_str!("../../wire/opened-file.json"), OpenedFile, {
            OpenedFile::Cancelled => "cancelled": OpenedFile::Cancelled,
            OpenedFile::Opened { .. } => "opened": OpenedFile::Opened {
                content: json!({ "format": "openmic-dictionary", "version": 1, "terms": [] }),
            },
            OpenedFile::NotJson => "notJson": OpenedFile::NotJson,
            OpenedFile::TooLarge => "tooLarge": OpenedFile::TooLarge,
        });
    }
}
