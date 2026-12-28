//! The tray icon, the only thing visible while the app runs.

use tauri::{
    App, AppHandle, Manager, Wry,
    menu::{CheckMenuItem, CheckMenuItemBuilder, Menu, MenuBuilder, MenuItem, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::{
    dictation, in_front, is_development,
    language::Strings,
    log_file::{self, Line},
    screens::{DIAGNOSTICS, SETTINGS, show},
    settings::{self, WindowsChange},
};

const SHOW_FAB: &str = "show-fab";
const RETRY: &str = "retry";
/// After the settings and the FAB.
const RETRY_POSITION: usize = 2;
const QUIT: &str = "quit";

struct FabItem(CheckMenuItem<Wry>);

/// It is only in the menu while there is an audio to try again.
struct RetryItem {
    menu: Menu<Wry>,
    item: MenuItem<Wry>,
}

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
    app.manage(RetryItem {
        menu: menu.clone(),
        item: MenuItemBuilder::with_id(RETRY, strings.retry).build(app)?,
    });

    let mut tray = TrayIconBuilder::new()
        .tooltip(&app.package_info().name)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            SHOW_FAB => toggle_fab(app),
            RETRY => {
                // The text only goes to a field that is in focus.
                in_front::give_back();
                dictation::on_retry(app);
            }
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

/// Puts the item of the retry in the menu, or takes it out. It does not wait for
/// the main thread, which may be waiting for the session. The item follows what
/// is true by then, so that the last change is the one that stays.
pub fn follow_kept_audio(app: &AppHandle) {
    let handle = app.clone();
    let asked = app.run_on_main_thread(move || {
        let RetryItem { menu, item } = &*handle.state::<RetryItem>();
        let is_wanted = dictation::has_kept_audio(&handle);
        let changed = match (is_wanted, menu.get(RETRY).is_some()) {
            (true, false) => menu.insert(item, RETRY_POSITION),
            (false, true) => menu.remove(item),
            _ => Ok(()),
        };
        if let Err(error) = changed {
            log_file::log(&Line::TrayNotUpdated(error.into()));
        }
    });
    if let Err(error) = asked {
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
