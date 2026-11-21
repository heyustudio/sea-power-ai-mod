# Development workflow

## Issue-driven work

This is a private hobby project. Follow [AGENTS.md](../AGENTS.md): prioritize useful commander capability and proportionate checks, not production process. Start with the [v2 companion epic #98](https://github.com/heyustudio/sea-power-ai-mod/issues/98) for companion work and select a scoped issue. [Roadmap #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1) records the original MVP roadmap. Use [performance follow-up #4](https://github.com/heyustudio/sea-power-ai-mod/issues/4) for concrete slowdowns or supported overhead claims; old formal regression campaigns are not a prerequisite for each feature. [Windows packaging #20](https://github.com/heyustudio/sea-power-ai-mod/issues/20) is later work, not a per-change release gate.

Prefer simple ownership and one meaningful validation boundary. Locks need an actual shared-state race; repeated internal guards, unchanged-file hashing and speculative integrity/tamper layers need a concrete failure to justify them. Do not build production-style defensive infrastructure around trusted local code.

1. Select an issue with clear scope/acceptance criteria and check its dependencies.
2. Use a short branch such as `feat/6-player-observations` or `chore/ci-portability`.
3. Keep changes focused; add verification and performance evidence as appropriate.
4. Open a PR linking `Closes #...` or explaining partial progress. The issue owns the plan; research docs own evidence.
5. Batch related commits/pushes at coherent checkpoints. Merge only when requested, preserving known-good versions and experiment provenance; do not open a PR or repeat hosted CI for every tiny iteration.

**Repository protection limitation (16 November 2026):** GitHub rejected branch protection for this private repository with HTTP 403, requiring GitHub Pro or public visibility. The repository stays private. CI, CODEOWNERS and this PR workflow exist, but required checks/reviews and force-push/deletion protections are **not server-enforced** on the current plan. Revisit protection if the plan changes; do not make the repository public to work around it. See setup evidence in [#2](https://github.com/heyustudio/sea-power-ai-mod/issues/2).

Do not treat research documents, credentials being present, or a passing snapshot benchmark as permission to install/launch/modify the game or run billable evaluations.

## Companion setup

From the repository root with Node 22.19+ and npm installed (CI uses Node 24):

```sh
npm ci
npm start
```

The companion and replay don't require a game installation or Copilot account for offline use. Live setup and provider tools are documented in the [README](../README.md#commander-companion-v2). Explicit live operations still require authorization.

The [Python MVP archive](../archive/mvp-python/README.md) retains its tools, tests, and reproduction commands. They are for historical work on demand, not part of active development checks or CI.

## Managed adapter

Install a .NET 10 SDK when needed. `global.json` accepts stable 10.0 feature bands. Then:

```sh
dotnet build SeaPowerAi.slnx --configuration Release
dotnet run --project adapter/SeaPowerAi.Experiment.Tests --configuration Release --no-build
```

No SDK is installed automatically by local checks. See [adapter/README.md](../adapter/README.md) for private local references. Do not target modern .NET in-process simply because the build SDK is modern; Unity Mono compatibility is a separate constraint.

## Checks and CI

During iteration, run the affected test module, build or focused probe. At meaningful companion checkpoints use `npm test` (offline fixtures and scripted providers) and `npm run build` (TypeScript checks and the web build). Use the game-free .NET commands above for managed or contract changes. For documentation-only changes, review the diff and links rather than running runtime tests.

CI defaults to **one Ubuntu job with Node 24 and .NET 10**, on active code/workflow changes pushed to `main` or a manual dispatch. Ordinary PR/stacked-branch pushes and changes limited to the Python archive or docs do not trigger it. A manual `portability` option adds Windows when relevant. The job runs the companion tests/build and managed checks; it does not install Python, launch the game, or call a model.

CI action revisions are pinned. Dependabot proposes action/NuGet/build dependency updates; do not auto-merge runtime/toolchain changes without checking compatibility. Private-repo Actions consume plan minutes; jobs have explicit timeouts/concurrency cancellation and use no provider credentials. Avoid repeated polling/retriggering of unchanged runs; use local targeted feedback instead.

Before committing, review the staged paths and diff (`git diff --cached --stat` and `git diff --cached`). Keep credentials, game assets and private recordings out of Git; see [SECURITY.md](../SECURITY.md).

## Performance and native tests

Follow [PERFORMANCE.md](PERFORMANCE.md). Native integration and compatibility tests are explicit, manual/authorized milestones, not default test discovery. Begin with fair read-only player observations, then bounded reversible navigation; leave the opponent, triggers and scoring unchanged.

## Distribution later

Windows release packaging, native/Proton loader smoke tests, dependency licensing and reversible installation have dedicated issues. The initial solution is not a distributable plugin. No public project license has been selected; do not silently add an open-source license or bundle proprietary assemblies.
