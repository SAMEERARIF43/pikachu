#[cfg(target_os = "linux")]
use gtk::{
    cairo::{RectangleInt, Region},
    prelude::*,
};
use std::sync::{atomic::AtomicBool, Mutex};
#[cfg(not(target_os = "linux"))]
use std::{sync::atomic::Ordering, thread, time::Duration};
use tauri::{Manager, WebviewWindow};

const SIDE: usize = 128;

#[derive(Default)]
pub struct Companion {
    pub shortcut_unavailable: AtomicBool,
    pub visible: AtomicBool,
    #[cfg(target_os = "linux")]
    pub show_on_start: AtomicBool,
    mask: Mutex<(u32, Vec<u8>)>,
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

pub fn update_mask(
    state: &Companion,
    mask: Option<Vec<u8>>,
    epoch: Option<u32>,
) -> Result<u32, String> {
    let mut current = state.mask.lock().map_err(|_| "Mask unavailable")?;
    let Some(mask) = mask else {
        current.0 = current.0.wrapping_add(1);
        current.1.clear();
        return Ok(current.0);
    };
    if epoch != Some(current.0) {
        return Err("Stale companion mask".into());
    }
    if mask.len() != SIDE * SIDE || !mask.contains(&1) || mask.iter().any(|&v| v > 1) {
        current.1.clear();
        return Err("Invalid companion mask".into());
    }
    current.1 = mask;
    Ok(current.0)
}

// On Wayland and XWayland a click-through window cannot reliably track the
// global pointer. Give GTK the clickable pixels, even before the pointer enters.
#[cfg(target_os = "linux")]
fn input_region(mask: &[u8], width: i32, height: i32) -> Region {
    let mut spans = Vec::new();
    for row in 0..height {
        let y = (row as f64 + 0.5) / height as f64;
        let mut start = None;
        for col in 0..=width {
            let x = (col as f64 + 0.5) / width as f64;
            if hit(mask, x, y) {
                start.get_or_insert(col);
            } else if let Some(left) = start.take() {
                spans.push(RectangleInt::new(left, row, col - left, 1));
            }
        }
    }
    Region::create_rectangles(&spans)
}

#[cfg(target_os = "linux")]
fn shape(window: &gtk::ApplicationWindow, state: &Companion) {
    let (width, height) = (window.allocated_width(), window.allocated_height());
    if width <= 1 || height <= 1 {
        return;
    }
    if let Ok(mask) = state.mask.lock() {
        let region = input_region(&mask.1, width, height);
        drop(mask);
        window.input_shape_combine_region(Some(&region));
    }
}

#[cfg(target_os = "linux")]
pub fn refresh(pet: &WebviewWindow) {
    if let Ok(window) = pet.gtk_window() {
        shape(&window, &pet.state::<Companion>());
    }
}

#[cfg(target_os = "linux")]
pub fn start(pet: WebviewWindow) {
    if let Ok(window) = pet.gtk_window() {
        window.connect_size_allocate(move |window, _| {
            shape(window, &pet.state::<Companion>());
        });
    }
}

#[cfg(not(target_os = "linux"))]
fn interactive(pet: &WebviewWindow, state: &Companion) -> tauri::Result<bool> {
    let cursor = pet.cursor_position()?;
    let origin = pet.inner_position()?;
    let size = pet.inner_size()?;
    let Ok(mask) = state.mask.lock() else {
        return Ok(true);
    };
    Ok(hit(
        &mask.1,
        (cursor.x - origin.x as f64) / size.width as f64,
        (cursor.y - origin.y as f64) / size.height as f64,
    ))
}

#[cfg(not(target_os = "linux"))]
pub fn start(pet: WebviewWindow) {
    // Native cursor queries still work when the webview receives no pointer events.
    thread::spawn(move || {
        let state = pet.state::<Companion>();
        let mut ignored = false;
        loop {
            let visible = state.visible.load(Ordering::Relaxed);
            if visible {
                let ignore = !interactive(&pet, &state).unwrap_or(true);
                if ignore != ignored && pet.set_ignore_cursor_events(ignore).is_ok() {
                    ignored = ignore;
                }
            }
            thread::sleep(Duration::from_millis(if visible { 16 } else { 100 }));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[test]
    fn gtk_input_tracks_the_silhouette_across_sizes_and_keeps_the_hide_button() {
        let mut mask = vec![0; SIDE * SIDE];
        for row in mask.chunks_mut(SIDE) {
            row[SIDE / 4..SIDE / 2].fill(1);
            row[SIDE * 3 / 4..].fill(1);
        }
        for size in [88, 128, 180, 200] {
            let region = input_region(&mask, size, size);
            assert!(!region.contains_point(0, 0));
            assert!(region.contains_point(size / 4, size / 2));
            assert!(!region.contains_point(size / 2, size / 2));
            assert!(region.contains_point(size - 1, size - 1));
            let fallback = input_region(&[], size, size);
            assert!(fallback.contains_point(size / 2, size / 2));
            assert!(fallback.contains_point(size * 87 / 100, size * 13 / 100));
            assert!(!fallback.contains_point(0, 0));
        }
    }

    #[test]
    fn binary_masks_only_and_invalidation_fences_late_updates() {
        let state = Companion::default();
        let epoch = update_mask(&state, None, None).unwrap();
        let valid = vec![1; SIDE * SIDE];
        update_mask(&state, Some(valid.clone()), Some(epoch)).unwrap();
        let mut bad = valid.clone();
        bad[0] = 2;
        assert!(update_mask(&state, Some(bad), Some(epoch)).is_err());
        assert!(update_mask(&state, Some(vec![1]), Some(epoch)).is_err());
        update_mask(&state, None, None).unwrap();
        assert!(update_mask(&state, Some(valid), Some(epoch)).is_err());
        let mask = state.mask.lock().unwrap();
        assert!(!hit(&mask.1, 0.01, 0.01));
        assert!(hit(&mask.1, 0.5, 0.5));
    }

    #[test]
    fn hit_test_uses_normalized_coordinates_and_reenters() {
        let mut mask = vec![0; SIDE * SIDE];
        mask[64 * SIDE + 64] = 1;
        assert!(!hit(&mask, 0.01, 0.01));
        assert!(hit(&mask, 0.5, 0.5));
        assert!(!hit(&mask, 1.0, 0.5));
        assert!(!hit(&mask, -0.1, 0.5));
    }
}
