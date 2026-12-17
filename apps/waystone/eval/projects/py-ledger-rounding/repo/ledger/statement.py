"""Monthly statements.

A statement lists one line per posting of the month (date, person, description, share): the
bills in the order of `Ledger.bills_in`, and the postings of each bill in the order they were
made. Its total is the sum of the bills recorded that month. Because the shares of a bill add
up exactly to the bill, the lines of a statement always add up to its total.

`Statement.render()` writes a heading, one row per line and a last row with the total. Every
row after the heading ends with its amount, written with two decimals and no thousands
separator; the last row starts with "Total".
"""
from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import date

from .accounts import Ledger
from .money import Money

AMOUNT_WIDTH = 12


@dataclass(frozen=True)
class StatementLine:
    """One person's share of one bill, as printed on a statement."""

    day: date
    account: str
    description: str
    amount: Money


@dataclass(frozen=True)
class Statement:
    """The statement of one month: its lines and its total."""

    year: int
    month: int
    currency: str
    lines: tuple
    total: Money

    def render(self) -> str:
        """The statement as text, one row per line, ending with the total row."""
        rows = [f"Statement for {calendar.month_name[self.month]} {self.year} ({self.currency})"]
        for line in self.lines:
            label = f"{line.day.isoformat()}  {line.account:<10.10} {line.description:<28.28}"
            rows.append(f"{label} {_amount(line.amount)}")
        rows.append(f"{'Total':<51} {_amount(self.total)}")
        return "\n".join(rows) + "\n"


def _amount(money: Money) -> str:
    return f"{money.amount:>{AMOUNT_WIDTH}.2f}"


def monthly_statement(ledger: Ledger, year: int, month: int) -> Statement:
    """The statement of `ledger` for one month."""
    if not 1 <= month <= 12:
        raise ValueError(f"no month number {month}")
    bills = ledger.bills_in(year, month)
    lines = tuple(
        StatementLine(posting.day, posting.account, posting.description, posting.amount)
        for bill in bills
        for posting in bill.postings
    )
    total = sum((bill.amount for bill in bills), Money.zero(ledger.currency))
    return Statement(year, month, ledger.currency, lines, total)
