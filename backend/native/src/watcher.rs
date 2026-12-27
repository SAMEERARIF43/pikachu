// The main window drives polling. No background capture, retained handles or disk queue.
use std::sync::Mutex;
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
    context.risks == [Some(false); 4]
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
    generation: Option<String>,
    labels: bool,
    project: Option<&'static str>,
    apps: Desktop,
    last: Option<u64>,
    minute: Option<Context>,
}

impl Watcher {
    fn configure(&mut self, generation: Option<String>, labels: bool) {
        *self = Self {
            generation,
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
struct Desktop {
    notepad: bool,
    paint: bool,
}

impl Desktop {
    fn allows(&self, family: &str) -> bool {
        match family {
            "Microsoft.WindowsNotepad_8wekyb3d8bbwe" => self.notepad,
            "Microsoft.Paint_8wekyb3d8bbwe" => self.paint,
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
        use windows_sys::Win32::{
            Foundation::CloseHandle,
            Storage::Packaging::Appx::GetPackageFamilyName,
            System::{
                SystemInformation::GetTickCount,
                Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
            },
            UI::{
                Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
                WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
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
            // Package identity only. Browsers cannot attest to private mode,
            // banking or DRM here. Do not query titles, paths or tab metadata.
            if !packaged {
                return None;
            }
            let name = family.get(..capacity.checked_sub(1)? as usize)?;
            if !self.allows(&String::from_utf16(name).ok()?) {
                return None;
            }
            let mut input = LASTINPUTINFO {
                cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
                dwTime: 0,
            };
            if GetLastInputInfo(&mut input) == 0 || GetForegroundWindow() != window {
                return None;
            }
            Some(Context {
                app: pid,
                kind: "editor",
                afk: GetTickCount().wrapping_sub(input.dwTime) >= 300_000,
                risks: [Some(false); 4],
                label: None,
            })
        }
    }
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

#[tauri::command]
pub fn watch_sample(
    state: tauri::State<'_, Mutex<Watcher>>,
    generation: String,
) -> Result<Option<Observation>, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "Clock unavailable")?
        .as_secs();
    let mut watcher = state.lock().map_err(|_| "Watcher unavailable")?;
    let source = watcher.apps;
    Ok(watcher.poll(&generation, now, &source))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(Option<Context>);
    impl Source for Fixture {
        fn foreground(&self) -> Option<Context> { self.0 }
    }

    const SAFE: Context = Context {
        app: 1,
        kind: "editor",
        afk: false,
        risks: [Some(false); 4],
        label: Some("Pebble"),
    };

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
}
