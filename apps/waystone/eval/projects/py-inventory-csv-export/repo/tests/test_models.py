import unittest
from decimal import Decimal

from inventory.models import Item, to_cents


class ItemTest(unittest.TestCase):
    def test_fields_are_checked_and_normalized(self):
        item = Item(" blt-008 ", "Hex bolt M8 x 40", "120", "0.35", "A-01")
        self.assertEqual(item.sku, "BLT-008")
        self.assertEqual(item.qty, 120)
        self.assertEqual(item.unit_price, Decimal("0.35"))
        self.assertEqual(Item("NUT-010", "Hex nut M10", 5, "0.08").location, "MAIN")

    def test_bad_values_are_refused(self):
        for args in [("", "Nut", 1, "1"), ("A 1", "Nut", 1, "1"), ("A-1", "Nut", -1, "1"),
                     ("A-1", "Nut", 1, "-0.01"), ("A-1", "Nut", 1, "0.00125"), ("A-1", "Nut", 1, 0.5),
                     ("A-1", "Two\nlines", 1, "1")]:
            with self.subTest(args=args):
                with self.assertRaises(ValueError):
                    Item(*args)

    def test_value_is_exact_until_it_is_rounded(self):
        item = Item("WSH-004", "Washer M4", 3, "0.125")
        self.assertEqual(item.value, Decimal("0.375"))
        self.assertEqual(to_cents(item.value), Decimal("0.38"))
        self.assertEqual(to_cents(Decimal("2.345")), Decimal("2.35"))
        self.assertEqual(to_cents(Decimal("0.0125")), Decimal("0.01"))


if __name__ == "__main__":
    unittest.main()
