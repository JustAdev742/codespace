"""APEX 3.0 command groups. Each module exposes ``register(sub)``; ``cli.build_parser``
calls them so the 2.0 commands in ``cli.py`` stay where they are."""

from __future__ import annotations

from importlib import import_module

MODULES = ("ai", "evidence", "ue5", "backend", "auto", "report", "storage", "windows")


def register_all(sub) -> None:
    for name in MODULES:
        import_module(f"{__name__}.{name}").register(sub)
