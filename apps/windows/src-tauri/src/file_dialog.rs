//! The dialogs of Windows in which the user chooses a file. Only Rust gets to
//! know the path.

use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};

use windows::{
    Win32::{
        Foundation::{ERROR_CANCELLED, HWND},
        System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
        },
        UI::Shell::{
            Common::COMDLG_FILTERSPEC, FOS_FORCEFILESYSTEM, FileOpenDialog, FileSaveDialog,
            IFileDialog, SIGDN_FILESYSPATH,
        },
    },
    core::{Error, GUID, HSTRING, Result, w},
};

/// The window that waits for the dialog. Any thread may have it.
#[derive(Clone, Copy)]
pub struct Owner(isize);

impl From<HWND> for Owner {
    fn from(window: HWND) -> Self {
        Self(window.0 as isize)
    }
}

/// Where to save a JSON file. `None` if the user cancels. Windows asks before it
/// gives the path of a file that exists.
///
/// It returns when the dialog closes, and needs a thread that nothing else uses.
pub fn save_json(owner: Owner, suggested_name: &str) -> Result<Option<PathBuf>> {
    let _apartment = Apartment::enter()?;
    choose(&save_dialog(suggested_name)?, owner)
}

/// Which JSON file to open. As `save_json`, except for the name.
pub fn open_json(owner: Owner) -> Result<Option<PathBuf>> {
    let _apartment = Apartment::enter()?;
    choose(&open_dialog()?, owner)
}

/// Not on the screen yet. An `Apartment` has to be open.
fn save_dialog(suggested_name: &str) -> Result<IFileDialog> {
    let dialog = for_json(&FileSaveDialog)?;
    // SAFETY: the name lives through the call.
    unsafe { dialog.SetFileName(&HSTRING::from(suggested_name))? };
    Ok(dialog)
}

/// As `save_dialog`.
fn open_dialog() -> Result<IFileDialog> {
    for_json(&FileOpenDialog)
}

fn for_json(kind: &GUID) -> Result<IFileDialog> {
    let json = [COMDLG_FILTERSPEC {
        pszName: w!("JSON"),
        pszSpec: w!("*.json"),
    }];
    // SAFETY: the texts are static.
    unsafe {
        let dialog: IFileDialog = CoCreateInstance(kind, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetFileTypes(&json)?;
        dialog.SetDefaultExtension(w!("json"))?;
        dialog.SetOptions(dialog.GetOptions()? | FOS_FORCEFILESYSTEM)?;
        Ok(dialog)
    }
}

fn choose(dialog: &IFileDialog, owner: Owner) -> Result<Option<PathBuf>> {
    // SAFETY: Windows checks the window. The path that it gives is a text with an
    // end, which is freed once and after it is read.
    unsafe {
        match dialog.Show(Some(HWND(owner.0 as _))) {
            Err(error) if is_cancel(&error) => return Ok(None),
            shown => shown?,
        }
        let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let chosen = OsString::from_wide(path.as_wide());
        CoTaskMemFree(Some(path.0.cast()));
        Ok(Some(chosen.into()))
    }
}

fn is_cancel(error: &Error) -> bool {
    error.code() == ERROR_CANCELLED.to_hresult()
}

/// COM in this thread, as the dialogs ask for it, until it is dropped.
struct Apartment;

impl Apartment {
    fn enter() -> Result<Self> {
        // SAFETY: `drop` closes it, in this thread: the callers keep it in a
        // variable that outlives the dialog.
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }.ok()?;
        Ok(Self)
    }
}

impl Drop for Apartment {
    fn drop(&mut self) {
        // SAFETY: `enter` opened it, in this thread.
        unsafe { CoUninitialize() };
    }
}

#[cfg(test)]
mod tests {
    use windows::{
        Win32::{
            Foundation::E_FAIL,
            UI::Shell::{FOS_FILEMUSTEXIST, FOS_OVERWRITEPROMPT},
        },
        core::HRESULT,
    };

    use super::*;

    #[test]
    fn only_the_user_who_cancels_is_not_a_failure() {
        // As Microsoft documents it for `IModalWindow::Show`.
        let cancelled = HRESULT(0x8007_04C7_u32.cast_signed());
        assert!(is_cancel(&Error::from_hresult(cancelled)));
        assert!(!is_cancel(&Error::from_hresult(E_FAIL)));
    }

    /// Nothing goes to the screen.
    #[test]
    fn the_dialogs_ask_before_replacing_a_file_and_only_open_one_that_exists() {
        let run = || -> Result<()> {
            let _apartment = Apartment::enter()?;
            let save = save_dialog("Dicionário.json")?;
            // SAFETY: the text has an end, and the test may leave it behind.
            let name = unsafe { save.GetFileName()?.to_string() };
            assert_eq!(name.unwrap(), "Dicionário.json");
            for (dialog, expected) in [
                (save, FOS_OVERWRITEPROMPT),
                (open_dialog()?, FOS_FILEMUSTEXIST),
            ] {
                // SAFETY: no memory is involved.
                let options = unsafe { dialog.GetOptions()? };
                assert!(options.contains(expected | FOS_FORCEFILESYSTEM));
            }
            Ok(())
        };
        run().unwrap();
    }
}
