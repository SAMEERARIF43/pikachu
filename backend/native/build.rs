fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "configure_pet", "nudge", "dismiss", "credential", "open_google_consent",
        "watch_control", "watch_sample", "pet_ready", "pet_mask", "hide_pet", "launch",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("Failed to build Pebble permissions");
}
