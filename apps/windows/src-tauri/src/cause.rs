//! Why something of the system failed, for the log.
//!
//! The message of an error may have come from another app, with what the user
//! has in a field. So a `Cause` never keeps one: only a code, or a text that is
//! written in the code of this app or of a library.

use std::{fmt, io};

use serde::{Serialize, Serializer};
use windows::core::HRESULT;

use crate::groq_key::KeyError;

#[derive(Clone, PartialEq, Eq)]
pub struct Cause(Kind);

#[derive(Clone, PartialEq, Eq)]
enum Kind {
    Windows(HRESULT),
    Os(i32),
    Io(io::ErrorKind),
    Audio(cpal::ErrorKind),
    CredentialManager(u32),
    /// Never made from a text that came from outside of this module.
    Known(&'static str),
}

/// What Tauri may say of a window that does not answer, or that it could not
/// make when the app started.
const OF_TAURI: [&str; 10] = [
    "runtime error: failed to send message to the webview",
    "runtime error: failed to receive message from webview",
    "runtime error: the event loop has been closed",
    "runtime error: window not found",
    "failed to receive message",
    "window not found",
    "webview not found",
    "runtime error: Could not find the webview runtime, make sure it is installed",
    "runtime error: failed to create window",
    // The folder of the data of the app.
    "unknown path",
];

const UNEXPECTED: &str = "an unexpected error";

/// The errors that the vault tells by name.
const OF_CREDENTIAL_MANAGER: [&str; 5] = [
    "Windows ERROR_NO_SUCH_LOGON_SESSION",
    "Windows ERROR_NOT_FOUND",
    "Windows ERROR_BAD_USERNAME",
    "Windows ERROR_INVALID_FLAGS",
    "Windows ERROR_INVALID_PARAMETER",
];

impl Cause {
    pub const RECORDER_PANICKED: Self = Self(Kind::Known("the recorder panicked"));
    pub const WRITER_PANICKED: Self = Self(Kind::Known("the writer panicked"));

    /// Why the app could not start: any error that `set_up` or Tauri gives.
    pub fn of_start(error: &(dyn std::error::Error + 'static)) -> Self {
        if let Some(error) = error.downcast_ref::<tauri::Error>() {
            Self::of_tauri(error)
        } else if let Some(error) = error.downcast_ref::<KeyError>() {
            Self(Kind::Known(error.text()))
        } else if let Some(cause) = error.downcast_ref::<Self>() {
            cause.clone()
        } else if error.is::<reqwest::Error>() {
            Self(Kind::Known("the HTTP client could not be made"))
        } else {
            Self(Kind::Known(UNEXPECTED))
        }
    }

    fn of_tauri(error: &tauri::Error) -> Self {
        Self(match error {
            tauri::Error::Io(error) => of_io(error),
            error => known(&error.to_string(), &OF_TAURI),
        })
    }

    /// The reason that the vault gives. Its type is private to the library.
    pub fn of_credential_manager(reason: &(dyn std::error::Error + Send + Sync)) -> Self {
        let message = reason.to_string();
        let code = message
            .strip_prefix("Windows error code ")
            .and_then(|code| code.parse().ok());
        Self(match code {
            Some(code) => Kind::CredentialManager(code),
            None => known(&message, &OF_CREDENTIAL_MANAGER),
        })
    }
}

/// The text of `texts` that is equal to `message`, and never `message`.
fn known(message: &str, texts: &[&'static str]) -> Kind {
    let text = texts.iter().find(|text| **text == message);
    Kind::Known(text.unwrap_or(&UNEXPECTED))
}

fn of_io(error: &io::Error) -> Kind {
    match error.raw_os_error() {
        Some(code) => Kind::Os(code),
        None => Kind::Io(error.kind()),
    }
}

impl From<windows::core::Error> for Cause {
    /// The message is that of Windows for the code, and not the one that the
    /// other app may have given.
    fn from(error: windows::core::Error) -> Self {
        Self(Kind::Windows(error.code()))
    }
}

impl From<io::Error> for Cause {
    fn from(error: io::Error) -> Self {
        Self(of_io(&error))
    }
}

impl From<cpal::Error> for Cause {
    /// The code of Windows only comes at the end of the message.
    fn from(error: cpal::Error) -> Self {
        let code = error
            .message()
            .and_then(|message| message.rsplit_once("(os error ")?.1.strip_suffix(')'))
            .and_then(|code| code.parse().ok());
        Self(match code {
            Some(code) => Kind::Os(code),
            None => Kind::Audio(error.kind()),
        })
    }
}

impl From<hound::Error> for Cause {
    fn from(error: hound::Error) -> Self {
        match error {
            hound::Error::IoError(error) => error.into(),
            _ => Self(Kind::Known("the WAV could not be written")),
        }
    }
}

impl From<tauri::Error> for Cause {
    fn from(error: tauri::Error) -> Self {
        Self::of_tauri(&error)
    }
}

impl From<tauri_plugin_opener::Error> for Cause {
    fn from(error: tauri_plugin_opener::Error) -> Self {
        match error {
            tauri_plugin_opener::Error::Io(error) => error.into(),
            _ => Self(Kind::Known(UNEXPECTED)),
        }
    }
}

/// Some steps of the start fail with one.
impl std::error::Error for Cause {}

impl fmt::Display for Cause {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.0 {
            Kind::Windows(code) => windows::core::Error::from_hresult(code).fmt(formatter),
            Kind::Os(code) => io::Error::from_raw_os_error(code).fmt(formatter),
            Kind::Io(kind) => kind.fmt(formatter),
            Kind::Audio(kind) => kind.fmt(formatter),
            Kind::CredentialManager(code) => write!(formatter, "Windows error code {code}"),
            Kind::Known(text) => formatter.write_str(text),
        }
    }
}

/// As the text that it is shown as.
impl fmt::Debug for Cause {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{:?}", self.to_string())
    }
}

impl Serialize for Cause {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shown(cause: impl Into<Cause>) -> String {
        cause.into().to_string()
    }

    #[test]
    fn what_stops_the_app_from_starting_has_a_cause_without_its_message() {
        const SECRET: &str = "a senha do cofre";
        let of_http = reqwest::Client::builder().user_agent("\n").build();
        let of_os = || io::Error::from_raw_os_error(5);
        let errors: [(Box<dyn std::error::Error>, &str); 10] = [
            (KeyError::Vault.into(), "Credential Manager failed"),
            (
                of_http.unwrap_err().into(),
                "the HTTP client could not be made",
            ),
            (
                tauri::Error::from(tauri_runtime::Error::WebviewRuntimeNotInstalled).into(),
                "runtime error: Could not find the webview runtime, make sure it is installed",
            ),
            (
                tauri::Error::from(tauri_runtime::Error::CreateWindow).into(),
                "runtime error: failed to create window",
            ),
            (tauri::Error::UnknownPath.into(), "unknown path"),
            (tauri::Error::Io(of_os()).into(), &of_os().to_string()),
            (
                tauri::Error::from(tauri_runtime::Error::CreateWebview(SECRET.into())).into(),
                "an unexpected error",
            ),
            (
                tauri::Error::PluginInitialization(SECRET.into(), SECRET.into()).into(),
                "an unexpected error",
            ),
            (SECRET.into(), "an unexpected error"),
            (Cause::from(of_os()).into(), &of_os().to_string()),
        ];
        for (error, expected) in errors {
            assert_eq!(Cause::of_start(error.as_ref()).to_string(), expected);
        }
    }

    #[test]
    fn a_cause_reads_as_the_error_did() {
        let of_windows = windows::core::Error::from_hresult(HRESULT(0x8007_0005_u32.cast_signed()));
        assert_eq!(shown(of_windows.clone()), of_windows.to_string());
        assert!(shown(of_windows).ends_with("(0x80070005)"));

        let of_os = io::Error::from_raw_os_error(5).to_string();
        assert_eq!(shown(io::Error::from_raw_os_error(5)), of_os);
        let of_audio = cpal::Error::with_message(cpal::ErrorKind::BackendError, of_os.clone());
        assert_eq!(shown(of_audio), of_os);

        assert_eq!(
            shown(cpal::Error::new(cpal::ErrorKind::Xrun)),
            "A buffer underrun or overrun occurred."
        );
        assert_eq!(shown(tauri::Error::WindowNotFound), "window not found");
        for text in ["Windows error code 1312", "Windows ERROR_INVALID_FLAGS"] {
            let reason: Box<dyn std::error::Error + Send + Sync> = text.into();
            let cause = Cause::of_credential_manager(reason.as_ref());
            assert_eq!(cause.to_string(), text);
        }
    }
}
