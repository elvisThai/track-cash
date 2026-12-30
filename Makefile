PYTHON ?= python3
VENV   := .venv
PY     := $(VENV)/bin/python
SAMPLE := build/sample

.PHONY: help setup pipeline transform sample sample-data app app-sample test docs service clean

help:  ## Show available commands
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-12s %s\n", $$1, $$2}'

setup:  ## Create the virtualenv, install dependencies, enable the data-safety git hook
	$(PYTHON) -m venv $(VENV)
	$(PY) -m pip install --quiet --upgrade pip
	$(PY) -m pip install --quiet -r requirements.txt
	git config core.hooksPath .githooks

pipeline:  ## Load a Notion export and rebuild: make pipeline FROM="~/Downloads/ExportBlock-..."
	$(PY) -m pipeline.run all $(if $(FROM),--from "$(FROM)")

transform:  ## Rebuild the dbt models and run data tests
	$(PY) -m pipeline.run transform

sample-data:  ## Generate a fake Notion export in sample_data/
	$(PY) scripts/generate_sample_data.py sample_data/notion_export

sample: sample-data  ## Run the whole pipeline on fake data (in build/sample, never touches data/)
	rm -rf $(SAMPLE)
	TRACK_CASH_DATA_DIR=$(SAMPLE) $(PY) -m pipeline.run all --from sample_data/notion_export

app:  ## Start the dashboard on http://localhost:3000
	$(PY) -m app.server

app-sample:  ## Start the dashboard on the sample data
	TRACK_CASH_DATA_DIR=$(SAMPLE) $(PY) -m app.server --port 3001

test:  ## Run unit and end-to-end tests
	$(PY) -m pytest -q

docs:  ## Generate and serve dbt docs with the lineage graph
	$(PY) -m pipeline.run docs

service:  ## macOS: keep the dashboard running in the background, starting at login
	scripts/install_service.sh

clean:  ## Remove build artefacts (keeps your data/)
	rm -rf build sample_data transform/target transform/logs .pytest_cache
