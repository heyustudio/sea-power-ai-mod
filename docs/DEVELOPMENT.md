# Development workflow

## Issue-driven work

Start with the [canonical roadmap #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1), then select a scoped child issue. The [performance baseline #4](https://github.com/heyustudio/sea-power-ai-mod/issues/4) and [runtime regression gate #23](https://github.com/heyustudio/sea-power-ai-mod/issues/23) apply before making overhead claims; [Windows packaging #20](https://github.com/heyustudio/sea-power-ai-mod/issues/20) tracks the future native release.

1. Select an issue with clear scope/acceptance criteria and check its dependencies.
2. Use a short branch such as `feat/6-player-observations` or `chore/ci-portability`.
3. Keep changes focused; add verification and performance evidence as appropriate.
4. Open a PR linking `Closes #...` or explaining partial progress. The issue owns the plan; research docs own evidence.
5. Merge with squash after checks/review; preserve known-good versions and experiment provenance.

**Repository protection limitation (16 November 2026):** GitHub rejected branch protection for this private repository with HTTP 403, requiring GitHub Pro or public visibility. The repository stays private. CI, CODEOWNERS and this PR workflow exist, but required checks/reviews and force-push/deletion protections are **not server-enforced** on the current plan. Revisit protection if the plan changes; do not make the repository public to work around it. See setup evidence in [#2](https://github.com/heyustudio/sea-power-ai-mod/issues/2).

Do not treat research documents, credentials being present, or a passing snapshot benchmark as permission to install/launch/modify the game or run billable evaluations.

## Python

Python 3.11+; current runtime scaffold/tests have no third-party runtime dependencies. A virtual environment is optional for the offline tests. Installing the package uses setuptools as a build dependency; it is not a runtime dependency.

```text
python tools/dev.py doctor
python tools/dev.py check
python tools/dev.py version
python -m pip install -e .
sea-power-ai --version
```

Use `python3` on Linux if needed. The CLI currently prints help/version and exits; there is no server/game connection. Research tools remain under `tools/`; live calls require their explicit `--live` flags and authorization.

`SEA_POWER_GAME_DIR` is a process-environment override for read-only native data discovery. It points to the install root containing `Sea Power.exe` and `Sea Power_Data`. Offline CI does not load `.env` for discovery, require the game or load cloud credentials. Local game-dependent fixture tests skip if no source installation is found.

## Managed scaffold

Install a .NET 10 SDK when needed. `global.json` accepts stable 10.0 feature bands. Then:

```text
dotnet build SeaPowerAi.slnx --configuration Release
```

No SDK is installed automatically by local checks. See [adapter/README.md](../adapter/README.md) for private local references. Do not target modern .NET in-process simply because the build SDK is modern; Unity Mono compatibility is a separate constraint.

## Checks and CI

`python tools/dev.py check` performs source/JSON/XML/Markdown sanity, repository/data guardrails and unit tests without network/game/model calls. CI runs Python tests/package smoke checks on Ubuntu and Windows with Python 3.11 and 3.14, and builds the managed solution on both systems. An absent game installation must skip only game-dependent checks, not the entire test suite.

CI action revisions are pinned. Dependabot proposes action/NuGet/build dependency updates; do not auto-merge runtime/toolchain changes without checking compatibility. Private-repo Actions consume the account's plan minutes; jobs have explicit timeouts/concurrency cancellation and never use Azure secrets.

Before committing, stage only intended source/docs and run `python tools/check_repository.py --staged`. This checks indexed content, not just working-tree copies. The guard is a backstop, not a substitute for reviewing the staged paths/diff.

## Performance and native tests

Follow [PERFORMANCE.md](PERFORMANCE.md). Native integration and compatibility tests are explicit, manual/authorized milestones, not default test discovery. Begin with fair read-only player observations, then bounded reversible navigation; leave the opponent, triggers and scoring unchanged.

## Distribution later

Windows release packaging, native/Proton loader smoke tests, dependency licensing and reversible installation have dedicated issues. The initial solution is not a distributable plugin. No public project license has been selected; do not silently add an open-source license or bundle proprietary assemblies.
