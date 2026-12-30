//! The settings that the user chose, which the core keeps: this file only makes
//! the app follow them. Rust never changes one by itself: it asks the core,
//! which stores it, and then the main webview calls `apply_settings`.

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::{autostart, dictation, tray, widget::Point};

/// Carries a `SettingsChange`. `onSettingsChange` in `src/native.ts` listens to
/// it.
const CHANGE: &str = "settings-change";

/// `Settings` in `packages/core/src/settings.ts`, without the Idiomas do usuário
/// and the Histórico, which only the core follows.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
pub struct Settings {
    pub sounds: bool,
    pub windows: WindowsSettings,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsSettings {
    pub show_fab: bool,
    /// `None` until the user chooses.
    pub start_with_windows: Option<bool>,
    /// `None` until the user drags the FAB.
    pub fab_position: Option<Point>,
}

/// `SettingsChange` in `packages/core/src/settings.ts`.
#[derive(Clone, Serialize)]
struct SettingsChange {
    windows: WindowsChange,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WindowsChange {
    ShowFab(bool),
    FabPosition(Point),
}

pub fn ask_to_change(app: &AppHandle, windows: WindowsChange) {
    dictation::tell_main_webview(app, CHANGE, SettingsChange { windows });
}

/// Gives whether the app starts with Windows now.
///
/// On the main thread, so that the last settings are the ones that stay.
#[tauri::command]
pub fn apply_settings(app: AppHandle, settings: Settings) -> bool {
    dictation::on_settings(&app, settings);
    tray::check_fab(&app, settings.windows.show_fab);
    autostart::follow(&app, settings.windows.start_with_windows)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::wire::assert_variants;

    #[test]
    fn the_settings_of_the_core_are_understood() {
        let settings: BTreeMap<String, Settings> =
            serde_json::from_str(include_str!("../../wire/settings.json")).unwrap();
        let expected = [
            (
                "initial",
                Settings {
                    sounds: true,
                    windows: WindowsSettings {
                        show_fab: false,
                        start_with_windows: None,
                        fab_position: None,
                    },
                },
            ),
            (
                "changed",
                Settings {
                    sounds: false,
                    windows: WindowsSettings {
                        show_fab: true,
                        start_with_windows: Some(false),
                        fab_position: Some(Point { x: -1200, y: 640 }),
                    },
                },
            ),
        ];
        assert_eq!(
            settings,
            expected
                .map(|(name, settings)| (name.to_owned(), settings))
                .into()
        );
    }

    #[test]
    fn a_change_has_the_shape_that_the_core_takes() {
        assert_variants!(include_str!("../../wire/settings-change.json"), WindowsChange, {
            WindowsChange::ShowFab(_) => "showFab": WindowsChange::ShowFab(true),
            WindowsChange::FabPosition(_) => "fabPosition": WindowsChange::FabPosition(Point {
                x: -1200,
                y: 640,
            }),
        });
        let change = SettingsChange {
            windows: WindowsChange::ShowFab(true),
        };
        assert_eq!(
            serde_json::to_value(change).unwrap(),
            serde_json::json!({ "windows": { "showFab": true } })
        );
    }
}
