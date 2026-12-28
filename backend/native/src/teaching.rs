//! Main-window IPC. Permission checks are duplicated here to fail closed if the
//! capability configuration changes. No listener, persistent event buffer or timer.
#[cfg(windows)]
use crate::uia;
use crate::{
    uia::{Resolution, Step, Target},
    watcher::Watcher,
};
use std::sync::Mutex;
#[cfg(windows)]
use tauri::Manager;
use tauri::{State, WebviewWindow};

const BLOCKED: &str = "Teaching unavailable or consent changed";

fn enabled() -> bool {
    std::env::var("PEBBLE_ENABLE_LIVE_TEACH").as_deref() == Ok("1") && operational()
}

fn operational() -> bool {
    match std::env::var("PEBBLE_KILL_SWITCH") {
        Err(std::env::VarError::NotPresent) => true,
        Ok(value) => value == "0",
        _ => false,
    }
}

#[tauri::command]
pub fn teach_start(
    window: WebviewWindow,
    state: State<'_, Mutex<Watcher>>,
    generation: String,
) -> Result<u64, String> {
    if window.label() != "main" || !cfg!(windows) {
        return Err(BLOCKED.into());
    }
    state
        .lock()
        .map_err(|_| BLOCKED)?
        .begin_teaching(&generation, enabled())
        .ok_or_else(|| BLOCKED.into())
}

#[tauri::command]
pub fn teach_stop(
    window: WebviewWindow,
    state: State<'_, Mutex<Watcher>>,
    session: u64,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err(BLOCKED.into());
    }
    state.lock().map_err(|_| BLOCKED)?.stop_teaching(session);
    Ok(())
}

#[cfg(target_os = "windows")]
fn observe<T>(
    window: WebviewWindow,
    generation: String,
    session: Option<u64>,
    inspect: impl FnOnce(&uia::windows::Foreground, &dyn Fn() -> bool) -> T,
) -> Option<T> {
    if window.label() != "main" {
        return None;
    }
    let state = window.state::<Mutex<Watcher>>();
    let lease = state.lock().ok()?.lease(&generation, session)?;
    // Never hold the watcher mutex during a COM call. Pause can revoke the
    // lease immediately even if a provider takes a long time to return.
    let current = || {
        operational()
            && (session.is_none() || enabled())
            && state.lock().is_ok_and(|watcher| watcher.current(&lease))
    };
    let tree = uia::windows::Foreground {
        apps: lease.apps,
        focused_only: session.is_some(),
    };
    let result = inspect(&tree, &current);
    current().then_some(result)
}

#[tauri::command]
pub async fn teach_capture(
    window: WebviewWindow,
    generation: String,
    session: u64,
) -> Option<Step> {
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            observe(window, generation, Some(session), |tree, current| {
                uia::capture(tree, current)
            })
        })
        .await
        .ok()
        .flatten()
        .flatten()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, generation, session);
        None
    }
}

#[tauri::command]
pub async fn resolve_semantic_target(
    window: WebviewWindow,
    generation: String,
    target: Target,
) -> Resolution {
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            observe(window, generation, None, |tree, current| {
                uia::resolve(tree, &target, current)
            })
        })
        .await
        .ok()
        .flatten()
        .unwrap_or(Resolution::Missing)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, generation, target);
        Resolution::Missing
    }
}
