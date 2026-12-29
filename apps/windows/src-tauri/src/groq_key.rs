//! The user's Groq key: in Windows Credential Manager, and from there only to
//! the HTTP adapter. No command returns it.

use std::{collections::HashMap, fmt, sync::Arc, thread, time::Duration};

use keyring_core::{CredentialStore, Entry, Error};
use reqwest::header::HeaderValue;
use serde::Serialize;
use tauri::State;

use crate::{
    cause::Cause,
    log_file::{self, Line},
};

const ENTRY: &str = "groq-api-key";

/// It has no `Display` nor `Serialize`, and its `Debug` hides it, so that it
/// does not end up in a message by accident.
#[derive(Clone, PartialEq, Eq)]
pub struct GroqKey(String);

impl fmt::Debug for GroqKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("GroqKey(hidden)")
    }
}

impl GroqKey {
    /// Takes what the user pasted. It only refuses what cannot be a key: too
    /// short for its last 4 characters to be shown, too long for the vault, or
    /// not fit for a header. Whether it works is for Groq to say.
    pub fn parse(text: &str) -> Option<Self> {
        let text = text.trim();
        let fits =
            (20..=512).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_graphic());
        fits.then(|| Self(text.to_owned()))
    }

    fn last4(&self) -> &str {
        &self.0[self.0.len() - 4..]
    }

    pub fn authorization(&self) -> HeaderValue {
        let mut value = HeaderValue::from_str(&format!("Bearer {}", self.0))
            .expect("a key only has visible ASCII characters");
        value.set_sensitive(true);
        value
    }

    /// Hides the key in a text that came from outside.
    pub fn redact(&self, text: String) -> String {
        if text.contains(&self.0) {
            text.replace(&self.0, "[key]")
        } else {
            text
        }
    }
}

/// Why there is no key to use or to save. It never has a part of the key.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum KeyError {
    /// The text cannot be a key.
    Malformed,
    /// Windows did not read or save it.
    Vault,
}

impl KeyError {
    pub fn text(self) -> &'static str {
        match self {
            Self::Malformed => "this cannot be a Groq key",
            Self::Vault => "Credential Manager failed",
        }
    }
}

impl fmt::Display for KeyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.text())
    }
}

impl std::error::Error for KeyError {}

/// The entry of this variant of the app in Credential Manager.
pub struct Vault(Entry);

impl Vault {
    /// The service is the identifier of the app, so development and production
    /// have an entry each.
    pub fn open(service: &str) -> Result<Self, KeyError> {
        let store: Arc<CredentialStore> =
            windows_native_keyring_store::Store::new().map_err(vault_error)?;
        // The default, "Enterprise", copies the key to the other PCs of a
        // company user.
        let only_this_pc = HashMap::from([("persistence", "Local")]);
        Entry::new_in_store_with_modifiers(&store, service, ENTRY, &only_this_pc)
            .map(Self)
            .map_err(vault_error)
    }

    /// An entry that someone else filled with something that cannot be a key
    /// counts as no key.
    pub fn read(&self) -> Result<Option<GroqKey>, KeyError> {
        match self.0.get_password() {
            Ok(text) => Ok(GroqKey::parse(&text)),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(vault_error(error)),
        }
    }

    /// Whether there is a key, for who has no use for the key itself.
    pub fn has_key(&self) -> Result<bool, KeyError> {
        Ok(self.read()?.is_some())
    }

    fn save(&self, key: &GroqKey) -> Result<(), KeyError> {
        write_until_read(
            || self.0.set_password(&key.0).map_err(vault_error),
            || Ok(self.read()?.as_ref() == Some(key)),
        )
    }
}

/// While other entries come and go, Credential Manager can accept a write and
/// then show it some 50 ms later, or never. Without this, the check that
/// follows a save could be about the previous key.
fn write_until_read(
    mut write: impl FnMut() -> Result<(), KeyError>,
    mut is_there: impl FnMut() -> Result<bool, KeyError>,
) -> Result<(), KeyError> {
    for _ in 0..5 {
        write()?;
        for _ in 0..20 {
            if is_there()? {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(10));
        }
    }
    log_file::log(&Line::KeyNotKept);
    Err(KeyError::Vault)
}

/// Some errors carry the bytes of the entry, so only those of Windows itself
/// are logged.
fn vault_error(error: Error) -> KeyError {
    let cause = match error {
        Error::PlatformFailure(reason) | Error::NoStorageAccess(reason) => {
            Some(Cause::of_credential_manager(reason.as_ref()))
        }
        _ => None,
    };
    log_file::log(&Line::VaultFailed(cause));
    KeyError::Vault
}

/// All that the interface gets to know about the key.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct SavedKey {
    last4: String,
}

impl From<&GroqKey> for SavedKey {
    fn from(key: &GroqKey) -> Self {
        Self {
            last4: key.last4().to_owned(),
        }
    }
}

fn saved(vault: &Vault) -> Result<Option<SavedKey>, KeyError> {
    Ok(vault.read()?.as_ref().map(SavedKey::from))
}

fn save(vault: &Vault, text: &str) -> Result<SavedKey, KeyError> {
    let key = GroqKey::parse(text).ok_or(KeyError::Malformed)?;
    vault.save(&key)?;
    Ok(SavedKey::from(&key))
}

/// Not on the main thread: in development, it prints the message of a panic,
/// which could have the key.
#[tauri::command(async)]
pub fn saved_groq_key(vault: State<'_, Arc<Vault>>) -> Result<Option<SavedKey>, KeyError> {
    saved(&vault)
}

/// The only way of the key through the webview: from the field to here. Not on
/// the main thread, because saving can wait for Credential Manager.
#[tauri::command(async)]
pub fn save_groq_key(vault: State<'_, Arc<Vault>>, key: String) -> Result<SavedKey, KeyError> {
    save(&vault, &key)
}

#[cfg(test)]
pub mod tests {
    use std::sync::{Mutex, MutexGuard, PoisonError};

    use super::*;
    use crate::wire::{assert_same, assert_variants};

    /// Made up, and clearly not a key.
    pub const FAKE_KEY: &str = "not-a-real-key-made-up-for-tests-WXYZ";

    /// An entry that only this test uses, and that goes away with it. One at a
    /// time: Credential Manager loses writes and deletions that run together.
    pub struct TestVault(pub Arc<Vault>, #[expect(dead_code)] MutexGuard<'static, ()>);

    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

    impl TestVault {
        pub fn new(name: &str) -> Self {
            let turn = ONE_AT_A_TIME.lock().unwrap_or_else(PoisonError::into_inner);
            Self(Arc::new(open(name)), turn)
        }
    }

    fn open(name: &str) -> Vault {
        Vault::open(&format!("openmic-test-{name}-{}", std::process::id())).unwrap()
    }

    impl Drop for TestVault {
        fn drop(&mut self) {
            let entry = &self.0.0;
            let is_gone = (0..100).any(|_| {
                let is_gone = matches!(entry.delete_credential(), Err(Error::NoEntry));
                if !is_gone {
                    thread::sleep(Duration::from_millis(10));
                }
                is_gone
            });
            // A second panic would hide the first one.
            assert!(
                is_gone || thread::panicking(),
                "a test entry was left in Credential Manager"
            );
        }
    }

    pub fn save_fake_key(vault: &TestVault) {
        save(&vault.0, FAKE_KEY).unwrap();
    }

    #[test]
    fn a_saved_key_stays_in_the_vault_and_shows_its_last_4_characters() {
        let vault = TestVault::new("saved");
        assert_eq!(saved(&vault.0), Ok(None));
        assert_eq!(vault.0.has_key(), Ok(false));

        let shown = save(&vault.0, &format!("  {FAKE_KEY}\n")).unwrap();
        assert_same(
            include_str!("../../wire/saved-key.json"),
            [("saved", serde_json::to_value(&shown).unwrap())],
        );
        assert_eq!(saved(&vault.0), Ok(Some(shown)));
        assert_eq!(vault.0.read(), Ok(GroqKey::parse(FAKE_KEY)));
        assert_eq!(vault.0.has_key(), Ok(true));
    }

    #[test]
    fn an_error_has_the_shape_that_the_interface_reads() {
        assert_variants!(include_str!("../../wire/key-error.json"), KeyError, {
            KeyError::Malformed => "malformed": KeyError::Malformed,
            KeyError::Vault => "vault": KeyError::Vault,
        });
    }

    #[test]
    fn a_new_key_replaces_the_old_one() {
        let vault = TestVault::new("replaced");
        save(&vault.0, FAKE_KEY).unwrap();
        save(&vault.0, "another-made-up-key-for-tests-1234").unwrap();
        assert_eq!(saved(&vault.0).unwrap().unwrap().last4, "1234");
    }

    #[test]
    fn a_save_that_windows_loses_is_repeated() {
        let mut writes = 0;
        let mut reads = 0;
        let result = write_until_read(
            || {
                writes += 1;
                Ok(())
            },
            || {
                reads += 1;
                Ok(reads > 25)
            },
        );
        assert_eq!((result, writes), (Ok(()), 2));
    }

    #[test]
    fn a_key_that_windows_does_not_keep_is_not_reported_as_saved() {
        assert_eq!(
            write_until_read(|| Ok(()), || Ok(false)),
            Err(KeyError::Vault)
        );
    }

    #[test]
    fn what_cannot_be_a_key_is_refused_and_keeps_the_saved_one() {
        let vault = TestVault::new("malformed");
        save(&vault.0, FAKE_KEY).unwrap();
        let too_long = "x".repeat(513);
        for text in [
            "",
            "   ",
            "WXYZ",
            "two words that are not a key at all",
            "line-one-of-the-text\nline-two-of-the-text",
            "chave-inválida-com-acentuação",
            &too_long,
        ] {
            assert_eq!(save(&vault.0, text), Err(KeyError::Malformed), "{text:?}");
        }
        assert_eq!(saved(&vault.0).unwrap().unwrap().last4, "WXYZ");
    }

    #[test]
    fn development_and_production_have_separate_entries() {
        let development = TestVault::new("app.dev");
        let production = open("app");
        save(&development.0, FAKE_KEY).unwrap();
        assert_eq!(saved(&production), Ok(None));
    }

    #[test]
    fn the_key_is_hidden_from_debug_output() {
        let key = GroqKey::parse(FAKE_KEY).unwrap();
        let output = format!("{key:?} {:?}", key.authorization());
        assert!(!output.contains(FAKE_KEY), "{output}");
    }
}
