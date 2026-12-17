"""A small stock-keeping tool: items, their quantities, prices and locations, in a JSON file.

Run it with `python3 -m inventory --help`, or use it from Python:

    from inventory import storage, to_cents
    items = storage.load("stock.json")
    worth = to_cents(sum(item.value for item in items.values()))
"""
from .models import Item, to_cents

__all__ = ["Item", "to_cents"]
__version__ = "0.4.0"
