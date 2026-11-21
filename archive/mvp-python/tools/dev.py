"""Portable offline development commands. Never installs tools or starts the game/model."""
from __future__ import annotations

import argparse
import ast
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parents[1]
sys.path.insert(0, str(ROOT))
from tools.check_repository import candidate_files, check, local_secret_values
from tools.game_paths import find_game_dir


def sanity() -> int:
    names = candidate_files(REPO)
    errors = check(REPO, names, local_secret_values(REPO / ".env"))
    for name in names:
        path = REPO / name
        if not path.is_file():
            continue
        try:
            if path.suffix == ".py":
                ast.parse(path.read_text(encoding="utf-8"), filename=name)
            elif path.suffix == ".json":
                json.loads(path.read_text(encoding="utf-8"))
            elif path.suffix in {".csproj", ".props", ".slnx"} or path.name.endswith(".props.example"):
                ET.fromstring(path.read_text(encoding="utf-8"))
            elif path.suffix == ".md":
                text = path.read_text(encoding="utf-8")
                if text.count("```") % 2:
                    errors.append(f"{name}: unbalanced fenced code blocks")
                for target in re.findall(r"\]\(([^)]+)\)", text):
                    if "://" not in target and not target.startswith("#") and not (path.parent / target.split("#", 1)[0]).exists():
                        errors.append(f"{name}: missing local Markdown target")
        except (ValueError, SyntaxError, UnicodeError, ET.ParseError):
            errors.append(f"{name}: source/structured-document syntax error; content withheld")
    for error in errors:
        print(error)
    print(f"Offline sanity/guard: {len(names)} files, {len(errors)} problems.", flush=True)
    return 1 if errors else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["doctor", "check", "test", "sanity", "version", "managed"])
    args = parser.parse_args()
    if args.command == "doctor":
        print("Python:", sys.version.split()[0])
        print("Git:", "available" if shutil.which("git") else "missing")
        print(".NET SDK:", "available (run dotnet --info for details)" if shutil.which("dotnet") else "not on PATH; managed build unavailable locally")
        print("Game data:", "found, read-only discovery" if find_game_dir() else "not found; game-dependent tests will skip")
        print("Credentials: not loaded; network/game/model calls: none")
        return 0
    if args.command in {"check", "sanity"}:
        result = sanity()
        if result or args.command == "sanity":
            return result
    if args.command in {"check", "test"}:
        return subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"], cwd=ROOT).returncode
    if args.command == "version":
        environment = os.environ.copy()
        environment["PYTHONPATH"] = str(ROOT / "src")
        return subprocess.run([sys.executable, "-m", "sea_power_ai", "--version"], cwd=ROOT, env=environment).returncode
    if args.command == "managed":
        if not shutil.which("dotnet"):
            print("A .NET 10 SDK is required; no tool installation or game deployment was attempted.")
            return 1
        return subprocess.run(["dotnet", "build", "SeaPowerAi.slnx", "--configuration", "Release"], cwd=REPO).returncode
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
