import shutil
import subprocess
from pathlib import Path


def test_start_requires_private_session_and_keeps_it_out_of_output(tmp_path):
    script = tmp_path / "start.sh"
    shutil.copy(Path(__file__).parents[1] / "start.sh", script)
    interpreter = tmp_path / ".venv/bin/python"
    interpreter.parent.mkdir(parents=True)
    interpreter.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
    interpreter.chmod(0o700)
    missing = subprocess.run([str(script)], check=False, env={}, capture_output=True)
    assert missing.returncode != 0 and b"PEBBLE_SESSIONS" in missing.stderr
    started = subprocess.run(
        ["bash", "-x", str(script)],
        env={"PEBBLE_SESSIONS": "private-test-marker"},
        capture_output=True,
        check=True,
    )
    assert b"private-test-marker" not in started.stdout + started.stderr
    assert b"127.0.0.1" in started.stdout and b"--no-access-log" in started.stdout
