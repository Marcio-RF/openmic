//! Reads the field in focus with UI Automation.
//!
//! Every call goes to the process of the target app, which may be frozen. So
//! each read has a thread of its own, which is abandoned when the time is over.

use std::{
    ptr::from_mut,
    sync::{Mutex, PoisonError, mpsc::channel},
    time::Duration,
};

use windows::{
    Win32::{
        System::{
            Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoIncrementMTAUsage, SAFEARRAY},
            Ole::{SafeArrayDestroy, SafeArrayGetElement, SafeArrayGetUBound},
        },
        UI::Accessibility::{
            CUIAutomation8, IUIAutomation2, IUIAutomationCacheRequest, IUIAutomationElement,
            IUIAutomationTextPattern, IUIAutomationTextRange, IUIAutomationValuePattern,
            TextPatternRangeEndpoint_End, TextPatternRangeEndpoint_Start, TextUnit_Character,
            UIA_CONTROLTYPE_ID, UIA_ClassNamePropertyId, UIA_ControlTypePropertyId, UIA_E_TIMEOUT,
            UIA_EditControlTypeId, UIA_IsPasswordPropertyId, UIA_IsReadOnlyAttributeId,
            UIA_TextPatternId, UIA_ValuePatternId,
        },
    },
    core::Result,
};

use crate::insertion::{Content, Field, FieldError, FieldText};

/// The most that is read of a field. A longer one is read around the cursor.
const MAX_CHARS: i32 = 20_000;
/// How long UI Automation itself waits for each answer of an app. A read that
/// is stuck also holds the next ones, even those of other apps, so this must
/// stay well below the limit of a read.
const CALL_LIMIT_MS: u32 = 1_000;
const CHARS_AROUND_CURSOR: i32 = 2_000;

/// The names of the control types, which start at `FIRST_CONTROL_TYPE`.
const CONTROL_TYPES: [&str; 41] = [
    "Button",
    "Calendar",
    "CheckBox",
    "ComboBox",
    "Edit",
    "Hyperlink",
    "Image",
    "ListItem",
    "List",
    "Menu",
    "MenuBar",
    "MenuItem",
    "ProgressBar",
    "RadioButton",
    "ScrollBar",
    "Slider",
    "Spinner",
    "StatusBar",
    "Tab",
    "TabItem",
    "Text",
    "ToolBar",
    "ToolTip",
    "Tree",
    "TreeItem",
    "Custom",
    "Group",
    "Thumb",
    "DataGrid",
    "DataItem",
    "Document",
    "SplitButton",
    "Window",
    "Pane",
    "Header",
    "HeaderItem",
    "Table",
    "TitleBar",
    "Separator",
    "SemanticZoom",
    "AppBar",
];
const FIRST_CONTROL_TYPE: i32 = 50_000;

/// Returns at most `limit` later, whatever the target app does.
pub fn read(limit: Duration) -> std::result::Result<Field, FieldError> {
    read_element(limit, |automation, properties| {
        // SAFETY: both interfaces are valid for the call.
        unsafe { automation.GetFocusedElementBuildCache(properties) }
    })
}

fn read_element(
    limit: Duration,
    find: impl FnOnce(&IUIAutomation2, &IUIAutomationCacheRequest) -> Result<IUIAutomationElement>
    + Send
    + 'static,
) -> std::result::Result<Field, FieldError> {
    let (sender, result) = channel();
    std::thread::spawn(move || {
        // It only fails if the time was over and nobody waits any more.
        let _ = sender.send(read_here(find));
    });
    match result.recv_timeout(limit) {
        Ok(Ok(field)) => Ok(field),
        Ok(Err(error)) if error.code().0.cast_unsigned() == UIA_E_TIMEOUT => {
            Err(FieldError::NotResponding)
        }
        Ok(Err(error)) => Err(FieldError::Failed(error.to_string())),
        Err(_) => Err(FieldError::NotResponding),
    }
}

fn read_here(
    find: impl FnOnce(&IUIAutomation2, &IUIAutomationCacheRequest) -> Result<IUIAutomationElement>,
) -> Result<Field> {
    let automation = automation()?;
    // SAFETY: the interfaces of the element stay in this thread.
    unsafe {
        // The value is left out: it would bring the text of a password field.
        let properties = automation.CreateCacheRequest()?;
        properties.AddProperty(UIA_IsPasswordPropertyId)?;
        properties.AddProperty(UIA_ControlTypePropertyId)?;
        properties.AddProperty(UIA_ClassNamePropertyId)?;

        let element = find(&automation, &properties)?;
        let control_type = element.CachedControlType()?;
        Ok(Field {
            identity: runtime_id(&element)?,
            control_type: control_type_name(control_type),
            class_name: element.CachedClassName()?.to_string(),
            content: if element.CachedIsPassword()?.as_bool() {
                Content::Password
            } else {
                content(&element, control_type)
            },
        })
    }
}

/// Only for an element that is known not to be a password field.
fn content(element: &IUIAutomationElement, control_type: UIA_CONTROLTYPE_ID) -> Content {
    // SAFETY: the interfaces are valid, and belong to this thread.
    let (value, text) = unsafe {
        (
            element
                .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                .ok(),
            element
                .GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId)
                .ok(),
        )
    };
    let signs = Signs {
        is_edit: control_type == UIA_EditControlTypeId,
        has_text: text.is_some(),
        // SAFETY: as above.
        value_read_only: value
            .as_ref()
            .and_then(|value| unsafe { value.CurrentIsReadOnly() }.ok())
            .map(|read_only| read_only.as_bool()),
        text_read_only: text.as_ref().and_then(is_read_only_at_cursor),
    };
    if !signs.editable() {
        return Content::NotEditable;
    }
    let text = text
        .and_then(|text| read_text(&text).ok())
        .or_else(|| read_value(&value?).ok());
    Content::Editable {
        text: text.map(FieldText),
    }
}

/// What an element tells about taking text. `None` is what it does not tell.
#[derive(Clone, Copy, Default)]
struct Signs {
    is_edit: bool,
    has_text: bool,
    value_read_only: Option<bool>,
    text_read_only: Option<bool>,
}

impl Signs {
    /// A web page also has text, but says that it is read only.
    fn editable(self) -> bool {
        match (self.value_read_only, self.text_read_only) {
            (Some(false), _) | (_, Some(false)) => true,
            (Some(true), _) | (_, Some(true)) => false,
            (None, None) => self.is_edit || self.has_text,
        }
    }
}

fn is_read_only_at_cursor(text: &IUIAutomationTextPattern) -> Option<bool> {
    // SAFETY: the interfaces are valid, and belong to this thread.
    let read_only = unsafe {
        cursor(text)
            .ok()?
            .GetAttributeValue(UIA_IsReadOnlyAttributeId)
            .ok()?
    };
    // It is an object, and not a boolean, when the app does not tell.
    bool::try_from(&read_only).ok()
}

fn read_text(text: &IUIAutomationTextPattern) -> Result<String> {
    // SAFETY: the interfaces are valid, and belong to this thread.
    unsafe {
        let whole = text.DocumentRange()?.GetText(MAX_CHARS)?;
        if whole.len() < MAX_CHARS as usize {
            return Ok(whole.to_string());
        }
        let range = cursor(text)?;
        range.MoveEndpointByUnit(
            TextPatternRangeEndpoint_Start,
            TextUnit_Character,
            -CHARS_AROUND_CURSOR,
        )?;
        range.MoveEndpointByUnit(
            TextPatternRangeEndpoint_End,
            TextUnit_Character,
            CHARS_AROUND_CURSOR,
        )?;
        Ok(range.GetText(MAX_CHARS)?.to_string())
    }
}

/// The selection, which is empty when there is only a cursor.
fn cursor(text: &IUIAutomationTextPattern) -> Result<IUIAutomationTextRange> {
    // SAFETY: the interface is valid. Without a selection, `GetElement` fails.
    unsafe { text.GetSelection()?.GetElement(0) }
}

fn read_value(value: &IUIAutomationValuePattern) -> Result<String> {
    // SAFETY: the interface is valid, and belongs to this thread.
    let value = unsafe { value.CurrentValue()? }.to_string();
    Ok(value.chars().take(MAX_CHARS as usize).collect())
}

fn runtime_id(element: &IUIAutomationElement) -> Result<Vec<i32>> {
    // SAFETY: the array has one dimension of i32, starts at 0 and is ours.
    unsafe {
        let array: *mut SAFEARRAY = element.GetRuntimeId()?;
        let id = SafeArrayGetUBound(array, 1).and_then(|last| {
            (0..=last)
                .map(|index| {
                    let mut part = 0_i32;
                    SafeArrayGetElement(array, &index, from_mut(&mut part).cast())?;
                    Ok(part)
                })
                .collect()
        });
        let _ = SafeArrayDestroy(array);
        id
    }
}

fn control_type_name(id: UIA_CONTROLTYPE_ID) -> String {
    usize::try_from(id.0 - FIRST_CONTROL_TYPE)
        .ok()
        .and_then(|index| CONTROL_TYPES.get(index))
        .map_or_else(|| id.0.to_string(), ToString::to_string)
}

/// The one entrance to UI Automation, shared by every thread that reads.
#[derive(Clone)]
struct Automation(IUIAutomation2);

// SAFETY: it is created in the multithreaded apartment, where any thread of the
// apartment may call it. Every thread that reads is in it.
unsafe impl Send for Automation {}

/// Something that is set up when it is first needed, by one thread at a time.
/// A failure is not kept: whoever needs it next tries again.
struct OnFirstUse<T>(Mutex<Option<T>>);

impl<T: Clone> OnFirstUse<T> {
    const fn new() -> Self {
        Self(Mutex::new(None))
    }

    fn get(&self, set_up: impl FnOnce() -> Result<T>) -> Result<T> {
        let mut value = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(value) = &*value {
            return Ok(value.clone());
        }
        Ok(value.insert(set_up()?).clone())
    }
}

fn automation() -> Result<IUIAutomation2> {
    static APARTMENT: OnFirstUse<()> = OnFirstUse::new();
    static AUTOMATION: OnFirstUse<Automation> = OnFirstUse::new();
    AUTOMATION
        .get(|| {
            // On its own, so that it is not repeated when the rest fails.
            // SAFETY: no memory is involved. It puts every thread without an
            // apartment in the multithreaded one, until the process ends.
            APARTMENT.get(|| unsafe { CoIncrementMTAUsage() }.map(|_| ()))?;
            // SAFETY: this thread is in an apartment, by the call above.
            unsafe {
                let automation: IUIAutomation2 =
                    CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)?;
                // So that an abandoned thread ends too.
                automation.SetConnectionTimeout(CALL_LIMIT_MS)?;
                automation.SetTransactionTimeout(CALL_LIMIT_MS)?;
                // The first use sets up more than it seems, and others at the
                // same time would fail.
                automation.GetRootElement()?;
                Ok(Automation(automation))
            }
        })
        .map(|automation| automation.0)
}

#[cfg(test)]
mod tests {
    use std::{
        sync::{
            atomic::{AtomicUsize, Ordering},
            mpsc::{Sender, channel},
        },
        time::Instant,
    };

    use windows::{
        Win32::{
            Foundation::{E_FAIL, HWND},
            UI::WindowsAndMessaging::{
                CreateWindowExW, DispatchMessageW, ES_PASSWORD, ES_READONLY, GetMessageW, MSG,
                WINDOW_STYLE, WS_POPUP,
            },
        },
        core::{Error, HSTRING, w},
    };

    use super::*;

    const LIMIT: Duration = Duration::from_secs(5);

    /// A real edit control that is never shown and never gets the focus.
    /// Its thread answers to messages only if it is not `frozen`.
    fn hidden_edit(style: i32, text: &'static str, frozen: bool) -> isize {
        let (sender, window): (Sender<isize>, _) = channel();
        std::thread::spawn(move || {
            let style = WS_POPUP | WINDOW_STYLE(style.cast_unsigned());
            // SAFETY: the class is one of the system's, and the texts live
            // through the call.
            let window = unsafe {
                CreateWindowExW(
                    Default::default(),
                    w!("EDIT"),
                    &HSTRING::from(text),
                    style,
                    0,
                    0,
                    100,
                    20,
                    None,
                    None,
                    None,
                    None,
                )
            }
            .unwrap();
            sender.send(window.0 as isize).unwrap();
            if frozen {
                std::thread::sleep(Duration::from_secs(60));
            }
            let mut message = MSG::default();
            // SAFETY: `message` is valid for both calls.
            unsafe {
                while GetMessageW(&mut message, None, 0, 0).as_bool() {
                    DispatchMessageW(&message);
                }
            }
        });
        window.recv().unwrap()
    }

    fn read_window(window: isize, limit: Duration) -> std::result::Result<Field, FieldError> {
        read_element(limit, move |automation, properties| {
            // SAFETY: the interfaces are valid. A bad window is an error.
            unsafe { automation.ElementFromHandleBuildCache(HWND(window as _), properties) }
        })
    }

    #[test]
    fn the_text_of_an_editable_field_is_read() {
        let window = hidden_edit(0, "ação, coração", false);
        let field = read_window(window, LIMIT).unwrap();
        assert_eq!(field.control_type, "Edit");
        assert_eq!(
            field.content,
            Content::Editable {
                text: Some(FieldText("ação, coração".into()))
            }
        );
        assert_eq!(read_window(window, LIMIT).unwrap().identity, field.identity);
    }

    #[test]
    fn a_password_field_is_recognized() {
        let field = read_window(hidden_edit(ES_PASSWORD, "segredo", false), LIMIT).unwrap();
        assert_eq!(field.content, Content::Password);
    }

    #[test]
    fn a_read_only_field_does_not_take_text() {
        let field = read_window(hidden_edit(ES_READONLY, "texto", false), LIMIT).unwrap();
        assert_eq!(field.content, Content::NotEditable);
    }

    #[test]
    fn a_frozen_app_does_not_hold_the_reader() {
        let window = hidden_edit(0, "texto", true);
        let started = Instant::now();
        let result = read_window(window, Duration::from_millis(300));
        assert!(started.elapsed() < Duration::from_secs(1));
        assert_eq!(result, Err(FieldError::NotResponding));
    }

    #[test]
    fn a_field_is_read_right_after_another_app_froze() {
        let frozen = hidden_edit(0, "texto", true);
        let result = read_window(frozen, Duration::from_millis(100));
        assert_eq!(result, Err(FieldError::NotResponding));

        let window = hidden_edit(0, "depois", false);
        assert_eq!(
            read_window(window, LIMIT).unwrap().content,
            Content::Editable {
                text: Some(FieldText("depois".into()))
            }
        );
    }

    #[test]
    fn a_set_up_that_failed_is_tried_again_and_one_that_worked_is_kept() {
        let value = OnFirstUse::new();
        let failure = Error::from_hresult(E_FAIL);
        assert_eq!(value.get(|| Err(failure.clone())), Err(failure));
        assert_eq!(value.get(|| Ok(1)), Ok(1));
        assert_eq!(value.get(|| Ok(2)), Ok(1));
    }

    #[test]
    fn threads_that_need_it_at_the_same_time_wait_for_one_set_up() {
        let value = OnFirstUse::new();
        let set_ups = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    let result = value.get(|| {
                        set_ups.fetch_add(1, Ordering::SeqCst);
                        std::thread::sleep(Duration::from_millis(50));
                        Ok(1)
                    });
                    assert_eq!(result, Ok(1));
                });
            }
        });
        assert_eq!(set_ups.into_inner(), 1);
    }

    #[test]
    fn a_web_page_in_focus_is_not_an_editable_field() {
        let page = Signs {
            has_text: true,
            value_read_only: Some(true),
            ..Signs::default()
        };
        assert!(!page.editable());
        let nothing = Signs::default();
        assert!(!nothing.editable());
    }

    #[test]
    fn a_document_or_a_terminal_that_only_has_text_is_editable() {
        let document = Signs {
            has_text: true,
            ..Signs::default()
        };
        assert!(document.editable());
        let read_only_value = Signs {
            value_read_only: Some(true),
            text_read_only: Some(false),
            ..document
        };
        assert!(read_only_value.editable());
    }
}
