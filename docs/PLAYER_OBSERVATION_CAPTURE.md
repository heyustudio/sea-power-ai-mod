# Bounded read-only player observation capture

Tracking: [#6](https://github.com/heyustudio/sea-power-ai-mod/issues/6), using the unfrozen [candidate contracts](CONTRACTS_V1_DRAFT.md). This is an initial implementation, **not fully native-validated production capture**, a transport, a command backend or a model-driven commander. [One 0.1.0 native read/serialization/UI-comparison case](https://github.com/heyustudio/sea-power-ai-mod/issues/6#issuecomment-6935406740) completed with normal exit/rollback. A [subsequent 0.1.1 run](https://github.com/heyustudio/sea-power-ai-mod/issues/6#issuecomment-6936674357) completed basic capture but exported no classification within its window; the later Whale UI screenshot was after capture ended. That historical run remains **inconclusive**, not retroactively passed by later fixes. Plans, native findings and acceptance decisions belong in the issue.

**Current narrow evidence:** [0.1.2 reproduced a live UI/lookup failure; 0.1.3 confirmed the corrected display label](https://github.com/heyustudio/sea-power-ai-mod/issues/6#issuecomment-6937819924), with evidence-driven host stop, normal exit and rollback. The same record verifies a ten-step standalone GNOME scenario replay without MCP/user navigation. Earlier negative/inconclusive runs remain unchanged; this does not establish all contacts/platforms/lifecycle/source boundaries or a performance/combat pass.

**Current implementation 0.2.0 (offline/static only):** optional authenticated worker [read-only bridge](READONLY_BRIDGE.md), reported affiliation/cached detection age, generic plus public Default detail labels, displayed uncertainty ellipse/bearing sector, partial UI state/identification and admitted passive-sonar dB. The [UI-led inventory](PLAYER_KNOWLEDGE_BOUNDARY.md) records gates, units and unmapped fields. In particular estimated-only age, Lost/delete precedence and per-observer reports remain incomplete. No new native run, command or model call occurred; the 0.1.x evidence below retains its historical scope.

## Code and thread boundary

`SeaPowerAi.Adapter.Core` is game-free `netstandard2.0`; its fingerprint-specific native reader uses a fixed, cold-bound reflection allowlist. It has no Unity/BepInEx references. `SeaPowerAi.PlayerObserver` is a separate, optional `net472` BepInEx entry point, excluded from the game-free solution/CI. No build installs anything.

```text
worker: verify disk assembly hash AND loaded module ID; bind metadata
main thread, at most 1/wall second: read player taskforce + its UI plot → detached DTOs
single-slot mailbox: replace obsolete snapshots; publish unload/fault invalidations
worker: validate/encode candidate DTOs → explicitly selected private JSONL export
```

The worker never receives native unit/plot/Unity references. The main thread does no hashing, serialization, file/network/model I/O or worker joining. The idle worker blocks on an event rather than polling. Export is bounded to **16 MiB**, with space reserved for an honest stop marker. Since **0.1.2**, a **10–3600 wall-second safety watchdog** (default one hour) is separate from evidence collection. The host can create the explicitly configured fresh `--stop-file` when enough evidence exists; only the worker probes that file, and the next main-thread Update performs lifecycle invalidation. `hostrequested` and `watchdogexpired` are distinct footer reasons. Neither timeout nor clean export means the functional criterion passed. Repeated idle markers coalesce; disposal never repairs missing/error completion.

0.1.2 also writes a **separate private diagnostic record** after each snapshot: opaque plot handles and fixed availability reasons only (identification gate, options, reported class, metadata/default/name validity, ambiguity, work budget or label emitted). No raw class ID/species/folder/native exception is included, and diagnostics never enter the candidate/model observation DTO. The summary aggregates reasons without printing plot handles. Legacy 0.1.0/0.1.1 captures retain their original semantics.

### Compatibility, not inherited validation

The initial reader targets assembly SHA-256 `5e9d1a19fb48fefdc1647eeab028021085dc3f34d6151591ec2c6865503a8b44`, loaded module ID `f8b0a944-adb6-4c08-bf6c-352196ebb729`. These differ from the earlier execution experiments' assembly. The plugin refuses any other combination **before native capture**. Reading the new metadata/building is not a Mono runtime or native behavior pass, and does not upgrade the old experiments' evidence.

## Information boundary and deliberate omissions

- Own actors come only from the current player's bounded taskforce registry, with an ownership check before pose/speed reads. Actor IDs are adapter-local, reference-identity handles; no game object ID or UI selection dependency is exported.
- Contacts come only from that side's `PlottingTable.Vehicles`. Table/reporting-side identities must match the current player table. Self records and non-reactive records are excluded. The fixed native `Vehicle.IsVisible()` display-admission predicate is also applied. That native predicate internally uses object/type checks to determine UI eligibility; those internal attributes are **not returned as knowledge** or separately queried by the adapter.
- Position is the cached native `Vehicle.PositionEstimate` tuple's geographic estimate, not `Vehicle.Position.Value`, `Object`/`BaseObject`, a true-world position, an internal target, or raw sensor `Track` data. For this fingerprint, the audited getter chooses cached detected/extrapolated estimates; it does not query the underlying target pose. Source filtering still requires the native UI comparison below.
- A bearing fan keeps target location **unknown**, even if a TMA estimate exists. 0.2.0 separately carries the UI fan origin/heading/half-width without inventing target range or observer authority; it also preserves the UI error ellipse's noncircular shape and display scaling. Confidence probability is unknown, not assumed 95%.
- 0.2.0 projects known age from the cached detected-position epoch/live-session clock and affiliation from the map's reported relationship; unknown stays unknown. It never substitutes the UI refresh epoch, true side, adapter first-seen time or a zero error radius. These new paths are offline/static-checked only. The optional classification below remains a controlled-side assessment, not an actual-object class query.
- Own movement controller and formation control remain Unknown with `controller_not_mapped`; normal aircraft missile-evasion settings are explicitly unknown. Four audited AI gate/settings values and enemy-control=false are recorded without changing them. Changing a recorded setting creates a fresh profile ID. No automatic behavior is asserted merely because a flag is set.
- Navigation, speed, cancellation and handoff are all Unavailable/BackendNotImplemented. This read-only broker owns no tasks, so its owned-task registry is known empty. This does **not** assert there are no native/user orders. Own native task mapping, player-legitimate alerts and additional resolved settings remain #6 work.

### Display-level classification (initial 0.1.1; corrected 0.1.3 narrow native case)

Only after `Vehicle.Identified.Value` is true may the reader inspect the nullable reported `Vehicle.Class` value. **`IsClassified` is not that gate** in this build: its inspected implementation describes known-side state. The raw reported ID stays private on the main thread; it may encode a species/variant even when the map only says **Whale**.

The reader probes the already-loaded public metadata cache in five fixed catalog namespaces (`aircraft`, `ammunition`, `biologic`, `land_units`, `vessels`). **0.1.3 follows the UI's loaded `UnitData` dictionary directly**, guarded by existing-singleton checks; it does not call `FindCached`, whose global INI-version gate can reject a still-available UI catalog after mission load. Both the global INI revision and actual catalog revision are recorded; dictionary identity/revision changes clear labels. It reads the **Default variant's `ClassName`**, as used for the UI's class-name override; 0.2.0 optionally adds its released `DefaultName` detail (e.g. Humpback whale), never an actual target variant or raw species code. No target object, true folder/class, actual variant, catalog enumeration, metadata startup or filesystem load is queried. Missing Default metadata, invalid text or conflicting display names across namespaces means unknown; there is no true-object fallback or raw-ID export. Matching generic names can be returned without guessing the target's folder. The label is recorded with `ControlledSidePlot` basis; radio/visual mechanism, confidence, domain and affiliation are not inferred.

At most **16 new codes / 80 fixed cache probes per capture** and **128 cached display names** are allowed. Already cached names are cheap reads; overflow remains optional/unknown, not an unbounded queue or a hidden identity. The NATO naming option and metadata-cache revision are recorded in the immutable profile; changes clear the label cache and create a fresh profile. `InstanceExists(false)` guards naming access without creating/searching a singleton or enabling its debug logging. Missing options stay explicitly unknown and suppress classification.

The 0.1.1 writer identifies its version separately. The narrow Python export reader still accepts frozen 0.1.0 exports under their original six-setting/no-classification shape; it does not backfill them or retroactively attribute the user's later Whale observation to the earlier capture. 0.1.1 adds two recorded display-metadata settings and the optional display assessment. Authored poison tests exercise these paths; **no second native run is authorized merely by building this extension**.

Resource limits are **64 own registry records, 448 plot records inspected, 384 admitted contacts**; limits are checked before iteration and overflow fails the entire capture, not a secretly truncated “complete” snapshot. The actor map retains only current registry members. There is no global world scan, per-frame discovery or reflection-driven RPC.

Session IDs are fresh per plugin run. Scene load events, player taskforce/table/side-identity changes, clock/tick rewind, unload or capture failure invalidate prior scene work and clear actor identities. Snapshot sequences remain monotonic across scenes. Bad native reads emit no partial DTO or native exception message; invalidation replaces a pending old-scene snapshot. These are capture invalidations, not an implemented command/episode lifecycle.

## Offline development

```text
python3 tools/dev.py check
dotnet build SeaPowerAi.slnx --configuration Release
dotnet run --project adapter/SeaPowerAi.Experiment.Tests --configuration Release --no-build
```

The authored poison-source doubles test direct hidden-state access, displayed estimates, unknown fields, ownership, collection bounds, lifecycle/profile changes, thread confinement, latest-only wake/close, strict worker encoding and export limits. They are **not copied game implementation or captured native evidence**.

Cross-language writer/summary smoke, using a fresh local path:

```text
dotnet run --project adapter/SeaPowerAi.Experiment.Tests --configuration Release --no-build -- --write-authored-observer-export <fresh-authored-jsonl-path>
python3 tools/player_observer.py summarize --input <fresh-authored-jsonl-path>
```

The header explicitly says `source_kind=authored_fixture`, distinct from a native capture. The summary emits counts/clock deltas, never unit/contact positions or IDs. It rejects unexpected shape/authority/knowledge, unknown profiles, duplicate JSON members, stale identities and snapshots following an invalidation. The narrow smoke parser is **not the future general transport codec**. Its readiness and source-boundary-verification flags are always false: structural checks and time advancement cannot prove either.

Optional local plugin compilation, with existing local references (no deployment):

```text
dotnet build adapter/SeaPowerAi.PlayerObserver --configuration Release -p:GameDir="<game-install>" -p:BepInExDir="<staged-loader>/BepInEx/core"
python3 tools/player_observer.py preflight --game-dir "<game-install>" --plugin-dir adapter/SeaPowerAi.PlayerObserver/bin/Release/net472
```

Preflight reads hashes only, requires the pinned game and exactly the four named own DLLs (observer/core/contracts/transport), and performs no install. No proprietary reference is copied into build output or the install bundle. Linux-hosted core tests/builds do not establish native Windows or Unity Mono runtime compatibility.

## Native check requires scoped user authorization

Do not install or launch just because the commands exist. The explicit `install`/`rollback` commands share collision-refusing, hash-checked manifest tooling with the prior diagnostic, with a separate four-file own-code allowlist. Older manifests retain their original exact rollback file lists. Existing loaders/mods are not overwritten. The prototype live-operation guards/launcher are Linux-hosted; the core and plugin are Windows-runtime compatible by target, not a released native-Windows installer.

An authorized test can use **one unchanged small native mission at 1×**, loaded through the normal UI, with no adapter orders or AI/debug flag changes. Record the current original mission hash; do not copy it into Git. Before launch, preserve settings/save/recording originals and confirm autosave will not overwrite user saves during the bounded check. Leave display/Tacview/Steam settings unchanged; close normally without saving. No automatic repeats.

The launcher passes the profile and `WINEDLLOVERRIDES` only to the child process, removes old SPAI experiment/consent flags and cloud-credential variables, and explicitly disables the old diagnostic mode. It never writes permanent Steam options, loads a mission, simulates UI input, quits/kills the game or calls a model. Its small launch log contains authored lifecycle metadata only, not unbounded game stdout.

An optional **separate** `tools/scenario_ui.py` runner replays operator-authored scenario-menu interactions from locally recorded screen anchors. It uses existing GNOME window-control/portal and `/dev/uinput` permissions, verifies the exact game process/window/focus, supports one origin monitor, rejects unknown screen layouts and requires `--live` before input. It never edits missions or issues gameplay orders. Captured reference PNGs and recipes containing capture paths remain local/ignored; no proprietary UI images are committed. This desktop backend is Linux/GNOME-specific, not the portable runtime transport or a native-Windows installer. It must be validated from actual Computer Use interactions before claiming autonomous replay; a sequence of sleeps/clicks alone is not validation.

After explicit install consent, the operation shapes are:

```text
python3 tools/player_observer.py install --game-dir "<game-install>" --plugin-dir "<built-plugin-directory>" --staged-loader "<verified-staged-loader>" --manifest "<fresh-private-manifest>"
python3 tools/player_observer.py launch --game-dir "<game-install>" --plugin-dir "<built-plugin-directory>" --steam-dir "<steam-root>" --runtime "<existing-runtime-entrypoint>" --proton "<existing-proton-entrypoint>" --output "<fresh-private-native-jsonl>" --seconds 300
python3 tools/player_observer.py summarize --input "<private-native-jsonl>"
python3 tools/player_observer.py rollback --manifest "<private-manifest>"
```

Compare own position/speed, visible contacts and cached plot estimates against the actual player UI, including a bearing-only case and load/pause/exit behavior. Explicitly acknowledge the Start mission UI and verify sustained advancement rather than calling a loaded/paused overlay gameplay. Check the native module/profile, complete export, normal exit, restored install and original file hashes. Keep raw captures/logs/recordings private and ignored. Neither the summary nor this protocol constitutes actual native acceptance, a performance-budget pass, reaction coverage, model competence or mission victory.

## Reusable UI replay and evidence stop

```text
python3 tools/scenario_ui.py capture --output <fresh-private-window.png>
python3 tools/scenario_ui.py replay --recipe <private-authored-recipe.json> --evidence-dir <fresh-private-directory> --live
python3 tools/observer_evidence.py --input <private-live-jsonl> --label <display-label> --samples 3 --watchdog 3600
```

The recorded workflow covers optional News dismissal, scenario menu/NATO expansion, a bounded list scroll, exact scenario-selection title, briefing, the actual Start mission overlay, and Tab map layout. Stable local image anchors use both color error and text/edge support so a mostly dark panel cannot make different small labels look equivalent. Captured references contain proprietary UI and are deliberately **not shipped in the repository**. Guard/action validation precedes input; active gameplay states cannot issue actions. Geometry/PID/window/focus changes fail closed. The script observes new states with a modest host wait, never blindly retries input. It requires existing optional GI/Pillow/desktop permissions; no setup, user setting edits or unsafe compositor Eval is performed.

`observer_evidence.py` tails bounded data and waits for consistent label/track/lifecycle observations. Invalidation or sequence gaps reset its streak. It returns **ready_for_ui_review**, not source-fidelity acceptance. The operator/agent then captures the current UI with the standalone backend, verifies the same display label and requests the configured stop file. A clean `hostrequested` footer precedes normal close and hash-checked rollback. A watchdog without the criterion is not success. Labels/criteria live in the host test, not scenario-specific tactical branches in the runtime reader.
