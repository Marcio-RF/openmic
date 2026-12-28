//! The start with Windows: a value in the registry of the user, by the name of
//! the app, so that the development variant has its own.

use tauri::AppHandle;
use windows::{
    Win32::{
        Foundation::ERROR_FILE_NOT_FOUND,
        System::Registry::{
            HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ, RegDeleteKeyValueW, RegGetValueW,
            RegSetKeyValueW,
        },
    },
    core::HSTRING,
};

use crate::{
    cause::Cause,
    is_development,
    log_file::{self, Line},
};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

/// Gives whether the app starts with Windows now. `choice` is `None` until the
/// user makes one.
pub fn follow(app: &AppHandle, choice: Option<bool>) -> bool {
    let entry = Entry::new(RUN, &app.package_info().name);
    if let Err(cause) = entry.set(is_wanted(choice, is_development(app))) {
        log_file::log(&Line::AutostartNotChanged(cause));
    }
    entry.exists()
}

/// The development variant only starts with Windows if the user asks for it.
fn is_wanted(choice: Option<bool>, is_development: bool) -> bool {
    choice.unwrap_or(!is_development)
}

struct Entry {
    key: HSTRING,
    name: HSTRING,
}

impl Entry {
    fn new(key: &str, name: &str) -> Self {
        Self {
            key: key.into(),
            name: name.into(),
        }
    }

    /// Always written again, because the app may be in another folder now.
    fn set(&self, wanted: bool) -> Result<(), Cause> {
        if !wanted {
            // SAFETY: the names are valid for the call.
            let deleted = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &self.key, &self.name) };
            return match deleted {
                ERROR_FILE_NOT_FOUND => Ok(()),
                deleted => Ok(deleted.ok()?),
            };
        }
        // Between quotes, because of the spaces that the folder may have.
        let mut command = std::ffi::OsString::from("\"");
        command.push(std::env::current_exe()?);
        command.push("\"");
        let command = HSTRING::from(command.as_os_str());
        // With the zero at the end, which an `HSTRING` always has.
        let bytes = (command.len() + 1) * size_of::<u16>();
        // SAFETY: the names and the command are valid for the call.
        unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                &self.key,
                &self.name,
                REG_SZ.0,
                Some(command.as_ptr().cast()),
                bytes as u32,
            )
        }
        .ok()?;
        Ok(())
    }

    fn exists(&self) -> bool {
        // SAFETY: the names are valid for the call, which gives nothing back.
        unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &self.key,
                &self.name,
                RRF_RT_REG_SZ,
                None,
                None,
                None,
            )
        }
        .is_ok()
    }
}

#[cfg(test)]
mod tests {
    use windows::Win32::System::Registry::RegDeleteTreeW;

    use super::*;

    #[test]
    fn it_is_on_until_the_user_chooses_except_in_development() {
        assert!(is_wanted(None, false));
        assert!(!is_wanted(None, true));
        for is_development in [true, false] {
            assert!(is_wanted(Some(true), is_development));
            assert!(!is_wanted(Some(false), is_development));
        }
    }

    #[test]
    fn it_has_the_path_of_the_app_only_while_it_is_wanted() {
        // Not the key that Windows reads.
        let key = format!(r"Software\openmic-test-{}", std::process::id());
        let entry = Entry::new(&key, "OpenMic Test");
        let other = Entry::new(&key, "OpenMic");

        assert!(!entry.exists());
        entry.set(false).unwrap();
        entry.set(true).unwrap();
        entry.set(true).unwrap();
        assert!(entry.exists());
        assert!(!other.exists());
        let command = read(&entry);
        entry.set(false).unwrap();
        assert!(!entry.exists());

        // SAFETY: the name is valid for the call.
        let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(key)) };
        let exe = std::env::current_exe().unwrap();
        assert_eq!(command, format!("\"{}\"", exe.display()));
    }

    fn read(entry: &Entry) -> String {
        let mut text = [0u16; 1024];
        let mut bytes = size_of_val(&text) as u32;
        // SAFETY: `text` has room for `bytes`.
        unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &entry.key,
                &entry.name,
                RRF_RT_REG_SZ,
                None,
                Some(text.as_mut_ptr().cast()),
                Some(&mut bytes),
            )
        }
        .ok()
        .unwrap();
        // Without the zero at the end.
        String::from_utf16(&text[..bytes as usize / 2 - 1]).unwrap()
    }
}
