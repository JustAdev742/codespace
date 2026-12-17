"""Accounts, postings and the ledger of shared bills.

A `Ledger` keeps one `Account` per person. Recording a bill splits its amount between the
people who share it with `Money.split`: each of them gets a `Posting` with their share, in the
order their names were given, so the first names carry any extra cent. The postings of a bill
therefore always add up exactly to the bill.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

from .money import Money, to_decimal


def to_day(value) -> date:
    """A date, or an ISO date string such as '2026-03-02'."""
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        return date.fromisoformat(value.strip())
    raise TypeError(f"expected a date or an ISO date string, not {type(value).__name__}")


def in_month(day: date, year: int | None, month: int | None) -> bool:
    """True when `day` falls in the given year and month (None matches any)."""
    return (year is None or day.year == year) and (month is None or day.month == month)


@dataclass(frozen=True)
class Posting:
    """One person's share of one bill."""

    day: date
    account: str
    description: str
    amount: Money


@dataclass
class Bill:
    """A bill as it was recorded: the whole amount and the postings that share it out."""

    day: date
    description: str
    amount: Money
    postings: list = field(default_factory=list)


class Account:
    """One person in the household and their shares of the bills."""

    def __init__(self, name: str, currency: str = "EUR"):
        self.name = name
        self.currency = currency
        self.postings: list[Posting] = []

    def total(self, year: int | None = None, month: int | None = None) -> Money:
        """The sum of this account's shares, optionally only those of one month."""
        shares = [p.amount for p in self.postings if in_month(p.day, year, month)]
        return sum(shares, Money.zero(self.currency))

    def __repr__(self) -> str:
        return f"Account({self.name!r}, {len(self.postings)} postings)"


class Ledger:
    """The household's accounts and every bill recorded so far, in one currency."""

    def __init__(self, currency: str = "EUR"):
        self.currency = currency
        self.accounts: dict[str, Account] = {}
        self.bills: list[Bill] = []

    def open_account(self, name: str) -> Account:
        """Open an account for one person; names are unique."""
        name = name.strip()
        if not name:
            raise ValueError("an account needs a name")
        if name in self.accounts:
            raise ValueError(f"there is already an account named {name!r}")
        account = self.accounts[name] = Account(name, self.currency)
        return account

    def account(self, name: str) -> Account:
        try:
            return self.accounts[name]
        except KeyError:
            raise KeyError(f"no account named {name!r}") from None

    def _money(self, amount) -> Money:
        money = amount if isinstance(amount, Money) else Money(amount, self.currency)
        if money.currency != self.currency:
            raise ValueError(f"this ledger keeps {self.currency}, not {money.currency}")
        return money

    def add_bill(self, day, description: str, amount, shared_by) -> Bill:
        """Record a bill and share it between the accounts named in `shared_by`.

        `amount` is Money or anything Money accepts, in whole cents. The shares are
        `amount.split(len(shared_by))`, given to the accounts in the order of `shared_by`.
        """
        money = self._money(amount)
        if not money.is_whole_cents():
            raise ValueError(f"bills are recorded in whole cents, not {money}")
        if isinstance(shared_by, str):
            raise TypeError("shared_by is a list of account names")
        names = list(shared_by)
        if not names:
            raise ValueError("a bill must be shared by at least one account")
        if len(set(names)) != len(names):
            raise ValueError("an account can take only one share of a bill")
        accounts = [self.account(name) for name in names]
        bill = Bill(to_day(day), description.strip(), money)
        for account, share in zip(accounts, money.split(len(accounts))):
            posting = Posting(bill.day, account.name, bill.description, share)
            account.postings.append(posting)
            bill.postings.append(posting)
        self.bills.append(bill)
        return bill

    def add_purchase(self, day, description: str, unit_price, quantity, shared_by, vat=None) -> Bill:
        """Record `quantity` units at `unit_price` each as a bill.

        The amount is unit_price x quantity rounded to whole cents; when `vat` (a percentage)
        is given, VAT on that amount, also rounded to whole cents, is added.
        """
        net = self._money(unit_price) * to_decimal(quantity)
        amount = net if vat is None else net.with_vat(vat)
        return self.add_bill(day, description, amount, shared_by)

    def bills_in(self, year: int, month: int) -> list[Bill]:
        """The bills of one month by date; bills of the same day in the order recorded."""
        chosen = [bill for bill in self.bills if in_month(bill.day, year, month)]
        return sorted(chosen, key=lambda bill: bill.day)
