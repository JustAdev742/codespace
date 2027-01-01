"""Read every config.toml below a folder and compare its keys with the ones localdive 0.3.0 has.

The lists come from src/localdive/config.py, models.toml and docs/configuration.md of the
commit that setup.ps1 installs. Check them again when that commit changes.
"""

import sys
import tomllib
from pathlib import Path

KNOWN = {
    "": {"profile", "instructions", "allow_risky"},
    "listen": {"mode", "wake_word"},
    "reply": {"voice", "model", "voice_name"},
    "brain": {"runtime", "model", "base_url", "vision", "context", "timeout"},
    "decider": {"runtime", "model"},
}


def problems(path: Path) -> list[str]:
    config = tomllib.loads(path.read_bytes().decode("utf-8"))
    found = []
    for key, value in config.items():
        if isinstance(value, dict):
            found += [f"[{key}] {name}" for name in value if name not in KNOWN.get(key, set())]
        elif key not in KNOWN[""]:
            found.append(key)
    if "brain" in config and not config["brain"]["base_url"].startswith("http://127.0.0.1:"):
        found.append("the brain is not on this PC")
    return found


files = sorted(Path(sys.argv[1]).rglob("config.toml"))
bad = {str(path): issues for path in files if (issues := problems(path))}
for path, issues in bad.items():
    print(path, "has unknown settings:", ", ".join(issues))
odd = next((path for path in files if path.parent.name == "odd-name"), None)
if odd and 'Address the user as a"b\\c.' not in tomllib.loads(odd.read_text("utf-8"))["instructions"]:
    bad["odd-name"] = ["quotes were not kept"]
    print("a name with quotes was changed")
print(f"{len(files)} settings files read")
sys.exit(1 if bad or not files else 0)
