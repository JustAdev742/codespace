"""Exact amounts of money.

`Money` keeps an amount as an exact decimal number in one currency, so 0.10 plus 0.20 is 0.30
and nothing is lost to binary fractions. Adding and subtracting are exact.

Multiplying an amount (by a quantity, a price per unit or a rate) and splitting it round the
result to whole cents with ROUND_HALF_UP, where halves go away from zero: 2.675 becomes 2.68,
0.125 becomes 0.13 and -2.675 becomes -2.68.

Splitting an amount into n parts gives parts that differ by at most one cent and add up
exactly to the original. The extra cents go to the first parts, so 10.00 split three ways is
3.34, 3.33 and 3.33. An amount with fractions of a cent is rounded to whole cents first.
"""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from functools import total_ordering

CENT = Decimal("0.01")


def to_decimal(value) -> Decimal:
    """Read an int, a str or a Decimal as an exact Decimal.

    Floats are refused: most decimal amounts have no exact float, so 0.1 would be off before
    any arithmetic happened.
    """
    if isinstance(value, (bool, float)):
        raise TypeError(f"amounts must be str, int or Decimal, not {type(value).__name__}")
    if isinstance(value, Decimal):
        number = value
    elif isinstance(value, int):
        number = Decimal(value)
    elif isinstance(value, str):
        try:
            number = Decimal(value.strip())
        except InvalidOperation:
            raise ValueError(f"not a number: {value!r}") from None
    else:
        raise TypeError(f"cannot read an amount from {type(value).__name__}")
    if not number.is_finite():
        raise ValueError(f"not a finite number: {value!r}")
    return number


def _to_cents(value: Decimal) -> Decimal:
    """A computed amount rounded to whole cents, halves away from zero."""
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


@total_ordering
class Money:
    """An exact amount of money in one currency (EUR unless another is given).

    >>> Money("19.99") + Money("0.01")
    Money('20.00', 'EUR')
    >>> Money("5.35") * Decimal("0.5")
    Money('2.68', 'EUR')
    >>> [str(part) for part in Money("10.00").split(3)]
    ['3.34 EUR', '3.33 EUR', '3.33 EUR']
    """

    __slots__ = ("amount", "currency")

    def __init__(self, amount=0, currency: str = "EUR"):
        self.amount = to_decimal(amount)
        self.currency = currency

    @classmethod
    def zero(cls, currency: str = "EUR") -> Money:
        return cls(0, currency)

    def is_whole_cents(self) -> bool:
        """True when the amount has no fractions of a cent."""
        return self.amount == self.amount.quantize(CENT)

    def _check(self, other) -> None:
        if not isinstance(other, Money):
            raise TypeError(f"expected Money, not {type(other).__name__}")
        if other.currency != self.currency:
            raise ValueError(f"cannot combine {self.currency} with {other.currency}")

    def __add__(self, other: Money) -> Money:
        self._check(other)
        return Money(self.amount + other.amount, self.currency)

    def __radd__(self, other) -> Money:
        # sum() starts from the integer 0.
        if isinstance(other, int) and not isinstance(other, bool) and other == 0:
            return self
        return self.__add__(other)

    def __sub__(self, other: Money) -> Money:
        self._check(other)
        return Money(self.amount - other.amount, self.currency)

    def __neg__(self) -> Money:
        return Money(-self.amount, self.currency)

    def __mul__(self, factor) -> Money:
        """This amount times a quantity, a price or a rate, rounded to whole cents (half up).

        The factor is an int, a Decimal or a str such as "0.19"; floats are refused.
        """
        if isinstance(factor, Money):
            return NotImplemented
        return Money(_to_cents(self.amount * to_decimal(factor)), self.currency)

    __rmul__ = __mul__

    def vat(self, rate) -> Money:
        """VAT at `rate` percent of this amount, rounded to whole cents (half up)."""
        return self * (to_decimal(rate) / 100)

    def with_vat(self, rate) -> Money:
        """This amount plus VAT at `rate` percent."""
        return self + self.vat(rate)

    def split(self, parts: int) -> list[Money]:
        """Split into `parts` amounts that differ by at most one cent and add up exactly to
        this amount. The extra cents go to the first parts.

        Raises ValueError unless `parts` is a whole number of at least 1.
        """
        if isinstance(parts, bool) or not isinstance(parts, int) or parts < 1:
            raise ValueError(f"parts must be a whole number of at least 1, not {parts!r}")
        cents = int(_to_cents(self.amount).scaleb(2))
        base, extra_cents = divmod(abs(cents), parts)
        sign = -1 if cents < 0 else 1
        return [
            Money(Decimal(sign * (base + 1 if index < extra_cents else base)).scaleb(-2), self.currency)
            for index in range(parts)
        ]

    def __eq__(self, other) -> bool:
        if not isinstance(other, Money):
            return NotImplemented
        return self.currency == other.currency and self.amount == other.amount

    def __lt__(self, other: Money) -> bool:
        self._check(other)
        return self.amount < other.amount

    def __hash__(self) -> int:
        return hash((self.currency, self.amount))

    def __str__(self) -> str:
        """The amount with at least two decimals, then the currency: '3.30 EUR'."""
        amount = self.amount
        if amount.as_tuple().exponent > -2:
            amount = amount.quantize(CENT)
        return f"{amount:f} {self.currency}"

    def __repr__(self) -> str:
        return f"Money('{self.amount}', '{self.currency}')"
