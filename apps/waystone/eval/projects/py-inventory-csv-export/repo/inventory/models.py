"""Stock items and the rules for their quantities and prices.

An `Item` is one stock-keeping unit: its SKU, a name, the number of units in stock, the price
of one unit and the location where it is kept. SKUs are stored in upper case, so "blt-008"
and "BLT-008" name the same item.

Prices are exact decimals, never floats. Small parts bought in bulk can cost less than a cent
each, so a unit price may have up to four decimals: a screw at 0.0125. Amounts shown to people
are rounded to whole cents by `to_cents`, halves up: 0.125 becomes 0.13 and 0.0125 becomes
0.01. An item's value is its quantity times its exact unit price, rounded only when it is
shown: 3 units at 0.125 are worth 0.375, shown as 0.38 (not 3 x 0.13 = 0.39).
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

CENT = Decimal("0.01")
PRICE_DECIMALS = 4
DEFAULT_LOCATION = "MAIN"


def to_cents(amount: Decimal) -> Decimal:
    """`amount` rounded to whole cents, halves up: 0.125 -> 0.13, 2.344 -> 2.34."""
    return amount.quantize(CENT, rounding=ROUND_HALF_UP)


def parse_price(value) -> Decimal:
    """Read a unit price from a str, an int or a Decimal.

    A price is at least 0 and has at most four decimals. Floats are refused, because most
    decimal prices have no exact float. Raises ValueError.
    """
    if isinstance(value, (bool, float)):
        raise ValueError(f"a price is given as text or a Decimal, not {type(value).__name__}")
    try:
        price = Decimal(value.strip()) if isinstance(value, str) else Decimal(value)
    except (InvalidOperation, TypeError, ValueError):
        raise ValueError(f"not a price: {value!r}") from None
    if not price.is_finite() or price < 0:
        raise ValueError(f"a price must be a number of at least 0, not {value!r}")
    if price.as_tuple().exponent < -PRICE_DECIMALS:
        raise ValueError(f"a price has at most {PRICE_DECIMALS} decimals, not {value!r}")
    return price


def parse_qty(value) -> int:
    """Read a quantity: a whole number of at least 0, given as an int or a string of digits."""
    if isinstance(value, str) and value.strip().isdigit():
        value = int(value.strip())
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"a quantity must be a whole number of at least 0, not {value!r}")
    return value


def normalize_sku(value) -> str:
    """A SKU as it is stored: stripped and in upper case. It must be one word."""
    sku = str(value).strip().upper()
    if not sku or any(character.isspace() for character in sku):
        raise ValueError(f"a SKU is one word, such as BLT-008, not {value!r}")
    return sku


def one_line(value, what: str) -> str:
    """`value` stripped, refused when it is empty or spans several lines."""
    if not isinstance(value, str):
        raise ValueError(f"the {what} must be text, not {type(value).__name__}")
    text = value.strip()
    if not text or "\n" in text or "\r" in text:
        raise ValueError(f"the {what} must be one line of text, not {value!r}")
    return text


@dataclass
class Item:
    """One stock-keeping unit.

    sku         identifier, unique within an inventory, stored in upper case ("BLT-008")
    name        one line of free text; it may contain commas and quotes
    qty         units in stock, a whole number of at least 0
    unit_price  exact price of one unit: a Decimal with at most four decimals
    location    where the item is kept, such as "A-01" (MAIN when not given)

    The constructor checks and normalizes every field and raises ValueError for bad ones,
    so Item("blt-008", "Hex bolt", "120", "0.35") has the SKU "BLT-008" and the qty 120.
    """

    sku: str
    name: str
    qty: int
    unit_price: Decimal
    location: str = DEFAULT_LOCATION

    def __post_init__(self) -> None:
        self.sku = normalize_sku(self.sku)
        self.name = one_line(self.name, "name")
        self.qty = parse_qty(self.qty)
        self.unit_price = parse_price(self.unit_price)
        self.location = one_line(self.location, "location")

    @property
    def value(self) -> Decimal:
        """The value of the stock, qty x unit_price, exact. Show it with to_cents()."""
        return self.qty * self.unit_price

    def restock(self, qty) -> None:
        """Add `qty` units to the stock."""
        self.qty += parse_qty(qty)

    def take(self, qty) -> None:
        """Take `qty` units out of stock. Raises ValueError when fewer are in stock."""
        qty = parse_qty(qty)
        if qty > self.qty:
            raise ValueError(f"only {self.qty} of {self.sku} in stock, cannot take {qty}")
        self.qty -= qty
