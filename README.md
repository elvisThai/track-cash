# Track Cash

A personal finance data pipeline. It takes exports from a Notion budget tracker, loads them into a DuckDB warehouse, models them with dbt, tests the data, and serves a dashboard of income, expenses and budgets on top of the cleaned models.

It started as a Notion page. Notion made it hard to add features or trust the totals, so the data moved into a proper pipeline. Notion is now just one source system.

```mermaid
flowchart LR
    N[Notion export<br/>CSV] -->|extract| L[Landing zone<br/>immutable batches<br/>+ checksum manifest]
    L -->|load| R[(raw schema<br/>DuckDB)]
    R --> S[staging<br/>parse and type]
    E[App event log<br/>JSONL, append-only] --> S
    S --> I[intermediate<br/>union, ids, validation]
    I --> M[marts<br/>fct_transactions<br/>monthly summary<br/>budget vs actual<br/>rejected rows]
    M --> A[Dashboard<br/>Python API]
    A -->|add / edit / delete| E
```

## How it works

| Layer | Where | What it does |
|---|---|---|
| Extract | `pipeline/ingest.py` | Finds the Expenses, Incomes and Budget CSVs in a Notion export. Prefers Notion's `_all.csv` files, which hold every row, over view-filtered ones. Copies them into a timestamped landing batch with a SHA-256 manifest. |
| Load | `pipeline/ingest.py` | Writes each file untransformed (all text) to `raw.notion_*` with lineage columns (`_batch_id`, `_source_file`, `_source_row`, `_file_sha256`, `_loaded_at`). Checks headers against [source contracts](pipeline/contracts.py). Files already in `raw._ingest_log` are skipped, so reruns are idempotent. |
| Staging | `transform/models/staging` | Parses Notion's formats (`$1,234.56`, `January 4, 2026`, date ranges, relation links like `Rent (Budget/Rent%20abc.md)`) from the latest snapshot. Reads the web app's event log live. |
| Intermediate | `transform/models/intermediate` | Unions income and expenses and assigns a deterministic `transaction_id`. Flags invalid rows with a reason, and keeps the latest app event per transaction. |
| Marts | `transform/models/marts` | `fct_transactions`, `mart_monthly_summary`, `mart_budget_vs_actual`, `dq_rejected_rows`. |
| App | `app/` | A standard-library Python server. Reads come from the marts, and writes are appended to the event log. |

### Design decisions

- **Snapshots, not deltas.** Notion exports are full snapshots with no change tracking. Every load is kept in `raw` for history and audit, and staging reads the latest batch.
- **Ids for a source that has none.** Notion CSVs have no row ids. A transaction's id is a hash of its content plus its occurrence number among identical rows. Two real identical purchases (same day, amount and description) stay two transactions, which the first version of this app got wrong. Ids are stable across re-exports while the row is unchanged.
- **Reject, don't drop.** Rows with an unreadable date or amount go to `dq_rejected_rows`, with the original text and source line, so they can be fixed in Notion. A reconciliation test proves every raw row is either a transaction or a rejection.
- **Event-sourced app writes.** The dashboard never updates the warehouse. Each add, edit or delete is appended to `data/app/events.jsonl`, and the models merge the latest event per transaction over the Notion rows. This makes app edits auditable and replayable, and keeps the pipeline the only writer to DuckDB.
- **Views all the way down.** The data is small, so every model is a view. App changes appear on the next read without re-running dbt. At larger volume, the marts would become incremental tables built on a schedule.

### Data quality

`dbt build` runs 32 data tests alongside the models:

- Keys: `unique` and `not_null` on transaction, event and budget keys, and a unique `(month, category)` on budget vs actual.
- Domain: accepted values for `type`, `source` and event `op`, plus a custom `non_negative` test on amounts.
- Reconciliation: every row of the latest snapshot is accounted for, and raw row counts match the ingest log.
- Monitoring: a warning (not a failure) whenever any source rows are rejected.

Ingestion has its own pytest suite covering `_all` file preference, idempotency, lineage, and contract violations failing without a partial load. An end-to-end test runs the whole flow on sample data and round-trips edits through the API and back through the models.

## Running it

Requires Python 3.10+.

```sh
make setup                                   # virtualenv, dependencies, data-safety git hook
make sample                                  # full pipeline on generated fake data
make app-sample                              # dashboard on the sample data: http://localhost:3001
make test                                    # pytest: ingestion unit tests + end-to-end
make docs                                    # dbt docs with the lineage graph: http://localhost:8081
```

With your own Notion data:

1. In Notion, open the tracker page, choose **••• → Export**, and pick **Markdown & CSV**, **All views**, with subpages included. Unzip the download.
2. Run `make pipeline FROM="~/Downloads/ExportBlock-..."`.
3. Run `make app` and open http://localhost:3000. On macOS, `make service` keeps it running in the background.

Each new export is another `make pipeline FROM=...`. Unchanged files are skipped.

## Privacy

Financial data never enters the repository:

- Everything under `data/` (landing files, warehouse, event log) is git-ignored, along with all CSV, DuckDB and JSONL files.
- A pre-commit hook (`.githooks/pre-commit`, enabled by `make setup`) rejects those files even when force-added.
- CI and the demo use a fake export generated by `scripts/generate_sample_data.py`. It mirrors Notion's format, including deliberately broken rows for the data tests to catch.

## Project layout

```
pipeline/     extract + load (Python), source contracts, CLI
transform/    dbt project: staging, intermediate, marts, tests, macros
app/          dashboard API (Python) and static frontend
scripts/      sample data generator, macOS service installer
tests/        ingestion unit tests and end-to-end test
```
