use std::{
    fs,
    path::PathBuf,
    sync::{atomic::{AtomicBool, Ordering}, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, PhysicalPosition, WebviewWindow};

const SIDE: usize = 128;

#[derive(Default)]
pub struct Companion {
    pub shortcut_unavailable: AtomicBool,
    pub visible: AtomicBool,
    pub mask: Mutex<Vec<u8>>,
}

fn hit(mask: &[u8], x: f64, y: f64) -> bool {
    if !(0.0..1.0).contains(&x) || !(0.0..1.0).contains(&y) {
        return false;
    }
    // Use conservative targets while the first appearance is being decoded.
    if mask.is_empty() {
        return (x - 0.5).hypot(y - 0.55) < 0.28 || (x - 0.87).hypot(y - 0.13) < 0.09;
    }
    let column = (x * SIDE as f64) as usize;
    let row = (y * SIDE as f64) as usize;
    mask[row * SIDE + column] != 0
}

pub fn update_mask(state: &Companion, mask: Vec<u8>) -> Result<(), String> {
    if mask.len() != SIDE * SIDE || !mask.contains(&1) {
        return Err("Invalid companion mask".into());
    }
    *state.mask.lock().map_err(|_| "Mask unavailable")? = mask;
    Ok(())
}

fn position_path(pet: &WebviewWindow) -> Option<PathBuf> {
    let dir = pet.app_handle().path().app_local_data_dir().ok()?;
    fs::create_dir_all(&dir).ok()?;
    Some(dir.join("pet-position"))
}

pub fn save(pet: &WebviewWindow) {
    if let (Some(path), Ok(pos)) = (position_path(pet), pet.outer_position()) {
        if fs::write(path, format!("{},{}", pos.x, pos.y)).is_err() {
            eprintln!("Could not save companion position");
        }
    }
}

fn saved_position(pet: &WebviewWindow) -> Option<PhysicalPosition<i32>> {
    let value = fs::read_to_string(position_path(pet)?).ok()?;
    let (x, y) = value.split_once(',')?;
    Some(PhysicalPosition::new(x.parse().ok()?, y.parse().ok()?))
}

fn fit(value: i32, start: i32, span: u32, size: u32) -> i32 {
    value.clamp(start, start.saturating_add(span.saturating_sub(size) as i32))
}

pub fn clamp(pet: &WebviewWindow, target: PhysicalPosition<i32>) -> tauri::Result<()> {
    let size = pet.outer_size()?;
    let monitors = pet.available_monitors()?;
    // Prefer the display containing most of the pet, even with negative origins.
    let overlap = |monitor: &tauri::Monitor| {
        let area = monitor.work_area();
        let axis = |a: i32, w: u32, b: i32, h: u32| {
            ((a as i64 + w as i64).min(b as i64 + h as i64) - a.max(b) as i64).max(0)
        };
        axis(target.x, size.width, area.position.x, area.size.width)
            * axis(target.y, size.height, area.position.y, area.size.height)
    };
    let best = monitors.iter().max_by_key(|m| overlap(m)).filter(|m| overlap(m) > 0);
    let primary;
    let monitor = match best {
        Some(m) => m,
        None => {
            primary = pet.primary_monitor()?;
            let Some(m) = primary.as_ref().or(monitors.first()) else { return Ok(()) };
            m
        }
    };
    let area = monitor.work_area();
    let next = PhysicalPosition::new(
        fit(target.x, area.position.x, area.size.width, size.width),
        fit(target.y, area.position.y, area.size.height, size.height),
    );
    if next != pet.outer_position()? {
        pet.set_position(next)?;
    }
    Ok(())
}

fn interactive(pet: &WebviewWindow, state: &Companion) -> tauri::Result<bool> {
    let cursor = pet.cursor_position()?;
    let origin = pet.inner_position()?;
    let size = pet.inner_size()?;
    let Ok(mask) = state.mask.lock() else { return Ok(true) };
    Ok(hit(&mask,
        (cursor.x - origin.x as f64) / size.width as f64,
        (cursor.y - origin.y as f64) / size.height as f64,
    ))
}

pub fn start(pet: WebviewWindow) {
    if let Some(pos) = saved_position(&pet) {
        if clamp(&pet, pos).is_err() {
            eprintln!("Could not restore companion position");
        }
    }
    // Native cursor queries still work when the webview receives no pointer events.
    thread::spawn(move || {
        let state = pet.state::<Companion>();
        let mut ignored = false;
        let mut last = pet.outer_position().ok();
        let mut changed = false;
        let mut check = Instant::now();
        loop {
            let visible = state.visible.load(Ordering::Relaxed);
            if visible {
                let ignore = !interactive(&pet, &state).unwrap_or(true);
                if ignore != ignored && pet.set_ignore_cursor_events(ignore).is_ok() {
                    ignored = ignore;
                }
            }
            if (visible || changed) && check.elapsed() >= Duration::from_millis(300) {
                check = Instant::now();
                if let Ok(pos) = pet.outer_position() {
                    if last != Some(pos) {
                        last = Some(pos);
                        changed = true;
                    } else {
                        // Wait for dragging to settle. Also repair unplugged displays.
                        if clamp(&pet, pos).is_ok() && changed {
                            save(&pet);
                            changed = false;
                        }
                    }
                }
            }
            thread::sleep(Duration::from_millis(if visible { 16 } else { 100 }));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hit_test_uses_normalized_coordinates_and_reenters() {
        let mut mask = vec![0; SIDE * SIDE];
        mask[64 * SIDE + 64] = 1;
        assert!(!hit(&mask, 0.01, 0.01));
        assert!(hit(&mask, 0.5, 0.5));
        assert!(!hit(&mask, 1.0, 0.5));
        assert!(!hit(&mask, -0.1, 0.5));
    }

    #[test]
    fn clamps_negative_origins_and_oversized_pets() {
        assert_eq!(fit(-2500, -1920, 1920, 128), -1920);
        assert_eq!(fit(100, -1920, 1920, 128), -128);
        assert_eq!(fit(800, 12, 90, 128), 12);
    }
}
