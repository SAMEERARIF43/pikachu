mod companion;
mod security;
use companion::Companion;
use std::sync::atomic::Ordering;
use tauri::{
    menu::MenuBuilder, tray::TrayIconBuilder, AppHandle, Emitter, LogicalSize, Manager,
    PhysicalPosition, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

// Only explicit user actions may activate the main panel. The pet stays non-focusable.
fn open(app: &AppHandle, action: &str) {
    if let Some(panel) = app.get_webview_window("main") {
        let _ = panel.unminimize();
        let _ = panel.show();
        let _ = panel.set_focus();
        let _ = panel.emit_to("main", "panel", action);
    }
}

#[tauri::command]
fn launch(app: AppHandle) {
    open(&app, "launcher");
}

#[tauri::command]
fn dismiss(app: AppHandle) {
    if let Some(panel) = app.get_webview_window("main") {
        let _ = panel.hide();
    }
}

#[tauri::command]
fn pet_ready(app: AppHandle) {
    let _ = app.emit_to("main", "pet-ready", ());
}

#[tauri::command]
fn pet_mask(state: tauri::State<'_, Companion>, mask: Vec<u8>) -> Result<(), String> {
    companion::update_mask(&state, mask)
}

fn visibility(app: &AppHandle, show: bool) {
    if let Some(pet) = app.get_webview_window("pet") {
        let state = app.state::<Companion>();
        // The workspace webview may be suspended while its window is hidden.
        let result = if show {
            if let Ok(pos) = pet.outer_position() {
                let _ = companion::clamp(&pet, pos);
            }
            pet.show()
        } else {
            pet.hide()
        };
        if result.is_ok() {
            state.visible.store(show, Ordering::Relaxed);
        }
        let action = if show { "show-pet" } else { "hide-pet" };
        let _ = app.emit_to("main", "panel", action);
    }
}

#[tauri::command]
fn hide_pet(app: AppHandle) {
    visibility(&app, false);
}

#[tauri::command]
fn nudge(app: AppHandle, dx: i32, dy: i32) -> Result<(), String> {
    let pet = app.get_webview_window("pet").ok_or("Pet unavailable")?;
    let pos = pet.outer_position().map_err(|err| err.to_string())?;
    let target = PhysicalPosition::new(
        pos.x.saturating_add(dx.clamp(-80, 80)),
        pos.y.saturating_add(dy.clamp(-80, 80)),
    );
    companion::clamp(&pet, target).map_err(|err| err.to_string())
}

#[tauri::command]
fn configure_pet(app: AppHandle, size: String, hidden: bool, on_top: bool) -> Result<bool, String> {
    let pet = app.get_webview_window("pet").ok_or("Pet unavailable")?;
    let side: f64 = match size.as_str() {
        "small" => 88., "medium" => 128., "large" => 180.,
        _ => return Err("Unknown size".into()),
    };
    let update = || -> tauri::Result<()> {
        if hidden {
            pet.hide()?;
        }
        pet.set_size(LogicalSize::new(side, side))?;
        pet.set_always_on_top(on_top)?;
        companion::clamp(&pet, pet.outer_position()?)?;
        if !hidden {
            pet.show()?;
        }
        Ok(())
    };
    update().map_err(|err| err.to_string())?;
    let state = app.state::<Companion>();
    state.visible.store(!hidden, Ordering::Relaxed);
    Ok(state.shortcut_unavailable.load(Ordering::Relaxed))
}

pub fn run() {
    tauri::Builder::default()
        .manage(Companion::default())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            launch, dismiss, configure_pet, nudge, pet_ready, pet_mask, hide_pet,
            security::credential, security::open_google_consent
        ])
        .setup(|app| {
            let menu = MenuBuilder::new(app)
                .text("reopen", "Reopen")
                .text("visibility", "Hide/Show Pet")
                .text("plain", "Plain Icon Mode")
                .text("active", "Active Jobs")
                .separator()
                .text("quit", "Quit")
                .build()?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().ok_or("Missing Pebble icon")?.clone())
                .tooltip("Pebble")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "quit" => {
                        if let Some(pet) = app.get_webview_window("pet") {
                            companion::save(&pet);
                        }
                        let _ = app.global_shortcut().unregister_all();
                        app.exit(0);
                    }
                    "visibility" => {
                        let visible = app.state::<Companion>().visible.load(Ordering::Relaxed);
                        visibility(app, !visible);
                    }
                    "active" => open(app, "active"),
                    "reopen" => open(app, "reopen"),
                    key => { let _ = app.emit_to("main", "panel", key); }
                })
                .build(app)?;
            if app.global_shortcut().on_shortcut("CommandOrControl+Shift+Space", |app, _, e| {
                if e.state == ShortcutState::Pressed { open(app, "launcher"); }
            }).is_err() {
                eprintln!("Launcher shortcut unavailable, use the tray instead");
            }
            if app.global_shortcut().on_shortcut("Ctrl+Shift+P", |app, _, e| {
                if e.state == ShortcutState::Pressed { visibility(app, true); }
            }).is_err() {
                app.state::<Companion>().shortcut_unavailable.store(true, Ordering::Relaxed);
            }
            if let Some(pet) = app.get_webview_window("pet") {
                companion::start(pet);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label() == "pet" {
                    visibility(window.app_handle(), false);
                } else {
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Pebble desktop failed to start");
}
