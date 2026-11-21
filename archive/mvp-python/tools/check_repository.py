"""Offline repository guard: paths, proprietary outputs and exact local secret values.

Not a general secret-scanning product. Never prints secret values or matching content.
"""
from __future__ import annotations

import argparse
from pathlib import Path, PurePosixPath
import re
import subprocess


ROOT = Path(__file__).resolve().parents[3]
FORBIDDEN_DIRS = {"artifacts", "game", "game-data", "game-references", "saves", "logs", ".venv", ".tools", "bin", "obj", "__pycache__"}
BINARY_SUFFIXES = {".dll", ".exe", ".pdb", ".so", ".dylib", ".zip", ".7z", ".unity3d", ".assetbundle", ".pdf"}


def path_problem(name: str) -> str | None:
    path = PurePosixPath(name.replace("\\", "/"))
    if path.name != ".env.example" and (path.name == ".env" or path.name.startswith(".env.")):
        return "local environment/credential file"
    if set(path.parts) & FORBIDDEN_DIRS:
        return "local data, cache or build-output directory"
    if path.suffix.lower() in BINARY_SUFFIXES:
        return "binary, proprietary reference or generated archive"
    if path.name.lower().endswith((".acmi", ".acmi.gz", ".acmi.zip")):
        return "raw native referee recording; publish only authored summaries"
    if path.name.endswith((".local.props", ".local.json")):
        return "machine-local configuration"
    return None


def candidate_files(root: Path, staged: bool = False) -> list[str]:
    command = ["git", "diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"] if staged else ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"]
    result = subprocess.run(command, cwd=root, capture_output=True)
    if result.returncode == 0:
        return sorted(set(name for name in result.stdout.decode().split("\0") if name))
    if staged:
        raise ValueError("Staged checking requires a Git repository")
    return sorted(str(p.relative_to(root)).replace("\\", "/") for p in root.rglob("*")
                  if p.is_file() and ".git" not in p.parts and not path_problem(str(p.relative_to(root))))


def local_secret_values(path: Path) -> list[bytes]:
    if not path.is_file():
        return []
    values = []
    for line in path.read_text().splitlines():
        match = re.fullmatch(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*", line)
        if not match or not re.search(r"(?:key|token|password|secret)$", match[1], re.IGNORECASE):
            continue
        value = match[2]
        if value[:1] in {"'", '"'}:
            end = value.find(value[0], 1)
            value = value[1:end] if end >= 0 else ""
        else:
            value = re.split(r"\s+#", value, maxsplit=1)[0].strip()
        if len(value) >= 12 and not value.startswith("<"):
            values.append(value.encode())
    return values


def check(root: Path, names: list[str], secrets: list[bytes], staged: bool = False) -> list[str]:
    errors = []
    for name in names:
        problem = path_problem(name)
        if problem:
            errors.append(f"{name}: {problem}")
            continue
        path = root / name
        if staged:
            size = int(subprocess.run(["git", "cat-file", "-s", f":{name}"], cwd=root,
                                      capture_output=True, check=True).stdout)
        else:
            if not path.is_file():
                continue
            size = path.stat().st_size
        if size > 8 * 1024 * 1024:
            errors.append(f"{name}: oversized file; review provenance and storage")
            continue
        content = (subprocess.run(["git", "show", f":{name}"], cwd=root, capture_output=True, check=True).stdout
                   if staged else path.read_bytes())
        if any(secret in content for secret in secrets):
            errors.append(f"{name}: contains a local secret value; content withheld")
        if content.startswith((b"MZ", b"\x7fELF", b"PK\x03\x04", b"%PDF")):
            errors.append(f"{name}: binary/archive signature; review before committing")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--staged", action="store_true")
    args = parser.parse_args()
    try:
        names = candidate_files(ROOT, args.staged)
        errors = check(ROOT, names, local_secret_values(ROOT / ".env"), staged=args.staged)
    except (OSError, ValueError, subprocess.CalledProcessError):
        print("Repository guard could not complete; no credential content displayed.")
        return 1
    for error in errors:
        print(error)
    print(f"Repository guard: {len(names)} candidate files checked; {len(errors)} problems; no network calls.")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
