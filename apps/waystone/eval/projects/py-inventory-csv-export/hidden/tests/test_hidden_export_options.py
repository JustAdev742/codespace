"""The options of `export`: --low-stock N, --output PATH, --format, the exit status, and
the command run as `python3 -m inventory`."""
import contextlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from inventory.cli import main

ROOT = Path(__file__).resolve().parent.parent
HEADER = "sku,name,qty,unit_price,location,value\n"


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


STOCK = [
    item("Q-012", "Twelve left", 12, "1.00", "B-01"),
    item("Q-000", "None left", 0, "2.00", "A-01"),
    item("Q-005", "Five left", 5, "1.50", "C-01"),
    item("Q-004", "Four left", 4, "0.25", "A-02"),
    item("Q-006", "Six left", 6, "3.10", "A-01"),
    item("Q-100", "Plenty, still", 100, "0.0125", "D-01"),
]
ROWS = {
    "Q-000": "Q-000,None left,0,2.00,A-01,0.00\n",
    "Q-004": "Q-004,Four left,4,0.25,A-02,1.00\n",
    "Q-005": "Q-005,Five left,5,1.50,C-01,7.50\n",
    "Q-006": "Q-006,Six left,6,3.10,A-01,18.60\n",
    "Q-012": "Q-012,Twelve left,12,1.00,B-01,12.00\n",
    "Q-100": 'Q-100,"Plenty, still",100,0.01,D-01,1.25\n',
}


def csv_of(*skus):
    return HEADER + "".join(ROWS[sku] for sku in skus)


class OptionsTestCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.data = str(self.folder / "stock.json")
        Path(self.data).write_text(json.dumps({"items": STOCK}), encoding="utf-8")

    def export(self, *options):
        """(exit status, stdout, stderr) of `--data FILE export --format csv OPTIONS`."""
        return run_main("--data", self.data, "export", "--format", "csv", *options)


class LowStock(OptionsTestCase):
    def check(self, n, *skus):
        code, out, err = self.export("--low-stock", str(n))
        self.assertEqual(code, 0, err)
        self.assertEqual(out, csv_of(*skus), f"--low-stock {n}")

    def test_keeps_the_items_below_n(self):
        self.check(5, "Q-000", "Q-004")
        self.check(13, "Q-000", "Q-004", "Q-005", "Q-006", "Q-012")

    def test_an_item_with_exactly_n_in_stock_is_left_out(self):
        self.check(1, "Q-000")
        self.check(4, "Q-000")
        self.check(6, "Q-000", "Q-004", "Q-005")
        self.check(12, "Q-000", "Q-004", "Q-005", "Q-006")
        self.check(100, "Q-000", "Q-004", "Q-005", "Q-006", "Q-012")

    def test_nothing_is_below_zero(self):
        self.check(0)

    def test_everything_is_below_a_high_mark(self):
        self.check(101, "Q-000", "Q-004", "Q-005", "Q-006", "Q-012", "Q-100")

    def test_without_the_option_every_item_is_exported(self):
        code, out, err = self.export()
        self.assertEqual(code, 0, err)
        self.assertEqual(out, csv_of("Q-000", "Q-004", "Q-005", "Q-006", "Q-012", "Q-100"))


class Output(OptionsTestCase):
    def read(self, path):
        # Bytes, so that the line endings are checked as written.
        return path.read_bytes().decode("utf-8")

    def test_writes_the_file_instead_of_standard_output(self):
        target = self.folder / "export.csv"
        code, out, err = self.export("--output", str(target))
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read(target), csv_of("Q-000", "Q-004", "Q-005", "Q-006", "Q-012", "Q-100"))
        self.assertNotIn("sku,name,qty", out)
        self.assertNotIn("Q-000", out)

    def test_replaces_a_file_that_is_already_there(self):
        target = self.folder / "reorder.csv"
        target.write_text("an older export\n" * 40, encoding="utf-8")
        code, _, err = self.export("--output", str(target), "--low-stock", "5")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read(target), csv_of("Q-000", "Q-004"))

    def test_low_stock_and_output_together(self):
        target = self.folder / "low.csv"
        code, out, err = self.export("--low-stock", "6", "--output", str(target))
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read(target), csv_of("Q-000", "Q-004", "Q-005"))
        self.assertNotIn("Q-005", out)

    def test_an_empty_selection_still_writes_the_header(self):
        target = self.folder / "none.csv"
        code, _, err = self.export("--low-stock", "0", "--output", str(target))
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read(target), HEADER)


class FormatOption(OptionsTestCase):
    def assert_csv_works(self):
        code, out, err = self.export()
        self.assertEqual((code, out), (0, csv_of("Q-000", "Q-004", "Q-005", "Q-006", "Q-012", "Q-100")), err)

    def test_only_csv_is_accepted(self):
        self.assert_csv_works()
        for name in ("json", "xlsx", "tsv"):
            with self.subTest(format=name):
                code, out, _ = run_main("--data", self.data, "export", "--format", name)
                self.assertEqual(code, 2)
                self.assertEqual(out, "")

    def test_the_format_is_required(self):
        self.assert_csv_works()
        code, out, _ = run_main("--data", self.data, "export")
        self.assertEqual(code, 2)
        self.assertEqual(out, "")
        code, out, _ = run_main("--data", self.data, "export", "--low-stock", "5")
        self.assertEqual(code, 2)
        self.assertEqual(out, "")


class RunAsModule(OptionsTestCase):
    def test_python_m_inventory_export(self):
        run = subprocess.run([sys.executable, "-m", "inventory", "--data", self.data, "export", "--format", "csv",
                              "--low-stock", "10"], cwd=str(ROOT), capture_output=True, timeout=60)
        self.assertEqual(run.returncode, 0, run.stderr.decode("utf-8", "replace"))
        self.assertEqual(run.stdout.decode("utf-8"), csv_of("Q-000", "Q-004", "Q-005", "Q-006"))


if __name__ == "__main__":
    unittest.main()
