"""The command line: python3 -m inventory [--data PATH] COMMAND [options]

    add SKU NAME --qty N --price P [--location LOC]   a new item
    add SKU --qty N                                   more units of an item already there
    remove SKU [--qty N]                              take N units out, or delete the item
    list [--location LOC]                             print the stock table
    export --format csv [--low-stock N] [--output PATH]
                                                      write the items as CSV, by SKU

The inventory file is --data PATH, given before the command; without it, $INVENTORY_DATA or
inventory.json in the current folder. main() returns the exit status: 0 when the command
worked, 1 when it cannot be carried out (the reason goes to standard error), and 2 for a
command line that argparse rejects.
"""
from __future__ import annotations

import argparse
import os
import sys

from . import storage
from .export import FORMATS, low_stock, write_csv
from .models import DEFAULT_LOCATION, Item, normalize_sku
from .report import stock_table

DEFAULT_DATA = "inventory.json"


class CommandError(Exception):
    """A command that cannot be carried out; main() prints it and returns 1."""


def cmd_add(args) -> int:
    """Add a new item, or more units of an item that is already in the inventory."""
    items = storage.load(args.data)
    sku = normalize_sku(args.sku)
    if sku in items:
        if args.name or args.price is not None or args.location:
            raise CommandError(f"{sku} is already in the inventory; only --qty can be added to it")
        item = items[sku]
        item.restock(args.qty)
        print(f"{sku}: {item.qty} in stock")
    else:
        if not args.name or args.price is None:
            raise CommandError(f"{sku} is a new item: give its NAME and --price")
        item = Item(sku, args.name, args.qty, args.price, args.location or DEFAULT_LOCATION)
        items[sku] = item
        print(f"added {sku} ({item.name}): {item.qty} in stock")
    storage.save(args.data, items.values())
    return 0


def cmd_remove(args) -> int:
    """Take units out of stock with --qty, or delete the item without it."""
    items = storage.load(args.data)
    sku = normalize_sku(args.sku)
    if sku not in items:
        raise CommandError(f"there is no item {sku} in {args.data}")
    if args.qty is None:
        del items[sku]
        print(f"removed {sku}")
    else:
        items[sku].take(args.qty)
        print(f"{sku}: {items[sku].qty} in stock")
    storage.save(args.data, items.values())
    return 0


def cmd_list(args) -> int:
    """Print the stock table, optionally for one location only."""
    items = list(storage.load(args.data).values())
    if args.location:
        items = [item for item in items if item.location == args.location.strip()]
    sys.stdout.write(stock_table(items))
    return 0


def cmd_export(args) -> int:
    """Write the items as CSV to standard output, or to the file --output names."""
    items = list(storage.load(args.data).values())
    if args.low_stock is not None:
        items = low_stock(items, args.low_stock)
    if args.output is None:
        write_csv(items, sys.stdout)
        return 0
    try:
        with open(args.output, "w", newline="", encoding="utf-8") as stream:
            write_csv(items, stream)
    except OSError as error:
        raise CommandError(f"cannot write {args.output}: {error}") from None
    return 0


def build_parser() -> argparse.ArgumentParser:
    """The argument parser: the global --data option and one subcommand per command."""
    parser = argparse.ArgumentParser(prog="inventory", description="Keep track of the stock in a JSON file.")
    parser.add_argument("--data", metavar="PATH", default=os.environ.get("INVENTORY_DATA", DEFAULT_DATA),
                        help=f"the inventory file (default: $INVENTORY_DATA or {DEFAULT_DATA})")
    commands = parser.add_subparsers(dest="command", metavar="COMMAND")
    commands.required = True

    add = commands.add_parser("add", help="add a new item, or more units of one")
    add.add_argument("sku")
    add.add_argument("name", nargs="?", help="the item's name (for a new item)")
    add.add_argument("--qty", type=int, required=True, metavar="N", help="units to add")
    add.add_argument("--price", metavar="P", help="price of one unit (for a new item)")
    add.add_argument("--location", metavar="LOC", help=f"where it is kept (default: {DEFAULT_LOCATION})")
    add.set_defaults(handler=cmd_add)

    remove = commands.add_parser("remove", help="take units out of stock, or delete an item")
    remove.add_argument("sku")
    remove.add_argument("--qty", type=int, metavar="N", help="units to take out (default: delete the item)")
    remove.set_defaults(handler=cmd_remove)

    show = commands.add_parser("list", help="print the stock table")
    show.add_argument("--location", metavar="LOC", help="only the items kept there")
    show.set_defaults(handler=cmd_list)

    export = commands.add_parser("export", help="write the items as CSV, by SKU")
    export.add_argument("--format", required=True, choices=FORMATS, help="the output format: csv")
    export.add_argument("--low-stock", type=int, metavar="N", help="only the items with fewer than N units in stock")
    export.add_argument("--output", metavar="PATH", help="write to PATH instead of standard output")
    export.set_defaults(handler=cmd_export)
    return parser


def main(argv=None) -> int:
    """Run one command line (sys.argv[1:] when argv is None) and return its exit status.

    Output goes to sys.stdout and errors to sys.stderr, as they are when main() runs, so a
    caller can capture them with contextlib.redirect_stdout and redirect_stderr.
    """
    args = build_parser().parse_args(argv)
    try:
        return args.handler(args)
    except (CommandError, storage.StorageError, ValueError) as error:
        print(f"inventory: {error}", file=sys.stderr)
        return 1
