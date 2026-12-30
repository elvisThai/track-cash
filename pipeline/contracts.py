"""Source contracts: which Notion databases we ingest and the columns each must have.

A new export that is missing a required column fails loudly at ingest time
instead of silently producing wrong numbers downstream.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field


@dataclass(frozen=True)
class SourceContract:
    entity: str             # name of the raw table: raw.notion_<entity>
    file_prefix: str        # Notion names exports "<Database name> <32-hex id>[_all].csv"
    required: list[str]
    optional: list[str] = field(default_factory=list)

    @property
    def columns(self) -> list[str]:
        return self.required + self.optional

    def file_pattern(self) -> re.Pattern[str]:
        return re.compile(rf"^{re.escape(self.file_prefix)} [0-9a-f]{{32}}(_all)?\.csv$")


CONTRACTS = [
    SourceContract("expenses", "Expenses", required=["Expense", "Amount", "Date"], optional=["Budget"]),
    SourceContract("incomes", "Incomes", required=["Income", "Amount", "Date"], optional=["Type"]),
    SourceContract("budgets", "Budget", required=["Categories", "Monthly Budget"]),
]


class ContractError(ValueError):
    pass


def snake_case(name: str) -> str:
    return re.sub(r"[^0-9a-z]+", "_", name.strip().lower()).strip("_")


def check_header(contract: SourceContract, header: list[str]) -> list[str]:
    """Raise if required columns are missing; return the unexpected extra columns."""
    present = {h.strip() for h in header}
    missing = [c for c in contract.required if c not in present]
    if missing:
        raise ContractError(f"{contract.entity}: missing required column(s) {missing}; found {sorted(present)}")
    return sorted(present - set(contract.columns))
