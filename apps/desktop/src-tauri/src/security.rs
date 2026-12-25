use std::collections::HashMap;
use tauri::{Url, WebviewWindow};

const GOOGLE: &str = "https://accounts.google.com/o/oauth2/v2/auth?";
const INVALID: &str = "Invalid consent request";
const DENIED: &str = "Credential operation unavailable";

fn local_origin(base: &str) -> bool {
    let Ok(url) = Url::parse(base) else { return false };
    url.scheme() == "http"
        && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
        && url.port() != Some(0)
        && url.origin().ascii_serialization() == base
}

// Windows stores a UTF-16 blob. Leave headroom below the 2,560-byte limit.
#[cfg(any(test, target_os = "macos", target_os = "windows"))]
fn valid_token(value: &str) -> bool {
    !value.trim().is_empty()
        && !value.bytes().any(|b| b.is_ascii_control())
        && value.encode_utf16().count() <= 1200
}

// Never accept a caller-selected vault service or filesystem path. Unsupported
// targets do not link keyring's mock backend.
#[tauri::command]
pub fn credential(
    window: WebviewWindow,
    base: String,
    operation: String,
    token: Option<String>,
) -> Result<Option<String>, String> {
    if window.label() != "main" || !local_origin(&base) {
        return Err(DENIED.into());
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let entry = keyring::Entry::new("app.pebble.desktop.api", &base).map_err(|_| DENIED)?;
        match (operation.as_str(), token) {
            ("save", Some(value)) if valid_token(&value) => {
                entry.set_password(&value).map_err(|_| DENIED)?;
                Ok(None)
            }
            ("load", None) => match entry.get_password() {
                Ok(value) => Ok(Some(value)),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(_) => Err(DENIED.into()),
            },
            ("forget", None) => match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(None),
                Err(_) => Err(DENIED.into()),
            },
            _ => Err(DENIED.into()),
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (operation, token);
        Err(DENIED.into())
    }
}

fn valid_consent(raw: &str, base: &str, service: &str, client: &str) -> bool {
    let scope = match service {
        "calendar" => "https://www.googleapis.com/auth/calendar.events.readonly",
        "gmail" => "https://www.googleapis.com/auth/gmail.readonly",
        _ => return false,
    };
    if base != "http://127.0.0.1:8000" || !client.ends_with(".apps.googleusercontent.com")
        || !raw.starts_with(GOOGLE) || raw.len() > 8192
        || raw.bytes().any(|b| b.is_ascii_control() || b == b' ') {
        return false;
    }
    let Ok(url) = Url::parse(raw) else { return false };
    if url.fragment().is_some() || url.origin().ascii_serialization() != "https://accounts.google.com" {
        return false;
    }
    let mut fields = HashMap::new();
    for (key, value) in url.query_pairs() {
        if !matches!(key.as_ref(), "client_id" | "redirect_uri" | "response_type" | "scope" |
            "code_challenge" | "code_challenge_method" | "state" | "login_hint" | "prompt" |
            "access_type" | "include_granted_scopes" | "nonce")
            || fields.insert(key.into_owned(), value.into_owned()).is_some() {
            return false;
        }
    }
    let get = |key: &str| fields.get(key).map(String::as_str).unwrap_or("");
    let challenge = get("code_challenge");
    get("client_id") == client
        && get("redirect_uri") == format!("{base}/v1/connections/callback")
        && get("response_type") == "code"
        && get("scope") == scope
        && matches!(get("include_granted_scopes"), "" | "false")
        && !get("state").trim().is_empty()
        && get("code_challenge_method") == "S256"
        && challenge.len() == 43
        && challenge.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[tauri::command]
pub fn open_google_consent(
    window: WebviewWindow, url: String, base: String, service: String,
) -> Result<(), String> {
    let client = option_env!("VITE_GOOGLE_CLIENT_ID").unwrap_or("");
    if window.label() != "main" || !valid_consent(&url, &base, &service, client) {
        return Err(INVALID.into());
    }
    #[cfg(target_os = "macos")]
    if std::process::Command::new("/usr/bin/open")
        .arg("--")
        .arg(&url)
        .status().is_ok_and(|status| status.success()) {
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    if webbrowser::open(&url).is_ok() {
        return Ok(());
    }
    Err("Unable to open the system browser".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_rejects_blank_values_and_ascii_controls() {
        assert!(valid_token("sample-ABC_123.~/+="));
        for blank in ["", "  ", "\u{2003}"] {
            assert!(!valid_token(blank));
        }
        for byte in (0_u8..=31).chain(std::iter::once(127)) {
            assert!(!valid_token(&format!("a{}b", char::from(byte))));
        }
    }

    #[test]
    fn token_limit_counts_utf16_code_units() {
        assert!(valid_token(&"a".repeat(1200)));
        assert!(!valid_token(&"a".repeat(1201)));
        // A supplementary character occupies two UTF-16 code units.
        let boundary = "\u{1F680}".repeat(600);
        assert!(valid_token(&boundary));
        assert!(!valid_token(&format!("{boundary}a")));
    }

    #[test]
    fn only_exact_google_and_origin_bound_callbacks() {
        let base = "http://127.0.0.1:8000";
        let client = "demo.apps.googleusercontent.com";
        let mut url = Url::parse(GOOGLE).unwrap();
        url.query_pairs_mut()
            .append_pair("client_id", client)
            .append_pair("scope", "https://www.googleapis.com/auth/gmail.readonly")
            .append_pair("redirect_uri", &format!("{base}/v1/connections/callback"))
            .append_pair("response_type", "code")
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", &"x".repeat(43))
            .append_pair("state", "example");
        let accepts = |s: &str| valid_consent(s, base, "gmail", client);
        let raw = url.as_str();
        assert!(accepts(raw));
        for invalid in [
            raw.replace("accounts.google.com", "accounts.google.com.example.org"),
            raw.replace("8000", "8001"),
            raw.replace("callback", "callback%2Fextra"),
            raw.replace("S256", "plain"),
            format!("{raw}&state=extra"),
            format!("{raw}#fragment"),
        ] {
            assert!(!accepts(&invalid));
        }
        assert!(!valid_consent(raw, base, "calendar", client));
        assert!(!valid_consent(
            &raw.replace("8000", "8001"),
            "http://127.0.0.1:8001",
            "gmail",
            client,
        ));
        assert!(!local_origin("http://localhost@evil.example"));
        assert!(!local_origin("http://127.1:8000"));
        assert!(!local_origin("http://localhost:8000/other"));
    }
}
