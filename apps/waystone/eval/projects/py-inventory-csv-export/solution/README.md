# inventory

A small stock-keeping tool for a workshop's parts store: the SKU, name, quantity, unit price
and location of every item, kept in one JSON file. Python 3.9 or newer, standard library only.

| File | What it holds |
|---|---|
| `inventory/models.py` | `Item`, the rules for quantities and prices, `to_cents()` |
| `inventory/storage.py` | `load()` and `save()` for the inventory file |
| `inventory/report.py` | the stock table that `list` prints |
| `inventory/export.py` | the CSV export |
| `inventory/cli.py` | the command line, `main(argv=None)` |
| `inventory/__main__.py` | lets `python3 -m inventory` run the command line |

## Running the tests

```bash
python3 -m unittest -q
```

## Command line

```bash
python3 -m inventory [--data PATH] COMMAND [options]
python3 -m inventory --data stock.json add BLT-008 "Hex bolt M8 x 40" --qty 120 --price 0.35 --location A-01
python3 -m inventory --data stock.json list
```

`--data PATH` names the inventory file and comes before the command. Without it the file is
`$INVENTORY_DATA`, or `inventory.json` in the current folder.

| Command | What it does |
|---|---|
| `add SKU NAME --qty N --price P [--location LOC]` | adds a new item (location `MAIN` when not given) |
| `add SKU --qty N` | adds N units to an item that is already there |
| `remove SKU --qty N` | takes N units out of stock; an item whose stock reaches 0 stays in the inventory |
| `remove SKU` | deletes the item |
| `list [--location LOC]` | prints the stock table, optionally for one location only |
| `export --format csv [--low-stock N] [--output PATH]` | writes the items as CSV (see below) |

Exit status: 0 when the command worked; 1 when it cannot be carried out (an unknown SKU, not
enough stock, a bad price, an unreadable file), with the reason on standard error; 2 for a
command line that argparse rejects.

`inventory.cli.main(argv)` runs one command line and returns its exit status instead of
exiting. It writes to `sys.stdout` and `sys.stderr` as they are at the time it runs, so the
tests call it directly and capture what it prints with `contextlib.redirect_stdout`.

## Items

- A SKU is one word and is stored in upper case: `blt-008` and `BLT-008` are the same item.
- Names and locations are one line of text each. Names may contain commas and quotes, such
  as `Washer, flat "DIN 125"`.
- A quantity is a whole number of at least 0.
- A unit price is an exact decimal of at least 0 with at most four decimals: small parts
  bought in bulk cost less than a cent each (a screw at `0.0125`). Floats are refused.

## Amounts

- `to_cents(amount)` rounds an amount to whole cents, **half up**: `0.125` becomes `0.13`,
  `2.345` becomes `2.35` and `0.0125` becomes `0.01`.
- An item's value (`item.value`) is its quantity times its exact unit price. It is rounded
  only when it is shown: 3 units at 0.125 are worth 0.375, shown as `0.38` (not 3 x 0.13).
- `list` shows every price and value rounded this way, with two decimals and commas between
  thousands (`1,699.00`). Its rows are ordered by location, then by SKU, and its last line
  gives the number of items and their total value.

## CSV export

```bash
python3 -m inventory --data stock.json export --format csv --low-stock 10 --output reorder.csv
```

`export` writes a header row and one row per item, ordered by SKU, with the columns
`sku,name,qty,unit_price,location,value`. `unit_price` and `value` (qty x the exact unit
price) are rounded to whole cents, half up, and written as plain numbers with exactly two
decimals and no thousands separators. The rows come from `csv.writer` and end with `\n`, so a
name with commas or quotes is quoted. `--low-stock N` keeps only the items with fewer than N
units in stock. The CSV goes to standard output, or with `--output PATH` to that file instead
(replacing it). `--format` is required; `csv` is the only format so far.

```
sku,name,qty,unit_price,location,value
BLT-008,Hex bolt M8 x 40,120,0.35,A-01,42.00
WSH-004,"Washer, flat ""DIN 125"" M4",3,0.13,B-02,0.38
```

## The inventory file

```json
{
  "items": [
    {"sku": "BLT-008", "name": "Hex bolt M8 x 40", "qty": 120, "unit_price": "0.35", "location": "A-01"}
  ]
}
```

UTF-8 JSON with one object per item, in the order the items were added. Prices are written as
strings so that they stay exact. A file that does not exist yet is an empty inventory; the
first `add` creates it. `save()` writes a new file and then replaces the old one, so an
interrupted save never leaves half a file behind.
