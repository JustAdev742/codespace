# ledger

Bookkeeping for a shared household: the bills, everyone's share of each bill, and a statement
for each month. Python 3.9 or newer, standard library only.

| File | What it holds |
|---|---|
| `ledger/money.py` | `Money`, an exact amount of money in one currency |
| `ledger/accounts.py` | `Ledger`, `Account`, `Bill` and `Posting`: recording bills and sharing them out |
| `ledger/statement.py` | `monthly_statement()` and `Statement.render()` |
| `cli.py` | prints a month's statement from a CSV file of bills |

## Running the tests

```bash
python3 -m unittest -q
```

## Money and rounding

- `Money(amount, currency="EUR")` keeps the amount as an exact `Decimal` (`.amount`), read
  from a `str`, an `int` or a `Decimal`. Floats are refused with `TypeError`, because most
  decimal amounts have no exact float. Unit prices may have more than two decimals:
  `Money("1.0735")` stays 1.0735.
- Adding and subtracting are exact. Amounts in different currencies cannot be combined
  (`ValueError`).
- Multiplying, `money * factor` or `factor * money`, where the factor is an `int`, a `Decimal`
  or a `str` such as `"0.5"`, rounds the result to whole cents with **ROUND_HALF_UP**: a half
  cent goes away from zero. 2.675 becomes 2.68, 0.125 becomes 0.13 and -2.675 becomes -2.68;
  anything below a half cent goes toward zero.
- `money.vat(rate)` is VAT at `rate` percent of the amount (an `int`, `Decimal` or `str`, like
  the factor), rounded the same way; `money.with_vat(rate)` is the amount plus that VAT.
- `money.split(n)` divides an amount into `n` parts (a list of `Money`) that differ by at most
  one cent and add up exactly to the original. The extra cents go to the first parts: 10.00
  split three ways is 3.34, 3.33, 3.33. An amount with fractions of a cent is rounded to whole
  cents (half up) before it is split. `n` must be a whole number of at least 1, otherwise
  `ValueError`.
- `str(Money("3.3"))` is `3.30 EUR`: at least two decimals, then the currency.

## Recording bills

```python
from ledger import Ledger, monthly_statement

ledger = Ledger()                       # one currency per ledger, EUR by default
for name in ("Alice", "Bob", "Cara"):
    ledger.open_account(name)
ledger.add_bill("2026-03-02", "Groceries", "10.00", ["Alice", "Bob", "Cara"])
ledger.add_purchase("2026-03-09", "Heating oil", "1.0735", 850, ["Alice", "Bob", "Cara"])
ledger.add_purchase("2026-03-14", "Printer paper", "4.10", 5, ["Alice", "Cara"], vat=19)
print(monthly_statement(ledger, 2026, 3).render())
```

- `add_bill(day, description, amount, shared_by)` records a bill in whole cents (negative for
  a refund) and gives each account named in `shared_by` a posting with its share:
  `amount.split(len(shared_by))`, in the order the names are given, so the first names carry
  the extra cents. The postings of a bill always add up exactly to the bill. Days are
  `datetime.date` objects or ISO strings.
- `add_purchase(day, description, unit_price, quantity, shared_by, vat=None)` records
  `unit_price * quantity` (rounded to whole cents as above) as a bill; with `vat`, VAT at that
  percentage of the rounded amount is added, itself rounded to whole cents.
- `bills_in(year, month)` lists a month's bills by date; bills of the same day stay in the
  order they were recorded. `account(name).total(year, month)` is the sum of one person's
  shares in that month.

## Monthly statements

`monthly_statement(ledger, year, month)` returns a `Statement` with one line per posting of
the month (`statement.lines`), in the order of `bills_in` and, within a bill, in the order of
its `shared_by`. Its total (`statement.total`) is the sum of the bills recorded that month.
Because the shares of a bill add up exactly to the bill, **the lines of a statement always
add up to its total**.

`render()` gives the statement as text:

```
Statement for March 2026 (EUR)
2026-03-02  Alice      Groceries                            3.34
2026-03-02  Bob        Groceries                            3.33
2026-03-02  Cara       Groceries                            3.33
Total                                                      10.00
```

A heading, one row per line (date, person, description, share), then the total row. Every
row after the heading ends with its amount, written with two decimals and no thousands
separator; the last row starts with `Total`.

## Command line

```bash
python3 cli.py examples/march.csv 2026-03
```

The CSV file has a header row with the columns `date`, `description`, `amount` and
`shared_by` (names separated by spaces), and optionally `quantity` and `vat`. When `quantity`
or `vat` is filled in, `amount` is the price of one unit and the row is recorded with
`add_purchase` (quantity 1 when empty); otherwise with `add_bill`. An account is opened for
every name that appears.
