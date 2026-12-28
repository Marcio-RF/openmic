//! The Widget: a small window above the taskbar, on top of the others, that
//! never takes the focus from the app in use.
//!
//! A webview takes the focus when it is clicked, whatever the style of its
//! window. So this one never gets the mouse: the window around it does, refuses
//! the focus, and tells the page where the click was.

use std::{
    sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    thread,
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::Gdi::{
        GetMonitorInfoW, HMONITOR, MONITOR_DEFAULTTOPRIMARY, MONITORINFO, MonitorFromPoint,
        MonitorFromWindow,
    },
    UI::{
        HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
        Input::KeyboardAndMouse::EnableWindow,
        Shell::{DefSubclassProc, SetWindowSubclass},
        WindowsAndMessaging::{
            GW_CHILD, GWL_EXSTYLE, GetForegroundWindow, GetWindow, GetWindowLongPtrW, HWND_TOPMOST,
            MA_NOACTIVATE, SW_HIDE, SWP_NOACTIVATE, SWP_SHOWWINDOW, SetWindowLongPtrW,
            SetWindowPos, ShowWindow, USER_DEFAULT_SCREEN_DPI, WM_LBUTTONDOWN, WM_LBUTTONUP,
            WM_MOUSEACTIVATE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
        },
    },
};

use crate::{
    cause::Cause,
    log_file::{self, Label, Line},
    screens::WIDGET,
    session::WidgetState,
};

/// Carries a `WidgetState`. `onWidgetState` in `src/native.ts` listens to it.
const STATE: &str = "widget-state";
/// Carries a number from 0 to 1. `onAudioLevel` in `src/native.ts` listens to
/// it.
const LEVEL: &str = "audio-level";
/// Carries a `Press`. `onWidgetPress` in `src/native.ts` listens to it.
const PRESS: &str = "widget-press";

/// Without the scale of the monitor. `src/widget/widget.css` fills it. A click
/// beside the buttons does not reach the app behind, so it is not larger.
pub const WIDTH: f64 = 184.0;
pub const HEIGHT: f64 = 96.0;

/// Room for the text above the circle, only while there is one.
const NOTICE_WIDTH: f64 = 280.0;
const NOTICE_HEIGHT: f64 = 160.0;

/// The center of the circle, from the bottom of the window and in the middle of
/// its width. It is the same in every state, so that the circle stays in place.
const CIRCLE_FROM_BOTTOM: f64 = HEIGHT / 2.0;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Size {
    width: f64,
    height: f64,
}

impl Size {
    fn of(state: WidgetState) -> Self {
        let (width, height) = match state {
            WidgetState::Notice { .. } => (NOTICE_WIDTH, NOTICE_HEIGHT),
            _ => (WIDTH, HEIGHT),
        };
        Self { width, height }
    }
}

/// For the page to be drawn empty before its window hides. Otherwise the next
/// Ditado would begin with a glimpse of how the last one ended.
const TIME_TO_CLEAR: Duration = Duration::from_millis(100);

/// The window, as its thread sees it.
trait Surface {
    fn draw(&self, state: WidgetState);
    fn draw_level(&self, level: f32);
    fn press(&self, press: Press);
    /// Also changes the size of a window that is already there. Never gives it
    /// the focus.
    fn appear(&self, size: Size);
    fn vanish(&self);
}

/// These only leave an order for the thread of the Widget, and return at once.
#[derive(Clone)]
pub struct Widget(Sender<Order>);

enum Order {
    Show(WidgetState),
    Level(f32),
    Press(Press),
}

/// Half of a click of the main button, in the pixels of the monitor, from the
/// top left of the window.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
struct Press {
    down: bool,
    x: i16,
    y: i16,
}

impl Widget {
    pub fn new(app: &AppHandle) -> Self {
        Self::spawn(WidgetWindow(app.clone()))
    }

    fn spawn(surface: impl Surface + Send + 'static) -> Self {
        let (sender, orders) = channel();
        thread::spawn(move || obey(&orders, &surface));
        Self(sender)
    }

    /// Nothing happens if it already shows this.
    pub fn show(&self, state: WidgetState) {
        self.send(Order::Show(state));
    }

    /// It only matters while the Widget shows a recording.
    pub fn show_level(&self, level: f32) {
        self.send(Order::Level(level));
    }

    /// Once, in the thread that made the window, and before it is shown.
    pub fn take_mouse(&self, app: &AppHandle) -> tauri::Result<()> {
        let window = handle(app)?;
        // SAFETY: the window belongs to this thread. The `Widget` that the
        // procedure gets is never freed, as the window lives as long as the app.
        unsafe {
            // The style of Tauri has a button in the taskbar.
            let style = GetWindowLongPtrW(window, GWL_EXSTYLE);
            let style = style & !(WS_EX_APPWINDOW.0 as isize) | WS_EX_TOOLWINDOW.0 as isize;
            SetWindowLongPtrW(window, GWL_EXSTYLE, style);

            // Windows gives the mouse of a disabled window to the one around it.
            let webview = GetWindow(window, GW_CHILD).map_err(|_| tauri::Error::WebviewNotFound)?;
            let _ = EnableWindow(webview, false);
            let widget = Box::into_raw(Box::new(self.clone())) as usize;
            SetWindowSubclass(window, Some(on_message), 0, widget)
                .ok()
                .map_err(|_| tauri::Error::WindowNotFound)
        }
    }

    fn send(&self, order: Order) {
        // It only fails if the thread is gone, with the app.
        let _ = self.0.send(order);
    }
}

fn obey(orders: &Receiver<Order>, surface: &impl Surface) {
    let mut shown = WidgetState::Idle;
    let mut size = Size::of(shown);
    let mut is_visible = false;
    loop {
        let order = if shown == WidgetState::Idle && is_visible {
            match orders.recv_timeout(TIME_TO_CLEAR) {
                Err(RecvTimeoutError::Timeout) => {
                    surface.vanish();
                    is_visible = false;
                    continue;
                }
                order => order.ok(),
            }
        } else {
            orders.recv().ok()
        };
        match order {
            None => return,
            Some(Order::Level(level)) if shown == WidgetState::Recording => {
                surface.draw_level(level);
            }
            Some(Order::Press(press)) if shown != WidgetState::Idle => surface.press(press),
            Some(Order::Show(state)) if state != shown => {
                shown = state;
                surface.draw(state);
                if state != WidgetState::Idle && (!is_visible || size != Size::of(state)) {
                    size = Size::of(state);
                    surface.appear(size);
                    is_visible = true;
                }
            }
            Some(_) => {}
        }
    }
}

fn handle(app: &AppHandle) -> tauri::Result<HWND> {
    app.get_webview_window(WIDGET)
        .ok_or(tauri::Error::WebviewNotFound)?
        .hwnd()
}

/// `widget` is what `take_mouse` gave: the address of a `Widget`.
unsafe extern "system" fn on_message(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _: usize,
    widget: usize,
) -> LRESULT {
    match message {
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        WM_LBUTTONDOWN | WM_LBUTTONUP => {
            // SAFETY: it is never freed.
            let widget = unsafe { &*(widget as *const Widget) };
            widget.send(Order::Press(press(message == WM_LBUTTONDOWN, lparam)));
        }
        _ => {}
    }
    // SAFETY: the arguments go on exactly as they came.
    unsafe { DefSubclassProc(window, message, wparam, lparam) }
}

/// Windows packs the place in the two lower halves. It is negative on the left
/// of the window or above it, where a press may end.
fn press(down: bool, lparam: LPARAM) -> Press {
    Press {
        down,
        x: lparam.0 as i16,
        y: (lparam.0 >> 16) as i16,
    }
}

struct WidgetWindow(AppHandle);

impl Surface for WidgetWindow {
    fn draw(&self, state: WidgetState) {
        self.report(self.0.emit_to(WIDGET, STATE, state));
    }

    fn draw_level(&self, level: f32) {
        self.report(self.0.emit_to(WIDGET, LEVEL, level));
    }

    fn press(&self, press: Press) {
        self.report(self.0.emit_to(WIDGET, PRESS, press));
    }

    /// Not with `show` of Tauri, which gives the focus to the window.
    fn appear(&self, size: Size) {
        let shown = handle(&self.0).map_err(Cause::from).and_then(|window| {
            let placement = placement(&monitor_in_use(), size);
            // Again, because Tauri changes the size of a window that gets to a
            // monitor of another scale.
            for _ in 0..2 {
                put(window, &placement)?;
            }
            Ok(())
        });
        if let Err(cause) = shown {
            log_file::log(&Line::WindowNotShown(Label::of(WIDGET), cause));
        }
    }

    /// Tauri does not know that the window was shown, so it would do nothing.
    fn vanish(&self) {
        match handle(&self.0) {
            Ok(window) => {
                // SAFETY: no memory is involved. It gives whether the window
                // was visible.
                let _ = unsafe { ShowWindow(window, SW_HIDE) };
            }
            Err(error) => log_file::log(&Line::WindowNotHidden(Label::of(WIDGET), error.into())),
        }
    }
}

impl WidgetWindow {
    fn report(&self, sent: tauri::Result<()>) {
        if let Err(error) = sent {
            log_file::log(&Line::WidgetNotUpdated(error.into()));
        }
    }
}

/// Shows the window there, on top of the others.
fn put(window: HWND, placement: &Placement) -> Result<(), Cause> {
    // SAFETY: no memory is involved.
    unsafe {
        SetWindowPos(
            window,
            Some(HWND_TOPMOST),
            placement.x,
            placement.y,
            placement.width,
            placement.height,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
    }
    .map_err(Cause::from)
}

struct Monitor {
    /// Without the taskbar, in the pixels of the whole desktop.
    work_area: RECT,
    scale: f64,
}

/// The one where the user is: that of the window in front.
fn monitor_in_use() -> Monitor {
    // SAFETY: no memory is involved. Without a window, it gives the main one.
    let monitor = unsafe { MonitorFromWindow(GetForegroundWindow(), MONITOR_DEFAULTTOPRIMARY) };
    // It may have been unplugged meanwhile.
    read(monitor).unwrap_or_else(|| {
        // SAFETY: no memory is involved.
        let main = unsafe { MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY) };
        read(main).unwrap_or(Monitor {
            work_area: RECT::default(),
            scale: 1.0,
        })
    })
}

fn read(monitor: HMONITOR) -> Option<Monitor> {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..MONITORINFO::default()
    };
    // SAFETY: `info` is valid for the call, and has its size.
    unsafe { GetMonitorInfoW(monitor, &mut info) }
        .as_bool()
        .then(|| {
            let (mut dpi, mut same_dpi) = (USER_DEFAULT_SCREEN_DPI, 0);
            // SAFETY: both numbers are valid for the call. If it fails, `dpi`
            // stays as it was.
            let _ =
                unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut same_dpi) };
            Monitor {
                work_area: info.rcWork,
                scale: f64::from(dpi) / f64::from(USER_DEFAULT_SCREEN_DPI),
            }
        })
}

#[derive(Debug, PartialEq, Eq)]
struct Placement {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

/// The circle is centered, right above the taskbar.
fn placement(monitor: &Monitor, size: Size) -> Placement {
    let RECT {
        left,
        right,
        bottom,
        ..
    } = monitor.work_area;
    let pixels = |length: f64| (length * monitor.scale).round() as i32;
    let center = (left + (right - left) / 2, bottom - pixels(HEIGHT / 2.0));
    around(center, size, monitor.scale)
}

/// Where the window goes to have the center of its circle there.
fn around((x, y): (i32, i32), size: Size, scale: f64) -> Placement {
    let pixels = |length: f64| (length * scale).round() as i32;
    let (width, height) = (pixels(size.width), pixels(size.height));
    Placement {
        x: x - width / 2,
        y: y + pixels(CIRCLE_FROM_BOTTOM) - height,
        width,
        height,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{session::Notice, wire::assert_same};

    #[derive(Debug, PartialEq)]
    enum Done {
        Drew(WidgetState),
        DrewLevel(f32),
        Pressed(Press),
        Appeared,
        Resized(Size),
        Vanished,
    }
    use Done::{Appeared, Drew, DrewLevel, Pressed, Resized, Vanished};

    const NOTICE: WidgetState = WidgetState::Notice {
        notice: Notice::Copied,
    };

    struct FakeSurface(Sender<Done>);

    impl Surface for FakeSurface {
        fn draw(&self, state: WidgetState) {
            self.0.send(Drew(state)).unwrap();
        }

        fn draw_level(&self, level: f32) {
            self.0.send(DrewLevel(level)).unwrap();
        }

        fn press(&self, press: Press) {
            self.0.send(Pressed(press)).unwrap();
        }

        fn appear(&self, size: Size) {
            let is_usual = size == Size::of(WidgetState::Recording);
            self.0
                .send(if is_usual { Appeared } else { Resized(size) })
                .unwrap();
        }

        fn vanish(&self) {
            self.0.send(Vanished).unwrap();
        }
    }

    fn widget() -> (Widget, Receiver<Done>) {
        let (sender, done) = channel();
        (Widget::spawn(FakeSurface(sender)), done)
    }

    /// All that is done until the app closes.
    fn all(widget: Widget, done: Receiver<Done>) -> Vec<Done> {
        drop(widget);
        done.into_iter().collect()
    }

    #[test]
    fn it_appears_already_drawn_and_only_vanishes_once_it_is_empty() {
        let (widget, done) = widget();
        for state in [
            WidgetState::Recording,
            WidgetState::Processing,
            WidgetState::Done,
            WidgetState::Idle,
        ] {
            widget.show(state);
        }
        let expected = [
            Drew(WidgetState::Recording),
            Appeared,
            Drew(WidgetState::Processing),
            Drew(WidgetState::Done),
            Drew(WidgetState::Idle),
            Vanished,
        ];
        for expected in expected {
            let next = done.recv_timeout(Duration::from_secs(5));
            assert_eq!(next, Ok(expected));
        }
        assert_eq!(all(widget, done), []);
    }

    #[test]
    fn a_notice_makes_room_for_its_text_and_the_next_ditado_takes_it_back() {
        let (widget, done) = widget();
        widget.show(WidgetState::Recording);
        widget.show(NOTICE);
        widget.show(WidgetState::Recording);
        assert_eq!(
            all(widget, done),
            [
                Drew(WidgetState::Recording),
                Appeared,
                Drew(NOTICE),
                Resized(Size::of(NOTICE)),
                Drew(WidgetState::Recording),
                Appeared,
            ]
        );
    }

    #[test]
    fn the_circle_of_a_notice_is_where_that_of_the_recording_was() {
        for (scale, center) in [(1.0, (960, 992)), (1.25, (800, 980)), (1.5, (-1280, 1108))] {
            let half = |length: f64| (length * scale / 2.0).round() as i32;
            for state in [WidgetState::Recording, NOTICE] {
                let window = around(center, Size::of(state), scale);
                assert_eq!(window.x + window.width / 2, center.0);
                // The bottom of the window is always as far from the circle.
                assert_eq!(window.y + window.height, center.1 + half(96.0));
            }
        }
    }

    #[test]
    fn a_ditado_right_after_another_keeps_it_on_the_screen() {
        let (widget, done) = widget();
        widget.show(WidgetState::Recording);
        widget.show(WidgetState::Idle);
        widget.show(WidgetState::Recording);
        assert_eq!(
            all(widget, done),
            [
                Drew(WidgetState::Recording),
                Appeared,
                Drew(WidgetState::Idle),
                Drew(WidgetState::Recording),
            ]
        );
    }

    #[test]
    fn a_state_that_it_already_shows_changes_nothing() {
        let (widget, done) = widget();
        widget.show(WidgetState::Idle);
        widget.show(WidgetState::Recording);
        widget.show(WidgetState::Recording);
        assert_eq!(all(widget, done), [Drew(WidgetState::Recording), Appeared]);
    }

    #[test]
    fn a_level_is_only_shown_during_the_recording() {
        let (widget, done) = widget();
        widget.show_level(0.1);
        widget.show(WidgetState::Recording);
        widget.show_level(0.2);
        widget.show(WidgetState::Processing);
        widget.show_level(0.3);
        assert_eq!(
            all(widget, done),
            [
                Drew(WidgetState::Recording),
                Appeared,
                DrewLevel(0.2),
                Drew(WidgetState::Processing),
            ]
        );
    }

    #[test]
    fn a_press_is_for_what_is_on_the_screen() {
        let (widget, done) = widget();
        let press = press(true, LPARAM(0x0030_0014));
        widget.send(Order::Press(press));
        widget.show(WidgetState::Recording);
        widget.send(Order::Press(press));
        assert_eq!(
            all(widget, done),
            [Drew(WidgetState::Recording), Appeared, Pressed(press)]
        );
    }

    #[test]
    fn a_press_has_the_shape_that_the_page_reads() {
        // Also on the left of the window, where a press may end.
        let press = |down, lparam| serde_json::to_value(press(down, LPARAM(lparam))).unwrap();
        assert_same(
            include_str!("../../wire/widget-press.json"),
            [
                ("down", press(true, 0x0030_0014)),
                ("up", press(false, 0x0030_FFFB)),
            ],
        );
    }

    #[test]
    fn it_is_centered_above_the_taskbar_in_the_size_of_each_monitor() {
        let main = Monitor {
            work_area: RECT {
                left: 0,
                top: 0,
                right: 1920,
                bottom: 1040,
            },
            scale: 1.0,
        };
        assert_eq!(
            placement(&main, Size::of(WidgetState::Recording)),
            Placement {
                x: 868,
                y: 944,
                width: 184,
                height: 96
            }
        );
        let on_the_left = Monitor {
            work_area: RECT {
                left: -2560,
                top: -200,
                right: 0,
                bottom: 1180,
            },
            scale: 1.5,
        };
        assert_eq!(
            placement(&on_the_left, Size::of(WidgetState::Recording)),
            Placement {
                x: -1418,
                y: 1036,
                width: 276,
                height: 144
            }
        );
    }
}
