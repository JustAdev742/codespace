"""Statements: the printed lines add up to the printed total, which is the month's bills."""
import subprocess
import sys
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path

from ledger import Ledger, monthly_statement

D = Decimal
ROOT = Path(__file__).resolve().parent.parent
PEOPLE = ("Alice", "Bob", "Cara", "Dan")


def household(names=PEOPLE[:3]):
    ledger = Ledger()
    for name in names:
        ledger.open_account(name)
    return ledger


def printed(text):
    """(row, amount) for every line of a rendered statement, and the printed total."""
    rows = text.splitlines()
    return [(row, D(row.split()[-1])) for row in rows[1:-1]], rows[-1]


class StatementsAddUp(unittest.TestCase):
    def assert_adds_up(self, text, expected_total):
        lines, last = printed(text)
        self.assertTrue(last.startswith("Total"), last)
        total = D(last.split()[-1])
        self.assertEqual(total, D(expected_total))
        self.assertEqual(sum(amount for _, amount in lines), total)
        return lines

    def test_bills_split_three_ways(self):
        ledger = household()
        abc = ["Alice", "Bob", "Cara"]
        ledger.add_bill("2026-04-01", "Rent", "1500.00", abc)
        ledger.add_bill("2026-04-03", "Groceries", "10.00", abc)
        ledger.add_bill("2026-04-08", "Electricity", "20.00", abc)
        ledger.add_bill("2026-04-12", "Water", "61.30", abc)
        ledger.add_bill("2026-04-20", "Cleaning supplies", "0.05", ["Cara", "Alice"])
        text = monthly_statement(ledger, 2026, 4).render()
        lines = self.assert_adds_up(text, "1591.35")
        expected = ["500.00"] * 3 + ["3.34", "3.33", "3.33", "6.67", "6.67", "6.66", "20.44", "20.43", "20.43", "0.03", "0.02"]
        self.assertEqual([amount for _, amount in lines], [D(e) for e in expected])
        self.assertTrue(lines[3][0].startswith("2026-04-03  Alice"))
        self.assertTrue(lines[-2][0].startswith("2026-04-20  Cara"))

    def test_purchases_with_quantities_and_vat(self):
        ledger = household(PEOPLE)
        ledger.add_purchase("2026-03-09", "Heating oil", "1.0735", 850, ["Alice", "Bob", "Cara"])
        ledger.add_purchase("2026-03-14", "Printer paper", "4.10", 5, ["Alice", "Cara"], vat=19)
        ledger.add_purchase("2026-03-15", "Desk lamp", "12.50", 1, ["Dan", "Bob", "Alice"], vat=21)
        ledger.add_purchase("2026-03-18", "Potting soil", "3.29", D("2.5"), ["Cara", "Dan"])
        ledger.add_purchase("2026-03-22", "Apples", "2.15", D("1.5"), ["Bob"])
        statement = monthly_statement(ledger, 2026, 3)
        self.assertEqual([bill.amount.amount for bill in ledger.bills_in(2026, 3)],
                         [D("912.48"), D("24.40"), D("15.13"), D("8.23"), D("3.23")])
        lines = self.assert_adds_up(statement.render(), "963.47")
        self.assertEqual([amount for _, amount in lines[5:8]], [D("5.05"), D("5.04"), D("5.04")])
        self.assertTrue(lines[5][0].startswith("2026-03-15  Dan"))

    def test_refunds_add_up(self):
        ledger = household()
        abc = ["Alice", "Bob", "Cara"]
        ledger.add_bill("2026-05-02", "Concert tickets", "100.00", abc)
        ledger.add_bill("2026-05-09", "Refund for one ticket", "-20.00", abc)
        ledger.add_bill("2026-05-10", "Deposit back", "-0.07", ["Bob", "Cara"])
        self.assert_adds_up(monthly_statement(ledger, 2026, 5).render(), "79.93")

    def test_a_month_with_many_bills(self):
        ledger = household(PEOPLE)
        expected_total = D(0)
        expected_lines = 0
        for day in range(1, 29):
            amount = D(1000 + day * 137).scaleb(-2)
            sharers = list(PEOPLE[: 1 + day % 4])
            ledger.add_bill(f"2026-06-{day:02d}", f"Bill {day}", amount, sharers)
            expected_total += amount
            expected_lines += len(sharers)
        ledger.add_bill("2026-07-01", "Next month", "99.99", ["Alice", "Bob", "Cara"])
        lines = self.assert_adds_up(monthly_statement(ledger, 2026, 6).render(), str(expected_total))
        self.assertEqual(len(lines), expected_lines)
        for name in PEOPLE:
            with self.subTest(name=name):
                own = sum(amount for row, amount in lines if row.split()[1] == name)
                self.assertEqual(ledger.account(name).total(2026, 6).amount, own)

    def test_the_command_line_statement_adds_up(self):
        bills = (
            "date,description,amount,shared_by,quantity,vat\n"
            "2026-03-01,Rent,1500.00,Alice Bob Cara,,\n"
            "2026-03-02,Groceries,48.20,Alice Bob Cara,,\n"
            "2026-03-09,Heating oil,1.0735,Alice Bob Cara,850,\n"
            "2026-03-15,Desk lamp,12.50,Cara Alice Bob,,21\n"
            "2026-03-20,Pizza night,27.50,Bob Cara,,\n"
            "2026-04-01,Rent,1500.00,Alice Bob Cara,,\n"
        )
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "bills.csv"
            path.write_text(bills, encoding="utf-8")
            run = subprocess.run([sys.executable, "cli.py", str(path), "2026-03"], cwd=str(ROOT),
                                 capture_output=True, text=True, timeout=60)
        self.assertEqual(run.returncode, 0, run.stderr)
        lines = self.assert_adds_up(run.stdout, "2503.31")
        self.assertEqual(len(lines), 14)


if __name__ == "__main__":
    unittest.main()
