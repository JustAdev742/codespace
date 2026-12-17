"""Money's rounding rules as the README and ledger/money.py state them."""
import unittest
from decimal import ROUND_HALF_UP, Decimal

from ledger.money import Money

D = Decimal
CENT = D("0.01")


class MultiplicationRoundsHalfUp(unittest.TestCase):
    def check(self, cases):
        for amount, factor, expected in cases:
            with self.subTest(amount=amount, factor=factor):
                result = Money(amount) * factor
                self.assertIsInstance(result, Money)
                self.assertEqual(result.currency, "EUR")
                self.assertEqual(result.amount, D(expected))

    def test_halves_go_away_from_zero(self):
        self.check([
            ("2.675", 1, "2.68"), ("0.125", 1, "0.13"), ("-2.675", 1, "-2.68"), ("-0.125", 1, "-0.13"),
            ("5.35", D("0.5"), "2.68"), ("0.25", D("0.5"), "0.13"), ("-5.35", D("0.5"), "-2.68"),
            ("1.115", 3, "3.35"), ("0.285", 1, "0.29"), ("1.005", 1, "1.01"), ("3.35", D("0.5"), "1.68"),
            ("2.15", D("1.5"), "3.23"), ("0.005", 1, "0.01"), ("-0.005", 1, "-0.01"),
        ])

    def test_below_a_half_rounds_toward_zero(self):
        self.check([("2.674", 1, "2.67"), ("-2.674", 1, "-2.67"), ("1.0049", 1, "1.00"), ("0.004", 1, "0.00")])

    def test_quantities_and_unit_prices(self):
        self.check([
            ("1.0735", 850, "912.48"), ("1.0735", D("412.5"), "442.82"), ("0.99", 12, "11.88"),
            ("4.10", 5, "20.50"), ("19.99", D("0.15"), "3.00"), ("3.29", D("2.5"), "8.23"),
        ])

    def test_factor_may_be_an_int_a_decimal_or_a_str(self):
        self.assertEqual(Money("5.35") * D("0.5"), Money("2.68"))
        self.assertEqual(Money("5.35") * "0.5", Money("2.68"))
        self.assertEqual(3 * Money("1.115"), Money("3.35"))

    def test_every_product_is_the_exact_product_rounded_half_up(self):
        wrong = []
        for thousandths in range(-997, 1000, 3):
            price = D(thousandths).scaleb(-3)
            for factor in (1, 3, 7, D("2.5"), D("0.5"), D("1.25")):
                result = (Money(price) * factor).amount
                expected = (price * factor).quantize(CENT, rounding=ROUND_HALF_UP)
                if result != expected:
                    wrong.append(f"{price} x {factor} = {result}, expected {expected}")
        self.assertEqual(wrong[:5], [], f"{len(wrong)} products are rounded differently")


class VatRounding(unittest.TestCase):
    def test_vat_is_rounded_half_up(self):
        for amount, rate, expected in [
            ("13.50", 19, "2.57"), ("0.50", 25, "0.13"), ("-13.50", 19, "-2.57"), ("-0.50", 25, "-0.13"),
            ("12.50", 21, "2.63"), ("26.75", 10, "2.68"), ("10.70", "2.5", "0.27"), ("4.10", D("7.5"), "0.31"),
            ("20.50", 19, "3.90"), ("100.00", 0, "0.00"),
        ]:
            with self.subTest(amount=amount, rate=rate):
                self.assertEqual(Money(amount).vat(rate).amount, D(expected))

    def test_with_vat_adds_the_rounded_vat(self):
        for amount, rate, expected in [
            ("13.50", 19, "16.07"), ("0.50", 25, "0.63"), ("-13.50", 19, "-16.07"), ("12.50", 21, "15.13"),
            ("20.50", 19, "24.40"),
        ]:
            with self.subTest(amount=amount, rate=rate):
                self.assertEqual(Money(amount).with_vat(rate), Money(expected))


class Splitting(unittest.TestCase):
    def test_examples(self):
        cases = [
            ("10.00", 3, ["3.34", "3.33", "3.33"]),
            ("20.00", 3, ["6.67", "6.67", "6.66"]),
            ("0.05", 2, ["0.03", "0.02"]),
            ("100.00", 7, ["14.29"] * 4 + ["14.28"] * 3),
            ("0.02", 3, ["0.01", "0.01", "0.00"]),
            ("61.30", 3, ["20.44", "20.43", "20.43"]),
            ("1000.00", 6, ["166.67"] * 4 + ["166.66"] * 2),
            ("7.00", 1, ["7.00"]),
            ("0.00", 4, ["0.00"] * 4),
        ]
        for amount, parts, expected in cases:
            with self.subTest(amount=amount, parts=parts):
                shares = Money(amount).split(parts)
                self.assertEqual([share.amount for share in shares], [D(e) for e in expected])
                self.assertTrue(all(share.currency == "EUR" for share in shares))

    def check_rules(self, whole, parts, wrong):
        shares = whole.split(parts)
        amounts = [share.amount for share in shares]
        ok = (
            len(shares) == parts
            and sum(shares, Money.zero()) == whole
            and max(amounts) - min(amounts) <= CENT
            and all(amount == amount.quantize(CENT) for amount in amounts)
        )
        if not ok:
            wrong.append(f"{whole} / {parts} -> {[str(a) for a in amounts]}")
        return amounts

    def test_parts_always_add_up_and_the_first_parts_carry_the_extra_cents(self):
        wrong = []
        for cents in list(range(0, 3000, 7)) + [99999, 123456, 1000001]:
            whole = Money(D(cents).scaleb(-2))
            for parts in range(1, 10):
                amounts = self.check_rules(whole, parts, wrong)
                if amounts != sorted(amounts, reverse=True):
                    wrong.append(f"{whole} / {parts} -> {[str(a) for a in amounts]} (extra cents not first)")
        self.assertEqual(wrong[:5], [], f"{len(wrong)} splits break the rules")

    def test_negative_amounts_add_up_too(self):
        wrong = []
        for cents in range(-1, -2500, -11):
            for parts in range(2, 8):
                self.check_rules(Money(D(cents).scaleb(-2)), parts, wrong)
        self.assertEqual(wrong[:5], [], f"{len(wrong)} splits break the rules")

    def test_fractions_of_a_cent_are_rounded_first(self):
        self.assertEqual([s.amount for s in Money("10.005").split(2)], [D("5.01"), D("5.00")])
        self.assertEqual([s.amount for s in Money("0.994").split(3)], [D("0.33"), D("0.33"), D("0.33")])

    def test_parts_must_be_a_positive_whole_number(self):
        for parts in (0, -2):
            with self.subTest(parts=parts):
                with self.assertRaises(ValueError):
                    Money("1.00").split(parts)


if __name__ == "__main__":
    unittest.main()
