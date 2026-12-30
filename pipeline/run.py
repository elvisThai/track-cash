"""Pipeline entry point.

    python -m pipeline.run all --from ~/Downloads/ExportBlock-...   extract, load, transform
    python -m pipeline.run extract --from <export dir>               copy export into landing
    python -m pipeline.run load                                       load new landing files into raw
    python -m pipeline.run transform                                  dbt build (models + tests)
    python -m pipeline.run docs                                       generate and serve dbt docs
"""

from __future__ import annotations

import argparse
import logging
import os
import subprocess
import sys
from pathlib import Path

from .config import DBT_PROJECT_DIR, Paths, get_paths
from .ingest import extract, load

log = logging.getLogger("pipeline")


def dbt(paths: Paths, *args: str) -> None:
    paths.ensure()
    env = {**os.environ, **paths.dbt_env()}
    dbt_bin = Path(sys.executable).with_name("dbt")
    cmd = [str(dbt_bin if dbt_bin.exists() else "dbt"), *args,
           "--project-dir", str(DBT_PROJECT_DIR), "--profiles-dir", str(DBT_PROJECT_DIR)]
    log.info("Running %s", " ".join(cmd[:2]))
    result = subprocess.run(cmd, env=env)
    if result.returncode != 0:
        raise SystemExit(f"dbt {args[0]} failed (exit code {result.returncode})")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="pipeline", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=["all", "extract", "load", "transform", "docs"])
    parser.add_argument("--from", dest="export_dir", type=Path, help="Folder of an unzipped Notion export")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(message)s", datefmt="%H:%M:%S")
    paths = get_paths()
    paths.ensure()
    log.info("Data directory: %s", paths.data_dir)

    if args.step == "extract" and not args.export_dir:
        parser.error("extract needs --from <export dir>")
    if args.step in ("all", "extract") and args.export_dir:
        extract(args.export_dir, paths)
    if args.step in ("all", "load"):
        load(paths)
    if args.step in ("all", "transform"):
        dbt(paths, "build")
    if args.step == "docs":
        dbt(paths, "docs", "generate")
        dbt(paths, "docs", "serve", "--port", "8081")


if __name__ == "__main__":
    main()
