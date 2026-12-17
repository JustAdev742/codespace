"""Print one month's statement from a CSV file of bills.

    python3 cli.py examples/march.csv 2026-03

The CSV file has a header row with the columns date, description, amount and shared_by (the
names of the people who share the bill, separated by spaces), and optionally quantity and
vat. When quantity or vat is filled in, amount is the price of one unit and the bill is
recorded with Ledger.add_purchase (quantity 1 when empty, VAT in percent). An account is
opened for every name that appears in shared_by.
"""
from __future__ import annotations

import csv
import sys

from ledger import Ledger, monthly_statement


def load_ledger(path: str) -> Ledger:
    """Read the bills in a CSV file into a new ledger."""
    ledger = Ledger()
    with open(path, newline="", encoding="utf-8") as handle:
        for number, row in enumerate(csv.DictReader(handle), start=2):
            names = (row.get("shared_by") or "").split()
            for name in names:
                if name not in ledger.accounts:
                    ledger.open_account(name)
            amount = (row.get("amount") or "").strip()
            quantity = (row.get("quantity") or "").strip()
            vat = (row.get("vat") or "").strip()
            try:
                if quantity or vat:
                    ledger.add_purchase(row["date"], row["description"], amount, quantity or 1, names, vat=vat or None)
                else:
                    ledger.add_bill(row["date"], row["description"], amount, names)
            except (KeyError, TypeError, ValueError) as error:
                raise SystemExit(f"{path}, line {number}: {error}") from None
    return ledger


def main(argv=None) -> int:
    args = sys.argv[1:] if argv is None else list(argv)
    if len(args) != 2:
        print("usage: python3 cli.py BILLS.csv YYYY-MM", file=sys.stderr)
        return 2
    path, period = args
    year, _, month = period.partition("-")
    if not (year.isdigit() and month.isdigit()):
        print(f"not a month: {period!r} (expected YYYY-MM)", file=sys.stderr)
        return 2
    statement = monthly_statement(load_ledger(path), int(year), int(month))
    sys.stdout.write(statement.render())
    return 0


if __name__ == "__main__":
    sys.exit(main())
