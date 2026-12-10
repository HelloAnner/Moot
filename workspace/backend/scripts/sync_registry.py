#!/usr/bin/env python3
"""Sync the canonical repo-root catalogs into workspace/backend.

The canonical agent catalog lives at the repo root in registry/. The backend
build context ships a copy of those files. Edit the repo-root files, then run this to
update the copies. The drift tests in test_agent_registry.py fail otherwise.
"""
import shutil
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]          # workspace/backend
SRC = BACKEND.parents[1] / "registry"                  # <repo>/registry
DST = BACKEND / "registry"


def main() -> None:
    if not SRC.is_dir():
        raise SystemExit(f"canonical registry not found at {SRC}")
    DST.mkdir(exist_ok=True)
    for f in DST.glob("*.json"):
        f.unlink()
    n = 0
    for f in sorted(SRC.glob("*.json")):
        shutil.copyfile(f, DST / f.name)
        n += 1
    # Logo SVGs (registry/icons) ship alongside the JSON entries.
    if (SRC / "icons").is_dir():
        (DST / "icons").mkdir(exist_ok=True)
        for f in (DST / "icons").glob("*.svg"):
            f.unlink()
        for f in sorted((SRC / "icons").glob("*.svg")):
            shutil.copyfile(f, DST / "icons" / f.name)
            n += 1
    print(f"synced {n} files: {SRC} -> {DST}")


if __name__ == "__main__":
    main()
