"""Web app backend: serves the dashboard and a JSON API over the warehouse marts.

Reads come from the dbt marts (read-only DuckDB connections, opened per
request so the pipeline can take the write lock between requests).
Writes never touch the warehouse: each add, edit or delete is appended to
data/app/events.jsonl, which the staging layer reads live. The marts are
views, so a change shows up on the next read without re-running dbt.

    python -m app.server [--port 3000]
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import threading
import time
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

import duckdb

from pipeline.config import Paths, get_paths

log = logging.getLogger("app")
STATIC_DIR = Path(__file__).resolve().parent / "static"
CONTENT_TYPES = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml"}

TRANSACTIONS_SQL = """
    select transaction_id as id, type, amount, transaction_date as date, description,
           coalesce(category, '') as category, coalesce(notes, '') as notes, source, is_edited
    from marts.fct_transactions
"""


class NotBuilt(Exception):
    """The warehouse or its marts do not exist yet: the pipeline has not run."""


class BadRequest(Exception):
    pass


def to_json(value):
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    raise TypeError(f"Cannot serialise {type(value)}")


class Store:
    def __init__(self, paths: Paths):
        self.paths = paths
        self._write_lock = threading.Lock()
        paths.ensure()

    def query(self, sql: str, params: list | None = None) -> list[dict]:
        if not self.paths.warehouse.exists():
            raise NotBuilt
        for attempt in range(40):
            try:
                with duckdb.connect(str(self.paths.warehouse), read_only=True) as con:
                    cur = con.execute(sql, params or [])
                    cols = [d[0] for d in cur.description]
                    return [dict(zip(cols, row)) for row in cur.fetchall()]
            except duckdb.CatalogException as err:
                raise NotBuilt from err
            except duckdb.IOException as err:
                # The pipeline holds the write lock while it runs; wait for it.
                if "lock" not in str(err).lower() or attempt == 39:
                    raise
                time.sleep(0.25)
        raise AssertionError("unreachable")

    def append_event(self, op: str, transaction_id: str, fields: dict | None = None) -> None:
        event = {
            "event_id": str(uuid.uuid4()),
            "event_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f"),
            "op": op,
            "transaction_id": transaction_id,
            **(fields or {}),
        }
        line = json.dumps(event) + "\n"
        with self._write_lock, self.paths.app_events.open("a", encoding="utf-8") as f:
            f.write(line)
            f.flush()

    def get(self, transaction_id: str) -> dict | None:
        rows = self.query(TRANSACTIONS_SQL + " where transaction_id = ?", [transaction_id])
        return rows[0] if rows else None


def validate(body: dict) -> dict:
    try:
        amount = abs(float(body.get("amount")))
    except (TypeError, ValueError):
        raise BadRequest("Amount must be a number")
    day = str(body.get("date") or "")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
        raise BadRequest("Date must be YYYY-MM-DD")
    description = str(body.get("description") or "").strip()
    if not description:
        raise BadRequest("Description is required")
    return {
        "type": "income" if body.get("type") == "income" else "expense",
        "transaction_date": day,
        "amount": round(amount, 2),
        "description": description,
        "category": str(body.get("category") or "").strip(),
        "notes": str(body.get("notes") or "").strip(),
    }


def make_handler(store: Store):
    class Handler(BaseHTTPRequestHandler):
        server_version = "TrackCash"

        def log_message(self, fmt, *args):
            log.debug("%s %s", self.address_string(), fmt % args)

        def send_json(self, status: int, payload) -> None:
            body = json.dumps(payload, default=to_json).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def read_body(self) -> dict:
            length = int(self.headers.get("Content-Length") or 0)
            if length > 1_000_000:
                raise BadRequest("Request too large")
            try:
                return json.loads(self.rfile.read(length) or b"{}")
            except json.JSONDecodeError:
                raise BadRequest("Body must be JSON")

        def handle_any(self, method: str) -> None:
            path = urlparse(self.path).path
            try:
                if path.startswith("/api/"):
                    self.api(method, [unquote(p) for p in path.split("/")[2:] if p])
                elif method == "GET":
                    self.static(path)
                else:
                    self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "Method not allowed"})
            except BadRequest as err:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(err)})
            except NotBuilt:
                self.send_json(HTTPStatus.SERVICE_UNAVAILABLE,
                               {"error": "No data yet: run the pipeline first", "not_built": True})
            except Exception:
                log.exception("Request failed: %s %s", method, path)
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Internal error"})

        def do_GET(self): self.handle_any("GET")
        def do_POST(self): self.handle_any("POST")
        def do_PUT(self): self.handle_any("PUT")
        def do_DELETE(self): self.handle_any("DELETE")

        def api(self, method: str, parts: list[str]) -> None:
            resource, item = (parts + [None, None])[:2]

            if resource == "transactions":
                if method == "GET" and item is None:
                    return self.send_json(HTTPStatus.OK, store.query(TRANSACTIONS_SQL))
                if method == "POST" and item is None:
                    new_id = "app-" + uuid.uuid4().hex[:12]
                    store.append_event("upsert", new_id, validate(self.read_body()))
                    return self.send_json(HTTPStatus.CREATED, store.get(new_id))
                if item and method in ("PUT", "DELETE"):
                    if store.get(item) is None:
                        return self.send_json(HTTPStatus.NOT_FOUND, {"error": "Transaction not found"})
                    if method == "PUT":
                        store.append_event("upsert", item, validate(self.read_body()))
                        return self.send_json(HTTPStatus.OK, store.get(item))
                    store.append_event("delete", item)
                    return self.send_json(HTTPStatus.OK, {"id": item, "deleted": True})

            if resource == "budgets" and method == "GET":
                return self.send_json(HTTPStatus.OK, store.query("""
                    select strftime(month, '%Y-%m') as month, category, monthly_budget, spent, remaining, utilization
                    from marts.mart_budget_vs_actual"""))

            if resource == "status" and method == "GET":
                load = store.query("""
                    select max(loaded_at) as last_loaded_at, max(batch_id) as latest_batch
                    from raw._ingest_log""")[0]
                rejected = store.query("""
                    select rejection_reason, type, source_row, description, date_raw, amount_raw
                    from marts.dq_rejected_rows order by type, source_row""")
                return self.send_json(HTTPStatus.OK, {**load, "rejected_rows": rejected})

            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})

        def static(self, path: str) -> None:
            rel = "index.html" if path in ("", "/") else unquote(path).lstrip("/")
            file = (STATIC_DIR / rel).resolve()
            if not file.is_relative_to(STATIC_DIR) or not file.is_file():
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            body = file.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", CONTENT_TYPES.get(file.suffix, "application/octet-stream") + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(body)

    return Handler


def serve(port: int, paths: Paths | None = None) -> ThreadingHTTPServer:
    return ThreadingHTTPServer(("127.0.0.1", port), make_handler(Store(paths or get_paths())))


def main() -> None:
    parser = argparse.ArgumentParser(description="Track Cash web app")
    parser.add_argument("--port", type=int, default=3000)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(message)s")
    server = serve(args.port)
    log.info("Track Cash running at http://localhost:%d (data: %s)", args.port, get_paths().data_dir)
    server.serve_forever()


if __name__ == "__main__":
    main()
