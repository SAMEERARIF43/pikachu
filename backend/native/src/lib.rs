mod companion;
mod emergency;
use companion::Companion;
use std::sync::atomic::Ordering;
mod placement;
mod security;
mod watcher;
mod uia;
mod teaching;
#[cfg(target_os = "linux")]
use gtk::{gdk, gio, prelude::*};
use placement::{Area, Point};
use std::{
    path::PathBuf,
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{
    menu::MenuBuilder, tray::TrayIconBuilder, AppHandle, Emitter, LogicalSize, Manager,
    PhysicalPosition, WebviewWindow, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

// Only explicit user actions may activate the main panel. The pet stays non-focusable.
fn open(app: &AppHandle, action: &str) {
    if let Some(panel) = app.get_webview_window("main") {
        if !panel.is_visible().unwrap_or(false) && app.state::<PositionStore>().absolute {
            if let Err(err) = place_panel(app, &panel) {
                eprintln!("Panel placement unavailable: {err}");
            }
        }
        let _ = panel.unminimize();
        let _ = panel.set_focusable(true);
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
fn pet_mask(
    window: WebviewWindow,
    state: tauri::State<'_, Companion>,
    mask: Option<Vec<u8>>,
    epoch: Option<u32>,
) -> Result<u32, String> {
    if window.label() != "pet" {
        return Err("Companion required".into());
    }
    let result = companion::update_mask(&state, mask, epoch);
    #[cfg(target_os = "linux")]
    companion::refresh(&window);
    result
}

fn visibility(app: &AppHandle, show: bool) {
    if let Some(pet) = app.get_webview_window("pet") {
        let state = app.state::<Companion>();
        // The workspace webview may be suspended while its window is hidden.
        let result = if show {
            if let Ok(size) = pet.outer_size() {
                let _ = position_pet(
                    &pet,
                    pet.state::<PositionStore>().last(),
                    (size.width, size.height),
                );
            }
            pet.show()
        } else {
            let _ = settle(&pet);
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

struct PositionStore {
    absolute: bool,
    file: PathBuf,
    last: Mutex<Option<Point>>,
}

impl PositionStore {
    fn last(&self) -> Option<Point> {
        *self.last.lock().unwrap()
    }

    fn save(&self, point: Point) -> std::io::Result<()> {
        let mut last = self.last.lock().unwrap();
        if *last != Some(point) {
            placement::save(&self.file, point)?;
            *last = Some(point);
        }
        Ok(())
    }
}

#[cfg(target_os = "linux")]
fn absolute_placement() -> bool {
    gdk::Display::default().is_some_and(|display| display.backend().is_x11())
}

#[cfg(not(target_os = "linux"))]
fn absolute_placement() -> bool {
    true
}

fn work_area(monitor: &tauri::Monitor) -> Area {
    let rect = monitor.work_area();
    Area {
        origin: (rect.position.x, rect.position.y),
        size: (rect.size.width, rect.size.height),
    }
}

fn work_areas(pet: &WebviewWindow) -> tauri::Result<Vec<Area>> {
    Ok(pet.available_monitors()?.iter().map(work_area).collect())
}

fn place_panel(app: &AppHandle, panel: &WebviewWindow) -> tauri::Result<()> {
    let Some(pet) = app.get_webview_window("pet") else {
        return Ok(());
    };
    let pos = pet.outer_position()?;
    let pet_size = pet.outer_size()?;
    let areas = work_areas(&pet)?;
    if let Some(area) =
        placement::nearest(&areas, (pos.x, pos.y), (pet_size.width, pet_size.height))
    {
        let size = panel.inner_size()?;
        let gap = (12.0 * pet.scale_factor()?).round() as i32;
        let left = pos
            .x
            .saturating_sub_unsigned(size.width)
            .saturating_sub(gap);
        let x = if left >= area.origin.0 {
            left
        } else {
            pos.x
                .saturating_add_unsigned(pet_size.width)
                .saturating_add(gap)
        };
        let (x, y) = area.clamp((x, pos.y), (size.width, size.height));
        panel.set_position(PhysicalPosition::new(x, y))?;
    }
    Ok(())
}

// No coordinate IPC or caller-selected paths. GTK native Wayland delegates
// global placement to the compositor, but drag, visibility and sizing still work.
fn position_pet(
    pet: &WebviewWindow,
    point: Option<Point>,
    size: placement::Size,
) -> Result<(), String> {
    if !pet.state::<PositionStore>().absolute {
        return Ok(());
    }
    let err = |e: tauri::Error| e.to_string();
    let areas = work_areas(pet).map_err(err)?;
    let Some(area) = placement::resolve(&areas, point, size, || {
        pet.primary_monitor().ok().flatten().as_ref().map(work_area)
    }) else {
        return Ok(());
    };
    let margin = (24.0 * pet.scale_factor().map_err(err)?).round() as i32;
    let target = point.map_or_else(|| area.right(size, margin), |p| area.clamp(p, size));
    if pet.outer_position().map_err(err)? != PhysicalPosition::new(target.0, target.1)
        || !pet.is_visible().map_err(err)?
    {
        pet.set_position(PhysicalPosition::new(target.0, target.1))
            .map_err(err)?;
    }
    pet.state::<PositionStore>()
        .save(target)
        .map_err(|_| "Could not save pet position".to_owned())
}

fn settle(pet: &WebviewWindow) -> Result<(), String> {
    if !pet.state::<PositionStore>().absolute || !pet.is_visible().map_err(|e| e.to_string())? {
        return Ok(());
    }
    let pos = pet.outer_position().map_err(|e| e.to_string())?;
    let size = pet.outer_size().map_err(|e| e.to_string())?;
    position_pet(pet, Some((pos.x, pos.y)), (size.width, size.height))
}

fn watch_position(pet: WebviewWindow) -> std::io::Result<()> {
    // Allow a drag to cross display boundaries before snapping into a work area.
    // Only one pending signal is needed, even during a long drag.
    let (tx, rx) = mpsc::sync_channel(1);
    #[cfg(target_os = "linux")]
    if let Some(screen) = gdk::Screen::default() {
        let changed = tx.clone();
        screen.connect_monitors_changed(move |_| {
            let _ = changed.try_send(());
        });
    }
    pet.on_window_event(move |event| {
        if matches!(
            event,
            WindowEvent::Moved(_)
                | WindowEvent::Resized(_)
                | WindowEvent::ScaleFactorChanged { .. }
        ) {
            let _ = tx.try_send(());
        }
    });
    std::thread::Builder::new()
        .name("pet-position".into())
        .spawn(move || {
            while rx.recv().is_ok() {
                while rx.recv_timeout(Duration::from_millis(180)).is_ok() {}
                let handle = pet.clone();
                if pet
                    .run_on_main_thread(move || {
                        if let Err(err) = settle(&handle) {
                            eprintln!("Pet placement unavailable: {err}")
                        }
                    })
                    .is_err()
                {
                    break;
                }
            }
        })?;
    Ok(())
}

#[tauri::command]
fn nudge(app: AppHandle, dx: i32, dy: i32) -> Result<(), String> {
    let pet = app.get_webview_window("pet").ok_or("Pet unavailable")?;
    if !pet.state::<PositionStore>().absolute {
        return Err("Use desktop dragging on this display server".into());
    }
    let pos = pet.outer_position().map_err(|e| e.to_string())?;
    let size = pet.outer_size().map_err(|e| e.to_string())?;
    let point = (
        pos.x.saturating_add(dx.clamp(-80, 80)),
        pos.y.saturating_add(dy.clamp(-80, 80)),
    );
    position_pet(&pet, Some(point), (size.width, size.height))
}

#[tauri::command]
fn configure_pet(app: AppHandle, size: String, hidden: bool, on_top: bool) -> Result<bool, String> {
    let state = app.state::<Companion>();
    let pet = app.get_webview_window("pet").ok_or("Pet unavailable")?;
    let side: f64 = match size.as_str() {
        "small" => 88.,
        "medium" => 128.,
        "large" => 180.,
        _ => return Err("Unknown size".into()),
    };
    let err = |e: tauri::Error| e.to_string();
    let visible = pet.is_visible().map_err(err)?;
    // Only the first configuration after an explicit desktop launch can
    // override a previously hidden companion. Later hides still take effect.
    #[cfg(target_os = "linux")]
    let hidden = if state.show_on_start.swap(false, Ordering::Relaxed) && hidden {
        let _ = app.emit_to("main", "panel", "show-pet");
        false
    } else {
        hidden
    };
    if hidden {
        let saved = settle(&pet);
        pet.hide().map_err(err)?;
        state.visible.store(false, Ordering::Relaxed);
        return saved.map(|_| state.shortcut_unavailable.load(Ordering::Relaxed));
    }
    let position = if visible && app.state::<PositionStore>().absolute {
        let p = pet.outer_position().map_err(err)?;
        Some((p.x, p.y))
    } else {
        pet.state::<PositionStore>().last()
    };
    let size = LogicalSize::new(side, side);
    pet.set_size(size).map_err(err)?;
    pet.set_always_on_top(on_top).map_err(err)?;
    let physical = size.to_physical::<u32>(pet.scale_factor().map_err(err)?);
    let placed = position_pet(&pet, position, (physical.width, physical.height));
    if !visible {
        pet.show().map_err(err)?;
    }
    state.visible.store(true, Ordering::Relaxed);
    placed.map(|_| state.shortcut_unavailable.load(Ordering::Relaxed))
}

#[cfg(target_os = "linux")]
fn desktop_launcher() -> Option<gio::Application> {
    // Forward subsequent launches to the running companion on the user's
    // session bus. No second pair of windows or global shortcuts.
    let launcher =
        gio::Application::new(Some("app.pebble.Companion"), gio::ApplicationFlags::empty());
    launcher
        .register(gio::Cancellable::NONE)
        .expect("Cannot register Pebble launcher");
    if launcher.is_remote() {
        launcher.activate();
        if let Some(bus) = launcher.dbus_connection() {
            let _ = bus.flush_sync(gio::Cancellable::NONE);
        }
        return None;
    }
    Some(launcher)
}

pub fn run() {
    // GTK Wayland does not expose global coordinates. Use XWayland when
    // available, respecting explicit backend selection and Wayland-only hosts.
    #[cfg(target_os = "linux")]
    if std::env::var_os("GDK_BACKEND").is_none() && std::env::var_os("DISPLAY").is_some() {
        std::env::set_var("GDK_BACKEND", "x11");
    }
    let companion = Companion::default();
    #[cfg(target_os = "linux")]
    let launcher = if std::env::args_os().any(|arg| arg == "--show-pet") {
        let Some(launcher) = desktop_launcher() else {
            return;
        };
        companion.show_on_start.store(true, Ordering::Relaxed);
        Some(launcher)
    } else {
        None
    };
    tauri::Builder::default()
        .manage(companion)
        .manage(Mutex::new(watcher::Watcher::default()))
        .invoke_handler(tauri::generate_handler![
            launch,
            dismiss,
            configure_pet,
            nudge,
            pet_ready,
            pet_mask,
            watcher::watch_control,
            watcher::watch_sample,
            emergency::stop_status,
            emergency::acknowledge_stop,
            teaching::teach_start,
            teaching::teach_stop,
            teaching::teach_capture,
            teaching::resolve_semantic_target,
            hide_pet,
            security::credential,
            security::open_google_consent
        ])
        .setup(|app| {
            #[cfg(target_os = "linux")]
            if let Some(panel) = app.get_webview_window("main") {
                // The first show is queued by Tao. Give this explicit activation
                // keyboard focus once GTK has actually mapped the panel.
                panel.gtk_window()?.connect_map(|window| window.present());
            }
            let menu = MenuBuilder::new(app)
                .text("reopen", "Reopen")
                .text("visibility", "Hide/Show Pet")
                .text("plain", "Plain Icon Mode")
                .text("active", "Active Jobs")
                .text("emergency-stop", "Stop Active Work")
                .separator()
                .text("quit", "Quit")
                .build()?;
            TrayIconBuilder::new()
                .icon(
                    app.default_window_icon()
                        .ok_or("Missing Pebble icon")?
                        .clone(),
                )
                .tooltip("Pebble")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "emergency-stop" => {
                        let state = app.state::<Mutex<watcher::Watcher>>();
                        // Revoke and latch before notifying windows, even after a panic.
                        state.lock().unwrap_or_else(|e| e.into_inner()).emergency_stop();
                        // Event listeners are not an ACL boundary. Only IPC can read the record.
                        let _ = app.emit_to("main", emergency::EVENT, "check_status");
                    }
                    "quit" => app.exit(0),
                    "visibility" => {
                        let visible = app.state::<Companion>().visible.load(Ordering::Relaxed);
                        visibility(app, !visible);
                    }
                    "active" => open(app, "active"),
                    "reopen" => open(app, "reopen"),
                    key => {
                        let _ = app.emit_to("main", "panel", key);
                    }
                })
                .build(app)?;
            let shortcuts = tauri_plugin_global_shortcut::Builder::new().build();
            if app.handle().plugin(shortcuts).is_ok() {
                if app
                    .global_shortcut()
                    .on_shortcut("CommandOrControl+Shift+Space", |app, _, e| {
                        if e.state == ShortcutState::Pressed {
                            open(app, "launcher");
                        }
                    })
                    .is_err()
                {
                    eprintln!("Launcher shortcut unavailable, use the tray instead");
                }
                if app
                    .global_shortcut()
                    .on_shortcut("Ctrl+Shift+P", |app, _, e| {
                        if e.state == ShortcutState::Pressed {
                            visibility(app, true);
                        }
                    })
                    .is_err()
                {
                    app.state::<Companion>()
                        .shortcut_unavailable
                        .store(true, Ordering::Relaxed);
                }
            } else {
                app.state::<Companion>()
                    .shortcut_unavailable
                    .store(true, Ordering::Relaxed);
            }
            let file = app.path().app_config_dir()?.join("pet-position-v1");
            let last = placement::read(&file).unwrap_or_else(|err| {
                eprintln!("Could not restore pet position: {err}");
                None
            });
            let last = last.or_else(|| {
                let dir = app.path().app_local_data_dir().ok()?;
                placement::read_legacy(&dir.join("pet-position"))
            });
            app.manage(PositionStore {
                absolute: absolute_placement(),
                file,
                last: Mutex::new(last),
            });
            if let Some(pet) = app.get_webview_window("pet") {
                watch_position(pet.clone())?;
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
        .build(tauri::generate_context!())
        .expect("Pebble desktop failed to start")
        .run(move |app, event| {
            #[cfg(target_os = "linux")]
            if matches!(event, tauri::RunEvent::Ready) {
                if let Some(launcher) = &launcher {
                    let handle = app.clone();
                    launcher.connect_activate(move |_| visibility(&handle, true));
                }
            }
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                if let Some(pet) = app.get_webview_window("pet") {
                    if let Err(err) = settle(&pet) {
                        eprintln!("Could not save pet position: {err}")
                    }
                }
            }
        });
}
