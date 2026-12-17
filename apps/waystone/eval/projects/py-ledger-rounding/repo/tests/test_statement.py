import unittest
from decimal import Decimal

from ledger import Ledger, monthly_statement


def household():
    ledger = Ledger()
    for name in ("Alice", "Bob", "Cara"):
        ledger.open_account(name)
    return ledger


def printed_amounts(text):
    """The amounts printed on a statement's lines, and the printed total."""
    rows = text.splitlines()
    return [Decimal(row.split()[-1]) for row in rows[1:-1]], Decimal(rows[-1].split()[-1])


class StatementTest(unittest.TestCase):
    def test_one_line_per_share(self):
        ledger = household()
        ledger.add_bill("2026-03-02", "Groceries", "12.00", ["Alice", "Bob", "Cara"])
        ledger.add_bill("2026-03-05", "Internet", "30.00", ["Bob", "Cara"])
        rows = monthly_statement(ledger, 2026, 3).render().splitlines()
        self.assertEqual(rows[0], "Statement for March 2026 (EUR)")
        self.assertEqual(len(rows), 7)
        self.assertTrue(rows[1].startswith("2026-03-02  Alice"))
        self.assertTrue(rows[1].endswith(" 4.00"))
        self.assertIn("Internet", rows[5])
        self.assertTrue(rows[5].endswith(" 15.00"))
        self.assertTrue(rows[-1].startswith("Total"))
        self.assertTrue(rows[-1].endswith(" 42.00"))

    def test_only_bills_of_that_month(self):
        ledger = household()
        ledger.add_bill("2026-02-27", "Cleaning", "40.00", ["Alice", "Bob"])
        ledger.add_bill("2026-03-01", "Rent", "1500.00", ["Alice", "Bob", "Cara"])
        statement = monthly_statement(ledger, 2026, 3)
        self.assertEqual([line.description for line in statement.lines], ["Rent"] * 3)
        self.assertEqual(statement.total.amount, Decimal("1500.00"))

    def test_total_matches_the_lines(self):
        ledger = household()
        ledger.add_bill("2026-03-02", "Groceries", "10.00", ["Alice", "Bob", "Cara"])
        ledger.add_bill("2026-03-09", "Electricity", "61.30", ["Alice", "Bob", "Cara"])
        ledger.add_bill("2026-03-15", "Pizza", "27.50", ["Bob", "Cara"])
        lines, total = printed_amounts(monthly_statement(ledger, 2026, 3).render())
        self.assertEqual(total, Decimal("98.80"))
        self.assertEqual(sum(lines), total)


if __name__ == "__main__":
    unittest.main()
