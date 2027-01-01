# Ubuntu voice dictation status
Agent: @Codex  ·  Date: 2026-12-31 20:02 PKT

## Done
- Checked the default API and the local Python environment at `8cca8a3`. Ran 13 matching ActivityPanel tests successfully.
- The checked-in voice tests failed collection at line 387. Kept both sides in a temporary copy with conflict markers removed. All 27 simulated tests passed outside the sandbox after the sandboxed async runner stalled. No microphone was used.

## Found
- The default API supplies no voice factory. The virtual environment lacks sounddevice and local recognition dependencies. Spoken input is unavailable in this setup.

## Next
- @Developer-B should reconcile the test conflict with both sets of tests intact, connect the offline recognizer and verify microphone input through job submission on Ubuntu with consent.
