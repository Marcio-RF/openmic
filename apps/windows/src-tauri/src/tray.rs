//! The tray icon, the only thing visible while the app runs.

use tauri::{
    App,
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::{
    is_development,
    language::Strings,
    screens::{DIAGNOSTICS, SETTINGS, show},
};

const QUIT: &str = "quit";

pub fn create(app: &App, strings: &Strings) -> tauri::Result<()> {
    let mut menu = MenuBuilder::new(app).text(SETTINGS, strings.settings);
    if is_development(app.handle()) {
        menu = menu.text(DIAGNOSTICS, strings.diagnostics);
    }
    let menu = menu.separator().text(QUIT, strings.quit).build()?;

    let mut tray = TrayIconBuilder::new()
        .tooltip(&app.package_info().name)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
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
