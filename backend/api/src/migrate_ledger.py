"""Offline, no-overwrite migration of a trusted pre-restructure WAL ledger."""

import argparse
import os
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from sqlalchemy import UniqueConstraint

from .db import DEFAULT_LEDGER, Base

OLD_LEDGER = DEFAULT_LEDGER.parents[2] / "services" / "api" / DEFAULT_LEDGER.name


def check_table(db: sqlite3.Connection, name: str):
    # create_all can add a missing table, but cannot repair an existing table.
    table = Base.metadata.tables[name]
    info = db.execute("SELECT name, pk FROM pragma_table_info(?) ORDER BY pk", (name,)).fetchall()
    primary = [column for column, position in info if position]
    expected_unique = {
        tuple(key.columns.keys()) for key in table.constraints if isinstance(key, UniqueConstraint)
    }
    unique = {
        tuple(
            row[0]
            for row in db.execute("SELECT name FROM pragma_index_info(?) ORDER BY seqno", (index,))
        )
        for (index,) in db.execute(
            """SELECT name FROM pragma_index_list(?)
               WHERE "unique" AND origin != 'pk' AND NOT partial""",
            (name,),
        )
    }
    foreign = {
        (key.parent.name, key.column.table.name, key.column.name) for key in table.foreign_keys
    }
    declared = db.execute('SELECT "from", "table", "to" FROM pragma_foreign_key_list(?)', (name,))
    if (
        {column for column, _ in info} != set(table.columns.keys())
        or primary != list(table.primary_key.columns.keys())
        or unique != expected_unique
        or set(declared) != foreign
    ):
        raise ValueError("Incompatible ledger schema")


def row_counts(db: sqlite3.Connection) -> dict[str, int]:
    if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("SQLite integrity check failed")
    if db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("Orphaned foreign keys")
    tables = {
        name
        for (name,) in db.execute(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'"
        )
    }
    # Only count known ledger tables. Older ledgers may predate activity or Playbooks.
    if not {"jobs", "events", "dispatches"} <= tables <= Base.metadata.tables.keys():
        raise ValueError("Expected an authenticated Pebble ledger")
    counts = {}
    for name in sorted(tables):
        check_table(db, name)
        counts[name] = db.execute(f'SELECT count(*) FROM "{name}"').fetchone()[0]
    return counts


def check_available(path: Path):
    for suffix in ("", "-wal", "-shm", "-journal"):
        candidate = Path(f"{path}{suffix}")
        if os.path.lexists(candidate):
            raise FileExistsError(f"Refusing to overwrite {candidate.name}")


def migrate(source: Path, target: Path) -> Path:
    """Preserve the original and publish two independent, verified snapshots."""
    source = source.resolve(strict=True)
    backup = target.with_name(target.name + ".pre-migration.bak")
    check_available(target)
    check_available(backup)
    with closing(sqlite3.connect(source.as_uri() + "?mode=rw", uri=True, timeout=1)) as db:
        # Retain the exclusive lock across checkpoint, verification and publication.
        db.execute("PRAGMA locking_mode=EXCLUSIVE")
        if db.execute("PRAGMA journal_mode").fetchone() != ("wal",):
            raise ValueError("Source must be a WAL ledger")
        db.execute("BEGIN EXCLUSIVE")
        db.execute("COMMIT")
        expected = row_counts(db)
        if db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone() != (0, 0, 0):
            raise ValueError("Checkpoint incomplete. Stop all ledger clients")
        with TemporaryDirectory(dir=target.parent) as staging:
            for output in (backup, target):
                staged = Path(staging) / output.name
                staged.touch(mode=0o600, exist_ok=False)
                with closing(sqlite3.connect(staged)) as dest:
                    db.backup(dest)
                with closing(sqlite3.connect(staged.as_uri() + "?mode=ro", uri=True)) as copy:
                    if row_counts(copy) != expected:
                        raise ValueError("Ledger row counts differ")
            for output in (backup, target):
                check_available(output)
                # Same-filesystem publication fails atomically if the name now exists.
                os.link(Path(staging) / output.name, output)
    return backup


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=OLD_LEDGER)
    args = parser.parse_args()
    try:
        backup = migrate(args.source, DEFAULT_LEDGER)
    except (OSError, sqlite3.Error, ValueError) as exc:
        parser.exit(1, f"Migration stopped: {exc}\n")
    print(f"Verified {DEFAULT_LEDGER.name} and {backup.name}. Original retained.")


if __name__ == "__main__":
    main()
