//! The storage port of the core: one JSON file for each document, by its name.
//! What a document has is for the core to know.

use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
};

use serde_json::Value;
use tauri::State;

pub struct Documents {
    folder: PathBuf,
    /// Two writes at the same time would use the same temporary file.
    writing: Mutex<()>,
}

impl Documents {
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            writing: Mutex::default(),
        }
    }

    fn read(&self, name: &str) -> io::Result<Option<Value>> {
        match fs::read(self.path(name)?) {
            Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    /// The document is whole or as it was, even if the app ends meanwhile.
    fn write(&self, name: &str, document: &Value) -> io::Result<()> {
        let path = self.path(name)?;
        let temporary = path.with_extension("tmp");
        let _writing = self.writing.lock().unwrap_or_else(PoisonError::into_inner);
        fs::create_dir_all(&self.folder)?;
        replace(&path, &temporary, &serde_json::to_vec(document)?)
    }

    /// Only names that cannot lead out of the folder.
    fn path(&self, name: &str) -> io::Result<PathBuf> {
        let fits = !name.is_empty()
            && name
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte == b'-');
        if fits {
            Ok(self.folder.join(format!("{name}.json")))
        } else {
            Err(io::ErrorKind::InvalidInput.into())
        }
    }
}

/// The file is whole or as it was, even if the app ends meanwhile. The temporary
/// one has to be in the same folder, and does not stay there if it fails.
pub fn replace(path: &Path, temporary: &Path, bytes: &[u8]) -> io::Result<()> {
    write_to_disk(temporary, bytes)
        .and_then(|()| fs::rename(temporary, path))
        .inspect_err(|_| {
            let _ = fs::remove_file(temporary);
        })
}

fn write_to_disk(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = fs::File::create(path)?;
    io::Write::write_all(&mut file, bytes)?;
    file.sync_all()
}

/// The error says only what kind it is, and nothing of the document.
#[tauri::command(async)]
pub fn read_document(name: &str, documents: State<Documents>) -> Result<Option<Value>, String> {
    documents
        .read(name)
        .map_err(|error| error.kind().to_string())
}

#[tauri::command(async)]
pub fn write_document(
    name: &str,
    document: Value,
    documents: State<Documents>,
) -> Result<(), String> {
    documents
        .write(name, &document)
        .map_err(|error| error.kind().to_string())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// In a new folder, which goes away at the end of the test.
    struct Fixture(Documents);

    impl Fixture {
        fn new(test: &str) -> Self {
            let name = format!("openmic-{test}-{}", std::process::id());
            let folder = std::env::temp_dir().join(name);
            let _ = fs::remove_dir_all(&folder);
            Self(Documents::new(folder.join("documents")))
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(self.0.folder.parent().unwrap());
        }
    }

    #[test]
    fn a_document_that_was_never_written_is_none() {
        let documents = &Fixture::new("none").0;
        assert_eq!(documents.read("model-status").unwrap(), None);
    }

    #[test]
    fn the_last_written_document_is_read_by_another_run_of_the_app() {
        let documents = &Fixture::new("last").0;
        let last = json!({ "version": 1, "data": { "until": 1_767_323_165_000_u64 } });
        documents.write("model-status", &json!(1)).unwrap();
        documents.write("model-status", &last).unwrap();
        documents.write("other", &json!(2)).unwrap();

        let next_run = Documents::new(documents.folder.clone());
        assert_eq!(next_run.read("model-status").unwrap(), Some(last));
    }

    #[test]
    fn the_documents_of_the_core_come_back_as_they_were() {
        let documents = &Fixture::new("core").0;
        let wire = include_str!("../../../../packages/core/wire/storage.json");
        let wire: Value = serde_json::from_str(wire).unwrap();
        for (name, document) in wire["written"].as_object().unwrap() {
            let read = || serde_json::to_value(documents.read(name).unwrap()).unwrap();
            assert_eq!(read(), wire["neverWritten"], "{name}");
            documents.write(name, document).unwrap();
            assert_eq!(read(), *document, "{name}");
        }
    }

    #[test]
    fn a_damaged_document_is_an_error() {
        let documents = &Fixture::new("damaged").0;
        documents.write("model-status", &json!({})).unwrap();
        fs::write(documents.path("model-status").unwrap(), "{").unwrap();
        assert!(documents.read("model-status").is_err());
    }

    #[test]
    fn a_name_cannot_lead_out_of_the_folder() {
        let documents = &Fixture::new("name").0;
        for name in ["", "..", "../other", r"C:\other", "a.b", "a:b"] {
            assert!(documents.read(name).is_err(), "{name}");
            assert!(documents.write(name, &json!({})).is_err(), "{name}");
        }
    }
}
