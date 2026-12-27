use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::Path,
};

pub type Point = (i32, i32);
pub type Size = (u32, u32);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub origin: Point,
    pub size: Size,
}

impl Area {
    pub fn clamp(self, point: Point, size: Size) -> Point {
        fn axis(value: i32, origin: i32, extent: u32, side: u32) -> i32 {
            let end = i64::from(origin) + i64::from(extent.saturating_sub(side));
            i64::from(value).clamp(i64::from(origin), end) as i32
        }
        (
            axis(point.0, self.origin.0, self.size.0, size.0),
            axis(point.1, self.origin.1, self.size.1, size.1),
        )
    }

    pub fn right(self, size: Size, margin: i32) -> Point {
        let edge = self.clamp((i32::MAX, i32::MAX), size);
        self.clamp(
            (
                edge.0.saturating_sub(margin),
                self.origin.1.midpoint(edge.1),
            ),
            size,
        )
    }
}

pub fn resolve(
    areas: &[Area],
    point: Option<Point>,
    size: Size,
    primary: impl FnOnce() -> Option<Area>,
) -> Option<Area> {
    point.and_then(|p| nearest(areas, p, size))
        .or_else(primary)
        .or_else(|| areas.first().copied())
}

// Select the work area requiring the least correction. This handles gaps,
// removed monitors, and displays arranged to the left or above the primary.
pub fn nearest(areas: &[Area], point: Point, size: Size) -> Option<Area> {
    areas.iter().copied().min_by_key(|area| {
        let (x, y) = area.clamp(point, size);
        let dx = i128::from(x) - i128::from(point.0);
        let dy = i128::from(y) - i128::from(point.1);
        dx * dx + dy * dy
    })
}

pub fn read(path: &Path) -> io::Result<Option<Point>> {
    let metadata = match fs::symlink_metadata(path) {
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
        result => result?,
    };
    if !metadata.is_file() || metadata.len() != 8 {
        return Ok(None);
    }
    let mut bytes = [0_u8; 8];
    File::open(path)?.read_exact(&mut bytes)?;
    Ok(Some((
        i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
        i32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]),
    )))
}

// The earlier desktop stored a comma-separated pair in app_local_data_dir.
pub fn read_legacy(path: &Path) -> Option<Point> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || meta.len() > 23 {
        return None;
    }
    let value = fs::read_to_string(path).ok()?;
    let (x, y) = value.split_once(',')?;
    Some((x.parse().ok()?, y.parse().ok()?))
}

pub fn save(path: &Path, (x, y): Point) -> io::Result<()> {
    let directory = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(directory)?;
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    // The app writes sequentially. Remove only our own abandoned scratch entry.
    match fs::remove_file(&temporary) {
        Err(err) if err.kind() != io::ErrorKind::NotFound => return Err(err),
        _ => {}
    }
    let mut file = File::create_new(&temporary)?;
    file.write_all(&x.to_le_bytes())?;
    file.write_all(&y.to_le_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(temporary, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRIMARY: Area = Area {
        origin: (0, 32),
        size: (1600, 868),
    };
    const LEFT: Area = Area {
        origin: (-1280, -100),
        size: (1280, 1000),
    };
    const PET: Size = (128, 128);

    #[test]
    fn only_requests_primary_when_saved_placement_cannot_resolve() {
        assert_eq!(resolve(&[LEFT], Some((-500, 20)), PET, || panic!()), Some(LEFT));
        assert_eq!(resolve(&[], None, PET, || Some(PRIMARY)), Some(PRIMARY));
        assert_eq!(resolve(&[LEFT], None, PET, || None), Some(LEFT));
    }

    #[test]
    fn restores_prior_csv_coordinates_and_rejects_malformed_values() {
        let path =
            std::env::temp_dir().join(format!("pebble-legacy-position-{}", std::process::id()));
        fs::write(&path, "-550,45").unwrap();
        assert_eq!(read_legacy(&path), Some((-550, 45)));
        fs::write(&path, "12,34,56").unwrap();
        assert_eq!(read_legacy(&path), None);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn first_run_right_and_vertically_centered() {
        assert_eq!(PRIMARY.right(PET, 24), (1448, 402));
    }

    #[test]
    fn negative_coordinates_cross_monitor_and_removed_display() {
        let point = (-220, -80);
        assert_eq!(nearest(&[PRIMARY, LEFT], point, PET), Some(LEFT));
        assert_eq!(LEFT.clamp(point, PET), point);
        assert_eq!(PRIMARY.clamp(point, PET), (0, 32));
        assert_eq!(nearest(&[LEFT, PRIMARY], (120, 200), PET), Some(PRIMARY));
        assert_eq!(nearest(&[], point, PET), None);
    }

    #[test]
    fn resize_and_extreme_saved_coordinates_stay_inside_work_area() {
        assert_eq!(PRIMARY.clamp((1472, 772), (180, 180)), (1420, 720));
        assert_eq!(LEFT.clamp((i32::MIN, i32::MAX), PET), (-1280, 772));
        assert_eq!(LEFT.clamp((0, 0), (2000, 2000)), LEFT.origin);
    }

    #[test]
    fn saved_position_survives_reopening_and_corrupt_records_fall_back() {
        let path = std::env::temp_dir()
            .join(format!("pebble-position-test-{}", std::process::id()))
            .join("position");
        assert_eq!(read(&path).unwrap(), None);
        save(&path, (12, 100)).unwrap();
        save(&path, (-550, 45)).unwrap();
        assert_eq!(read(&path).unwrap(), Some((-550, 45)));
        for bytes in [&b"short"[..], &b"oversized"[..]] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(read(&path).unwrap(), None);
        }
        fs::remove_file(&path).unwrap();
        fs::remove_dir(path.parent().unwrap()).unwrap();
    }
}
