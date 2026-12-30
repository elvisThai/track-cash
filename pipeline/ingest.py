"""Extract and load: Notion export -> landing zone -> raw schema in DuckDB.

extract(): copy the relevant CSVs out of a Notion export into a new, immutable
           landing batch, with a manifest recording origin and checksums.
load():    load every landing file not yet loaded into raw.notion_<entity>,
           untransformed (all text) plus lineage columns. Loads are idempotent:
           a file whose checksum is already in raw._ingest_log is skipped.
"""

from __future__ import annotations

import csv
import hashlib
import json
import logging
import shutil
from datetime import datetime, timezone
from pathlib import Path

import duckdb

from .config import Paths
from .contracts import CONTRACTS, SourceContract, check_header, snake_case

log = logging.getLogger(__name__)

LINEAGE_COLUMNS = {
    "_batch_id": "VARCHAR",
    "_source_file": "VARCHAR",
    "_source_row": "INTEGER",
    "_file_sha256": "VARCHAR",
    "_loaded_at": "TIMESTAMP",
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def find_export_files(export_dir: Path) -> dict[str, Path]:
    """Locate each source database's CSV in a Notion export.

    Notion writes two files per database: "<name> <id>.csv" holds the rows of
    the view that was open, "<name> <id>_all.csv" holds every row. Prefer _all.
    """
    found: dict[str, Path] = {}
    for contract in CONTRACTS:
        pattern = contract.file_pattern()
        matches = sorted(p for p in export_dir.rglob("*.csv") if pattern.match(p.name))
        if not matches:
            log.warning("No %s file found in %s", contract.file_prefix, export_dir)
            continue
        full = [p for p in matches if p.stem.endswith("_all")]
        found[contract.entity] = (full or matches)[0]
    return found


def extract(export_dir: Path, paths: Paths, batch_id: str | None = None) -> Path:
    """Copy an export's source files into a new landing batch. Returns the batch folder."""
    export_dir = export_dir.expanduser().resolve()
    files = find_export_files(export_dir)
    if not files:
        raise FileNotFoundError(f"No Notion database CSVs found under {export_dir}")

    batch_id = batch_id or datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    batch_dir = paths.landing / batch_id
    batch_dir.mkdir(parents=True, exist_ok=False)

    manifest = {"batch_id": batch_id, "extracted_at": datetime.now(timezone.utc).isoformat(), "files": {}}
    for entity, src in files.items():
        dest = batch_dir / f"{entity}.csv"
        shutil.copy2(src, dest)
        manifest["files"][entity] = {"original_name": src.name, "sha256": sha256(dest)}
        log.info("Extracted %-8s <- %s", entity, src.name)
    (batch_dir / "manifest.json").write_text(json.dumps(manifest, indent=2))
    return batch_dir


def _ensure_raw_tables(con: duckdb.DuckDBPyConnection) -> None:
    con.execute("CREATE SCHEMA IF NOT EXISTS raw")
    con.execute("""
        CREATE TABLE IF NOT EXISTS raw._ingest_log (
            batch_id VARCHAR, entity VARCHAR, source_file VARCHAR, file_sha256 VARCHAR,
            row_count INTEGER, extra_columns VARCHAR, loaded_at TIMESTAMP
        )""")
    for contract in CONTRACTS:
        cols = [f'"{snake_case(c)}" VARCHAR' for c in contract.columns]
        cols += [f"{name} {dtype}" for name, dtype in LINEAGE_COLUMNS.items()]
        con.execute(f"CREATE TABLE IF NOT EXISTS raw.notion_{contract.entity} ({', '.join(cols)})")


def _read_rows(path: Path, contract: SourceContract) -> tuple[list[list[str | None]], list[str]]:
    with path.open(newline="", encoding="utf-8-sig") as f:
        reader = csv.reader(f)
        header = [h.strip() for h in next(reader, [])]
        extras = check_header(contract, header)
        index = {name: i for i, name in enumerate(header)}
        rows = []
        for record in reader:
            if not any(v.strip() for v in record):
                continue  # fully blank line
            rows.append([record[index[c]] if c in index and index[c] < len(record) else None
                         for c in contract.columns])
    return rows, extras


def load(paths: Paths) -> int:
    """Load all not-yet-loaded landing files. Returns the number of files loaded."""
    paths.ensure()
    loaded = 0
    with duckdb.connect(str(paths.warehouse)) as con:
        _ensure_raw_tables(con)
        seen = {(e, h) for e, h in con.execute("SELECT entity, file_sha256 FROM raw._ingest_log").fetchall()}

        for batch_dir in sorted(p for p in paths.landing.iterdir() if p.is_dir()):
            for contract in CONTRACTS:
                path = batch_dir / f"{contract.entity}.csv"
                if not path.exists():
                    continue
                digest = sha256(path)
                if (contract.entity, digest) in seen:
                    log.debug("Skip %s/%s: already loaded", batch_dir.name, path.name)
                    continue

                rows, extras = _read_rows(path, contract)
                now = datetime.now(timezone.utc).replace(tzinfo=None)
                source_file = f"{batch_dir.name}/{path.name}"
                records = [r + [batch_dir.name, source_file, i, digest, now] for i, r in enumerate(rows, start=1)]
                n_cols = len(contract.columns) + len(LINEAGE_COLUMNS)

                con.execute("BEGIN")
                try:
                    if records:
                        con.executemany(
                            f"INSERT INTO raw.notion_{contract.entity} VALUES ({', '.join('?' * n_cols)})", records)
                    con.execute("INSERT INTO raw._ingest_log VALUES (?, ?, ?, ?, ?, ?, ?)",
                                [batch_dir.name, contract.entity, source_file, digest, len(records),
                                 ",".join(extras), now])
                    con.execute("COMMIT")
                except Exception:
                    con.execute("ROLLBACK")
                    raise
                seen.add((contract.entity, digest))
                loaded += 1
                log.info("Loaded   %-8s %4d rows from %s", contract.entity, len(records), source_file)
    if not loaded:
        log.info("Nothing new to load")
    return loaded
