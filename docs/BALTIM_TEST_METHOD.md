# Baltim: separate execution testing from contact judgment

Tracking: [#66](https://github.com/heyustudio/sea-power-ai-mod/issues/66), mission knowledge [#12](https://github.com/heyustudio/sea-power-ai-mod/issues/12). Revised after the user's18November playthrough. This plan is not authorization to load saves, launch/install/fire or spend model quota.

## Findings and evidence limits

Read-only review used the latest18November session/event HTML and Tacview recording. The HTML spans two Baltim loads. The latest recording begins at clock1353.63s despite initial unit positions, so its timestamps are not zero-based sortie elapsed time. The later first southern request at37:41 is about15:07 after recording start; launch38:05 is about15:31, followed by a logged missile hit at39:13/about16:39. These clocks support an engagement window, not exact first detection, identification or hailing times.

The user reports the initial northern contacts are neutral (some confirmed by hailing), and the southern enemy group was recognized from24+knot reported motion before automatic identification. Referee recording geometry is consistent with the separation, but **recorded true identity/positions/speeds are not commander inputs**. Entities exist in Tacview from the outset; recording presence is not controlled-side detection. Log-native IDs also vary between loads and must not become target constants.

At the later first launch, referee geometry gives roughly8.1nmi from Sufa to that target versus21.3nmi from Reshef. The first-eligible-actor bootstrap therefore cannot be assumed suitable. Gabriel2's authored own-weapon definition is SARH with20nmi nominal maximum range; native `DoesEngageRequiresTarget(parameters)` confirms that guidance requires a target despite the raw targetRequired flag being false. The point-only catalogue now uses that native predicate and must exclude it. Current point-request support is not native Gabriel guided-engagement support.

## A. Short native actuator case — recommended next

Use a **new separately named manual save** around first southern contact/identification, paused **before any attack orders or launches**, with native scenario/opponents/triggers/scoring unchanged. Preserve the user's existing end save. The intended target should be visibly identified **and reported hostile** in the controlled-side plot; identification/class text alone is distinct from affiliation.

The user supplied `Baltim contact.sav` with one southern contact detected/identified. Its original has been left unchanged and an ignored private copy preserved. The guided-contact operation and explicit owned-name bootstrap are now implemented/offline-tested; that does not verify the saved native affiliation, firing readiness or actual weapon effect. Next is a no-command native checkpoint preflight, not a paid generation probe or an unknown-target permission change.

Before firing, a read-only capture must establish:

- Loaded session/scene, simulation clock and legitimate saved side knowledge, without restoring stale bridge IDs or importing the whole save as model input.
- An explicitly selected suitable owned shooter, preferably Sufa or Herev for this geometry, resolved from current owned state to an actor handle—not UI selection or a mission-name branch. The current first-eligible bootstrap needs a generic explicit actor-selection option.
- Current target track, reported hostile affiliation, position/knownness, weapon inventory, ammunition and native controller/order/request state. No pre-existing launch/attack queue should be attributed to the adapter.

Implement the **finite target-guided native request** needed by Gabriel, with legitimate current plot-handle resolution only inside trusted native execution, native preparation/illumination/guidance retained and no hidden target truth exported. Do not clear the target-required rule or substitute a blind point request.

Then one zero-model authored JSON functional case at1x, at most one carried missile request, should distinguish admission, native processing, actual own ammunition/launch evidence, scheduling-resource cleanup and any retained guidance. A hit/sink is optional follow-through evidence, never inferred from queue completion. Allow several simulated minutes: the user's logged requests had nontrivial preparation/flight delays. Preserve saves/settings/recordings and reversible rollback. This is **actuator evidence only**, not AI identification, target selection or mission competence. No unknown-contact permission widening is needed when loaded native side knowledge genuinely reports the target hostile.

## B. Commander discrimination case — later, separate evidence

Start from an earlier checkpoint before the player's enemy designations (or the unchanged mission start). Expose controlled-side **reported** contact speed/course and uncertainty/freshness, hailing/ID results if available, briefing/intent and owned capabilities. Those kinematic contact fields and native hailing are currently missing; true Tacview motion must not substitute for them.

Terra must preserve neutral classifications, assess new contacts from actual evidence and decide whether/how to commit. Speed can be a contextual cue, not a hard-coded `speed>24 => hostile` rule; north/south, elapsed15minutes and native target IDs must not become scenario-specific tactics in shared code/prompts. Human-supplied identifications belong only to caseA. A second unmarked save would be useful later but is not required for the first actuator gate.

Initial short pilots do not span this mission's contact-development window. A from-start commander run must budget simulated mission time and reviews accordingly, retain valid work while planning and avoid unvalidated time-compression shortcuts. Do not run a broad campaign merely to accumulate evidence.
