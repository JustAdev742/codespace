"""Run the command line: python3 -m inventory --help"""
import sys

from .cli import main

sys.exit(main())
