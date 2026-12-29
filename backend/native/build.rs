fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "configure_pet", "nudge", "dismiss", "credential", "open_google_consent",
        "teach_start", "teach_stop", "teach_capture", "resolve_semantic_target",
        "stop_status", "acknowledge_stop",
        "watch_control", "watch_sample", "pet_ready", "pet_mask", "hide_pet", "launch",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("Failed to build Pebble permissions");
}
