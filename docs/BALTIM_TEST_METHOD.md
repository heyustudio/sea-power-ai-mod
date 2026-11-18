# Baltim: separate execution testing from contact judgment

Tracking: [#66](https://github.com/heyustudio/sea-power-ai-mod/issues/66), mission knowledge [#12](https://github.com/heyustudio/sea-power-ai-mod/issues/12). Revised after the user's18November playthrough. This plan is not authorization to load saves, launch/install/fire or spend model quota.

## Findings and evidence limits

Read-only review used the latest18November session/event HTML and Tacview recording. The HTML spans two Baltim loads. The latest recording begins at clock1353.63s despite initial unit positions, so its timestamps are not zero-based sortie elapsed time. The later first southern request at37:41 is about15:07 after recording start; launch38:05 is about15:31, followed by a logged missile hit at39:13/about16:39. These clocks support an engagement window, not exact first detection, identification or hailing times.

The user reports the initial northern contacts are neutral (some confirmed by hailing), and the southern enemy group was recognized from24+knot reported motion before automatic identification. Referee recording geometry is consistent with the separation, but **recorded true identity/positions/speeds are not commander inputs**. Entities exist in Tacview from the outset; recording presence is not controlled-side detection. Log-native IDs also vary between loads and must not become target constants.

At the later first launch, referee geometry gives roughly8.1nmi from Sufa to that target versus21.3nmi from Reshef. The first-eligible-actor bootstrap therefore cannot be assumed suitable. Gabriel2's authored own-weapon definition is SARH with20nmi nominal maximum range; native `DoesEngageRequiresTarget(parameters)` confirms that guidance requires a target despite the raw targetRequired flag being false. The point-only catalogue now uses that native predicate and must exclude it. Current point-request support is not native Gabriel guided-engagement support.

## A. Native actuator boundary and completed functional case

Use a **new separately named manual save** around first southern contact/identification, paused **before any attack orders or launches**, with native scenario/opponents/triggers/scoring unchanged. Preserve the user's existing end save. Record native identification and affiliation separately: the guided profile requires a current **reported-hostile position-known plot**, not full identification or a presumed allegiance from class text. The originally requested fully identified checkpoint is not what the bridge ultimately reported; see the preflight below.

The user supplied `Baltim contact.sav` with one southern contact detected/identified. Its original has been left unchanged and an ignored private copy preserved. The guided-contact operation and explicit owned-name bootstrap are implemented, offline-tested and now exercised in the corrected0.7.1 native actuator case below. Preserve the earlier preflight/inconclusive attempt as separate evidence, not retrospective successes.

Before firing, a read-only capture must establish:

- Loaded session/scene, simulation clock and legitimate saved side knowledge, without restoring stale bridge IDs or importing the whole save as model input.
- An explicitly selected suitable owned shooter, preferably Sufa or Herev for this geometry, resolved from current owned state to an actor handle—not UI selection or a mission-name branch. The implemented generic `--command-actor-name` bootstrap selects a unique current owned label with no fallback.
- Current target track, reported hostile affiliation, position/knownness, weapon inventory, ammunition and native controller/order/request state. No pre-existing launch/attack queue should be attributed to the adapter.

The implemented **finite target-guided native request** needed by Gabriel resolves a legitimate current plot handle only inside trusted native execution, retaining native preparation/illumination/guidance and exporting no hidden target truth. Do not clear the target-required rule or substitute a blind point request.

The zero-model authored JSON functional case at1x, at most one carried missile request, distinguishes admission, native processing, actual own ammunition/launch evidence, scheduling-resource cleanup and any retained guidance. A hit/sink is optional follow-through evidence, never inferred from queue completion. Allow several simulated minutes: the user's logged requests had nontrivial preparation/flight delays. Preserve saves/settings/recordings and reversible rollback. This is **actuator evidence only**, not AI identification, target selection or mission competence. No unknown-contact permission widening is needed when loaded native side knowledge genuinely reports the target hostile.

### Completed no-command checkpoint preflight —18November

Private evidence: `artifacts/engagement/baltim-contact-preflight-v1/`, frozen source `2c1a4d0`. Explicitly selected the named save through the load picker, verified the loaded HUD using fresh window-relative captures, then collected three post-UI observations before stopping. The full trace contains66 validated observations, including loading/briefing states; bridge clock35.554s at the final snapshot is not the save's elapsed mission time. Native rate was1 at that snapshot; no speed/pause changes, gameplay UI orders, model calls or native commands were sent.

- The requested owned label uniquely resolved to INS Sufa (Sa'ar3), not the first eligible ship. It was independently controlled under the native-default route controller at about23.97kt. Guided capability was eligible: native controllability/default movement, no manual/external-course override, ordinary no-order state and an empty native engagement queue passed the actual preflight. Existing route work was preserved.
- Owned catalogue: six Gabriel2 rounds, one remaining request. This is inventory and admission eligibility, **not launcher readiness, alignment or launch evidence**.
- Current side knowledge: one reported-hostile position-known plot, five reported neutrals and one unknown. Hostile affiliation was present from the first observation. The bridge reported that hostile as detected initially and classified at the last snapshot, with no class label; it did **not** report fully identified. Do not substitute the user's description or private save/recording truth for these observations. Final owned-position-to-reported-estimate range was approximately7.47nmi; no hidden target geometry was used.
- Normal game exit returned0; the temporary installation's24 files were rolled back. All66 pre-existing protected user files (saves/settings/last-save/mission-status) and29 recordings were unchanged, as were native executable/assembly fingerprints. The pre-existing BepInEx log and two generated caches changed during normal execution and were preserved, not silently restored or deleted.

This preflight resolved checkpoint affiliation, shooter selection and Gabriel inventory/capability projection only. The first authorized actuator attempt added native target-guided admission evidence but did not prove exact weapon-system handoff or firing. The later corrected follow-up below supplies separate handoff/expenditure/launch/hit evidence; no stage proves mission success.

### Authorized actuator attempt — startup failure preserved

The user subsequently authorized one zero-model single-Gabriel request from INS Sufa against this checkpoint's reported-hostile plot at1x. The first attempt (`artifacts/engagement/baltim-guided-actuator-v1/`) sent **zero commands**: its learned picker-header guard crossed above the dialog into the rotating menu background. A captured named-save anchor matched, while the header anchor did not. The attempt was stopped before actuation and preserved as failed startup evidence;24 temporary installation files rolled back, all66 protected user files/30 pre-existing recordings/93 native logs unchanged. Its collector did not reach the active receipt or create a program; this is not a weapon failure or a completed actuator case. The retry narrows only that guard to the actual dialog text, retaining the separate exact save-name check and the original one-round authorization.

The second attempt (`baltim-guided-actuator-v2`) returned no UI receipt before its first replay screenshot and captured no native observations or command sends. The host suppressed replay stderr, so the precise startup failure is unknown; a nearby independent portal capture had also refused, but that does not prove the same cause. Normal-close confirmation failed; later process/window absence allowed rollback of all24 installed files without force-killing the game. Its eventual exit code is unknown. All66 protected user files/31 pre-existing recordings/96 native logs remained unchanged. A subsequent standalone screenshot-portal probe succeeded. Neither attempt exercised weapon execution or consumes evidence of a successful round; preserve both failures separately from any later actuator result.

### Single guided request admitted — handoff and launch unproven

The third attempt (`artifacts/engagement/baltim-guided-actuator-v3/`, source `30ff291`, plugin0.7.0) completed the seven-step named-save startup replay through a separately observed Active receipt. An authored JSON sequence issued exactly one `engage_contact`, waited for scheduler completion and would release only its owned scheduler if needed. No model calls, unknown/neutral requests, navigation/speed orders, broad AI flags or retries of the firing request occurred.

Native bridge timeline (session-local simulation seconds, not saved mission elapsed time):

-12.763: one-round command issued for current INS Sufa/Gabriel2/reported-hostile handles.
-14.779: native target-guided constructor/admission confirmed; request pending/Running. Separate native event evidence records the finite manual request and Sufa engaging with Gabriel2. This confirms the trusted target-guided path was exercised, not a launch.
-15.779: scheduler entry absent with its retained counter still1; the adapter reported interruption. Owned movement changed from the mapped default-route state to an unmapped/competing controller; the trace does not identify that new controller as guidance.
-17.796: final observation before normal exit. Ammunition remained6 throughout;24 observations/four feedback records and one command total. The authored program was interrupted with scheduling cleanup confirmed and `native_effects_may_continue=true`. No second release command was sent for the already absent scheduler.

**Harness failure, not a demonstrated weapon failure:** read-only inspection of native `HandleEngageTasks` confirms that a legitimate final-round acceptance path can remove its scheduler entry without setting `_shotsToFire` to0. The old adapter could not distinguish that path from unexplained disappearance. This trace is consistent with handoff but did not capture positive exact weapon-system execution evidence, so it must not be retroactively upgraded to confirmed handoff. The collector ended observation on interruption even though native effects could continue. The run did not wait for the intended preparation/flight window. It proves neither successful launch nor inability to launch; no hit/kill/mission result follows.

Normal game exit returned0; all24 temporary installation files rolled back. All66 protected user files,31 pre-existing recordings and97 native logs were unchanged, as were executable/assembly fingerprints. The BepInEx log/two generated caches changed normally and were preserved. Private save/raw native/referee evidence remains outside Git.

The0.7.1 correction recognizes a handoff only when the absent exact request's retained native UID is positively reported by the game's own executing-weapon-system lookup. Unrelated execution/absence alone remains interruption. New reason `native_request_handed_off_not_launch_proof` completes **scheduling only**, keeps `native_effects_may_continue`, and requires no fictitious second release. Adapter/interpreter regressions,204 Python tests, actual metadata bindings, plugin build and guided exact-handoff interop passed before the fresh-authorized follow-up below. The private collector also keeps its bounded observation window after uncertain accepted work instead of exiting immediately. Neither correction changes this earlier0.7.0 frozen outcome.

### Corrected0.7.1 follow-up — one native Gabriel launch and hit

The user freshly authorized one new single-round zero-model follow-up at1x. Private evidence: `artifacts/engagement/baltim-guided-actuator-v4/`, frozen source `c983cbd`, plugin0.7.1. Before installation, a focused authored collector regression confirmed that both completed exact handoff and interrupted-but-possibly-accepted work retain120 simulated seconds of observation after an ammunition drop, without issuing another request. Those fake events are not native effect evidence.

The seven-step guarded named-save startup replay succeeded with a separate current-PID Active receipt. The same kind of authored JSON sequence bound only current owned INS Sufa/Gabriel2 and a fresh reported-hostile position-known plot; no native target IDs or hidden target geometry were authored into shared tactics. There was **one command/one requested carried round, four feedback records,164 validated observations and zero model calls**. No gameplay UI orders, speed changes, broad AI flags, automatic retries or attacks on neutral/unknown plots occurred.

Native bridge timeline (session-local simulation seconds):

- 11.333: request issued;13.366: target-guided native admission/pending confirmed.
- 14.366: positive executing-weapon-system evidence for the exact retained request UID confirmed handoff. The scheduler was absent, its resource retired, and the JSON wait/release sequence naturally completed after3.033simseconds. The release node recognized the already released resource and sent **no second command**. This scheduling completion was not labeled a launch.
- 37.581: owned Gabriel2 inventory first observed dropping **6→5**, about26.248simseconds after issue and23.214seconds after handoff. It stayed5 through the final observation.
- 39.581: the coarse owned-movement projection returned from unmapped/competing to the default-route controller. It does not expose a detailed illumination/guidance timeline.
- 158.689: final observation, about121.108simseconds after the ammunition drop. The collector ended on its bounded post-expenditure criterion, not scheduler completion or the safety watchdog. The recorded ceilings were300simseconds after issue and900 wall seconds for the game run.

**Separate native event evidence** records one Gabriel2 launch from Sufa toward the requested contact at native event clock00:36 and that same Sufa missile hitting that contact at01:38. These native event clocks are distinct from bridge simulation seconds. The hit is a logged weapon impact, **not proof of a sink or mission success**. Raw native/referee logs and save contents remain private and never became program/model inputs. The runtime itself received own inventory and scheduler feedback, not a typed hit/kill outcome.

This resolves the final-round handoff and short-observation blocker: native preparation/execution produced expenditure, launch and a logged hit **after** exact scheduler retirement, without resending the request or cancelling accepted native work. It validates one supported guided surface actuator path from this checkpoint, not Terra-generated tactics, contact discrimination, general SARH/platform coverage, point-mode firing, detailed guidance telemetry or whole-mission competence.

Normal game exit returned0 and all24 temporary installation files rolled back. All66 protected pre-existing user files,32 prior recordings and100 native logs remained unchanged, as did executable/assembly fingerprints. The pre-existing BepInEx log/two generated caches changed during normal execution and were preserved. The game is stopped; no further native/model run was needed. Next work should advance commander use of the supported operation and its side-scoped inputs, not repeat this now-resolved smoke test. An unmarked-state discrimination test still needs the reported motion/hailing boundary described below.

## B. Commander discrimination case — later, separate evidence

Start from an earlier checkpoint before the player's enemy designations (or the unchanged mission start). Expose controlled-side **reported** contact speed/course and uncertainty/freshness, hailing/ID results if available, briefing/intent and owned capabilities. Those kinematic contact fields and native hailing are currently missing; true Tacview motion must not substitute for them.

Terra must preserve neutral classifications, assess new contacts from actual evidence and decide whether/how to commit. Speed can be a contextual cue, not a hard-coded `speed>24 => hostile` rule; north/south, elapsed15minutes and native target IDs must not become scenario-specific tactics in shared code/prompts. Human-supplied identifications belong only to caseA. A second unmarked save would be useful later but is not required for the first actuator gate.

Initial short pilots do not span this mission's contact-development window. A from-start commander run must budget simulated mission time and reviews accordingly, retain valid work while planning and avoid unvalidated time-compression shortcuts. Do not run a broad campaign merely to accumulate evidence.
