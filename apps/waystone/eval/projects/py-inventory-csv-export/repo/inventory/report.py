"""Text for people: the stock table that `list` prints.

Amounts are rounded to whole cents with `models.to_cents` and written with two decimals and
commas between thousands, so that a column of them reads easily: 1,699.00. Rows are ordered by
location, then by SKU, which is how the store is walked when stock is counted.
"""
from __future__ import annotations

from decimal import Decimal

from .models import to_cents

HEADINGS = ("SKU", "NAME", "QTY", "PRICE", "VALUE", "LOCATION")
RIGHT_ALIGNED = {2, 3, 4}
NAME_WIDTH = 32


def money(amount: Decimal) -> str:
    """An amount for people: whole cents (half up), two decimals, thousands separated."""
    return f"{to_cents(amount):,.2f}"


def shelf_order(item) -> tuple:
    """The order of the stock table: by location, then by SKU."""
    return (item.location, item.sku)


def stock_table(items) -> str:
    """The table `list` prints: a heading row, one row per item in shelf order, and a last
    line with the number of items and their total value."""
    items = sorted(items, key=shelf_order)
    rows = [HEADINGS]
    for item in items:
        rows.append((item.sku, _clip(item.name), str(item.qty), money(item.unit_price),
                     money(item.value), item.location))
    widths = [max(len(row[column]) for row in rows) for column in range(len(HEADINGS))]
    lines = []
    for row in rows:
        cells = [cell.rjust(width) if column in RIGHT_ALIGNED else cell.ljust(width)
                 for column, (cell, width) in enumerate(zip(row, widths))]
        lines.append("  ".join(cells).rstrip())
    total = sum((item.value for item in items), Decimal(0))
    count = f"{len(items)} item" if len(items) == 1 else f"{len(items)} items"
    lines.append(f"{count}, total value {money(total)}")
    return "\n".join(lines) + "\n"


def _clip(name: str) -> str:
    """A name cut to the width of the NAME column."""
    return name if len(name) <= NAME_WIDTH else name[: NAME_WIDTH - 3] + "..."
