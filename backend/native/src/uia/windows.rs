//! Synchronous COM access confined to a blocking worker. No hooks or polling.
use super::{Node, Surface, Tree};
use crate::watcher::Desktop;
use ::windows::Win32::{
    Foundation::{HWND, RECT},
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

// A Window-kind descendant is an embedded island only when it is a window
// control type carrying no native handle, no dialog or password signal, and
// no visible surface of its own; it cannot present or obscure a real window.
fn island_host(
    kind: UIA_CONTROLTYPE_ID,
    hwnd: HWND,
    dialog: Option<bool>,
    password: bool,
    offscreen: bool,
    rect: RECT,
) -> bool {
    kind == UIA_WindowControlTypeId
        && hwnd.0.is_null()
        && dialog != Some(true)
        && !password
        && (offscreen || (rect.right == rect.left && rect.bottom == rect.top))
}

// XAML flyout anchors (tab-strip "Pop-up" hosts) are windowless, non-dialog,
// visible surfaces whose subtree holds only inert content. They are allowed
// only when nothing inside them can present an interactive or sensitive
// control; every descendant is still vetted individually by the flat scan.
fn inert_popup(api: &IUIAutomation, item: &IUIAutomationElement) -> bool {
    // SAFETY: same COM apartment and borrowed elements as the enclosing scan;
    // all returned objects are released before this function returns.
    unsafe {
        const INTERACTIVE: &[UIA_CONTROLTYPE_ID] = &[
            UIA_ButtonControlTypeId,
            UIA_EditControlTypeId,
            UIA_DocumentControlTypeId,
            UIA_MenuItemControlTypeId,
            UIA_MenuBarControlTypeId,
            UIA_ListItemControlTypeId,
            UIA_DataItemControlTypeId,
            UIA_TabItemControlTypeId,
            UIA_ComboBoxControlTypeId,
            UIA_HyperlinkControlTypeId,
            UIA_WindowControlTypeId,
        ];
        let Ok(condition) = api.CreateTrueCondition() else {
            return false;
        };
        let Ok(all) = item.FindAll(TreeScope_Descendants, &condition) else {
            return false;
        };
        let Ok(length) = all.Length() else {
            return false;
        };
        if length > 256 {
            return false;
        }
        for index in 0..length {
            let Ok(child) = all.GetElement(index) else {
                return false;
            };
            let Ok(kind) = child.CurrentControlType() else {
                return false;
            };
            if INTERACTIVE.contains(&kind) {
                return false;
            }
        }
        true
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
                // Window-kind descendants are vetted separately: a windowless,
                // non-dialog host with no surface of its own (XAML content
                // island) or only inert flyout content cannot present or
                // obscure a real window. Every real window still fails closed.
                if kind == UIA_WindowControlTypeId {
                    let hwnd = item.CurrentNativeWindowHandle().ok()?;
                    if hwnd.0.is_null() {
                        // XAML hosts may not implement IsDialog at all; only an
                        // explicit true vetoes. IsPassword unsupported reads as
                        // false, matching UIA's own substitution. Every other
                        // signal stays fail-closed: unreadable means denied.
                        let dialog = signal(&item, UIA_IsDialogPropertyId);
                        let password =
                            signal(&item, UIA_IsPasswordPropertyId).unwrap_or(false);
                        let offscreen = signal(&item, UIA_IsOffscreenPropertyId)?;
                        let rect = item.CurrentBoundingRectangle().ok()?;
                        if island_host(kind, hwnd, dialog, password, offscreen, rect)
                            || (dialog != Some(true) && !password && inert_popup(&api, &item))
                        {
                            continue;
                        }
                    }
                    return None;
                }
                // Check every descendant, including nonfocused controls. Never
                // interpret a provider's unsupported signal as a negative.
                let dialog = signal(&item, UIA_IsDialogPropertyId)?;
                // UIA substitutes false for an unsupported IsPassword property;
                // only an explicit true can veto here.
                let password = signal(&item, UIA_IsPasswordPropertyId).unwrap_or(false);
                if dialog || (password && (self.focused_only || kind != UIA_ButtonControlTypeId)) {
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

#[cfg(test)]
mod tests {
    use super::*;

    const NO_HWND: HWND = HWND(std::ptr::null_mut());
    const SOME_HWND: HWND = HWND(1usize as *mut std::ffi::c_void);
    const EMPTY: RECT = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    const VISIBLE: RECT = RECT {
        left: 0,
        top: 0,
        right: 100,
        bottom: 100,
    };

    #[test]
    fn hwnd_less_offscreen_window_descendant_is_an_embedded_island() {
        // XAML content islands expose ControlType.Window with no HWND, no
        // dialog/password signal and no surface; they are skipped so a catalog
        // Button elsewhere in the tree can still capture.
        assert!(island_host(
            UIA_WindowControlTypeId,
            NO_HWND,
            Some(false),
            false,
            true,
            EMPTY
        ));
        // A zero-area rect alone also proves there is no visible surface.
        assert!(island_host(
            UIA_WindowControlTypeId,
            NO_HWND,
            Some(false),
            false,
            false,
            EMPTY
        ));
        // XAML islands may not implement IsDialog; unsupported is not true.
        assert!(island_host(
            UIA_WindowControlTypeId,
            NO_HWND,
            None,
            false,
            true,
            EMPTY
        ));
    }

    #[test]
    fn window_descendant_with_hwnd_still_fails_closed() {
        // Popups, dialogs and separate-root windows always carry an HWND.
        assert!(!island_host(
            UIA_WindowControlTypeId,
            SOME_HWND,
            Some(false),
            false,
            true,
            EMPTY
        ));
        // Non-window kinds are never treated as island hosts.
        assert!(!island_host(
            UIA_ButtonControlTypeId,
            NO_HWND,
            Some(false),
            false,
            true,
            EMPTY
        ));
        assert!(!island_host(
            UIA_PaneControlTypeId,
            NO_HWND,
            Some(false),
            false,
            true,
            EMPTY
        ));
    }

    #[test]
    fn windowless_dialog_or_visible_window_still_fails_closed() {
        // A hwnd-less Window reporting a dialog signal is not an island.
        assert!(!island_host(
            UIA_WindowControlTypeId,
            NO_HWND,
            Some(true),
            false,
            true,
            EMPTY
        ));
        // A hwnd-less Window with a password signal is not an island.
        assert!(!island_host(
            UIA_WindowControlTypeId,
            NO_HWND,
            Some(false),
            true,
            true,
            EMPTY
        ));
        // A hwnd-less Window with a visible surface is not an island.
        assert!(!island_host(
            UIA_WindowControlTypeId,
            NO_HWND,
            Some(false),
            false,
            false,
            VISIBLE
        ));
        // Unsupported IsDialog never rescues a visible surface.
        assert!(!island_host(
            UIA_WindowControlTypeId,
            NO_HWND,
            None,
            false,
            false,
            VISIBLE
        ));
    }
}
