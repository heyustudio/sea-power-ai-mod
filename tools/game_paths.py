"""Read-only install discovery for development tools; no game launch or .env access."""
from __future__ import annotations

import os
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def game_candidates(environment=None, home=None) -> list[Path]:
    environment = os.environ if environment is None else environment
    home = Path.home() if home is None else Path(home)
    explicit = environment.get("SEA_POWER_GAME_DIR")
    if explicit:
        return [Path(explicit).expanduser()]
    steam_roots = [home / ".local/share/Steam", home / ".steam/steam",
                   home / ".var/app/com.valvesoftware.Steam/data/Steam"]
    if environment.get("STEAM_PATH"):
        steam_roots.insert(0, Path(environment["STEAM_PATH"]))
    for key in ["ProgramFiles(x86)", "ProgramFiles"]:
        if environment.get(key):
            steam_roots.append(Path(environment[key]) / "Steam")
    return list(dict.fromkeys(root / "steamapps/common/Sea Power" for root in steam_roots))


def find_game_dir(environment=None, home=None) -> Path | None:
    for candidate in game_candidates(environment, home):
        if (candidate / "Sea Power_Data/StreamingAssets/original").is_dir():
            return candidate
    return None


def game_data_dir(environment=None, home=None) -> Path:
    install = find_game_dir(environment, home)
    # Nonexistent local fallback allows offline tests to skip only game-dependent checks.
    return install / "Sea Power_Data/StreamingAssets/original" if install else ROOT / "game-data/original"
