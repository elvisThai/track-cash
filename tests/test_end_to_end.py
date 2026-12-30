"""Full run on generated sample data: extract -> load -> dbt build -> API reads and writes."""

import json
import os
import subprocess
import sys
import threading
import urllib.request

import duckdb
import pytest

from app.server import serve
from pipeline.config import PROJECT_ROOT, Paths


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    root = tmp_path_factory.mktemp("e2e")
    export = root / "export"
    subprocess.run([sys.executable, str(PROJECT_ROOT / "scripts" / "generate_sample_data.py"), str(export)], check=True)
    env = {**os.environ, "TRACK_CASH_DATA_DIR": str(root / "data")}
    subprocess.run([sys.executable, "-m", "pipeline.run", "all", "--from", str(export)],
                   cwd=PROJECT_ROOT, env=env, check=True)
    return Paths(root / "data"), env


@pytest.fixture(scope="module")
def api(built):
    paths, _ = built
    server = serve(0, paths)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_address[1]}/api"

    def call(method, path, body=None):
        req = urllib.request.Request(base + path, method=method,
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req) as res:
            return json.loads(res.read())

    yield call
    server.shutdown()


def scalar(paths, sql):
    with duckdb.connect(str(paths.warehouse), read_only=True) as con:
        return con.execute(sql).fetchone()[0]


def test_bad_rows_are_rejected_not_dropped(built):
    paths, _ = built
    reasons = {r for (r,) in duckdb.connect(str(paths.warehouse), read_only=True)
               .execute("select rejection_reason from marts.dq_rejected_rows").fetchall()}
    assert reasons == {"empty row", "missing or unreadable amount"}


def test_identical_purchases_both_survive(built):
    paths, _ = built
    n = scalar(paths, """select count(*) from marts.fct_transactions
                         where description = 'coffee' and transaction_date = '2026-03-09' and amount = 4.75""")
    assert n == 2


def test_app_writes_flow_through_the_models(built, api):
    paths, env = built
    before = api("GET", "/transactions")

    created = api("POST", "/transactions", {"type": "expense", "amount": 12.5, "date": "2026-12-01",
                                            "description": "test lunch", "category": "Restaurant"})
    assert created["source"] == "app"

    notion_row = next(t for t in before if t["source"] == "notion")
    edited = api("PUT", f"/transactions/{notion_row['id']}", {**notion_row, "amount": 999})
    assert edited["amount"] == 999 and edited["is_edited"] is True

    victim = next(t for t in before if t["source"] == "notion" and t["id"] != notion_row["id"])
    api("DELETE", f"/transactions/{victim['id']}")

    after = {t["id"]: t for t in api("GET", "/transactions")}
    assert len(after) == len(before)  # one added, one deleted
    assert created["id"] in after and victim["id"] not in after

    # The data tests still pass with app events present.
    subprocess.run([sys.executable, "-m", "pipeline.run", "transform"], cwd=PROJECT_ROOT, env=env, check=True)


def test_status_reports_load_and_rejections(api):
    status = api("GET", "/status")
    assert status["latest_batch"] and status["last_loaded_at"]
    assert len(status["rejected_rows"]) == 2
