"""Generate a fake Notion export that mirrors the real source's format.

The output matches what Notion's "Markdown & CSV" export produces for the
Budget & Finance Tracker template: money as "$1,234.56", dates as
"January 4, 2026", relations as "Name (Path%20To%20Page.md)", and a UTF-8 BOM.
A few deliberately broken rows are included so data quality checks have
something to catch.

Usage: python scripts/generate_sample_data.py [output_dir]
"""

from __future__ import annotations

import csv
import random
import sys
from datetime import date, timedelta
from pathlib import Path

SEED = 42
START = date(2025, 7, 1)
END = date(2026, 12, 31)
DB_PATH = "Budget%20&%20Finance%20Tracker/Database"

BUDGETS = {
    "Rent": 1400,
    "Groceries": 450,
    "Restaurant": 250,
    "Transport": 300,
    "Bills": 220,
    "Subscriptions": 50,
    "Shopping": 200,
    "Activities": 150,
}

# category -> (descriptions, min amount, max amount, expected count per month)
SPENDING = {
    "Groceries": (["grocery run", "farmers market", "costco"], 15, 140, 6),
    "Restaurant": (["coffee", "lunch with friends", "pizza night", "sushi"], 5, 70, 5),
    "Transport": (["gas", "transit pass", "parking", "oil change"], 10, 120, 3),
    "Subscriptions": (["music streaming", "video streaming", "cloud storage"], 3, 20, 2),
    "Shopping": (["clothes", "electronics", "home goods"], 20, 180, 2),
    "Activities": (["gym", "movies", "concert tickets"], 12, 90, 2),
}


def page_link(folder: str, name: str, rng: random.Random) -> str:
    page_id = "%032x" % rng.getrandbits(128)
    return f"{name} ({DB_PATH}/{folder}/{name.replace(' ', '%20')}%20{page_id}.md)"


def money(amount: float) -> str:
    return f"${amount:,.2f}"


def notion_date(d: date) -> str:
    return f"{d.strftime('%B')} {d.day}, {d.year}"


def months(start: date, end: date):
    d = start.replace(day=1)
    while d <= end:
        yield d
        d = (d.replace(day=28) + timedelta(days=4)).replace(day=1)


def build_expenses(rng: random.Random) -> list[dict]:
    rows = []
    for month in months(START, END):
        rows.append({"desc": "rent", "cat": "Rent", "amount": BUDGETS["Rent"], "date": month})
        rows.append({"desc": "phone + internet", "cat": "Bills", "amount": round(rng.uniform(150, 210), 2),
                     "date": month + timedelta(days=7)})
        for cat, (descs, lo, hi, per_month) in SPENDING.items():
            for _ in range(max(0, round(rng.gauss(per_month, 1)))):
                day = month + timedelta(days=rng.randrange(28))
                rows.append({"desc": rng.choice(descs), "cat": cat,
                             "amount": round(rng.uniform(lo, hi), 2), "date": day})
    # A genuine duplicate purchase: same item, same day, same price. Both must survive.
    rows.append({"desc": "coffee", "cat": "Restaurant", "amount": 4.75, "date": date(2026, 3, 9)})
    rows.append({"desc": "coffee", "cat": "Restaurant", "amount": 4.75, "date": date(2026, 3, 9)})

    out = []
    for r in rows:
        month_name = f"{r['date'].strftime('%B')} {r['date'].year}"
        out.append({
            "Expense": r["desc"],
            "Amount": money(r["amount"]),
            "Budget": page_link("Budget", r["cat"], rng),
            "Date": notion_date(r["date"]),
            "Month Classification": page_link("Month Classification", month_name, rng),
            "This Month": "$0.00",
        })
    # Broken rows, as they show up in real exports.
    out.append({"Expense": "", "Amount": "", "Budget": "", "Date": "November 30, 2026",
                "Month Classification": "", "This Month": "$0.00"})  # empty row with only a date
    out.append({"Expense": "refund pending", "Amount": "TBD", "Budget": page_link("Budget", "Shopping", rng),
                "Date": "October 2, 2026", "Month Classification": "", "This Month": "$0.00"})
    rng.shuffle(out)
    return out


def build_incomes(rng: random.Random) -> list[dict]:
    out = []
    for month in months(START, END):
        for day in (1, 15):
            d = month + timedelta(days=day - 1)
            out.append({"Income": "Salary", "Amount": money(1650), "Date": notion_date(d), "Type": "Salary"})
        if rng.random() < 0.4:
            d = month + timedelta(days=rng.randrange(28))
            out.append({"Income": "freelance project", "Amount": money(round(rng.uniform(150, 900), 2)),
                        "Date": notion_date(d), "Type": "Side income"})
    out.append({"Income": "tax refund", "Amount": money(812.40), "Date": notion_date(date(2026, 4, 22)),
                "Type": "Refund"})
    for row in out:
        row["Month Classification"] = ""
    return out


def build_budgets(rng: random.Random) -> list[dict]:
    return [{"Categories": cat, "Expenses": "", "Monthly Budget": money(amount), "This Month": "0",
             "Utilization": "0%"} for cat, amount in BUDGETS.items()]


def write(path: Path, rows: list[dict]) -> None:
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "sample_data/notion_export")
    db_dir = out_dir / "Budget & Finance Tracker" / "Database"
    db_dir.mkdir(parents=True, exist_ok=True)
    rng = random.Random(SEED)
    write(db_dir / "Expenses 0f3c9a1e2b7d4c5e8a9b0c1d2e3f4a5b_all.csv", build_expenses(rng))
    write(db_dir / "Incomes 1a2b3c4d5e6f47a8b9c0d1e2f3a4b5c6_all.csv", build_incomes(rng))
    write(db_dir / "Budget 2b3c4d5e6f7a48b9c0d1e2f3a4b5c6d7_all.csv", build_budgets(rng))
    print(f"Wrote sample Notion export to {db_dir}")


if __name__ == "__main__":
    main()
