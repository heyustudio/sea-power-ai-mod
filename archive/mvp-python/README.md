# Python MVP archive

Runnable historical delta-mode implementation, moved from `3b953cb` for epic #98. `src/` is the host, `evaluation/` and `tests/` contain authored cases, and `tools/` contains the explicit live pilots, interop helpers, and Commander Replay. The managed adapter and native action catalog are still at the repository root.

From here run `python3 tools/dev.py check` for offline regression tests. Run `python3 tools/review_commander.py --trace /absolute/path/to/trace.jsonl --viewer /path/to/acmi-viewer.github.io` for the previous viewer. An external artifact directory works without moving or copying private files. Legacy commands in historical documents assume this working directory. Supply `--config` explicitly for a legacy tool that needs local credentials. These checks and interop tools are for historical reproduction on demand; the companion and routine CI do not use Python.

## Historical documentation

- [Python command programs](docs/JSON_COMMAND_PROGRAMS.md), [platform-command results](docs/PLATFORM_COMMANDS.md) and the [previous replay viewer](docs/COMMANDER_REPLAY.md).
- [Controlled-side knowledge](docs/PLAYER_KNOWLEDGE_BOUNDARY.md), [mission intent](docs/MISSION_INTENT.md) and [evaluation design and outcomes](evaluation/README.md).
- The superseded feasibility plan, evaluation roadmap and deferred backlog remain in the [pre-cleanup repository](https://github.com/heyustudio/sea-power-ai-mod/tree/5dcc0c9). The [docs at that revision](https://github.com/heyustudio/sea-power-ai-mod/tree/5dcc0c9/docs) retain the draft contracts, initial observer, loopback transport, read-only bridge and single-commander setup notes. Use that revision for those historical instructions, not to install the current companion.
