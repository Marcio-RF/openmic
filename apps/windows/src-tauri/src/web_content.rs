//! Finds the windows in which WebView2 draws the web content of another app.
//!
//! In a WinUI 3 app they are not inside the window of the app, nor below it for
//! UI Automation. What ties them to the app is only that it started their
//! process.

use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

use windows::{
    Win32::{
        Foundation::{FILETIME, HANDLE, HWND, LPARAM},
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
                TH32CS_SNAPPROCESS,
            },
            Threading::GetProcessTimes,
        },
        UI::WindowsAndMessaging::EnumChildWindows,
    },
    core::{BOOL, Result},
};

use crate::desktop::{class_of, open, process_of};

const WEBVIEW2: &str = "msedgewebview2.exe";
const WEB_WINDOW: &str = "Chrome_WidgetWin_1";
/// The child of a `WEB_WINDOW` that has the elements of the page.
const PAGE: &str = "Chrome_RenderWidgetHostHWND";

/// The pages of the WebView2 processes that `host` itself started.
pub fn pages_of(host: u32) -> Result<Vec<HWND>> {
    // While a process is open, its number is not given to another one. So all
    // are opened before looking at which process started which.
    let host_process = open(host)?;
    let windows: Vec<_> = windows_in(None, WEB_WINDOW)
        .into_iter()
        .filter_map(|window| process_of(window).map(|id| (window, id, open(id))))
        .collect();
    let entries = entries()?;
    let host_started = started(&host_process)?;

    let mut pages = vec![];
    for (window, id, process) in windows {
        let Some(entry) = entries
            .iter()
            .find(|entry| entry.id == id && entry.is_webview2_under(host))
        else {
            continue;
        };
        if is_child(entry, started(&process?)?, host, host_started) {
            pages.extend(windows_in(Some(window), PAGE));
        }
    }
    Ok(pages)
}

#[derive(Debug, PartialEq, Eq)]
struct Entry {
    id: u32,
    parent: u32,
    name: String,
}

impl Entry {
    fn is_webview2_under(&self, host: u32) -> bool {
        self.parent == host && self.name.eq_ignore_ascii_case(WEBVIEW2)
    }
}

/// Windows keeps the number of a parent that is gone, and may give it to a new
/// process. The new one started after the child.
fn is_child(entry: &Entry, entry_started: u64, host: u32, host_started: u64) -> bool {
    entry.is_webview2_under(host) && host_started <= entry_started
}

fn entries() -> Result<Vec<Entry>> {
    let mut entry = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut entries = vec![];
    // SAFETY: `entry` has the size that it tells, and the handle is only ours.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?;
        let snapshot = OwnedHandle::from_raw_handle(snapshot.0);
        let snapshot = HANDLE(snapshot.as_raw_handle());
        let mut next = Process32FirstW(snapshot, &mut entry);
        while next.is_ok() {
            let name = entry.szExeFile.split(|unit| *unit == 0).next();
            entries.push(Entry {
                id: entry.th32ProcessID,
                parent: entry.th32ParentProcessID,
                name: String::from_utf16_lossy(name.unwrap_or_default()),
            });
            next = Process32NextW(snapshot, &mut entry);
        }
    }
    Ok(entries)
}

/// In units of 100 ns, since 1601.
fn started(process: &OwnedHandle) -> Result<u64> {
    let [mut created, mut exited, mut kernel, mut user] = [FILETIME::default(); 4];
    // SAFETY: all four are valid for the call.
    unsafe {
        GetProcessTimes(
            HANDLE(process.as_raw_handle()),
            &mut created,
            &mut exited,
            &mut kernel,
            &mut user,
        )?;
    }
    Ok(u64::from(created.dwHighDateTime) << 32 | u64::from(created.dwLowDateTime))
}

/// The windows of a class below `parent`, or those of the desktop.
fn windows_in(parent: Option<HWND>, class: &str) -> Vec<HWND> {
    unsafe extern "system" fn add(window: HWND, windows: LPARAM) -> BOOL {
        // SAFETY: it is the vector below, which nothing else uses meanwhile.
        unsafe { &mut *(windows.0 as *mut Vec<HWND>) }.push(window);
        true.into()
    }
    let mut windows: Vec<HWND> = vec![];
    // SAFETY: `add` is only called before this returns. The result means
    // nothing, by the documentation.
    let _ = unsafe { EnumChildWindows(parent, Some(add), LPARAM(&raw mut windows as isize)) };
    windows.retain(|window| class_of(*window).as_deref() == Some(class));
    windows
}

#[cfg(test)]
mod tests {
    use std::process::{Command, Stdio};

    use super::*;

    #[test]
    fn only_a_webview2_that_the_host_itself_started_is_its_child() {
        let entry = |parent, name: &str| Entry {
            id: 20,
            parent,
            name: name.into(),
        };
        assert!(is_child(&entry(10, "msedgewebview2.exe"), 200, 10, 100));
        assert!(is_child(&entry(10, "MSEdgeWebView2.exe"), 100, 10, 100));
        // Of another app.
        assert!(!is_child(&entry(11, "msedgewebview2.exe"), 200, 10, 100));
        // An app that the host opened, and not a part of it.
        assert!(!is_child(&entry(10, "chrome.exe"), 200, 10, 100));
        // The host got the number of a parent that is gone.
        assert!(!is_child(&entry(10, "msedgewebview2.exe"), 200, 10, 201));
    }

    #[test]
    fn a_process_tells_who_started_it_and_when() {
        let mut child = Command::new("cmd")
            .args(["/d", "/c", "pause"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let entries = entries();
        let times = [std::process::id(), child.id()].map(|id| started(&open(id).unwrap()));
        // Without its input, it ends.
        drop(child.stdin.take());
        child.wait().unwrap();

        let entry = Entry {
            id: child.id(),
            parent: std::process::id(),
            name: "cmd.exe".into(),
        };
        assert!(entries.unwrap().contains(&entry));
        let [own, of_child] = times.map(Result::unwrap);
        assert!(own < of_child);
    }
}
