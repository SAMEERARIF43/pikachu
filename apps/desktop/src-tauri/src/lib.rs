mod security;
use tauri::{
    menu::MenuBuilder, tray::TrayIconBuilder, AppHandle, Emitter, LogicalSize, Manager,
    PhysicalPosition, WebviewWindow, WindowEvent,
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

fn clamp(pet: &WebviewWindow, dx: i32, dy: i32) -> tauri::Result<()> {
    let position = pet.outer_position()?;
    let size = pet.outer_size()?;
    let monitor = match pet.current_monitor()? {
        Some(current) => Some(current),
        None => pet.primary_monitor()?,
    };
    let Some(monitor) = monitor else {
        return Ok(());
    };
    let area = monitor.work_area();
    let left = area.position.x;
    let top = area.position.y;
    let x = position.x.saturating_add(dx).clamp(left,
        left + area.size.width.saturating_sub(size.width) as i32);
    let y = position.y.saturating_add(dy).clamp(top,
        top + area.size.height.saturating_sub(size.height) as i32);
    if x != position.x || y != position.y {
        pet.set_position(PhysicalPosition::new(x, y))?;
    }
    Ok(())
}

#[tauri::command]
fn nudge(app: AppHandle, dx: i32, dy: i32) -> Result<(), String> {
    let pet = app.get_webview_window("pet").ok_or("Pet unavailable")?;
    clamp(&pet, dx.clamp(-80, 80), dy.clamp(-80, 80)).map_err(|err| err.to_string())
}

#[tauri::command]
fn configure_pet(app: AppHandle, size: String, hidden: bool, on_top: bool) -> Result<(), String> {
    let pet = app.get_webview_window("pet").ok_or("Pet unavailable")?;
    let side: f64 = match size.as_str() {
        "small" => 88., "medium" => 128., "large" => 180.,
        _ => return Err("Unknown size".into()),
    };
    let update = || -> tauri::Result<()> {
        pet.set_size(LogicalSize::new(side, side))?;
        pet.set_always_on_top(on_top)?;
        clamp(&pet, 0, 0)?;
        if hidden { pet.hide() } else { pet.show() }
    };
    update().map_err(|err| err.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _, event| {
                if event.state == ShortcutState::Pressed { open(app, "launcher"); }
            }).build())
        .invoke_handler(tauri::generate_handler![launch, dismiss, configure_pet, nudge, security::credential, security::open_google_consent])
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
                    "quit" => app.exit(0),
                    "active" => open(app, "active"),
                    "reopen" => open(app, "reopen"),
                    key => { let _ = app.emit_to("main", "panel", key); }
                })
                .build(app)?;
            if let Err(err) = app.global_shortcut().register("CommandOrControl+Shift+Space") {
                eprintln!("Shortcut unavailable, use the tray instead: {err}");
            }
            if let Some(pet) = app.get_webview_window("pet") {
                let handle = pet.clone();
                pet.on_window_event(move |event| {
                    if matches!(event, WindowEvent::Moved(_) | WindowEvent::ScaleFactorChanged { .. }) {
                        let _ = clamp(&handle, 0, 0);
                    }
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("Pebble desktop failed to start");
}
