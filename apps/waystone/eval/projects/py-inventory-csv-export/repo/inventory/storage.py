"""The inventory file: one JSON document that holds every item.

    {"items": [{"sku": "BLT-008", "name": "Hex bolt M8 x 40", "qty": 120,
                "unit_price": "0.35", "location": "A-01"}]}

Prices are written as strings so that they stay exact; `load` also reads a price written as
a JSON number, exactly, as a Decimal. Items stay in the order they were added. A file that
does not exist yet is an empty inventory, and the first `save` creates it. `save` writes a
new file next to the old one and then replaces it, so an interrupted save never leaves half a
file behind.
"""
from __future__ import annotations

import json
import os
import tempfile
from decimal import Decimal
from pathlib import Path

from .models import Item

FIELDS = ("sku", "name", "qty", "unit_price", "location")


class StorageError(Exception):
    """The inventory file cannot be read or written, or does not hold an inventory."""


def load(path) -> dict[str, Item]:
    """The items in the file at `path`, by SKU, in the order they were added.

    Returns an empty dict when the file does not exist. Raises StorageError when it cannot
    be read or holds anything but a valid inventory.
    """
    path = Path(path)
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return {}
    except (OSError, UnicodeDecodeError) as error:
        raise StorageError(f"cannot read {path}: {error}") from None
    try:
        document = json.loads(text, parse_float=Decimal)
    except ValueError as error:
        raise StorageError(f"{path} is not valid JSON: {error}") from None
    records = document.get("items") if isinstance(document, dict) else None
    if not isinstance(records, list):
        raise StorageError(f"{path} has no list of items")
    items: dict[str, Item] = {}
    for number, record in enumerate(records, start=1):
        item = _item_from(record, f"{path}, item {number}")
        if item.sku in items:
            raise StorageError(f"{path}, item {number}: the SKU {item.sku} appears twice")
        items[item.sku] = item
    return items


def _item_from(record, where: str) -> Item:
    if not isinstance(record, dict):
        raise StorageError(f"{where}: expected an object")
    missing = [name for name in FIELDS if name not in record]
    if missing:
        raise StorageError(f"{where}: missing {', '.join(missing)}")
    try:
        return Item(**{name: record[name] for name in FIELDS})
    except ValueError as error:
        raise StorageError(f"{where}: {error}") from None


def save(path, items) -> None:
    """Write `items` (Item objects, in the order given) to the file at `path`."""
    path = Path(path)
    document = {"items": [_record(item) for item in items]}
    text = json.dumps(document, indent=2, ensure_ascii=False) + "\n"
    try:
        handle, temporary = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    except OSError as error:
        raise StorageError(f"cannot write {path}: {error}") from None
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(text)
        os.replace(temporary, path)
    except OSError as error:
        _discard(temporary)
        raise StorageError(f"cannot write {path}: {error}") from None


def _record(item: Item) -> dict:
    return {"sku": item.sku, "name": item.name, "qty": item.qty,
            "unit_price": str(item.unit_price), "location": item.location}


def _discard(path: str) -> None:
    try:
        os.unlink(path)
    except OSError:
        pass
