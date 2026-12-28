//! The tray icon, the only thing visible while the app runs.

use tauri::{
    App, AppHandle, Manager, Wry,
    menu::{CheckMenuItem, CheckMenuItemBuilder, MenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::{
    is_development,
    language::Strings,
    log_file::{self, Line},
    screens::{DIAGNOSTICS, SETTINGS, show},
    settings::{self, WindowsChange},
};

const SHOW_FAB: &str = "show-fab";
const QUIT: &str = "quit";

struct FabItem(CheckMenuItem<Wry>);

pub fn create(app: &App, strings: &Strings) -> tauri::Result<()> {
    let show_fab = CheckMenuItemBuilder::with_id(SHOW_FAB, strings.show_fab).build(app)?;
    app.manage(FabItem(show_fab.clone()));
    let mut menu = MenuBuilder::new(app)
        .text(SETTINGS, strings.settings)
        .item(&show_fab);
    if is_development(app.handle()) {
        menu = menu.text(DIAGNOSTICS, strings.diagnostics);
    }
    let menu = menu.separator().text(QUIT, strings.quit).build()?;

    let mut tray = TrayIconBuilder::new()
        .tooltip(&app.package_info().name)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            SHOW_FAB => toggle_fab(app),
            QUIT => app.exit(0),
            window => show(app, window),
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle(), SETTINGS);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// The mark in the menu follows the settings.
pub fn check_fab(app: &AppHandle, is_shown: bool) {
    if let Err(error) = app.state::<FabItem>().0.set_checked(is_shown) {
        log_file::log(&Line::TrayNotUpdated(error.into()));
    }
}

/// Windows has already changed the mark. It goes back until the core has the
/// change, because it may fail to store it.
fn toggle_fab(app: &AppHandle) {
    match app.state::<FabItem>().0.is_checked() {
        Ok(wanted) => {
            check_fab(app, !wanted);
            settings::ask_to_change(app, WindowsChange::ShowFab(wanted));
        }
        Err(error) => log_file::log(&Line::TrayNotUpdated(error.into())),
    }
}
