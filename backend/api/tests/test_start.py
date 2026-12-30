import os
import secrets
import shutil
import subprocess
from pathlib import Path

import pytest


def launcher_bash():
    if os.name == "nt":
        # Git for Windows supplies both Bash and the POSIX tools used by start.sh.
        git = shutil.which("git")
        if git:
            for directory in Path(git).resolve().parents[:3]:
                bash = directory / "usr/bin/bash.exe"
                if bash.is_file():
                    return bash
        pytest.fail("Install Git for Windows and place its git.exe on PATH for this test.")
    bash = shutil.which("bash")
    if not bash:
        pytest.fail("Bash is required to test the API launcher.")
    return Path(bash)


def test_start_requires_private_session_and_keeps_it_out_of_output(tmp_path):
    bash = launcher_bash()
    script = tmp_path / "start.sh"
    shutil.copy(Path(__file__).parents[1] / "start.sh", script)
    interpreter = tmp_path / ".venv/bin/python"
    interpreter.parent.mkdir(parents=True)
    interpreter.write_bytes(b'#!/bin/sh\nprintf "%s\\n" "$@"\n')
    interpreter.chmod(0o700)
    env = {k: os.environ[k] for k in ("SystemRoot", "TMP", "TEMP") if k in os.environ}
    env["PATH"] = str(bash.parent) + os.pathsep + os.defpath
    missing = subprocess.run(
        [bash, script.name], cwd=tmp_path, env=env, capture_output=True, timeout=20, check=False
    )
    assert missing.returncode == 1
    assert b"PEBBLE_SESSIONS" in missing.stderr
    marker = secrets.token_hex(24)
    started = subprocess.run(
        [bash, "-x", script.name],
        cwd=tmp_path,
        env={**env, "PEBBLE_SESSIONS": marker},
        capture_output=True,
        timeout=20,
        check=False,
    )
    # Avoid pytest assertion introspection disclosing output if redaction regresses.
    if marker.encode() in started.stdout or marker.encode() in started.stderr:
        pytest.fail("API launcher disclosed the synthetic session marker.")
    assert started.returncode == 0
    assert b"127.0.0.1" in started.stdout and b"--no-access-log" in started.stdout
