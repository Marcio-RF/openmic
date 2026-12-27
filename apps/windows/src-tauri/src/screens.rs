//! The windows of the app. They all exist from the start, hidden, and closing
//! one only hides it: the app lives in the tray.

use tauri::{App, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::{
    is_development,
    language::Strings,
    log_file::{self, Label, Line},
};

/// The main webview, where the core runs while the window is hidden.
pub const SETTINGS: &str = "settings";
pub const DIAGNOSTICS: &str = "diagnostics";

pub fn create(app: &App, strings: &Strings) -> tauri::Result<()> {
    let name = app.package_info().name.clone();
    hidden(app, SETTINGS, &format!("{name}: {}", strings.settings))
        .inner_size(760.0, 640.0)
        .build()?;
    if is_development(app.handle()) {
        // On top, to be read while another app has the focus.
        hidden(
            app,
            DIAGNOSTICS,
            &format!("{name}: {}", strings.diagnostics),
        )
        .inner_size(480.0, 720.0)
        .always_on_top(true)
        .build()?;
    }
    Ok(())
}

fn hidden<'a>(app: &'a App, label: &str, title: &str) -> WebviewWindowBuilder<'a, tauri::Wry, App> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::default())
        .title(title)
        .center()
        .visible(false)
}

pub fn show(app: &AppHandle, label: &str) {
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let shown = window
        .unminimize()
        .and_then(|()| window.show())
        .and_then(|()| window.set_focus());
    if let Err(error) = shown {
        log_file::log(&Line::WindowNotShown(Label::of(label), error.into()));
    }
}

pub fn hide_instead_of_closing(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        if let Err(error) = window.hide() {
            log_file::log(&Line::WindowNotHidden(
                Label::of(window.label()),
                error.into(),
            ));
        }
    }
}
