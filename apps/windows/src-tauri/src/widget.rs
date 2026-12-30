//! The Widget: a small window on top of the others, that never takes the focus
//! from the app in use. It is where the FAB is, or above the taskbar if the
//! user has no FAB.
//!
//! A webview takes the focus when it is clicked, whatever the style of its
//! window. So this one never gets the mouse: the window around it does, refuses
//! the focus, and tells the page where the click was. The FAB is the exception:
//! its click and its drag are for this file to tell apart.

use std::{
    sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
    Graphics::Gdi::{
        CombineRgn, CreateEllipticRgn, CreateRectRgn, DeleteObject, GetMonitorInfoW, HMONITOR,
        MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTOPRIMARY, MONITORINFO, MonitorFromPoint,
        MonitorFromWindow, RGN_OR, SetWindowRgn,
    },
    UI::{
        HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
        Input::KeyboardAndMouse::EnableWindow,
        Shell::{DefSubclassProc, SetWindowSubclass},
        WindowsAndMessaging::{
            GW_CHILD, GWL_EXSTYLE, GetForegroundWindow, GetMessagePos, GetWindow,
            GetWindowLongPtrW, GetWindowRect, HWND_TOPMOST, MA_NOACTIVATE, MINMAXINFO,
            SPI_SETWORKAREA, SW_HIDE, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
            SetWindowLongPtrW, SetWindowPos, ShowWindow, USER_DEFAULT_SCREEN_DPI,
            WM_CAPTURECHANGED, WM_DISPLAYCHANGE, WM_DPICHANGED, WM_GETMINMAXINFO, WM_LBUTTONDOWN,
            WM_LBUTTONUP, WM_MOUSEACTIVATE, WM_MOUSEMOVE, WM_SETTINGCHANGE, WS_EX_APPWINDOW,
            WS_EX_TOOLWINDOW,
        },
    },
};

use crate::{
    cause::Cause,
    dictation,
    log_file::{self, Label, Line},
    screens::WIDGET,
    session::WidgetState,
    settings::{self, WindowsChange},
    threads::{self, ThreadName},
};

/// Carries a `WidgetState`. `onWidgetState` in `src/native.ts` listens to it.
const STATE: &str = "widget-state";
/// Carries a number from 0 to 1. `onAudioLevel` in `src/native.ts` listens to
/// it.
const LEVEL: &str = "audio-level";
/// Carries a `Press`. `onWidgetPress` in `src/native.ts` listens to it.
const PRESS: &str = "widget-press";

/// Without the scale of the monitor. `src/widget/widget.css` fills it, and
/// `parts` has what of it takes a click.
pub const WIDTH: f64 = 184.0;
pub const HEIGHT: f64 = 96.0;

/// Room for the text above the circle, only while there is one.
const NOTICE_WIDTH: f64 = 280.0;
const NOTICE_HEIGHT: f64 = 160.0;
/// The same for an error, which has two buttons below its text.
const ERROR_HEIGHT: f64 = 176.0;
/// How far above the center of the circle the room of the balloon ends. The
/// balloon has to end above this, or its edge is cut.
const BALLOON_ABOVE_CENTER: f64 = 26.0;

/// How far the window goes from the center of the circle to each side, without
/// the scale of the monitor. The page has to draw the circle there. Its bottom is
/// the same in every state but the FAB, so that the circle stays in place.
#[derive(PartialEq)]
struct Reach {
    left: f64,
    right: f64,
    up: f64,
    down: f64,
}

/// The room around the circle during a Ditado. The FAB cannot be nearer to an
/// edge of the screen than this. Otherwise the circle would leave its place to
/// make room for the ✕ and the ✓, and the second click of the user could fall
/// on one of them.
const ROOM: Reach = Reach {
    left: WIDTH / 2.0,
    right: WIDTH / 2.0,
    up: HEIGHT / 2.0,
    down: HEIGHT / 2.0,
};

/// The size of the window in each state.
fn reach(state: WidgetState) -> Reach {
    match state {
        // The circle, with 4 pixels around it.
        WidgetState::Fab => Reach {
            left: 28.0,
            right: 28.0,
            up: 28.0,
            down: 28.0,
        },
        WidgetState::Notice { .. } => Reach {
            left: NOTICE_WIDTH / 2.0,
            right: NOTICE_WIDTH / 2.0,
            up: NOTICE_HEIGHT - ROOM.down,
            down: ROOM.down,
        },
        WidgetState::Error { .. } => Reach {
            left: NOTICE_WIDTH / 2.0,
            right: NOTICE_WIDTH / 2.0,
            up: ERROR_HEIGHT - ROOM.down,
            down: ROOM.down,
        },
        _ => ROOM,
    }
}

/// A part of the window that may have something drawn in it, from the center of
/// the circle and without the scale of the monitor.
struct Part {
    is_round: bool,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

impl Part {
    fn circle(x: f64, radius: f64) -> Self {
        Self {
            is_round: true,
            left: x - radius,
            top: -radius,
            right: x + radius,
            bottom: radius,
        }
    }
}

/// The rest of the window does not exist for Windows: a click there is for the
/// app behind. It is a little larger than what `src/widget/widget.css` draws,
/// because Windows cuts it without smoothing the edge. States with the same
/// `reach` have the same parts.
fn parts(state: WidgetState) -> Vec<Part> {
    match state {
        WidgetState::Fab => vec![Part::circle(0.0, 26.0)],
        WidgetState::Notice { .. } | WidgetState::Error { .. } => {
            let Reach {
                left, right, up, ..
            } = reach(state);
            // The size of the balloon depends on its text, so this is all the
            // room that it has.
            let balloon = Part {
                is_round: false,
                left: -left,
                top: -up,
                right,
                bottom: -BALLOON_ABOVE_CENTER,
            };
            vec![balloon, Part::circle(0.0, 24.0)]
        }
        // With the wave around the circle, and a button on each side.
        _ => vec![
            Part::circle(0.0, 45.0),
            Part::circle(-56.0, 20.0),
            Part::circle(56.0, 20.0),
        ],
    }
}

/// A press that moves less than this is a click, in the pixels of the monitor.
const CLICK_SLACK: i32 = 6;

/// For the page to be drawn at rest before its window hides, or shrinks to the
/// FAB. Otherwise the next Ditado would begin with a glimpse of how the last one
/// ended.
const TIME_TO_CLEAR: Duration = Duration::from_millis(100);

/// In the pixels of the whole desktop: `FabPosition` in
/// `packages/core/src/settings.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

/// Where the circle of the Widget goes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Place {
    /// The user has no FAB.
    #[default]
    AboveTaskbar,
    /// Where the user left the FAB, if it was ever moved.
    Fab(Option<Point>),
}

/// The window, as its thread sees it.
trait Surface {
    fn draw(&self, state: WidgetState);
    fn draw_level(&self, level: f32);
    fn press(&self, press: Press);
    /// In the size of that state, whether it is already on the screen or not.
    /// Never gives it the focus. Gives where the center of the circle is.
    fn appear(&self, state: WidgetState, place: Place) -> Point;
    fn vanish(&self);
    /// The FAB goes with the mouse, even out of the screen.
    fn drag_to(&self, center: Point);
    fn click_fab(&self);
    /// For the FAB to be there again when the app opens.
    fn keep_place(&self, center: Point);
}

/// These only leave an order for the thread of the Widget, and return at once.
#[derive(Clone)]
pub struct Widget(Sender<Order>);

enum Order {
    Show(WidgetState),
    Level(f32),
    Press(Press),
    Place(Place),
    /// The mouse did it over the window, or anywhere after a press on it.
    Mouse(Mouse),
    /// The screens are no longer the same.
    Rearrange,
}

#[derive(Clone, Copy)]
enum Mouse {
    Down(Point),
    Move(Point),
    Up(Point),
    /// Another window took the mouse, so there is no `Up`.
    Lost,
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
    pub fn new(app: &AppHandle) -> Result<Self, Cause> {
        Self::spawn(WidgetWindow(app.clone()))
    }

    fn spawn(surface: impl Surface + Send + 'static) -> Result<Self, Cause> {
        let (sender, orders) = channel();
        threads::spawn(ThreadName::WIDGET, move || obey(&orders, &surface))?;
        Ok(Self(sender))
    }

    /// Nothing happens if it already shows this.
    pub fn show(&self, state: WidgetState) {
        self.send(Order::Show(state));
    }

    /// It stays there from one state to the next.
    pub fn place(&self, place: Place) {
        self.send(Order::Place(place));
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
    let mut place = Place::default();
    // The state that the window has the size of. At `Idle` it is hidden.
    let mut fitted = WidgetState::Idle;
    let mut center = Point { x: 0, y: 0 };
    let mut grab: Option<Grab> = None;
    // A panic only loses the order that it came with.
    let mut follow_next = || {
        let order = if shown != fitted && grab.is_none() {
            match orders.recv_timeout(TIME_TO_CLEAR) {
                Err(RecvTimeoutError::Timeout) => {
                    // Before the rest, so that a panic is not repeated for good.
                    fitted = shown;
                    if shown == WidgetState::Idle {
                        surface.vanish();
                    } else {
                        center = surface.appear(shown, place);
                    }
                    return true;
                }
                order => order.ok(),
            }
        } else {
            orders.recv().ok()
        };
        let Some(order) = order else { return false };
        // Any end of the drag leaves the FAB where it is.
        let is_end = match order {
            Order::Mouse(Mouse::Up(_) | Mouse::Lost) => true,
            Order::Show(state) => state != shown,
            _ => false,
        };
        if is_end && let Some(grab) = grab.take() {
            let dropped = match order {
                Order::Mouse(Mouse::Up(cursor)) => grab.moved_to(cursor),
                _ => grab.dragged.then_some(grab.center),
            };
            if let Some(dropped) = dropped {
                // In the screen, if the user left it at an edge.
                center = surface.appear(shown, Place::Fab(Some(dropped)));
                place = Place::Fab(Some(center));
                surface.keep_place(center);
            } else if matches!(order, Order::Mouse(Mouse::Up(_))) {
                surface.click_fab();
            }
        }
        match order {
            Order::Level(level) if shown == WidgetState::Recording => surface.draw_level(level),
            Order::Press(press) if !matches!(shown, WidgetState::Idle | WidgetState::Fab) => {
                surface.press(press);
            }
            Order::Mouse(Mouse::Down(cursor)) if shown == WidgetState::Fab => {
                grab = Some(Grab {
                    cursor,
                    center,
                    dragged: false,
                });
            }
            Order::Mouse(Mouse::Move(cursor)) => {
                if let Some(held) = &mut grab
                    && let Some(moved) = held.moved_to(cursor)
                {
                    surface.drag_to(moved);
                    *held = Grab {
                        cursor,
                        center: moved,
                        dragged: true,
                    };
                }
            }
            Order::Show(state) if state != shown => {
                shown = state;
                surface.draw(state);
                if !matches!(state, WidgetState::Idle | WidgetState::Fab) {
                    if fitted == WidgetState::Idle || reach(fitted) != reach(state) {
                        center = surface.appear(state, place);
                    }
                    fitted = state;
                }
            }
            Order::Place(new) if new != place => {
                place = new;
                if fitted != WidgetState::Idle && fitted == shown {
                    center = surface.appear(shown, place);
                }
            }
            Order::Rearrange if fitted != WidgetState::Idle && grab.is_none() => {
                center = surface.appear(fitted, place);
            }
            _ => {}
        }
        true
    };
    while threads::catch(&mut follow_next).unwrap_or(true) {}
}

/// The FAB, from the press to the release of the button.
struct Grab {
    /// Where the mouse was when the circle was at `center`.
    cursor: Point,
    center: Point,
    /// Whether this is a drag, and no longer a click.
    dragged: bool,
}

impl Grab {
    /// Where the circle goes with the mouse. `None` while it may be a click.
    fn moved_to(&self, cursor: Point) -> Option<Point> {
        let (x, y) = (cursor.x - self.cursor.x, cursor.y - self.cursor.y);
        let is_drag = self.dragged || x.abs() >= CLICK_SLACK || y.abs() >= CLICK_SLACK;
        is_drag.then_some(Point {
            x: self.center.x + x,
            y: self.center.y + y,
        })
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
    // SAFETY: it is never freed.
    let widget = unsafe { &*(widget as *const Widget) };
    match message {
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        // Tauri has the mouse captured in between.
        WM_LBUTTONDOWN => {
            widget.send(Order::Press(press(true, lparam)));
            widget.send(Order::Mouse(Mouse::Down(cursor())));
        }
        WM_LBUTTONUP => {
            widget.send(Order::Press(press(false, lparam)));
            widget.send(Order::Mouse(Mouse::Up(cursor())));
        }
        WM_MOUSEMOVE => widget.send(Order::Mouse(Mouse::Move(cursor()))),
        WM_CAPTURECHANGED => widget.send(Order::Mouse(Mouse::Lost)),
        _ => {}
    }
    // SAFETY: the arguments go on exactly as they came.
    let result = unsafe { DefSubclassProc(window, message, wparam, lparam) };
    match message {
        WM_DISPLAYCHANGE | WM_DPICHANGED => widget.send(Order::Rearrange),
        WM_SETTINGCHANGE if wparam.0 == SPI_SETWORKAREA.0 as usize => {
            widget.send(Order::Rearrange);
        }
        // Windows does not let a window with a title bar, which Tauri only
        // hides, be as small as the FAB.
        WM_GETMINMAXINFO => {
            // SAFETY: with this message, it is the address of that struct.
            unsafe { (*(lparam.0 as *mut MINMAXINFO)).ptMinTrackSize = POINT { x: 1, y: 1 } };
        }
        _ => {}
    }
    result
}

/// Where the mouse was at the message that is being handled. The place in the
/// message itself is relative to the window, which may have moved since.
fn cursor() -> Point {
    // SAFETY: no memory is involved.
    let packed = unsafe { GetMessagePos() };
    Point {
        x: i32::from(packed as i16),
        y: i32::from((packed >> 16) as i16),
    }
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
    fn appear(&self, state: WidgetState, place: Place) -> Point {
        let monitor = monitor_of(place);
        let center = center(place, &monitor);
        let shown = handle(&self.0).map_err(Cause::from).and_then(|window| {
            let placement = placement(state, center, &monitor);
            cut_out(window, state, monitor.scale)?;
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
        center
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

    fn drag_to(&self, center: Point) {
        let moved = handle(&self.0)
            .map_err(Cause::from)
            .and_then(|window| put_center(window, center));
        if let Err(cause) = moved {
            log_file::log(&Line::WidgetNotMoved(cause));
        }
    }

    fn click_fab(&self) {
        dictation::on_fab_click(&self.0);
    }

    fn keep_place(&self, center: Point) {
        settings::ask_to_change(&self.0, WindowsChange::FabPosition(center));
    }
}

impl WidgetWindow {
    fn report(&self, sent: tauri::Result<()>) {
        if let Err(error) = sent {
            log_file::log(&Line::WidgetNotUpdated(error.into()));
        }
    }
}

/// Leaves only the `parts` of the window.
fn cut_out(window: HWND, state: WidgetState, scale: f64) -> Result<(), Cause> {
    let center = Room::new(&reach(state), scale);
    // SAFETY: no memory is involved. Each region is deleted here, but for the
    // one that the window takes, which is then of Windows.
    unsafe {
        let whole = CreateRectRgn(0, 0, 0, 0);
        for part in parts(state) {
            let x = |length: f64| center.left + (length * scale).round() as i32;
            let y = |length: f64| center.up + (length * scale).round() as i32;
            let (left, top) = (x(part.left), y(part.top));
            // Windows leaves the last pixel out.
            let (right, bottom) = (x(part.right) + 1, y(part.bottom) + 1);
            let region = if part.is_round {
                CreateEllipticRgn(left, top, right, bottom)
            } else {
                CreateRectRgn(left, top, right, bottom)
            };
            let _ = CombineRgn(Some(whole), Some(whole), Some(region), RGN_OR);
            let _ = DeleteObject(region.into());
        }
        if SetWindowRgn(window, Some(whole), true) == 0 {
            let error = windows::core::Error::from_thread();
            let _ = DeleteObject(whole.into());
            return Err(error.into());
        }
    }
    Ok(())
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

/// Moves the window of the FAB, which is a square around the circle.
fn put_center(window: HWND, center: Point) -> Result<(), Cause> {
    let mut rect = RECT::default();
    // SAFETY: `rect` is valid for the call, and the rest is no memory.
    unsafe {
        GetWindowRect(window, &mut rect)?;
        SetWindowPos(
            window,
            None,
            center.x - (rect.right - rect.left) / 2,
            center.y - (rect.bottom - rect.top) / 2,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER,
        )?;
    }
    Ok(())
}

struct Monitor {
    /// Without the taskbar, in the pixels of the whole desktop.
    work_area: RECT,
    scale: f64,
}

fn monitor_of(place: Place) -> Monitor {
    match place {
        Place::AboveTaskbar => monitor_in_use(),
        Place::Fab(None) => main_monitor(),
        // The nearest one, if that screen is gone.
        Place::Fab(Some(Point { x, y })) => {
            // SAFETY: no memory is involved.
            let monitor = unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) };
            read(monitor).unwrap_or_else(main_monitor)
        }
    }
}

/// The one where the user is: that of the window in front.
fn monitor_in_use() -> Monitor {
    // SAFETY: no memory is involved. Without a window, it gives the main one.
    let monitor = unsafe { MonitorFromWindow(GetForegroundWindow(), MONITOR_DEFAULTTOPRIMARY) };
    // It may have been unplugged meanwhile.
    read(monitor).unwrap_or_else(main_monitor)
}

fn main_monitor() -> Monitor {
    // SAFETY: no memory is involved.
    let main = unsafe { MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY) };
    read(main).unwrap_or(Monitor {
        work_area: RECT::default(),
        scale: 1.0,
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

/// Where the center of the circle goes in that monitor, which may no longer be
/// as it was when the user chose the place.
fn center(place: Place, monitor: &Monitor) -> Point {
    let area = monitor.work_area;
    let wanted = match place {
        Place::AboveTaskbar => Point {
            x: area.left + (area.right - area.left) / 2,
            y: area.bottom,
        },
        Place::Fab(None) => Point {
            x: area.right,
            y: area.bottom,
        },
        Place::Fab(Some(center)) => center,
    };
    let room = Room::new(&ROOM, monitor.scale);
    Point {
        x: within(area.left + room.left, wanted.x, area.right - room.right),
        y: within(area.top + room.up, wanted.y, area.bottom - room.down),
    }
}

/// The window around the circle. Near an edge, a window that is larger than the
/// `ROOM` moves to be whole on the screen, and the circle goes with it.
fn placement(state: WidgetState, center: Point, monitor: &Monitor) -> Placement {
    let area = monitor.work_area;
    let room = Room::new(&reach(state), monitor.scale);
    let (width, height) = (room.left + room.right, room.up + room.down);
    Placement {
        x: within(area.left, center.x - room.left, area.right - width),
        y: within(area.top, center.y - room.up, area.bottom - height),
        width,
        height,
    }
}

/// A `Reach` in the pixels of a monitor.
struct Room {
    left: i32,
    right: i32,
    up: i32,
    down: i32,
}

impl Room {
    fn new(reach: &Reach, scale: f64) -> Self {
        let pixels = |length: f64| (length * scale).round() as i32;
        Self {
            left: pixels(reach.left),
            right: pixels(reach.right),
            up: pixels(reach.up),
            down: pixels(reach.down),
        }
    }
}

/// `clamp` panics if there is no room. Here the lower limit wins.
fn within(from: i32, wanted: i32, to: i32) -> i32 {
    wanted.min(to).max(from)
}

#[cfg(test)]
mod tests {
    use std::{
        sync::{
            Arc,
            atomic::{AtomicUsize, Ordering},
        },
        thread,
        time::Instant,
    };

    use super::*;
    use crate::{
        session::{Notice, Problem},
        wire::assert_same,
    };

    #[derive(Debug, PartialEq)]
    enum Done {
        Drew(WidgetState),
        DrewLevel(f32),
        Pressed(Press),
        Appeared(WidgetState, Place),
        Vanished,
        Dragged(Point),
        Clicked,
        Kept(Point),
    }
    use Done::{Appeared, Clicked, Dragged, Drew, DrewLevel, Kept, Pressed, Vanished};
    use Place::AboveTaskbar;

    const PROCESSING: WidgetState = WidgetState::Processing { can_cancel: true };
    const NOTICE: WidgetState = WidgetState::Notice {
        notice: Notice::Copied,
    };

    const fn limit(minutes: u64) -> WidgetState {
        let minutes = Some(minutes);
        let problem = Problem::RateLimited { minutes };
        WidgetState::Error { problem }
    }

    type Dies = Box<dyn Fn(usize, &Done) -> bool + Send>;

    struct FakeSurface {
        done: Sender<Done>,
        /// Whether it panics, by how many things it was asked to do before.
        dies: Dies,
        asked: Arc<AtomicUsize>,
    }

    impl FakeSurface {
        fn did(&self, done: Done) {
            let asked = self.asked.fetch_add(1, Ordering::SeqCst);
            assert!(!(self.dies)(asked, &done), "with {done:?}");
            self.done.send(done).unwrap();
        }
    }

    impl Surface for FakeSurface {
        fn draw(&self, state: WidgetState) {
            self.did(Drew(state));
        }

        fn draw_level(&self, level: f32) {
            self.did(DrewLevel(level));
        }

        fn press(&self, press: Press) {
            self.did(Pressed(press));
        }

        /// On a screen where the circle can go from 100 to 900, both ways.
        fn appear(&self, state: WidgetState, place: Place) -> Point {
            self.did(Appeared(state, place));
            match place {
                Place::Fab(Some(Point { x, y })) => at(x.clamp(100, 900), y.clamp(100, 900)),
                _ => at(500, 900),
            }
        }

        fn drag_to(&self, center: Point) {
            self.did(Dragged(center));
        }

        fn click_fab(&self) {
            self.did(Clicked);
        }

        fn keep_place(&self, center: Point) {
            self.did(Kept(center));
        }

        fn vanish(&self) {
            self.did(Vanished);
        }
    }

    const fn at(x: i32, y: i32) -> Point {
        Point { x, y }
    }

    fn widget() -> (Widget, Receiver<Done>) {
        let (sender, done) = channel();
        let surface = FakeSurface {
            done: sender,
            dies: Box::new(|_, _| false),
            asked: Arc::default(),
        };
        (Widget::spawn(surface).unwrap(), done)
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
            PROCESSING,
            WidgetState::Done,
            WidgetState::Idle,
        ] {
            widget.show(state);
        }
        let expected = [
            Drew(WidgetState::Recording),
            Appeared(WidgetState::Recording, AboveTaskbar),
            Drew(PROCESSING),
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

    /// Until the surface was asked for that many things, even if it panicked.
    #[track_caller]
    fn wait_until_asked(asked: &AtomicUsize, times: usize) {
        let started = Instant::now();
        while asked.load(Ordering::SeqCst) < times {
            let asked = asked.load(Ordering::SeqCst);
            assert!(started.elapsed() < Duration::from_secs(20), "only {asked}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn a_panic_with_an_order_does_not_stop_the_next_ones() {
        // Each of what the surface is asked to do.
        for dies_at in 0..6 {
            let (sender, done) = channel();
            let asked = Arc::<AtomicUsize>::default();
            let surface = FakeSurface {
                done: sender,
                dies: Box::new(move |asked, _| asked == dies_at),
                asked: asked.clone(),
            };
            let widget = Widget::spawn(surface).unwrap();
            let press = press(true, LPARAM(0));
            widget.show(WidgetState::Recording);
            widget.show_level(0.2);
            widget.send(Order::Press(press));
            widget.show(WidgetState::Idle);
            // The last one is to vanish, if it had appeared.
            wait_until_asked(&asked, [4, 5, 6, 6, 6, 6][dies_at]);
            widget.show(PROCESSING);

            let done = all(widget, done);
            let end = [Drew(PROCESSING), Appeared(PROCESSING, AboveTaskbar)];
            assert_eq!(done[done.len() - 2..], end, "{dies_at}");
        }
    }

    #[test]
    fn a_window_that_always_panics_is_not_tried_again_and_again() {
        let (sender, done) = channel();
        let asked = Arc::<AtomicUsize>::default();
        let surface = FakeSurface {
            done: sender,
            dies: Box::new(|_, done| *done == Vanished),
            asked: asked.clone(),
        };
        let widget = Widget::spawn(surface).unwrap();
        widget.show(WidgetState::Recording);
        widget.show(WidgetState::Idle);
        wait_until_asked(&asked, 4);
        // For it to try again, if it did. A slow PC cannot make this fail.
        thread::sleep(TIME_TO_CLEAR * 4);
        assert_eq!(all(widget, done).len(), 3);
        assert_eq!(asked.load(Ordering::SeqCst), 4);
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
                Appeared(WidgetState::Recording, AboveTaskbar),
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
        assert_eq!(
            all(widget, done),
            [
                Drew(WidgetState::Recording),
                Appeared(WidgetState::Recording, AboveTaskbar)
            ]
        );
    }

    #[test]
    fn a_level_is_only_shown_during_the_recording() {
        let (widget, done) = widget();
        widget.show_level(0.1);
        widget.show(WidgetState::Recording);
        widget.show_level(0.2);
        widget.show(PROCESSING);
        widget.show_level(0.3);
        assert_eq!(
            all(widget, done),
            [
                Drew(WidgetState::Recording),
                Appeared(WidgetState::Recording, AboveTaskbar),
                DrewLevel(0.2),
                Drew(PROCESSING),
            ]
        );
    }

    #[test]
    fn the_countdown_is_drawn_in_the_place_of_the_recording() {
        let (widget, done) = widget();
        let ending = |seconds_left| WidgetState::Ending { seconds_left };
        widget.show(WidgetState::Recording);
        widget.show(ending(30));
        // The wave is not there.
        widget.show_level(0.4);
        widget.show(ending(29));
        widget.show(PROCESSING);
        assert_eq!(
            all(widget, done),
            [
                Drew(WidgetState::Recording),
                Appeared(WidgetState::Recording, AboveTaskbar),
                Drew(ending(30)),
                Drew(ending(29)),
                Drew(PROCESSING),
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
            [
                Drew(WidgetState::Recording),
                Appeared(WidgetState::Recording, AboveTaskbar),
                Pressed(press)
            ]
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
    fn a_notice_makes_room_for_its_text_and_the_next_ditado_takes_it_back() {
        let (widget, done) = widget();
        widget.show(WidgetState::Recording);
        widget.show(NOTICE);
        widget.show(WidgetState::Recording);
        assert_eq!(
            all(widget, done),
            [
                Drew(WidgetState::Recording),
                Appeared(WidgetState::Recording, AboveTaskbar),
                Drew(NOTICE),
                Appeared(NOTICE, AboveTaskbar),
                Drew(WidgetState::Recording),
                Appeared(WidgetState::Recording, AboveTaskbar),
            ]
        );
    }

    #[test]
    fn the_circle_of_a_notice_is_where_that_of_the_recording_was() {
        for scale in [1.0, 1.25, 1.5] {
            let monitor = Monitor { scale, ..MAIN };
            for place in [AboveTaskbar, Place::Fab(Some(at(700, 300)))] {
                let center = center(place, &monitor);
                for state in [WidgetState::Recording, NOTICE, limit(2)] {
                    let window = placement(state, center, &monitor);
                    assert_eq!(window.x + window.width / 2, center.x);
                    // The bottom of the window is always as far from the circle.
                    let from_bottom = window.y + window.height - center.y;
                    assert_eq!(from_bottom, (48.0 * scale).round() as i32);
                }
            }
        }
    }

    #[test]
    fn an_error_has_buttons_and_the_fab_only_comes_back_after_it() {
        let (widget, done) = fab();
        let down = press(true, LPARAM(0));
        widget.show(WidgetState::Recording);
        widget.show(limit(2));
        widget.send(Order::Press(down));
        // The same window, with another text.
        widget.show(limit(1));
        widget.show(WidgetState::Fab);
        let expected = [
            Drew(WidgetState::Recording),
            Appeared(WidgetState::Recording, FAB),
            Drew(limit(2)),
            Appeared(limit(2), FAB),
            Pressed(down),
            Drew(limit(1)),
            Drew(WidgetState::Fab),
            Appeared(WidgetState::Fab, FAB),
        ];
        for expected in expected {
            let next = done.recv_timeout(Duration::from_secs(5));
            assert_eq!(next, Ok(expected));
        }
        assert_eq!(all(widget, done), []);
    }

    #[test]
    fn a_notice_of_a_fab_near_an_edge_is_whole_on_the_screen() {
        for (corner, x, y) in [
            (at(0, 0), 0, 0),
            (at(1920, 0), 1640, 0),
            (at(1920, 1040), 1640, 880),
        ] {
            let center = center(Place::Fab(Some(corner)), &MAIN);
            assert_eq!(
                placement(NOTICE, center, &MAIN),
                Placement {
                    x,
                    y,
                    width: 280,
                    height: 160
                }
            );
        }
    }

    const FAB: Place = Place::Fab(Some(at(300, 300)));

    /// The FAB on the screen, with all that was done until then already taken.
    fn fab() -> (Widget, Receiver<Done>) {
        let (widget, done) = widget();
        widget.place(FAB);
        widget.show(WidgetState::Fab);
        for expected in [Drew(WidgetState::Fab), Appeared(WidgetState::Fab, FAB)] {
            let next = done.recv_timeout(Duration::from_secs(5));
            assert_eq!(next, Ok(expected));
        }
        (widget, done)
    }

    fn mouse(widget: &Widget, events: impl IntoIterator<Item = Mouse>) {
        for event in events {
            widget.send(Order::Mouse(event));
        }
    }

    #[test]
    fn a_ditado_takes_the_place_of_the_fab_and_then_gives_it_back() {
        let (widget, done) = fab();
        for state in [
            WidgetState::Recording,
            PROCESSING,
            WidgetState::Done,
            WidgetState::Fab,
        ] {
            widget.show(state);
        }
        let expected = [
            Drew(WidgetState::Recording),
            Appeared(WidgetState::Recording, FAB),
            Drew(PROCESSING),
            Drew(WidgetState::Done),
            // It is drawn before the window gets smaller.
            Drew(WidgetState::Fab),
            Appeared(WidgetState::Fab, FAB),
        ];
        for expected in expected {
            let next = done.recv_timeout(Duration::from_secs(5));
            assert_eq!(next, Ok(expected));
        }
        assert_eq!(all(widget, done), []);
    }

    #[test]
    fn a_fab_that_is_switched_off_does_not_show_up_above_the_taskbar() {
        let (widget, done) = fab();
        widget.show(WidgetState::Idle);
        widget.place(AboveTaskbar);
        for expected in [Drew(WidgetState::Idle), Vanished] {
            let next = done.recv_timeout(Duration::from_secs(5));
            assert_eq!(next, Ok(expected));
        }
        assert_eq!(all(widget, done), []);
    }

    #[test]
    fn a_press_that_hardly_moves_is_a_click_on_the_fab() {
        let (widget, done) = fab();
        mouse(
            &widget,
            [
                Mouse::Move(at(290, 300)),
                Mouse::Down(at(310, 310)),
                Mouse::Move(at(313, 306)),
                Mouse::Up(at(314, 306)),
                Mouse::Lost,
            ],
        );
        assert_eq!(all(widget, done), [Clicked]);
    }

    #[test]
    fn the_fab_is_dragged_with_the_mouse_and_its_place_is_kept_once() {
        let (widget, done) = fab();
        mouse(
            &widget,
            [
                Mouse::Down(at(310, 310)),
                Mouse::Move(at(330, 310)),
                // Back where it began, it is still a drag.
                Mouse::Move(at(311, 310)),
                Mouse::Up(at(410, 510)),
                Mouse::Lost,
                Mouse::Move(at(700, 700)),
            ],
        );
        // As the core stored it.
        let dropped = Place::Fab(Some(at(400, 500)));
        widget.place(dropped);
        assert_eq!(
            all(widget, done),
            [
                Dragged(at(320, 300)),
                Dragged(at(301, 300)),
                Appeared(WidgetState::Fab, dropped),
                Kept(at(400, 500)),
            ]
        );
    }

    #[test]
    fn a_fab_left_out_of_the_screen_comes_back_and_that_place_is_kept() {
        let (widget, done) = fab();
        mouse(
            &widget,
            [Mouse::Down(at(300, 300)), Mouse::Up(at(-50, 300))],
        );
        widget.show(WidgetState::Recording);
        assert_eq!(
            all(widget, done),
            [
                Appeared(WidgetState::Fab, Place::Fab(Some(at(-50, 300)))),
                Kept(at(100, 300)),
                Drew(WidgetState::Recording),
                Appeared(WidgetState::Recording, Place::Fab(Some(at(100, 300)))),
            ]
        );
    }

    #[test]
    fn a_drag_that_is_interrupted_leaves_the_fab_where_it_is() {
        let dropped = Place::Fab(Some(at(400, 300)));
        for by_a_ditado in [true, false] {
            let (widget, done) = fab();
            mouse(
                &widget,
                [Mouse::Down(at(300, 300)), Mouse::Move(at(400, 300))],
            );
            let mut expected = vec![
                Dragged(at(400, 300)),
                Appeared(WidgetState::Fab, dropped),
                Kept(at(400, 300)),
            ];
            if by_a_ditado {
                widget.show(WidgetState::Recording);
                expected.extend([
                    Drew(WidgetState::Recording),
                    Appeared(WidgetState::Recording, dropped),
                ]);
            } else {
                mouse(&widget, [Mouse::Lost]);
            }
            mouse(&widget, [Mouse::Up(at(400, 300))]);
            assert_eq!(all(widget, done), expected);
        }
    }

    #[test]
    fn a_press_on_the_fab_that_a_ditado_interrupts_is_no_click() {
        let (widget, done) = fab();
        mouse(&widget, [Mouse::Down(at(300, 300))]);
        widget.show(WidgetState::Recording);
        mouse(&widget, [Mouse::Up(at(300, 300))]);
        assert_eq!(
            all(widget, done),
            [
                Drew(WidgetState::Recording),
                Appeared(WidgetState::Recording, FAB)
            ]
        );
    }

    #[test]
    fn the_page_does_not_get_the_presses_on_the_fab() {
        let (widget, done) = fab();
        widget.send(Order::Press(press(true, LPARAM(0))));
        assert_eq!(all(widget, done), []);
    }

    #[test]
    fn when_the_screens_change_what_is_on_them_finds_its_place_again() {
        let (widget, done) = fab();
        widget.send(Order::Rearrange);
        // Not in the hand of the user.
        mouse(&widget, [Mouse::Down(at(300, 300))]);
        widget.send(Order::Rearrange);
        assert_eq!(all(widget, done), [Appeared(WidgetState::Fab, FAB)]);

        let (hidden, done) = self::widget();
        hidden.send(Order::Rearrange);
        assert_eq!(all(hidden, done), []);
    }

    const MAIN: Monitor = Monitor {
        work_area: RECT {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        },
        scale: 1.0,
    };

    #[test]
    fn the_fab_is_first_in_the_corner_near_the_clock() {
        assert_eq!(center(Place::Fab(None), &MAIN), at(1828, 992));
    }

    #[test]
    fn the_fab_is_where_the_user_left_it_even_if_the_screen_is_no_longer_there() {
        for (saved, expected) in [
            (at(700, 300), at(700, 300)),
            // The screen is smaller now, or was one on the right.
            (at(3000, 1300), at(1828, 992)),
            // It was one on the left.
            (at(-1200, 640), at(92, 640)),
            (at(700, -900), at(700, 48)),
        ] {
            assert_eq!(center(Place::Fab(Some(saved)), &MAIN), expected);
        }
        let without_room = Monitor {
            work_area: RECT::default(),
            scale: 1.0,
        };
        assert_eq!(center(FAB, &without_room), at(92, 48));
    }

    #[test]
    fn every_state_has_its_circle_in_the_place_of_the_fab() {
        let large = Monitor { scale: 1.5, ..MAIN };
        for monitor in [MAIN, large] {
            for corner in [at(0, 0), at(1920, 0), at(0, 1040), at(1920, 1040)] {
                let center = center(Place::Fab(Some(corner)), &monitor);
                for state in [
                    WidgetState::Fab,
                    WidgetState::Recording,
                    PROCESSING,
                    WidgetState::Done,
                ] {
                    let window = placement(state, center, &monitor);
                    let middle = at(window.x + window.width / 2, window.y + window.height / 2);
                    assert_eq!(middle, center, "{state:?}");
                }
            }
        }
    }

    #[test]
    fn a_click_beside_what_is_drawn_is_for_the_app_behind() {
        let is_in = |state, x: f64, y: f64| {
            parts(state).iter().any(|part| {
                let (width, height) = (part.right - part.left, part.bottom - part.top);
                let across = (x - part.left) / width * 2.0 - 1.0;
                let down = (y - part.top) / height * 2.0 - 1.0;
                if part.is_round {
                    across.hypot(down) <= 1.0
                } else {
                    across.abs() <= 1.0 && down.abs() <= 1.0
                }
            })
        };
        for state in [WidgetState::Fab, WidgetState::Recording, NOTICE, limit(2)] {
            assert!(is_in(state, 0.0, 0.0), "{state:?}");
            let reach = reach(state);
            assert!(!is_in(state, -reach.left + 1.0, reach.down - 1.0));
            for part in parts(state) {
                assert!(-part.left <= reach.left && part.right <= reach.right);
                assert!(-part.top <= reach.up && part.bottom <= reach.down);
            }
        }
        // The buttons of a recording, and between them and the bottom.
        for x in [-56.0, 56.0] {
            assert!(is_in(WidgetState::Recording, x, 17.0));
            assert!(!is_in(WidgetState::Recording, x, 25.0));
        }
        // The balloon of an error, and what is beside its circle.
        assert!(is_in(limit(2), 100.0, -80.0));
        for x in [-60.0, 60.0] {
            assert!(!is_in(limit(2), x, 0.0));
        }
    }

    #[test]
    fn the_window_of_the_fab_is_hardly_larger_than_it() {
        assert_eq!(
            placement(WidgetState::Fab, at(700, 300), &MAIN),
            Placement {
                x: 672,
                y: 272,
                width: 56,
                height: 56
            }
        );
    }

    fn above_taskbar(monitor: &Monitor) -> Placement {
        let center = center(AboveTaskbar, monitor);
        placement(WidgetState::Recording, center, monitor)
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
            above_taskbar(&main),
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
            above_taskbar(&on_the_left),
            Placement {
                x: -1418,
                y: 1036,
                width: 276,
                height: 144
            }
        );
    }
}
