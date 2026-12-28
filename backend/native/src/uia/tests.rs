use super::*;

fn foreground() -> Surface {
    Surface {
        package: NOTEPAD,
        pid: 42,
        risks: [Some(false); 4],
        afk: false,
    }
}

fn node() -> Node {
    Node {
        pid: 42,
        automation_id: "SettingsButton".into(),
        control_type: "Button",
        password: Some(false),
        enabled: Some(true),
        offscreen: Some(false),
        dialog: Some(false),
    }
}

struct Fixture {
    position: (i32, i32),
    nodes: Vec<Node>,
}

impl Tree for Fixture {
    fn scan(&self, _: &dyn Fn() -> bool) -> Option<(Surface, Vec<Node>)> {
        Some((foreground(), self.nodes.clone()))
    }
}

#[test]
fn reject_sensitive_or_unverified_surfaces() {
    for package in [
        "",
        "Microsoft.WindowsNotepad_unknown",
        "bank",
        "private browser",
        "password manager",
        "DRM",
    ] {
        assert!(sanitize(
            &Surface {
                package,
                ..foreground()
            },
            &node()
        )
        .is_none());
    }
    for flag in [None, Some(true)] {
        for i in 0..4 {
            let mut app = foreground();
            app.risks[i] = flag;
            assert!(sanitize(&app, &node()).is_none());
        }
        for unsafe_node in [
            Node {
                password: flag,
                ..node()
            },
            Node {
                dialog: flag,
                ..node()
            },
            Node {
                offscreen: flag,
                ..node()
            },
            Node {
                enabled: flag.map(|_| false),
                ..node()
            },
            Node { pid: 0, ..node() },
            Node { pid: 43, ..node() },
        ] {
            assert!(sanitize(&foreground(), &unsafe_node).is_none());
        }
    }
}

#[test]
fn only_static_catalog_metadata_crosses_boundary() {
    for id in [
        "Login",
        "Pin",
        "PasswordBox",
        "alice@example.com",
        "Notes.txt",
        "C:\\private",
        "https://example.org?q=secret",
        "1aWQ8fA3Zq7",
        "Jane Smith",
        "clipboard",
        "SettingsButton ",
    ] {
        assert!(sanitize(
            &foreground(),
            &Node {
                automation_id: id.into(),
                ..node()
            }
        )
        .is_none());
    }
    let step = capture(
        &Fixture {
            position: (35, 71),
            nodes: vec![node()],
        },
        &|| true,
    )
    .unwrap();
    assert_eq!(
        serde_json::to_value(step).unwrap(),
        serde_json::json!({
            "action":"focus","target":{"app_id":"Microsoft.WindowsNotepad_8wekyb3d8bbwe",
            "control_type":"Button","automation_id":"SettingsButton","name_path":["Settings"],
            "is_password":false,"protected":false}
        })
    );
}

#[test]
fn semantic_matching_never_depends_on_position_or_invokes_actions() {
    let mut tree = Fixture {
        position: (0, 0),
        nodes: vec![node()],
    };
    let mut target = sanitize(&foreground(), &node()).unwrap();
    assert_eq!(resolve(&tree, &target, &|| true), Resolution::Resolved);
    tree.position = (-3800, 2011);
    assert_eq!(resolve(&tree, &target, &|| true), Resolution::Resolved);
    tree.nodes.push(node());
    assert_eq!(resolve(&tree, &target, &|| true), Resolution::Ambiguous);
    tree.nodes[1].password = Some(true);
    assert_eq!(resolve(&tree, &target, &|| true), Resolution::Ambiguous);
    tree.nodes.remove(0);
    assert_eq!(resolve(&tree, &target, &|| true), Resolution::Missing);
    tree.nodes.clear();
    assert_eq!(resolve(&tree, &target, &|| true), Resolution::Missing);
    tree.nodes.push(node());
    target.name_path = vec!["Another".into()];
    assert_eq!(resolve(&tree, &target, &|| true), Resolution::Missing);
}

#[test]
fn explicit_gate_consent_and_pause_fence_inflight_observations() {
    let mut session = Session::default();
    assert!(!session.active(1));
    assert!(session.start(false, true).is_none());
    assert!(session.start(true, false).is_none());
    let ticket = session.start(true, true).unwrap();
    assert!(session.active(ticket));
    assert!(session.start(true, true).is_none());
    let tree = Fixture {
        position: (0, 0),
        nodes: vec![node()],
    };
    let calls = std::cell::Cell::new(0);
    assert!(capture(&tree, &|| {
        calls.set(calls.get() + 1);
        calls.get() == 1
    })
    .is_none());
    session.stop();
    assert!(!session.active(ticket));
    let next = session.start(true, true).unwrap();
    assert_ne!(ticket, next);
    assert!(!session.active(ticket));
    session.stop();
    assert!(!session.active(next));
}

#[test]
fn reject_mixed_dialog_and_missing_signals_before_matching() {
    let target = sanitize(&foreground(), &node()).unwrap();
    for unsafe_node in [
        Node {
            dialog: Some(true),
            ..node()
        },
        Node {
            dialog: None,
            ..node()
        },
        Node { pid: 80, ..node() },
        Node {
            password: None,
            ..node()
        },
    ] {
        let tree = Fixture {
            position: (1, 1),
            nodes: vec![node(), unsafe_node],
        };
        assert_eq!(resolve(&tree, &target, &|| true), Resolution::Missing);
    }
}

#[test]
fn only_approved_top_level_editor_classes_with_known_display_policy() {
    assert!(window_allowed(NOTEPAD, "Notepad", Some(false), false));
    assert!(window_allowed(PAINT, "MSPaintApp", Some(false), false));
    assert!(!window_allowed(NOTEPAD, "#32770", Some(false), false));
    assert!(!window_allowed(NOTEPAD, "Notepad", Some(false), true));
    assert!(!window_allowed(NOTEPAD, "Notepad", None, false));
    assert!(!window_allowed(NOTEPAD, "Notepad", Some(true), false));
    assert!(!window_allowed(PAINT, "Notepad", Some(false), false));
}

#[test]
fn reject_untrusted_targets_before_inspection() {
    struct Never;
    impl Tree for Never {
        fn scan(&self, _: &dyn Fn() -> bool) -> Option<(Surface, Vec<Node>)> {
            panic!("blocked requests cannot inspect the desktop")
        }
    }
    let mut target = sanitize(&foreground(), &node()).unwrap();
    let value = serde_json::to_value(&target).unwrap();
    for extra in [
        "x",
        "y",
        "bounding_box",
        "screenshot",
        "value",
        "title",
        "clipboard",
    ] {
        let mut bad = value.clone();
        bad[extra] = serde_json::json!("untrusted");
        assert!(serde_json::from_value::<Target>(bad).is_err());
    }
    assert!(capture(&Never, &|| false).is_none());
    assert_eq!(resolve(&Never, &target, &|| false), Resolution::Missing);
    target.automation_id = "Login".into();
    assert_eq!(resolve(&Never, &target, &|| true), Resolution::Missing);
}
