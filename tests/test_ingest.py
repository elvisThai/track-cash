import csv
import subprocess
import sys
from pathlib import Path

import duckdb
import pytest

from pipeline.config import PROJECT_ROOT, Paths
from pipeline.contracts import ContractError
from pipeline.ingest import extract, find_export_files, load

HEX = "0123456789abcdef0123456789abcdef"


@pytest.fixture
def paths(tmp_path) -> Paths:
    p = Paths(tmp_path / "data")
    p.ensure()
    return p


@pytest.fixture(scope="session")
def sample_export(tmp_path_factory) -> Path:
    out = tmp_path_factory.mktemp("export")
    subprocess.run([sys.executable, str(PROJECT_ROOT / "scripts" / "generate_sample_data.py"), str(out)], check=True)
    return out


def write_csv(path: Path, header: list[str], rows: list[list[str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def count(paths: Paths, table: str) -> int:
    with duckdb.connect(str(paths.warehouse), read_only=True) as con:
        return con.execute(f"SELECT count(*) FROM {table}").fetchone()[0]


def test_prefers_all_file_over_view_export(tmp_path):
    write_csv(tmp_path / f"Expenses {HEX}.csv", ["Expense", "Amount", "Date"], [["a", "$1", "January 1, 2026"]])
    write_csv(tmp_path / f"Expenses {HEX}_all.csv", ["Expense", "Amount", "Date"], [["a", "$1", "January 1, 2026"]])
    write_csv(tmp_path / "Budget" / "Rent" / f"Untitled {HEX}.csv", ["Name"], [["x"]])
    assert find_export_files(tmp_path)["expenses"].name == f"Expenses {HEX}_all.csv"


def test_load_is_idempotent(sample_export, paths):
    extract(sample_export, paths, batch_id="20260101T000000Z")
    assert load(paths) == 3
    expenses = count(paths, "raw.notion_expenses")
    assert expenses > 0

    assert load(paths) == 0, "re-running must not load the same files again"
    assert count(paths, "raw.notion_expenses") == expenses

    # An identical re-export lands as a new batch but has the same checksum: still skipped.
    extract(sample_export, paths, batch_id="20260102T000000Z")
    assert load(paths) == 0
    assert count(paths, "raw.notion_expenses") == expenses


def test_raw_rows_keep_lineage(sample_export, paths):
    extract(sample_export, paths, batch_id="20260101T000000Z")
    load(paths)
    with duckdb.connect(str(paths.warehouse), read_only=True) as con:
        nulls = con.execute("""
            SELECT count(*) FROM raw.notion_expenses
            WHERE _batch_id IS NULL OR _source_file IS NULL OR _source_row IS NULL OR _file_sha256 IS NULL
        """).fetchone()[0]
        logged = con.execute("SELECT sum(row_count) FROM raw._ingest_log WHERE entity = 'expenses'").fetchone()[0]
    assert nulls == 0
    assert logged == count(paths, "raw.notion_expenses")


def test_missing_required_column_fails_without_partial_load(tmp_path, paths):
    export = tmp_path / "export"
    write_csv(export / f"Expenses {HEX}_all.csv", ["Expense", "Date"], [["coffee", "January 1, 2026"]])
    extract(export, paths, batch_id="20260101T000000Z")
    with pytest.raises(ContractError, match="Amount"):
        load(paths)
    assert count(paths, "raw._ingest_log") == 0
