//! Process-local stop notice. Delivery to a webview is best effort, never authority to resume.
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) const EVENT: &str = "pebble://emergency-stop";
const MAX_SAFE: u64 = (1 << 53) - 1;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(crate) struct StopRecord {
    pub stop_generation: u64,
    origin: &'static str,
    pub requested_at_utc: String,
    pub acknowledged: bool,
}

impl StopRecord {
    pub fn request() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        // Reserve the final JS-safe generation for permanent fail-closed exhaustion.
        let stop_generation = NEXT
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
                (n < MAX_SAFE).then_some(n + 1)
            })
            .unwrap_or(MAX_SAFE);
        Self {
            stop_generation,
            origin: "native_tray",
            requested_at_utc: utc(SystemTime::now()),
            acknowledged: false,
        }
    }

    pub fn acknowledge(&mut self, generation: u64) -> bool {
        if generation != self.stop_generation || generation == MAX_SAFE {
            return false;
        }
        self.acknowledged = true;
        true
    }
}

// UTC without a local timezone or a new runtime dependency. Bound invalid OS clocks
// to the representable Unix-epoch through four-digit-year range.
fn utc(now: SystemTime) -> String {
    let elapsed = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    let seconds = elapsed.as_secs().min(253_402_300_799);
    let mut days = seconds / 86_400;
    let mut year = 1970;
    let leap = loop {
        let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
        let length = if leap { 366 } else { 365 };
        if days < length {
            break leap;
        }
        days -= length;
        year += 1;
    };
    let mut month = 1;
    for length in [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
    ] {
        if days < length {
            break;
        }
        days -= length;
        month += 1;
    }
    format!(
        "{year:04}-{month:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        days + 1,
        seconds / 3600 % 24,
        seconds / 60 % 60,
        seconds % 60,
        elapsed.subsec_millis()
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn timestamps_are_utc_across_century_boundaries() {
        assert_eq!(utc(UNIX_EPOCH), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            utc(UNIX_EPOCH + Duration::from_millis(951_827_696_789)),
            "2000-02-29T12:34:56.789Z"
        );
        assert_eq!(
            utc(UNIX_EPOCH + Duration::from_secs(4_107_542_400)),
            "2100-03-01T00:00:00.000Z"
        );
    }
}
