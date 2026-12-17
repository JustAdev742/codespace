import unittest
from decimal import Decimal

from ledger.money import Money


class MoneyBasics(unittest.TestCase):
    def test_amounts_are_exact_decimals(self):
        self.assertEqual(Money("12.30").amount, Decimal("12.30"))
        self.assertEqual(Money(5), Money("5.00"))
        self.assertEqual(Money("0.10") + Money("0.20"), Money("0.30"))
        self.assertEqual(Money("1.0735").amount, Decimal("1.0735"))

    def test_floats_are_refused(self):
        with self.assertRaises(TypeError):
            Money(0.1)
        with self.assertRaises(TypeError):
            Money("2.00") * 1.5

    def test_currencies_do_not_mix(self):
        with self.assertRaises(ValueError):
            Money("1.00", "EUR") + Money("1.00", "USD")

    def test_multiplying_by_a_quantity(self):
        self.assertEqual(Money("2.50") * 3, Money("7.50"))
        self.assertEqual(Money("0.99") * Decimal("12"), Money("11.88"))

    def test_even_splits(self):
        self.assertEqual(Money("9.00").split(3), [Money("3.00")] * 3)
        self.assertEqual(Money("1.00").split(4), [Money("0.25")] * 4)

    def test_str(self):
        self.assertEqual(str(Money("3.3")), "3.30 EUR")
        self.assertEqual(str(Money("1.0735", "USD")), "1.0735 USD")


if __name__ == "__main__":
    unittest.main()
