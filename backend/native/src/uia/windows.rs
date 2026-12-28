//! Synchronous COM access confined to a blocking worker. No hooks or polling.
use super::{Node, Surface, Tree};
use crate::watcher::Desktop;
use ::windows::Win32::{
    Foundation::HWND,
    System::{
        Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_MULTITHREADED,
        },
        Variant::VT_BOOL,
    },
    UI::Accessibility::*,
};

pub(crate) struct Foreground {
    pub apps: Desktop,
    pub focused_only: bool,
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        // SAFETY: only constructed on successful CoInitializeEx on this thread.
        unsafe { CoUninitialize() }
    }
}

// UIA normally substitutes false for an unsupported IsPassword property.
fn signal(element: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> Option<bool> {
    // SAFETY: the VARIANT is owned for the entire tagged read.
    unsafe {
        let value = element.GetCurrentPropertyValueEx(id, true).ok()?;
        if value.Anonymous.Anonymous.vt != VT_BOOL {
            return None;
        }
        bool::try_from(&value).ok()
    }
}

impl Tree for Foreground {
    fn scan(&self, current: &dyn Fn() -> bool) -> Option<(Surface, Vec<Node>)> {
        let (hwnd, surface) = self.apps.verified_window()?;
        if surface.afk || !current() {
            return None;
        }
        // SAFETY: HWND is borrowed from the verified foreground app. All COM
        // objects are released on this thread before the apartment guard drops.
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
            let _apartment = Apartment;
            let api: IUIAutomation =
                CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER).ok()?;
            let root = api.ElementFromHandle(HWND(hwnd)).ok()?;
            if root.CurrentProcessId().ok()? as u32 != surface.pid
                || root.CurrentControlType().ok()? != UIA_WindowControlTypeId
                || signal(&root, UIA_IsDialogPropertyId)?
                || signal(&root, UIA_IsPasswordPropertyId)?
                || !signal(&root, UIA_IsEnabledPropertyId)?
                || signal(&root, UIA_IsOffscreenPropertyId)?
            {
                return None;
            }
            let focused = api.GetFocusedElement().ok()?;
            if focused.CurrentProcessId().ok()? as u32 != surface.pid
                || signal(&focused, UIA_IsPasswordPropertyId)?
            {
                return None;
            }
            if !current() {
                return None;
            }
            let all = root
                .FindAll(TreeScope_Descendants, &api.CreateTrueCondition().ok()?)
                .ok()?;
            let length = all.Length().ok()?;
            if !(0..=4096).contains(&length) {
                return None;
            }
            let mut nodes = Vec::new();
            for index in 0..length {
                if !current() {
                    return None;
                }
                let item = all.GetElement(index).ok()?;
                if item.CurrentProcessId().ok()? as u32 != surface.pid {
                    return None;
                }
                let kind = item.CurrentControlType().ok()?;
                // Check every descendant, including nonfocused controls. Never
                // interpret a provider's unsupported signal as a negative.
                let dialog = signal(&item, UIA_IsDialogPropertyId)?;
                let password = signal(&item, UIA_IsPasswordPropertyId)?;
                if dialog
                    || kind == UIA_WindowControlTypeId
                    || (password && (self.focused_only || kind != UIA_ButtonControlTypeId))
                {
                    return None;
                }
                if kind != UIA_ButtonControlTypeId
                    || (self.focused_only && !api.CompareElements(&item, &focused).ok()?.as_bool())
                {
                    continue;
                }
                let automation_id = item.CurrentAutomationId().ok()?.to_string();
                nodes.push(Node {
                    pid: surface.pid,
                    automation_id,
                    control_type: "Button",
                    password: Some(password),
                    enabled: signal(&item, UIA_IsEnabledPropertyId),
                    offscreen: signal(&item, UIA_IsOffscreenPropertyId),
                    dialog: Some(dialog),
                });
            }
            if !current()
                || !api
                    .CompareElements(&focused, &api.GetFocusedElement().ok()?)
                    .ok()?
                    .as_bool()
                || self.apps.verified_window()? != (hwnd, Surface { ..surface })
            {
                return None;
            }
            Some((surface, nodes))
        }
    }
}
