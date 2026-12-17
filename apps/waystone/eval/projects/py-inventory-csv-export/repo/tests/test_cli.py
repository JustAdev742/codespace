import contextlib
import io
import json
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path

from inventory import storage
from inventory.cli import main


class CommandLineTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = str(Path(folder.name) / "stock.json")

    def run_cli(self, *args):
        """Run one command on the test's inventory: (exit status, stdout, stderr)."""
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = main(["--data", self.data, *args])
        return code, out.getvalue(), err.getvalue()

    def test_add_creates_the_file_and_restocks(self):
        code, _, _ = self.run_cli("add", "blt-008", "Hex bolt M8 x 40", "--qty", "100", "--price", "0.35",
                                  "--location", "A-01")
        self.assertEqual(code, 0)
        self.assertEqual(self.run_cli("add", "BLT-008", "--qty", "20")[0], 0)
        items = storage.load(self.data)
        self.assertEqual(list(items), ["BLT-008"])
        self.assertEqual(items["BLT-008"].qty, 120)

    def test_remove_units_or_the_whole_item(self):
        self.run_cli("add", "NUT-010", "Hex nut M10", "--qty", "50", "--price", "0.08")
        self.assertEqual(self.run_cli("remove", "NUT-010", "--qty", "20")[0], 0)
        self.assertEqual(storage.load(self.data)["NUT-010"].qty, 30)
        code, _, err = self.run_cli("remove", "NUT-010", "--qty", "31")
        self.assertEqual(code, 1)
        self.assertIn("NUT-010", err)
        self.assertEqual(self.run_cli("remove", "nut-010")[0], 0)
        self.assertEqual(storage.load(self.data), {})

    def test_list_shows_rounded_amounts_in_shelf_order(self):
        self.run_cli("add", "WSH-004", "Washer M4", "--qty", "3", "--price", "0.125", "--location", "B-02")
        self.run_cli("add", "RCK-100", "Shelf rack", "--qty", "2", "--price", "849.50", "--location", "A-01")
        code, out, _ = self.run_cli("list")
        rows = out.splitlines()
        self.assertEqual(code, 0)
        self.assertEqual(rows[0].split(), ["SKU", "NAME", "QTY", "PRICE", "VALUE", "LOCATION"])
        self.assertEqual(rows[1].split()[-3:], ["849.50", "1,699.00", "A-01"])
        self.assertEqual(rows[2].split()[-3:], ["0.13", "0.38", "B-02"])
        self.assertEqual(rows[-1], "2 items, total value 1,699.38")

    def test_prices_stay_exact_in_the_file(self):
        self.run_cli("add", "SCR-016", "Screw 4 x 16", "--qty", "1000", "--price", "0.0125")
        saved = json.loads(Path(self.data).read_text(encoding="utf-8"))
        self.assertEqual(saved["items"][0]["unit_price"], "0.0125")
        self.assertEqual(storage.load(self.data)["SCR-016"].value, Decimal("12.5"))


if __name__ == "__main__":
    unittest.main()
