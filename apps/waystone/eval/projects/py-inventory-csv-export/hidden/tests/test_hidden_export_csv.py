"""The CSV that `export --format csv` writes: header, columns, row order, numbers, quoting.

Inventories are written straight to the data file in the format the README documents, or
built with the add and remove commands; the export runs through inventory.cli.main().
"""
import contextlib
import csv
import io
import json
import tempfile
import unittest
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

from inventory.cli import main

HEADER = "sku,name,qty,unit_price,location,value\n"
CENT = Decimal("0.01")


def item(sku, name, qty, price, location="MAIN"):
    """One item as the inventory file stores it."""
    return {"sku": sku, "name": name, "qty": qty, "unit_price": price, "location": location}


def run_main(*args):
    """main(args) with its output captured: (exit status, stdout, stderr). An argparse
    SystemExit counts as the status it carries."""
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = main(list(args))
        except SystemExit as stop:
            code = stop.code
    return code, out.getvalue(), err.getvalue()


def cents(amount):
    """An amount as the export writes it: whole cents, half up, two decimals."""
    return str(amount.quantize(CENT, rounding=ROUND_HALF_UP))


class ExportTestCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.data = str(self.folder / "stock.json")

    def write_inventory(self, items):
        Path(self.data).write_text(json.dumps({"items": items}, ensure_ascii=False), encoding="utf-8")

    def export(self, *options):
        """stdout of `--data FILE export --format csv OPTIONS`, which must exit with 0."""
        code, out, err = run_main("--data", self.data, "export", "--format", "csv", *options)
        self.assertEqual(code, 0, f"export exited with {code}: {err.strip()[-500:]}")
        return out

    def cells(self, *options):
        """The export parsed back into rows of cells, header left out."""
        rows = list(csv.reader(io.StringIO(self.export(*options), newline="")))
        self.assertEqual(rows[0], HEADER.strip().split(","))
        return rows[1:]


class CsvContent(ExportTestCase):
    def test_header_then_one_row_per_item(self):
        self.write_inventory([
            item("NUT-010", "Hex nut M10", 250, "0.08", "A-02"),
            item("BLT-008", "Hex bolt M8 x 40", 120, "0.35", "A-01"),
            item("GLV-002", "Work gloves", 12, "4.90", "C-01"),
        ])
        self.assertEqual(self.export(), HEADER
                         + "BLT-008,Hex bolt M8 x 40,120,0.35,A-01,42.00\n"
                         + "GLV-002,Work gloves,12,4.90,C-01,58.80\n"
                         + "NUT-010,Hex nut M10,250,0.08,A-02,20.00\n")

    def test_rows_are_ordered_by_sku_alone(self):
        # Added in another order, at locations that sort differently from the SKUs.
        self.write_inventory([
            item("WSH-004", "Washer M4", 500, "0.02", "A-01"),
            item("CBL-200", "Cable tie 200 mm", 100, "0.05", "D-04"),
            item("BRK-030", "Angle bracket 30 mm", 40, "0.60", "B-03"),
            item("NUT-010", "Hex nut M10", 250, "0.08", "A-01"),
            item("BLT-008", "Hex bolt M8 x 40", 120, "0.35", "C-02"),
        ])
        self.assertEqual([row[0] for row in self.cells()], ["BLT-008", "BRK-030", "CBL-200", "NUT-010", "WSH-004"])

    def test_amounts_have_exactly_two_decimals(self):
        self.write_inventory([
            item("A-001", "Whole price", 3, "4"),
            item("A-002", "One decimal", 2, "2.5"),
            item("A-003", "Free sample", 7, "0"),
            item("A-004", "Out of stock", 0, "19.99"),
            item("A-005", "Trailing zeros", 4, "1.2500"),
            item("A-006", "Bulk part", 10, "0.0300"),
        ])
        self.assertEqual([(row[2], row[3], row[5]) for row in self.cells()], [
            ("3", "4.00", "12.00"), ("2", "2.50", "5.00"), ("7", "0.00", "0.00"), ("0", "19.99", "0.00"),
            ("4", "1.25", "5.00"), ("10", "0.03", "0.30"),
        ])

    def test_amounts_are_rounded_half_up_to_cents(self):
        self.write_inventory([
            item("H-001", "Spring", 1, "0.125"),
            item("H-002", "Clip", 5, "0.125"),
            item("H-003", "Rivet", 1, "2.345"),
            item("H-004", "Pin", 1, "0.045"),
            item("H-005", "Grommet", 11, "0.015"),
            item("H-006", "Shim", 3, "1.0050"),
            item("H-007", "Spacer", 1, "0.0049"),
            item("H-008", "Plug", 2, "0.0025"),
        ])
        self.assertEqual([(row[3], row[5]) for row in self.cells()], [
            ("0.13", "0.13"), ("0.13", "0.63"), ("2.35", "2.35"), ("0.05", "0.05"), ("0.02", "0.17"),
            ("1.01", "3.02"), ("0.00", "0.00"), ("0.00", "0.01"),
        ])

    def test_value_is_qty_times_the_exact_unit_price(self):
        self.write_inventory([
            item("V-001", "Washer M4", 3, "0.125"),
            item("V-002", "Screw 4 x 16", 1000, "0.0125"),
            item("V-003", "Cable lug", 7, "0.0125"),
            item("V-004", "Nylon washer", 40, "0.0333"),
        ])
        self.assertEqual([(row[3], row[5]) for row in self.cells()], [
            ("0.13", "0.38"), ("0.01", "12.50"), ("0.01", "0.09"), ("0.03", "1.33"),
        ])

    def test_large_amounts_have_no_thousands_separators(self):
        self.write_inventory([
            item("RCK-100", "Shelf rack", 2, "849.50", "A-01"),
            item("PAL-001", "Pallet racking bay", 1200, "1249.5", "Y-01"),
            item("BLT-008", "Hex bolt M8 x 40", 4000, "0.35", "A-01"),
        ])
        self.assertEqual(self.export(), HEADER
                         + "BLT-008,Hex bolt M8 x 40,4000,0.35,A-01,1400.00\n"
                         + "PAL-001,Pallet racking bay,1200,1249.50,Y-01,1499400.00\n"
                         + "RCK-100,Shelf rack,2,849.50,A-01,1699.00\n")

    def test_names_and_locations_with_commas_and_quotes(self):
        stock = [
            item("WSH-125", 'Washer, flat "DIN 125" M8', 200, "0.06", "Shelf B, bin 4"),
            item("CBL-200", 'Cable tie "UV", black, 200 mm', 100, "0.05", "D-04"),
            item("BRK-003", 'Bracket 3" x 2"', 8, "1.75", "B-03"),
            item("TAP-019", "Tape 19 mm", 6, "2.40", "D-04"),
            item("DBL-006", "D\u00fcbel 6 mm", 300, "0.03", "C-01"),
        ]
        self.write_inventory(stock)
        text = self.export()
        self.assertEqual(text, HEADER
                         + 'BRK-003,"Bracket 3"" x 2""",8,1.75,B-03,14.00\n'
                         + 'CBL-200,"Cable tie ""UV"", black, 200 mm",100,0.05,D-04,5.00\n'
                         + "DBL-006,D\u00fcbel 6 mm,300,0.03,C-01,9.00\n"
                         + "TAP-019,Tape 19 mm,6,2.40,D-04,14.40\n"
                         + 'WSH-125,"Washer, flat ""DIN 125"" M8",200,0.06,"Shelf B, bin 4",12.00\n')
        parsed = {row[0]: (row[1], row[4]) for row in list(csv.reader(io.StringIO(text, newline="")))[1:]}
        self.assertEqual(parsed, {entry["sku"]: (entry["name"], entry["location"]) for entry in stock})

    def test_an_empty_inventory_gives_the_header_only(self):
        self.write_inventory([])
        self.assertEqual(self.export(), HEADER)

    def test_a_data_file_that_does_not_exist_yet_is_an_empty_inventory(self):
        self.data = str(self.folder / "not-there-yet.json")
        self.assertEqual(self.export(), HEADER)

    def test_an_inventory_kept_with_the_other_commands(self):
        for step in (
            ["add", "scr-016", "Screw 4 x 16, countersunk", "--qty", "1000", "--price", "0.0125", "--location", "A-03"],
            ["add", "BLT-008", "Hex bolt M8 x 40", "--qty", "120", "--price", "0.35", "--location", "A-01"],
            ["add", "GLV-002", "Work gloves", "--qty", "12", "--price", "4.90"],
            ["add", "TMP-001", "Sample", "--qty", "1", "--price", "1"],
            ["remove", "SCR-016", "--qty", "250"],
            ["add", "BLT-008", "--qty", "30"],
            ["remove", "TMP-001"],
            ["remove", "GLV-002", "--qty", "12"],
        ):
            code, _, err = run_main("--data", self.data, *step)
            self.assertEqual(code, 0, f"{step}: {err}")
        self.assertEqual(self.export(), HEADER
                         + "BLT-008,Hex bolt M8 x 40,150,0.35,A-01,52.50\n"
                         + "GLV-002,Work gloves,0,4.90,MAIN,0.00\n"
                         + 'SCR-016,"Screw 4 x 16, countersunk",750,0.01,A-03,9.38\n')
        empty = str(self.folder / "emptied.json")
        run_main("--data", empty, "add", "ONE-001", "Only item", "--qty", "1", "--price", "2.00")
        run_main("--data", empty, "remove", "ONE-001")
        self.data = empty
        self.assertEqual(self.export(), HEADER)


class GeneratedInventory(ExportTestCase):
    def test_every_row_follows_the_rules(self):
        count = 360
        records, expected = [], {}
        for position in range(count):
            number = (position * 7919) % count  # every number once, in a scrambled order
            if number % 3 == 0:
                price = Decimal(number * 10 + 5).scaleb(-3)  # an exact half cent: x.xx5
            elif number % 3 == 1:
                price = Decimal((number * 7919) % 100000).scaleb(-4)  # four decimals, below 10
            else:
                price = Decimal((number * 104729) % 10000000).scaleb(-3)  # up to 9999.999
            qty = (number * 37) % 61 if number % 5 else 1000 + number
            name = f"Part {number}, size {number % 7}" if number % 2 else f'Part {number} "spare"'
            sku, location = f"P-{number:04d}", f"R{number % 9}-{number % 4}"
            records.append(item(sku, name, qty, format(price, "f"), location))
            expected[sku] = [sku, name, str(qty), cents(price), location, cents(qty * price)]
        self.write_inventory(records)
        rows = self.cells()
        self.assertEqual([row[0] for row in rows], sorted(expected))
        wrong = [f"{row} instead of {expected.get(row[0])}" for row in rows if row != expected.get(row[0])]
        self.assertEqual(wrong[:5], [], f"{len(wrong)} of {count} rows differ")


if __name__ == "__main__":
    unittest.main()
