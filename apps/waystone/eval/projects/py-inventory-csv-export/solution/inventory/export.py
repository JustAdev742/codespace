"""Exports of the inventory for other programs: CSV for now.

A CSV export has a header row and one row per item, ordered by SKU, with the columns
sku,name,qty,unit_price,location,value. unit_price and value (qty x the exact unit price) are
rounded to whole cents, half up (models.to_cents), and written as plain numbers with exactly
two decimals and no thousands separators, so that spreadsheets read them as numbers. Rows are
written by csv.writer and end with "\\n".
"""
from __future__ import annotations

import csv

from .models import to_cents

COLUMNS = ("sku", "name", "qty", "unit_price", "location", "value")
FORMATS = ("csv",)


def low_stock(items, below: int) -> list:
    """The items with fewer than `below` units in stock; an item with exactly `below` is left out."""
    return [item for item in items if item.qty < below]


def csv_row(item) -> list:
    """One item as the cells of a CSV row, in the order of COLUMNS."""
    return [item.sku, item.name, str(item.qty), plain_amount(item.unit_price), item.location,
            plain_amount(item.value)]


def plain_amount(amount) -> str:
    """Whole cents (half up), exactly two decimals, no thousands separators: 1699.00."""
    return f"{to_cents(amount):.2f}"


def write_csv(items, stream) -> int:
    """Write `items` to the text stream `stream` as CSV, header first and rows by SKU.

    Returns the number of item rows written.
    """
    rows = sorted(items, key=lambda item: item.sku)
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(COLUMNS)
    writer.writerows(csv_row(item) for item in rows)
    return len(rows)
