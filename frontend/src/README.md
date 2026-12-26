# Pebble desktop

The Vite entry point is `main.tsx`. The main panel owns the runner and its task list. The non-focusable pet window receives just appearance preferences and the current pose through local Tauri events. Use the settings panel to move the floating pet with arrow keys.

- `App.tsx` coordinates onboarding, navigation, keyboard shortcuts, activity and accessibility.
- `Pet.tsx` defines the eight poses and the SVG renderer. `desktop.tsx` bridges native actions.
- `samples.ts` validates the four bundled fixture files. `runner.ts` replays steps in memory and checks references against matching inputs before returning a result.
- `Detail.tsx` renders the verified result, evidence, editable draft, controls and timeline.

See the [root instructions](../../../README.md) for test commands and [product requirements](../../../docs/PRD.md) for scope.
