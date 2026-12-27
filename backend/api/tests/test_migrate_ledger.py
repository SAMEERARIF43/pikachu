import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path

import pytest
from sqlalchemy import create_engine

from src.db import Base, Database


@pytest.fixture
def paths(tmp_path):
    source = tmp_path / "services" / "api" / "pebble.sqlite3"
    target = tmp_path / "backend" / "api" / source.name
    for path in (source, target):
        path.parent.mkdir(parents=True)
    # Match the old schema, before the Playbooks table was added.
    engine = create_engine(f"sqlite:///{source}")
    with engine.begin() as conn:
        conn.exec_driver_sql("PRAGMA journal_mode=WAL")
        tables = [table for table in Base.metadata.sorted_tables if table.name != "playbooks"]
        Base.metadata.create_all(conn, tables=tables)
    engine.dispose()
    return source, target


def test_checkpoint_and_verified_copies(paths):
    from src.migrate_ledger import migrate

    source, target = paths
    # Simulate an abrupt worker exit after commit, before SQLite closes its last handle.
    subprocess.run(
        [
            sys.executable,
            "-c",
            """
import os, sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("PRAGMA wal_autocheckpoint=0")
db.execute("INSERT INTO writer VALUES (42)")
db.execute("INSERT INTO activity_intervals VALUES (60, '2026-12-26', 'editor', NULL, 'u', 'w')")
db.commit()
os._exit(0)
""",
            str(source),
        ],
        check=True,
    )
    wal = Path(f"{source}-wal")
    assert wal.stat().st_size > 0 and Path(f"{source}-shm").exists()
    backup = migrate(source, target)
    assert not wal.exists() or wal.stat().st_size == 0
    assert len({source, target, backup}) == 3
    for path in (source, target, backup):
        assert path.is_file()
        with closing(sqlite3.connect(path)) as db:
            assert db.execute("SELECT id FROM writer").fetchall() == [(42,)]
            assert db.execute("SELECT kind FROM activity_intervals").fetchall() == [("editor",)]
            assert db.execute("PRAGMA journal_mode").fetchone() == ("wal",)
    assert not target.samefile(backup)
    if sys.platform != "win32":
        assert all(path.stat().st_mode & 0o077 == 0 for path in (target, backup))


@pytest.mark.parametrize("suffix", ["", "-wal", "-shm", "-journal", ".pre-migration.bak"])
def test_never_overwrite_existing_files(paths, suffix):
    from src.migrate_ledger import migrate

    source, target = paths
    existing = Path(f"{target}{suffix}")
    existing.write_bytes(b"untouched")
    with pytest.raises(FileExistsError):
        migrate(source, target)
    assert existing.read_bytes() == b"untouched"


@pytest.mark.parametrize("failed_copy", ["pebble.sqlite3.pre-migration.bak", "pebble.sqlite3"])
def test_row_count_mismatch_prevents_publication(paths, monkeypatch, failed_copy):
    from src import migrate_ledger

    source, target = paths
    original = migrate_ledger.row_counts

    def mismatch(db):
        result = original(db)
        path = Path(db.execute("PRAGMA database_list").fetchone()[2])
        if path != source and path.name == failed_copy:
            result["jobs"] += 1
        return result

    monkeypatch.setattr(migrate_ledger, "row_counts", mismatch)
    with pytest.raises(ValueError, match="row counts"):
        migrate_ledger.migrate(source, target)
    assert source.is_file() and not target.exists()
    assert not Path(f"{target}.pre-migration.bak").exists()


def test_refuse_active_writer(paths):
    from src.migrate_ledger import migrate

    source, target = paths
    with closing(sqlite3.connect(source)) as writer:
        writer.execute("BEGIN IMMEDIATE")
        with pytest.raises((sqlite3.OperationalError, ValueError)):
            migrate(source, target)
    assert not target.exists()


def test_refuse_legacy_or_missing_source(paths):
    from src.migrate_ledger import migrate

    source, target = paths
    legacy = source.with_name("activity.db")
    with pytest.raises(FileNotFoundError):
        migrate(legacy, target)
    with closing(sqlite3.connect(legacy)) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE activity_events (id INTEGER)")
    with pytest.raises(ValueError, match="authenticated Pebble ledger"):
        migrate(legacy, target)
    assert not target.exists()


def test_cli_uses_canonical_target_and_bootstraps_playbooks(paths, monkeypatch):
    from src import migrate_ledger

    source, target = paths
    monkeypatch.setattr(migrate_ledger, "OLD_LEDGER", source)
    monkeypatch.setattr(migrate_ledger, "DEFAULT_LEDGER", target)
    monkeypatch.setattr(sys, "argv", ["migrate_ledger"])
    migrate_ledger.main()
    Database(f"sqlite:///{target}").engine.dispose()
    with closing(sqlite3.connect(target)) as db:
        assert db.execute("SELECT count(*) FROM playbooks").fetchone() == (0,)
    with closing(sqlite3.connect(source)) as db:
        assert not db.execute("SELECT 1 FROM sqlite_schema WHERE name='playbooks'").fetchone()


@pytest.mark.parametrize("missing", ["unique", "primary", "foreign"])
def test_refuse_incomplete_key_constraints(paths, missing):
    from src.migrate_ledger import migrate

    source, target = paths
    malformed = source.with_name("malformed.sqlite3")
    # Rebuild a synthetic ledger with the same column names but a missing constraint.
    with closing(sqlite3.connect(source)) as original, closing(sqlite3.connect(malformed)) as db:
        db.execute("PRAGMA journal_mode=WAL")
        for name, ddl in original.execute("SELECT name, sql FROM sqlite_schema WHERE type='table'"):
            if name == "jobs" and missing == "unique":
                ddl = ddl.replace("UNIQUE (user_id, workspace_id, request_key)", "UNIQUE (id)")
            if name == "events" and missing == "primary":
                ddl = ddl.replace("PRIMARY KEY (job_id, sequence)", "PRIMARY KEY (sequence)")
            if name == "events" and missing == "foreign":
                ddl = ddl.replace(
                    "FOREIGN KEY(job_id) REFERENCES jobs (id)", "CHECK (job_id != '')"
                )
            db.execute(ddl)
    with pytest.raises(ValueError, match="Incompatible"):
        migrate(malformed, target)
    assert not target.exists()
