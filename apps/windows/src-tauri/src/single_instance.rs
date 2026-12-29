//! Allows one open OpenMic per Windows session, whichever its variant: two of
//! them would both answer to Ctrl+Win.

use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

use windows::{
    Win32::{
        Foundation::{ERROR_ALREADY_EXISTS, GetLastError, HANDLE, WAIT_OBJECT_0},
        System::Threading::{CreateEventW, INFINITE, SetEvent, WaitForSingleObject},
        UI::WindowsAndMessaging::{ASFW_ANY, AllowSetForegroundWindow},
    },
    core::HSTRING,
};

use crate::{
    cause::Cause,
    threads::{self, ThreadName},
};

/// Shared by production and development on purpose. Never derive it from the
/// identifier of the app.
const NAME: &str = r"Local\io.github.marciorf.openmic.instance";

/// Proof that this is the only open instance, for as long as it lives.
///
/// It is a named event, which exists while some process holds it. The others
/// signal it to ask this instance to show itself.
pub struct SingleInstance(OwnedHandle);

impl SingleInstance {
    /// `None` if there is already an instance, which is then asked to show itself.
    pub fn acquire() -> windows::core::Result<Option<Self>> {
        Self::acquire_named(NAME)
    }

    fn acquire_named(name: &str) -> windows::core::Result<Option<Self>> {
        // SAFETY: the name is valid for the call, and the handle that comes
        // back belongs to nobody else.
        let (event, already_exists) = unsafe {
            let event = CreateEventW(None, false, false, &HSTRING::from(name))?;
            let already_exists = GetLastError() == ERROR_ALREADY_EXISTS;
            (OwnedHandle::from_raw_handle(event.0), already_exists)
        };
        if !already_exists {
            return Ok(Some(Self(event)));
        }
        // SAFETY: the handle is open. Windows only lets the other instance
        // come to the front if this one, which the user just opened, allows it.
        unsafe {
            let _ = AllowSetForegroundWindow(ASFW_ANY);
            SetEvent(HANDLE(event.as_raw_handle()))?;
        }
        Ok(None)
    }

    /// Calls `show` each time the user tries to open another instance.
    pub fn on_second_launch(self, show: impl Fn() + Send + 'static) -> Result<(), Cause> {
        threads::spawn(ThreadName::SECOND_LAUNCH, move || {
            // SAFETY: this thread owns the handle, so it stays open.
            while unsafe { WaitForSingleObject(HANDLE(self.0.as_raw_handle()), INFINITE) }
                == WAIT_OBJECT_0
            {
                show();
            }
        })
        .map(drop)
    }
}

#[cfg(test)]
mod tests {
    use std::{sync::mpsc::channel, time::Duration};

    use super::*;

    #[test]
    fn a_second_instance_is_refused_until_the_first_one_closes() {
        let name = r"Local\openmic-test-refused";
        let first = SingleInstance::acquire_named(name).unwrap();
        assert!(first.is_some());
        assert!(SingleInstance::acquire_named(name).unwrap().is_none());

        drop(first);
        assert!(SingleInstance::acquire_named(name).unwrap().is_some());
    }

    #[test]
    fn a_second_launch_asks_the_first_instance_to_show_itself() {
        let name = r"Local\openmic-test-show";
        let first = SingleInstance::acquire_named(name).unwrap().unwrap();
        let (sender, shown) = channel();
        first
            .on_second_launch(move || sender.send(()).unwrap())
            .unwrap();

        SingleInstance::acquire_named(name).unwrap();

        shown.recv_timeout(Duration::from_secs(5)).unwrap();
    }
}
