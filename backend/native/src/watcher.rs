// The main window drives polling. No background capture, retained handles or disk queue.
use crate::{emergency::StopRecord, uia};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, PartialEq)]
struct Context {
    app: u32,
    kind: &'static str,
    afk: bool,
    // Private browsing, banking, password manager, DRM. Missing signals block.
    risks: [Option<bool>; 4],
    label: Option<&'static str>,
}

trait Source {
    fn foreground(&self) -> Option<Context>;
}

fn permitted(context: Context) -> bool {
    uia::clear(context.risks)
        && matches!(context.kind, "editor" | "browser" | "terminal")
}

fn classify(mut context: Context, labels: bool) -> Option<Context> {
    if !permitted(context) {
        return None;
    }
    context.label = match (labels && !context.afk, context.kind, context.label) {
        (true, "editor", Some(name @ ("Pebble" | "Northwind"))) => Some(name),
        (true, "browser", Some(host @ ("github.com" | "youtube.com"))) => Some(host),
        _ => None,
    };
    Some(context)
}

pub type Observation = (String, u64, bool, &'static str, Option<&'static str>);

#[derive(Default)]
pub struct Watcher {
    stop: Option<StopRecord>,
    generation: Option<Arc<str>>,
    teaching: uia::Session,
    labels: bool,
    project: Option<&'static str>,
    apps: Desktop,
    last: Option<u64>,
    minute: Option<Context>,
}

impl Watcher {
    pub(crate) fn emergency_stop(&mut self) -> StopRecord {
        self.configure(None, false);
        let record = StopRecord::request();
        self.stop = Some(record.clone());
        record
    }

    pub(crate) fn stop_status(&self) -> Option<&StopRecord> {
        self.stop.as_ref()
    }

    // Rust-only until a workspace permission and the backend receipt flow are reviewed.
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) fn acknowledge_stop(&mut self, generation: u64) -> bool {
        self.stop.as_mut().is_some_and(|stop| stop.acknowledge(generation))
    }

    fn stop_pending(&self) -> bool {
        self.stop_status().is_some_and(|stop| !stop.acknowledged)
    }

    fn configure(&mut self, generation: Option<String>, labels: bool) {
        let generation = generation.filter(|_| !self.stop_pending());
        *self = Self {
            stop: self.stop.take(),
            generation: generation.map(Arc::from),
            labels,
            ..Self::default()
        };
    }

    fn poll(&mut self, generation: &str, now: u64, source: &impl Source) -> Option<Observation> {
        if self.generation.as_deref() != Some(generation) {
            return None;
        }
        let current = source.foreground().filter(|context| permitted(*context));
        let last = self.last.replace(now);
        let start = now / 60 * 60;
        // Wait for the first observed boundary. Never backfill a partial minute.
        let last = last?;
        if now < last || now - last > 3 {
            self.minute = None;
            return None;
        }
        if last < start {
            let previous = self.minute.take();
            self.minute = current;
            let complete = previous?;
            if current == previous {
                let mut safe = complete;
                if safe.kind == "editor" {
                    safe.label = self.project.or(safe.label);
                }
                let safe = classify(safe, self.labels)?;
                return Some((
                    generation.to_owned(),
                    start - 60,
                    safe.afk,
                    safe.kind,
                    safe.label,
                ));
            }
        } else if current != self.minute {
            // Sticky for this minute, even if the user returns to the original app.
            self.minute = None;
        }
        None
    }
}

#[derive(Default, Clone, Copy)]
pub(crate) struct Desktop {
    notepad: bool,
    paint: bool,
}

impl Desktop {
    fn allows(&self, family: &str) -> bool {
        match family {
            uia::NOTEPAD => self.notepad,
            uia::PAINT => self.paint,
            _ => false,
        }
    }
}

#[cfg(not(windows))]
impl Source for Desktop {
    fn foreground(&self) -> Option<Context> {
        None
    }
}

#[cfg(windows)]
impl Source for Desktop {
    fn foreground(&self) -> Option<Context> {
        let (_, surface) = self.verified_window()?;
        Some(Context { app: surface.pid, kind: "editor", afk: surface.afk,
            risks: surface.risks, label: None })
    }
}

#[cfg(windows)]
impl Desktop {
    pub(crate) fn verified_window(&self) -> Option<(windows_sys::Win32::Foundation::HWND, uia::Surface)> {
        use windows_sys::Win32::{
            Foundation::CloseHandle,
            Storage::Packaging::Appx::GetPackageFamilyName,
            System::{
                SystemInformation::GetTickCount,
                Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
            },
            UI::{
                Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
                WindowsAndMessaging::{GetClassNameW, GetForegroundWindow, GetWindow,
                    GetWindowDisplayAffinity, GetWindowThreadProcessId, GW_OWNER, WDA_NONE},
            },
        };
        // SAFETY: all output buffers live through the synchronous Win32 calls. The only
        // owned handle is closed immediately after the query, including on failure.
        unsafe {
            let window = GetForegroundWindow();
            let mut pid = 0;
            if window.is_null() || GetWindowThreadProcessId(window, &mut pid) == 0 || pid == 0 {
                return None;
            }
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return None;
            }
            let mut family = [0u16; 128];
            let mut capacity = family.len() as u32;
            let packaged = GetPackageFamilyName(process, &mut capacity, family.as_mut_ptr()) == 0;
            CloseHandle(process);
            // Browsers cannot attest to private mode,
            // banking or DRM here. Do not query titles, paths or tab metadata.
            if !packaged {
                return None;
            }
            let name = family.get(..capacity.checked_sub(1)? as usize)?;
            let family = String::from_utf16(name).ok()?;
            if !self.allows(&family) {
                return None;
            }
            let mut input = LASTINPUTINFO {
                cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
                dwTime: 0,
            };
            if GetLastInputInfo(&mut input) == 0 || GetForegroundWindow() != window {
                return None;
            }
            let package = match family.as_str() {
                uia::NOTEPAD => uia::NOTEPAD,
                uia::PAINT => uia::PAINT,
                _ => return None,
            };
            let mut class = [0u16; 128];
            let count = GetClassNameW(window, class.as_mut_ptr(), class.len() as i32);
            let class = String::from_utf16(class.get(..count as usize)?).ok()?;
            let mut affinity = WDA_NONE;
            let protected = (GetWindowDisplayAffinity(window, &mut affinity) != 0)
                .then_some(affinity != WDA_NONE);
            if !uia::window_allowed(package, &class, protected, !GetWindow(window, GW_OWNER).is_null()) {
                return None;
            }
            let mut confirmed = 0;
            if GetForegroundWindow() != window
                || GetWindowThreadProcessId(window, &mut confirmed) == 0 || confirmed != pid {
                return None;
            }
            Some((window, uia::Surface {
                package, pid,
                afk: GetTickCount().wrapping_sub(input.dwTime) >= 300_000,
                // Private browsing, banking and credential apps are excluded by
                // the package/class pair. UIA also checks every descendant.
                risks: [Some(false), Some(false), Some(false), protected],
            }))
        }
    }
}

// Reconfiguration (including Privacy Pause) replaces the Arc and clears the
// session even when an identical API generation is later re-enabled.
pub(crate) struct Lease {
    generation: Arc<str>,
    session: Option<u64>,
    pub apps: Desktop,
}

impl Watcher {
    pub(crate) fn begin_teaching(&mut self, generation: &str, enabled: bool) -> Option<u64> {
        let consent = self.generation.as_deref() == Some(generation)
            && (self.apps.notepad || self.apps.paint);
        self.teaching.start(enabled, consent)
    }

    pub(crate) fn stop_teaching(&mut self, id: u64) {
        if self.teaching.active(id) {
            self.teaching.stop();
        }
    }

    pub(crate) fn lease(&self, generation: &str, session: Option<u64>) -> Option<Lease> {
        let active = self.generation.as_ref()?;
        if &**active != generation || session.is_some_and(|id| !self.teaching.active(id)) {
            return None;
        }
        Some(Lease { generation: active.clone(), session, apps: self.apps })
    }

    pub(crate) fn current(&self, lease: &Lease) -> bool {
        self.generation.as_ref().is_some_and(|g| Arc::ptr_eq(g, &lease.generation))
            && lease.session.is_none_or(|id| self.teaching.active(id))
    }
}

struct Snapshot(Option<Context>);
impl Source for Snapshot {
    fn foreground(&self) -> Option<Context> { self.0 }
}

// Never hold the stop lock across an OS read. Arc identity fences an old
// observation even if the same server generation is explicitly enabled again.
fn sample(
    state: &Mutex<Watcher>,
    generation: &str,
    now: u64,
    read: impl FnOnce(Desktop) -> Option<Context>,
) -> Result<Option<Observation>, String> {
    let lock = || state.lock().map_err(|_| "Watcher unavailable");
    let Some(lease) = lock()?.lease(generation, None) else {
        return Ok(None);
    };
    let snapshot = Snapshot(read(lease.apps));
    let mut watcher = lock()?;
    if !watcher.current(&lease) {
        return Ok(None);
    }
    Ok(watcher.poll(generation, now, &snapshot))
}

#[tauri::command]
pub fn watch_control(
    state: tauri::State<'_, Mutex<Watcher>>,
    generation: Option<String>,
    labels: bool,
    project: Option<String>,
    apps: Option<String>,
) -> Result<bool, String> {
    let mut watcher = state.lock().map_err(|_| "Watcher unavailable")?;
    watcher.configure(None, false);
    if let Some(key) = generation {
        if watcher.stop_pending() {
            return Err("Emergency stop pending".into());
        }
        if key.len() != 32 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Invalid activity generation".into());
        }
        if cfg!(windows) {
            let apps = apps.as_deref();
            let allowed = Desktop {
                notepad: matches!(apps, Some("notepad" | "both")),
                paint: matches!(apps, Some("paint" | "both")),
            };
            if !allowed.paint && !allowed.notepad {
                return Err("Select allowed apps".into());
            }
            watcher.configure(Some(key), labels);
            watcher.apps = allowed;
            watcher.project = match (labels, project.as_deref()) {
                (true, Some("Pebble")) => Some("Pebble"),
                (true, Some("Northwind")) => Some("Northwind"),
                _ => None,
            };
        }
    }
    Ok(cfg!(windows))
}

// A slow Windows provider must not block the tray event loop.
#[tauri::command(async)]
pub fn watch_sample(
    state: tauri::State<'_, Mutex<Watcher>>,
    generation: String,
) -> Result<Option<Observation>, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Clock unavailable")?
        .as_secs();
    sample(&state, &generation, now, |apps| apps.foreground())
}

#[cfg(test)]
mod tests {
    use super::*;

    use super::Snapshot as Fixture;

    const SAFE: Context = Context {
        app: 1,
        kind: "editor",
        afk: false,
        risks: [Some(false); 4],
        label: Some("Pebble"),
    };

    #[test]
    fn pause_stop_and_reconfigure_revoke_teaching_leases() {
        let mut watcher = Watcher::default();
        assert!(watcher.begin_teaching("a", true).is_none());
        watcher.configure(Some("a".into()), false);
        watcher.apps.notepad = true;
        assert!(watcher.begin_teaching("b", true).is_none());
        assert!(watcher.begin_teaching("a", false).is_none());
        let first = watcher.begin_teaching("a", true).unwrap();
        let old = watcher.lease("a", Some(first)).unwrap();
        watcher.stop_teaching(first);
        assert!(!watcher.current(&old));
        let next = watcher.begin_teaching("a", true).unwrap();
        assert!(watcher.lease("a", Some(first)).is_none());
        let pending = watcher.lease("a", Some(next)).unwrap();
        let preview = watcher.lease("a", None).unwrap();
        assert!(watcher.current(&pending));
        watcher.configure(None, false);
        assert!(watcher.lease("a", None).is_none());
        assert!(!watcher.current(&pending));
        watcher.configure(Some("a".into()), false);
        assert!(!watcher.current(&preview));
        assert!(!watcher.current(&pending));
    }

    #[test]
    fn requires_known_package_identity() {
        let mut source = Desktop::default();
        assert!(!source.allows("Microsoft.WindowsNotepad_8wekyb3d8bbwe"));
        source.notepad = true;
        assert!(source.allows("Microsoft.WindowsNotepad_8wekyb3d8bbwe"));
        assert!(!source.allows("Microsoft.Paint_8wekyb3d8bbwe"));
        source.paint = true;
        assert!(source.allows("Microsoft.Paint_8wekyb3d8bbwe"));
        assert!(!source.allows("Microsoft.WindowsNotepad_unknown"));
        assert!(!source.allows("browser"));
        assert!(!source.allows(""));
    }

    #[test]
    fn unknown_or_any_protected_context_excludes_the_minute() {
        for risk in [None, Some(true)] {
            for index in 0..4 {
                let mut context = SAFE;
                context.risks[index] = risk;
                assert!(classify(context, true).is_none());
            }
        }
        assert!(classify(Context { kind: "unknown", ..SAFE }, true).is_none());
        assert_eq!(classify(SAFE, false).unwrap().label, None);
        assert_eq!(classify(SAFE, true).unwrap().label, Some("Pebble"));
        let browser = Context { kind: "browser", label: Some("github.com"), ..SAFE };
        assert_eq!(classify(browser, true).unwrap().label, Some("github.com"));
        assert_eq!(classify(browser, false).unwrap().label, None);
        assert_eq!(classify(Context { label: Some("private"), ..SAFE }, true).unwrap().label, None);
        assert_eq!(classify(Context { afk: true, ..SAFE }, true).unwrap().label, None);
    }

    #[test]
    fn rejects_switches_and_removes_labels_from_idle_minutes() {
        let mut watcher = Watcher::default();
        watcher.configure(Some("a".into()), true);
        watcher.project = Some("Northwind");
        for now in 59..120 {
            let app = if now == 82 { 2 } else { 1 };
            watcher.poll("a", now, &Fixture(Some(Context { app, ..SAFE })));
        }
        let idle = Fixture(Some(Context { afk: true, ..SAFE }));
        for now in 120..180 { assert!(watcher.poll("a", now, &idle).is_none()); }
        let observed = watcher.poll("a", 180, &idle).unwrap();
        assert!(observed.2);
        assert_eq!(observed.4, None);
    }

    #[test]
    fn requires_opt_in_and_drops_discontinuous_and_stale_minutes() {
        let mut watcher = Watcher::default();
        let safe = Fixture(Some(SAFE));
        for now in 60..=120 { assert!(watcher.poll("a", now, &safe).is_none()); }
        watcher.configure(Some("a".into()), true);
        for now in 119..180 { watcher.poll("a", now, &safe); }
        assert_eq!(watcher.poll("a", 180, &safe).unwrap().1, 120);
        watcher.poll("a", 181, &Fixture(None));
        for now in 182..=240 { assert!(watcher.poll("a", now, &safe).is_none()); }
        for now in 241..300 { watcher.poll("a", now, &safe); }
        watcher.configure(None, false);
        watcher.configure(Some("b".into()), false);
        assert!(watcher.poll("a", 300, &safe).is_none());
        assert!(watcher.poll("b", 300, &safe).is_none());
        assert!(watcher.poll("b", 360, &safe).is_none());
    }

    #[test]
    fn tray_stop_revokes_teaching_and_preview_without_resuming_on_ack() {
        let mut watcher = Watcher::default();
        watcher.configure(Some("a".into()), false);
        watcher.apps.notepad = true;
        let session = watcher.begin_teaching("a", true).unwrap();
        let capture = watcher.lease("a", Some(session)).unwrap();
        let preview = watcher.lease("a", None).unwrap();
        let stop = watcher.emergency_stop();
        assert!(!watcher.current(&capture));
        assert!(!watcher.current(&preview));
        assert!(!watcher.teaching.active(session));
        watcher.configure(Some("a".into()), true);
        assert!(watcher.lease("a", None).is_none());
        assert!(watcher.acknowledge_stop(stop.stop_generation));
        assert!(watcher.lease("a", None).is_none());
        assert!(watcher.begin_teaching("a", true).is_none());
        watcher.configure(Some("a".into()), false);
        assert!(!watcher.current(&preview));
        assert!(!watcher.current(&capture));
    }

    #[test]
    fn stop_during_foreground_read_discards_minute_even_after_reconsent() {
        let mut watcher = Watcher::default();
        watcher.configure(Some("a".into()), false);
        for now in 59..120 {
            watcher.poll("a", now, &Fixture(Some(SAFE)));
        }
        let state = Mutex::new(watcher);
        let result = sample(&state, "a", 120, |_| {
            let mut watcher = state.try_lock().expect("stop cannot wait for foreground I/O");
            let stop = watcher.emergency_stop();
            assert!(watcher.minute.is_none());
            assert!(watcher.last.is_none());
            assert!(watcher.acknowledge_stop(stop.stop_generation));
            watcher.configure(Some("a".into()), false);
            Some(SAFE)
        });
        assert_eq!(result.unwrap(), None);
        assert!(state.lock().unwrap().last.is_none());
    }

    #[test]
    fn no_listener_needed_and_only_exact_latest_stop_can_be_acknowledged() {
        let mut watcher = Watcher::default();
        assert!(watcher.stop_status().is_none());
        assert!(!watcher.acknowledge_stop(0));
        let first = watcher.emergency_stop();
        watcher.configure(None, false);
        assert_eq!(watcher.stop_status(), Some(&first));
        let latest = watcher.emergency_stop();
        let id = latest.stop_generation;
        assert!(id > first.stop_generation);
        assert!(!watcher.acknowledge_stop(first.stop_generation));
        assert!(!watcher.acknowledge_stop(id + 1));
        assert_eq!(watcher.stop_status(), Some(&latest));
        assert_eq!(serde_json::to_value(&latest).unwrap(), serde_json::json!({
            "origin": "native_tray", "stop_generation": id,
            "requested_at_utc": latest.requested_at_utc, "acknowledged": false
        }));
        assert!(latest.requested_at_utc.ends_with('Z'));
        assert!(watcher.acknowledge_stop(id));
        assert!(watcher.stop_status().unwrap().acknowledged);
        assert!(!watcher.emergency_stop().acknowledged);
        assert!(!watcher.acknowledge_stop(id));
    }

    #[test]
    fn pending_stop_cannot_read_the_desktop_or_unlock_uia() {
        struct Never;
        impl uia::Tree for Never {
            fn scan(&self, _: &dyn Fn() -> bool) -> Option<(uia::Surface, Vec<uia::Node>)> {
                panic!("a stopped lease must not even scan for controls")
            }
        }

        let mut watcher = Watcher::default();
        watcher.configure(Some("a".into()), false);
        watcher.apps.paint = true;
        let id = watcher.begin_teaching("a", true).unwrap();
        let lease = watcher.lease("a", Some(id)).unwrap();
        watcher.emergency_stop();
        assert!(uia::capture(&Never, &|| watcher.current(&lease)).is_none());
        let state = Mutex::new(watcher);
        assert_eq!(sample(&state, "a", 120, |_| panic!("unexpected read")).unwrap(), None);
    }
}
