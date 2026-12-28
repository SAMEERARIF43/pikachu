//! One-shot observations only. Never read UIA Name, Value, text or geometry.
//! A target's path is a canonical static label, never provider-supplied prose.
use serde::{Deserialize, Serialize};

#[cfg(test)]
mod tests;
#[cfg(target_os = "windows")]
pub(crate) mod windows;

pub(crate) const NOTEPAD: &str = "Microsoft.WindowsNotepad_8wekyb3d8bbwe";
pub(crate) const PAINT: &str = "Microsoft.Paint_8wekyb3d8bbwe";

#[derive(PartialEq)]
pub(crate) struct Surface {
    pub package: &'static str,
    pub pid: u32,
    pub risks: [Option<bool>; 4],
    pub afk: bool,
}

pub(crate) fn clear(risks: [Option<bool>; 4]) -> bool {
    risks == [Some(false); 4]
}

// Only primary editor windows, never dialogs, owned popups, browsers, or
// display-protected surfaces. Missing display-affinity evidence is a denial.
pub(crate) fn window_allowed(
    package: &str,
    class: &str,
    protected: Option<bool>,
    owned: bool,
) -> bool {
    matches!(
        (package, class),
        (NOTEPAD, "Notepad") | (PAINT, "MSPaintApp")
    ) && protected == Some(false)
        && !owned
}

#[derive(Clone)]
pub(crate) struct Node {
    pid: u32,
    automation_id: String,
    control_type: &'static str,
    password: Option<bool>,
    enabled: Option<bool>,
    offscreen: Option<bool>,
    dialog: Option<bool>,
}

// The interface has no action patterns. None means an incomplete or unsafe scan.
pub(crate) trait Tree {
    fn scan(&self, current: &dyn Fn() -> bool) -> Option<(Surface, Vec<Node>)>;
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Target {
    app_id: String,
    control_type: String,
    automation_id: String,
    name_path: Vec<String>,
    is_password: bool,
    protected: bool,
}

#[derive(Serialize)]
pub struct Step {
    target: Target,
    // Observing focus is not evidence that a control was invoked or edited.
    action: &'static str,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Resolution {
    Resolved,
    Missing,
    Ambiguous,
}

// Fixed app-specific controls only. Extend after Windows hardware review.
fn catalog(package: &str, kind: &str, id: &str) -> Option<&'static str> {
    match (package, kind, id) {
        (NOTEPAD, "Button", "SettingsButton") => Some("Settings"),
        (NOTEPAD, "Button", "AddButton") => Some("New tab"),
        (PAINT, "Button", "ZoomInButton") => Some("Zoom in"),
        (PAINT, "Button", "ZoomOutButton") => Some("Zoom out"),
        _ => None,
    }
}

fn identity(surface: &Surface, node: &Node) -> Option<Target> {
    if surface.pid == 0 || node.pid != surface.pid || surface.afk || !clear(surface.risks) {
        return None;
    }
    let name = catalog(surface.package, node.control_type, &node.automation_id)?;
    Some(Target {
        app_id: surface.package.into(),
        control_type: node.control_type.into(),
        automation_id: node.automation_id.clone(),
        name_path: vec![name.into()],
        is_password: false,
        protected: false,
    })
}

fn sanitize(surface: &Surface, node: &Node) -> Option<Target> {
    if node.password != Some(false)
        || node.dialog != Some(false)
        || node.enabled != Some(true)
        || node.offscreen != Some(false)
    {
        return None;
    }
    identity(surface, node)
}

pub(crate) fn capture(tree: &impl Tree, current: &dyn Fn() -> bool) -> Option<Step> {
    if !current() {
        return None;
    }
    let (surface, nodes) = tree.scan(current)?;
    let [node] = nodes.as_slice() else {
        return None;
    };
    let target = sanitize(&surface, node)?;
    current().then_some(Step {
        target,
        action: "focus",
    })
}

pub(crate) fn resolve(tree: &impl Tree, target: &Target, current: &dyn Fn() -> bool) -> Resolution {
    if !current() || target.is_password || target.protected {
        return Resolution::Missing;
    }
    let Some(name) = catalog(&target.app_id, &target.control_type, &target.automation_id) else {
        return Resolution::Missing;
    };
    if target.name_path != [name] {
        return Resolution::Missing;
    }
    let Some((surface, nodes)) = tree.scan(current) else {
        return Resolution::Missing;
    };
    if !current()
        || nodes.len() > 4096
        || nodes
            .iter()
            .any(|n| n.pid != surface.pid || n.dialog != Some(false) || n.password.is_none())
    {
        return Resolution::Missing;
    }
    // Count before filtering protection. A protected duplicate cannot make a match unique.
    let mut matches = nodes
        .iter()
        .filter(|n| identity(&surface, n).as_ref() == Some(target));
    match (matches.next(), matches.next()) {
        (Some(_), Some(_)) => Resolution::Ambiguous,
        (Some(node), None)
            if sanitize(&surface, node).is_some()
                && nodes.iter().all(|n| n.password == Some(false)) =>
        {
            Resolution::Resolved
        }
        _ => Resolution::Missing,
    }
}

#[derive(Default)]
pub(crate) struct Session(Option<u64>);
impl Session {
    pub fn start(&mut self, enabled: bool, consent: bool) -> Option<u64> {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(1);
        if !enabled || !consent || self.0.is_some() {
            return None;
        }
        let id = NEXT
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |v| v.checked_add(1))
            .ok()?;
        self.0 = Some(id);
        self.0
    }
    pub fn active(&self, id: u64) -> bool {
        self.0 == Some(id)
    }
    pub fn stop(&mut self) {
        self.0 = None;
    }
}
