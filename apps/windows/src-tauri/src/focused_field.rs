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
        Foundation::HWND,
        System::{
            Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoIncrementMTAUsage, SAFEARRAY},
            Ole::{SafeArrayDestroy, SafeArrayGetElement, SafeArrayGetUBound},
            Variant::VARIANT,
        },
        UI::Accessibility::{
            CUIAutomation8, IUIAutomation2, IUIAutomationCacheRequest, IUIAutomationElement,
            IUIAutomationTextPattern, IUIAutomationTextRange, IUIAutomationValuePattern,
            TextPatternRangeEndpoint_End, TextPatternRangeEndpoint_Start, TextUnit_Character,
            TreeScope_Subtree, UIA_CONTROLTYPE_ID, UIA_ClassNamePropertyId,
            UIA_ControlTypePropertyId, UIA_DocumentControlTypeId, UIA_E_TIMEOUT,
            UIA_EditControlTypeId, UIA_HasKeyboardFocusPropertyId, UIA_IsPasswordPropertyId,
            UIA_IsReadOnlyAttributeId, UIA_ProcessIdPropertyId, UIA_TextPatternId,
            UIA_ValuePatternId,
        },
    },
    core::Result,
};

use crate::{
    desktop,
    insertion::{Content, Field, FieldError, FieldText},
    threads::{self, ThreadName},
    web_content,
};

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

/// What has the focus in a WinUI 3 app when it is in the web content that the
/// app shows. Windows sees no further than this.
const WEB_CONTENT_HOST: &str = "Microsoft.UI.Content.DesktopChildSiteBridge";

/// Returns at most `limit` later, whatever the target app does.
pub fn read(limit: Duration) -> std::result::Result<Field, FieldError> {
    within(limit, || {
        let reader = Reader::new()?;
        let element = reader.focused()?;
        let field = describe(&element)?;
        let host = Host {
            reader: &reader,
            element: &element,
            field: &field,
        };
        Ok(field_in_web_content(&field, &host).unwrap_or(field))
    })
}

fn within(
    limit: Duration,
    read: impl FnOnce() -> Result<Field> + Send + 'static,
) -> std::result::Result<Field, FieldError> {
    let (sender, result) = channel();
    threads::spawn(ThreadName::FIELD_READER, move || {
        // It only fails if the time was over and nobody waits any more.
        let _ = sender.send(read());
    })
    .map_err(FieldError::Failed)?;
    match result.recv_timeout(limit) {
        Ok(Ok(field)) => Ok(field),
        Ok(Err(error)) if error.code().0.cast_unsigned() == UIA_E_TIMEOUT => {
            Err(FieldError::NotResponding)
        }
        Ok(Err(error)) => Err(FieldError::Failed(error.into())),
        Err(_) => Err(FieldError::NotResponding),
    }
}

/// Finds elements, with what must be known of each before its text is read.
struct Reader {
    automation: IUIAutomation2,
    properties: IUIAutomationCacheRequest,
}

impl Reader {
    fn new() -> Result<Self> {
        Self::with(automation()?)
    }

    fn with(automation: IUIAutomation2) -> Result<Self> {
        // SAFETY: the interfaces stay in this thread.
        unsafe {
            // The value is left out: it would bring the text of a password field.
            let properties = automation.CreateCacheRequest()?;
            properties.AddProperty(UIA_IsPasswordPropertyId)?;
            properties.AddProperty(UIA_ControlTypePropertyId)?;
            properties.AddProperty(UIA_ClassNamePropertyId)?;
            properties.AddProperty(UIA_ProcessIdPropertyId)?;
            Ok(Self {
                automation,
                properties,
            })
        }
    }

    fn focused(&self) -> Result<IUIAutomationElement> {
        // SAFETY: both interfaces are valid for the call.
        unsafe {
            self.automation
                .GetFocusedElementBuildCache(&self.properties)
        }
    }
}

/// `element` comes from a `Reader`.
fn describe(element: &IUIAutomationElement) -> Result<Field> {
    // SAFETY: the interface is valid, and belongs to this thread.
    unsafe {
        let control_type = element.CachedControlType()?;
        Ok(Field {
            identity: runtime_id(element)?,
            control_type: control_type_name(control_type),
            class_name: element.CachedClassName()?.to_string(),
            content: if element.CachedIsPassword()?.as_bool() {
                Content::Password
            } else {
                content(element, control_type)
            },
        })
    }
}

/// The web content that the app in front may have, as seen by the choice of a
/// field in it.
trait WebContent {
    type Page;
    type Element;
    fn pages(&self) -> Result<Vec<Self::Page>>;
    /// The element of the page that has the focus of the keyboard, if any. A
    /// page may keep one even when it is not the one in use.
    fn focused_in(&self, page: Self::Page) -> Result<Option<Self::Element>>;
    /// Whether the element is a whole page, and not a field in it.
    fn is_document(&self, element: &Self::Element) -> Result<bool>;
    fn read(&self, element: Self::Element) -> Result<Field>;
    /// Whether Windows still gives the focus to the host.
    fn host_has_focus(&self) -> Result<bool>;
}

/// The element inside of web content that has the focus, when Windows only says
/// that it is in `focused`, its host. `None` at the smallest doubt about which
/// one it is: the text would go to the wrong place.
fn field_in_web_content(focused: &Field, web: &impl WebContent) -> Option<Field> {
    if focused.class_name != WEB_CONTENT_HOST || focused.content != Content::NotEditable {
        return None;
    }
    let mut with_focus = None;
    for page in web.pages().ok()? {
        if let Some(element) = web.focused_in(page).ok()?
            && with_focus.replace(element).is_some()
        {
            return None;
        }
    }
    let element = with_focus?;
    if web.is_document(&element).ok()? {
        return None;
    }
    let field = web.read(element).ok()?;
    // The search took a while, and the focus may now be in another part of the
    // app, while the page still tells of its own.
    web.host_has_focus().ok()?.then_some(field)
}

/// The host of web content in the app that has the focus.
struct Host<'a> {
    reader: &'a Reader,
    element: &'a IUIAutomationElement,
    field: &'a Field,
}

impl WebContent for Host<'_> {
    type Page = HWND;
    type Element = IUIAutomationElement;

    fn pages(&self) -> Result<Vec<HWND>> {
        // SAFETY: the interface is valid, and belongs to this thread.
        let host = unsafe { self.element.CachedProcessId()? }.cast_unsigned();
        let in_front =
            desktop::foreground().and_then(|window| desktop::process_of(HWND(window.0 as _)));
        if in_front != Some(host) {
            return Ok(vec![]);
        }
        web_content::pages_of(host)
    }

    fn focused_in(&self, page: HWND) -> Result<Option<IUIAutomationElement>> {
        let Reader {
            automation,
            properties,
        } = self.reader;
        // SAFETY: the interfaces are valid. A window that is gone is an error.
        let found = unsafe {
            let has_focus = automation
                .CreatePropertyCondition(UIA_HasKeyboardFocusPropertyId, &VARIANT::from(true))?;
            automation.ElementFromHandle(page)?.FindFirstBuildCache(
                TreeScope_Subtree,
                &has_focus,
                properties,
            )
        };
        match found {
            Ok(element) => Ok(Some(element)),
            // Finding nothing is a success that comes without an element.
            Err(error) if error.code().is_ok() => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn is_document(&self, element: &IUIAutomationElement) -> Result<bool> {
        // SAFETY: the interface is valid, and belongs to this thread.
        Ok(unsafe { element.CachedControlType()? } == UIA_DocumentControlTypeId)
    }

    fn read(&self, element: IUIAutomationElement) -> Result<Field> {
        describe(&element)
    }

    fn host_has_focus(&self) -> Result<bool> {
        Ok(runtime_id(&self.reader.focused()?)? == self.field.identity)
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
    Content::Editable { text }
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

fn read_text(text: &IUIAutomationTextPattern) -> Result<FieldText> {
    // SAFETY: the interfaces are valid, and belong to this thread.
    unsafe {
        let whole = text.DocumentRange()?.GetText(MAX_CHARS)?;
        if whole.len() < MAX_CHARS as usize {
            return Ok(FieldText::whole(whole.to_string()));
        }
        let range = cursor(text)?;
        let before = range.Clone()?;
        before.MoveEndpointByRange(
            TextPatternRangeEndpoint_End,
            &range,
            TextPatternRangeEndpoint_Start,
        )?;
        before.MoveEndpointByUnit(
            TextPatternRangeEndpoint_Start,
            TextUnit_Character,
            -CHARS_AROUND_CURSOR,
        )?;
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
        Ok(FieldText {
            text: range.GetText(MAX_CHARS)?.to_string(),
            before_cursor: Some(before.GetText(MAX_CHARS)?.to_string()),
        })
    }
}

/// The selection, which is empty when there is only a cursor.
fn cursor(text: &IUIAutomationTextPattern) -> Result<IUIAutomationTextRange> {
    // SAFETY: the interface is valid. Without a selection, `GetElement` fails.
    unsafe { text.GetSelection()?.GetElement(0) }
}

fn read_value(value: &IUIAutomationValuePattern) -> Result<FieldText> {
    // SAFETY: the interface is valid, and belongs to this thread.
    let value = unsafe { value.CurrentValue()? }.to_string();
    let text: String = value.chars().take(MAX_CHARS as usize).collect();
    Ok(FieldText::whole(text))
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
            new_automation()
        })
        .map(|automation| automation.0)
}

/// Ready for many threads at once. This thread must be in an apartment.
fn new_automation() -> Result<Automation> {
    // SAFETY: the interface is valid, and only this thread has it for now.
    unsafe {
        let automation: IUIAutomation2 =
            CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)?;
        // So that an abandoned thread ends too.
        automation.SetConnectionTimeout(CALL_LIMIT_MS)?;
        automation.SetTransactionTimeout(CALL_LIMIT_MS)?;
        // The first use sets up more than it seems, and others at the
        // same time would fail.
        automation.GetRootElement()?;
        // UI Automation prepares the first request without a lock. A second
        // thread that asks for one meanwhile crashes the whole app.
        automation.CreateCacheRequest()?;
        Ok(Automation(automation))
    }
}

#[cfg(test)]
mod tests {
    use std::{
        cell::Cell,
        sync::{
            Barrier,
            atomic::{AtomicUsize, Ordering},
            mpsc::{Sender, channel},
        },
    };

    use windows::{
        Win32::{
            Foundation::{E_FAIL, LPARAM, WPARAM},
            UI::{
                Controls::EM_SETSEL,
                WindowsAndMessaging::{
                    CreateWindowExW, DispatchMessageW, ES_PASSWORD, ES_READONLY, GetMessageW, MSG,
                    SendMessageW, WINDOW_STYLE, WS_POPUP,
                },
            },
        },
        core::{Error, HSTRING, w},
    };

    use super::*;
    use crate::threads::tests::{is_alone, run_alone};

    const LIMIT: Duration = Duration::from_secs(5);

    /// A real edit control that is never shown and never gets the focus.
    /// Its thread answers to messages only if it is not `frozen`.
    #[expect(clippy::disallowed_methods, reason = "a thread of the test")]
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
        within(limit, move || {
            let reader = Reader::new()?;
            // SAFETY: the interfaces are valid. A bad window is an error.
            let element = unsafe {
                reader
                    .automation
                    .ElementFromHandleBuildCache(HWND(window as _), &reader.properties)
            }?;
            describe(&element)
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
                text: Some(FieldText::whole("ação, coração"))
            }
        );
        assert_eq!(read_window(window, LIMIT).unwrap().identity, field.identity);
    }

    #[test]
    fn a_long_field_is_read_around_the_cursor() {
        let before = "antes ".repeat(2_000);
        let after = "depois ".repeat(2_000);
        let text: &'static str = format!("{before}{after}").leak();
        let window = hidden_edit(0, text, false);
        let cursor = before.len();
        // SAFETY: no memory is involved. It selects nothing, at the cursor.
        unsafe {
            SendMessageW(
                HWND(window as _),
                EM_SETSEL,
                Some(WPARAM(cursor)),
                Some(LPARAM(cursor as isize)),
            );
        }
        let field = read_window(window, LIMIT).unwrap();
        let Content::Editable { text: Some(read) } = field.content else {
            panic!("{field:?}");
        };
        assert_eq!(read.text, text[cursor - 2_000..cursor + 2_000]);
        assert_eq!(
            read.before_cursor.as_deref(),
            Some(&before[cursor - 2_000..])
        );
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
        let (_still_frozen, answer) = channel::<()>();
        let result = within(Duration::from_millis(300), move || {
            // Whoever waits for it gets this failure, and not the limit.
            let _ = answer.recv_timeout(Duration::from_secs(20));
            Err(E_FAIL.into())
        });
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
                text: Some(FieldText::whole("depois"))
            }
        );
    }

    #[test]
    fn the_first_reads_may_come_at_the_same_time() {
        // UI Automation would crash the whole process.
        run_alone("focused_field::tests::begins_many_reads_at_the_same_time");
    }

    #[test]
    #[ignore = "the test above runs it"]
    fn begins_many_reads_at_the_same_time() {
        if !is_alone() {
            return;
        }
        // For the apartment.
        automation().unwrap();
        for _ in 0..200 {
            let automation = new_automation().unwrap();
            let start = Barrier::new(8);
            std::thread::scope(|scope| {
                for _ in 0..8 {
                    let automation = automation.clone();
                    let start = &start;
                    scope.spawn(move || {
                        // All of it, and not only its interface, which is not `Send`.
                        let automation = automation;
                        start.wait();
                        assert!(Reader::with(automation.0).is_ok());
                    });
                }
            });
        }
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

    /// Pages by number. Its elements are the fields themselves.
    struct FakeWeb {
        pages: Result<Vec<Result<Option<Field>>>>,
        read_fails: bool,
        host_has_focus: Result<bool>,
        asked: Cell<bool>,
    }

    impl WebContent for FakeWeb {
        type Page = usize;
        type Element = Field;

        fn pages(&self) -> Result<Vec<usize>> {
            self.asked.set(true);
            self.pages.clone().map(|pages| (0..pages.len()).collect())
        }

        fn focused_in(&self, page: usize) -> Result<Option<Field>> {
            self.pages.clone()?[page].clone()
        }

        fn is_document(&self, element: &Field) -> Result<bool> {
            Ok(element.control_type == "Document")
        }

        fn read(&self, element: Field) -> Result<Field> {
            assert_ne!(element.control_type, "Document", "its text is not needed");
            if self.read_fails {
                return Err(E_FAIL.into());
            }
            Ok(element)
        }

        fn host_has_focus(&self) -> Result<bool> {
            self.host_has_focus.clone()
        }
    }

    fn web(pages: Vec<Result<Option<Field>>>) -> FakeWeb {
        FakeWeb {
            pages: Ok(pages),
            read_fails: false,
            host_has_focus: Ok(true),
            asked: Cell::new(false),
        }
    }

    fn field(id: i32, control_type: &str, class_name: &str, content: Content) -> Field {
        Field {
            identity: vec![id],
            control_type: control_type.into(),
            class_name: class_name.into(),
            content,
        }
    }

    fn host() -> Field {
        field(1, "Pane", WEB_CONTENT_HOST, Content::NotEditable)
    }

    fn message_box(id: i32) -> Field {
        let text = Some(FieldText::whole("mensagem"));
        field(id, "Edit", "", Content::Editable { text })
    }

    #[test]
    fn the_only_field_with_focus_in_the_web_content_is_the_one() {
        let one = web(vec![Ok(None), Ok(Some(message_box(7))), Ok(None)]);
        assert_eq!(field_in_web_content(&host(), &one), Some(message_box(7)));
    }

    #[test]
    fn a_password_field_in_the_web_content_is_still_a_password_field() {
        let password = field(7, "Edit", "", Content::Password);
        let page = web(vec![Ok(Some(password.clone()))]);
        assert_eq!(field_in_web_content(&host(), &page), Some(password));
    }

    #[test]
    fn web_content_is_only_looked_for_behind_its_host() {
        let page = web(vec![Ok(Some(message_box(7)))]);
        for focused in [
            field(1, "Button", "Button", Content::NotEditable),
            field(1, "Edit", WEB_CONTENT_HOST, message_box(1).content),
            field(1, "Edit", WEB_CONTENT_HOST, Content::Password),
        ] {
            assert_eq!(field_in_web_content(&focused, &page), None);
        }
        assert!(!page.asked.get());
    }

    #[test]
    fn at_any_doubt_the_host_stays_not_editable() {
        let found = || Ok(Some(message_box(7)));
        let failed = || Err(E_FAIL.into());
        let document = field(7, "Document", "", message_box(7).content);
        for (doubt, web) in [
            ("no page", web(vec![])),
            ("no focus in any page", web(vec![Ok(None), Ok(None)])),
            (
                "two with focus",
                web(vec![found(), Ok(Some(message_box(8)))]),
            ),
            ("a document", web(vec![Ok(Some(document))])),
            ("a page that fails first", web(vec![failed(), found()])),
            ("a page that fails last", web(vec![found(), failed()])),
            (
                "pages that cannot be listed",
                FakeWeb {
                    pages: failed().map(|_: Option<Field>| vec![]),
                    ..web(vec![])
                },
            ),
            (
                "a field that cannot be read",
                FakeWeb {
                    read_fails: true,
                    ..web(vec![found()])
                },
            ),
            (
                "a focus that left the host",
                FakeWeb {
                    host_has_focus: Ok(false),
                    ..web(vec![found()])
                },
            ),
            (
                "a focus that is not known any more",
                FakeWeb {
                    host_has_focus: failed().map(|_: Option<Field>| true),
                    ..web(vec![found()])
                },
            ),
        ] {
            assert_eq!(field_in_web_content(&host(), &web), None, "{doubt}");
        }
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
