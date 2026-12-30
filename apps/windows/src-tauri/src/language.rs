//! The interface language, which follows the system.

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Language {
    #[serde(rename = "pt-BR")]
    Portuguese,
    #[serde(rename = "en")]
    English,
}

impl Language {
    pub fn of_system() -> Self {
        Self::from_tag(&system_language())
    }

    /// Any Portuguese gets pt-BR, and everything else gets English.
    fn from_tag(tag: &str) -> Self {
        match tag.split(['-', '_']).next() {
            Some(language) if language.eq_ignore_ascii_case("pt") => Self::Portuguese,
            _ => Self::English,
        }
    }
}

/// The texts that Rust shows. Those of the screens are in `src/*/strings.ts`.
pub struct Strings {
    pub settings: &'static str,
    pub diagnostics: &'static str,
    pub show_fab: &'static str,
    pub retry: &'static str,
    pub quit: &'static str,
    pub widget: &'static str,
    /// Windows does not let the app listen to the keyboard.
    pub keyboard_failed: &'static str,
    /// The name that an export of the Dicionário gets, if the user changes nothing.
    pub dictionary_file: &'static str,
}

impl Language {
    pub fn strings(self) -> Strings {
        match self {
            Self::Portuguese => Strings {
                settings: "Configurações",
                diagnostics: "Diagnóstico",
                show_fab: "Mostrar FAB",
                retry: "Tentar de novo o último Ditado",
                quit: "Sair",
                widget: "Ditado",
                keyboard_failed: "O Windows não deixou o OpenMic escutar o teclado, então Ctrl+Win não funciona agora.\n\nSaia do OpenMic pelo ícone perto do relógio e abra de novo. Se o aviso voltar, reinicie o computador.",
                dictionary_file: "Dicionário do OpenMic.json",
            },
            Self::English => Strings {
                settings: "Settings",
                diagnostics: "Diagnostics",
                show_fab: "Show FAB",
                retry: "Retry the last dictation",
                quit: "Quit",
                widget: "Dictation",
                keyboard_failed: "Windows did not let OpenMic listen to the keyboard, so Ctrl+Win does not work now.\n\nQuit OpenMic from its icon near the clock and open it again. If this message comes back, restart the computer.",
                dictionary_file: "OpenMic dictionary.json",
            },
        }
    }
}

#[tauri::command]
pub fn interface_language() -> Language {
    Language::of_system()
}

/// The language tag of the system, such as `pt-BR`. Empty if Windows has none.
#[tauri::command]
pub fn system_language() -> String {
    tag_of(sys_locale::get_locale())
}

fn tag_of(locale: Option<String>) -> String {
    locale.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::assert_same;

    #[test]
    fn the_core_gets_the_tag_of_the_system() {
        assert_same(
            include_str!("../../../../packages/core/wire/system-language.json"),
            [
                ("known", tag_of(Some("pt-BR".into())).into()),
                ("unknown", tag_of(None).into()),
            ],
        );
    }

    #[test]
    fn portuguese_systems_get_portuguese_and_the_others_english() {
        assert_eq!(Language::from_tag("pt-BR"), Language::Portuguese);
        assert_eq!(Language::from_tag("pt-PT"), Language::Portuguese);
        assert_eq!(Language::from_tag("en-US"), Language::English);
        assert_eq!(Language::from_tag("fr"), Language::English);
        assert_eq!(Language::from_tag(""), Language::English);
    }
}
