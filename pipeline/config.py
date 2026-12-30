"""Filesystem layout. Every path can be redirected with TRACK_CASH_DATA_DIR,
which is how tests and the sample-data demo stay away from real data."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DBT_PROJECT_DIR = PROJECT_ROOT / "transform"


@dataclass(frozen=True)
class Paths:
    data_dir: Path

    @property
    def landing(self) -> Path:
        """Immutable copies of each Notion export, one folder per batch."""
        return self.data_dir / "landing" / "notion"

    @property
    def warehouse(self) -> Path:
        return self.data_dir / "warehouse" / "track_cash.duckdb"

    @property
    def app_events(self) -> Path:
        """Append-only log of changes made in the web app."""
        return self.data_dir / "app" / "events.jsonl"

    def ensure(self) -> None:
        self.landing.mkdir(parents=True, exist_ok=True)
        self.warehouse.parent.mkdir(parents=True, exist_ok=True)
        self.app_events.parent.mkdir(parents=True, exist_ok=True)
        self.app_events.touch(exist_ok=True)

    def dbt_env(self) -> dict[str, str]:
        return {
            "TRACK_CASH_WAREHOUSE": str(self.warehouse),
            "TRACK_CASH_APP_EVENTS": str(self.app_events),
        }


def get_paths() -> Paths:
    return Paths(Path(os.environ.get("TRACK_CASH_DATA_DIR", PROJECT_ROOT / "data")).resolve())
