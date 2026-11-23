# Sea Power stock scenario atlas · 0.9.3 / 261116

Companion to the [findings and recommendations](STOCK_COMMANDER_STUDY_2026-11-23.md). Each row is one installed INI with a `[Mission]` section, identified by its **file stem**, grouped by its folder below `StreamingAssets/original`. These are authored summaries, not copies of missions. A campaign entry, its standalone adaptation and the opposite-side version are separate files, **not independent tests**. Tutorial videos, utility scenes and campaign templates are identified explicitly. Instant Action's generated encounters are not built-in authored scenarios.

**How to read a row.** Theater's job is the end state or tradeoff; the task commander's job is the work and the evidence to return. These are proposed roles, not claims that the scenario creates model commanders or that all tasks are supported. **Opp.** lists domains with numbered unit sections under the opposing taskforce: **S** surface vessel, **U** submarine, **A** fixed-wing aircraft, **H** helicopter, **L** land unit/installation. It is a coarse static opposition indicator, *not* an active threat list: a land unit can be infrastructure, a carrier can embark aircraft absent from this column, a unit can be disabled or change sides. Civilians, weather, scarce fuel and loss of the protected unit can be more important than those letters. `—` means no such opposing section identified.

**Script** gives the number of distinct numbered trigger sections present (not firings), plus selected design signals: **area** = area condition; **plot** = detection/classification condition, side reveal or intelligence action; **rev** = unhide/cancel objective action; **route** = scripted waypoint replacement; **cast** = enabled status, disappearance or side-transfer action; **vars** = set/add scenario or campaign variable; **clock** = explicit mission timer action (not all uses of time); **rec** = aircraft-recovered condition. A bare number does not mean nothing happens: ordinary time, loss, objective completion and end-of-mission checks are not tagged. These columns are for offline evaluation design, not opening intelligence for the player.

## Standalone missions, including campaign adaptations (51)

### `missions/Campaign Scenarios` · Pacific Strike and South Atlantic 1982

| Scenario file stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| 01A Senkaku Run | Return a named ship to safety under a compromised transit order. | Take the ship to the published exit; report arrival and survival separately. | SUAL | 6 area rev cast vars |
| Breaking Contact 1982 | Get the cruiser out despite a submarine shadow; success is principally geographic. | Own the cruiser passage and escort commitment, not merely the underwater contact. | U | 4 area |
| Carriers At War - Argentina (1982) | Complete the opposing-carrier objective **and** preserve the home carrier through the remaining interval. | Coordinate deck and group commitments; an objective change does not retire the preservation task. | S | 4 clock |
| Carriers At War - Britain (1982) | Carrier contest under surface and air pressure; own carrier must survive. | Keep responsibility for the carrier after the first scored result. | SUA | 4 clock |
| Hunt for Belgrano 1982 | A submarine mission with a withdrawal condition, not just a named-ship result. | Reconcile the reported objective and the submarine's exit/continued survival. | SAH | 9 area plot rev route |
| Operation Blackbuck 1 | Runway objective plus long-distance aircraft recovery; tanker losses/diversions matter separately. | Own tanker/receiver commitments and recoveries; an accepted refuel or return order is not either effect. | L | 6 plot rec |

### `missions/Intro`, `missions/JMSDF`, `missions/Legacy`

| Scenario file stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| 01 Red Sea Breakout 1988 | Get Yorktown through the strait alive; hostile contacts compete for attention with passage. | Keep the transit progressing and check the native area objective. | SAL | 3 area rev |
| 02 Narvik Counterattack 1985 | Protect the beachhead against a counterattack while preserving at least one ship. | Keep the destroyer assignment together and report the opposing-force and survival results. | SA | 3 rev |
| Sub Duel JMSDF 1985 | The main objective requires two opposing boats; one own boat must survive. | Distinguish separate tracks and outcomes; one resolved contact is not both boats. | U | 5 area |
| All Your Guam Belong to Us (Blue Side) | Prevent a landing, preserve own forces and avoid civilian loss. **Not Showdown off Guam's objectives.** | Account for the invasion/transport objective and civilian traffic, not just prominent warships. | SU | 6 area |

### `missions/NATO`

| Scenario file stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| Action in the Gulf of Sidra 1986 | Limited response, counterattack, heavy civilian traffic and an all-ships survival requirement. | Keep the shore objective, own losses and civilian restrictions distinct. | SAL | 6 rev |
| Arctic Intercept 1985 | A lone submarine against a carrier group, with an explicit survival obligation. | Report the side's contact evidence and group-objective status rather than infer the whole group's fate. | SAH | 4 plot |
| Armilla Patrol 1980 | Conduct a patrol and bring both British ships through an evolving incident. | Preserve the patrol assignment as events alter who or what matters. | SAL | 6 area rev cast |
| Battleaxe Off Bergen | Clear convoy approaches under submarine pressure, with a named escort and convoy loss constraint. | Track the protected convoy's losses separately from the picket's own survival. | U | 4 rev |
| Better Part of Valor 1988 | Escape alive; avoiding contact has value beyond the exit condition. | Preserve transit even if the optional evasion outcome changes. | S | 6 area plot rev |
| Caron at Grenada 1983 | Support forces ashore while retaining Caron. | Coordinate ship and air support against the published shore objective; watch for native route changes. | UL | 10 route cast |
| Dangerous Straits 1985 | Stop a retiring carrier before it escapes; retain Iowa. | Distinguish a new intelligence report, current track, and actual objective outcome. | SUAL | 6 area plot |
| Don't Mess With Texas Blue 1981 | Transit crowded waters; withdrawal, Texas's survival and shore tasking can coexist. | Update the current order on published changes without losing the withdrawal assignment. | SUAL | 28 area plot rev route cast |
| Dong Hoi | Shore support under coastal and air opposition, **no structured objective list**. | Follow the side's orders and messages; return observed effects without inventing a score. | SAL | 2 |
| Gauntlet | Reinforce Narvik by getting transport through; losses to the cargo ships matter more than escort activity. | Track a qualifying transport's arrival, not just a warship's progress. | SUA | 6 area |
| Hormuz | Escort tankers through a threatened strait; intent is in the opening message. | Keep tankers, not just escorts, associated with the passage task. | SL | 10 area |
| Hormuz_hard | Same tanker problem, different escorts; old fit assumptions do not carry over. | Read this variant's actual roster; assess tanker passage with the same end-state criterion. | SL | 10 area |
| Hormuz_tarawa | Same passage objective with a different group centered on Tarawa. | Account for available deck work without replacing the tanker-delivery goal with a sortie count. | SL | 10 area |
| Mind the Gap - Original 1988 | Wide-area submarine search with multiple required results. | Maintain unresolved contacts and completed results separately; track own ship survival. | UA | 13 area plot cast |
| Northern Vigil | Assert a presence without initiating conflict outside the briefing's conditions. | Monitor the patrol and distinguish a contact from fulfillment of the mission's conditions. | SAL | 5 area |
| Red Madagascar 1985 | Reinforcement by helicopter with named surface and submarine preservation requirements. | Account for the transport flight at the resupply point and for protected units in other assignments. | SAHL | 8 area plot rev |
| Showdown off Guam Blue 1985 | Two named group objectives plus ship survival, distributed across sea, air, base and submarine resources. | Own a contribution to a particular objective; reconcile deck releases, airborne actors and side-reported results. | SUAH | 5 rev |
| Strawberries Can Kill - Blue | Two enemy groups and one carrier to preserve. | Link each group assignment to its own unresolved objective and account for the carrier separately. | SUAL | 5 |
| Sub Duel Denmark Strait 1985 | One submarine versus another; preserving Baltimore is an objective, too. | Distinguish identification, position uncertainty, accepted native work and subsequent observations. | U | 4 area rev |
| Sub Duel Pacific Shield 1971 | A time-bounded submarine objective with a named own boat to preserve. | Carry the published deadline with the contact task; no track update is not evidence of success. | U | 5 plot rev |
| The High North 1968 | Find a rogue submarine while keeping a named surface ship afloat. | Incorporate released intelligence; maintain separate contact and protection responsibilities. | U | 7 plot |
| Trollfjorden | Stop a landing force; the brief and main objective identify what matters. | Account for the landing ships separately from other high-profile contacts. | S | 5 |
| Volga Exercise | Locate a surface group before its passage and preserve part of the own group. | Keep the search/identification task open until the side can substantiate a result. | SA | 3 |

### `missions/Other` and `missions/PLAN`

| Scenario file stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| Battle of Baltim | Continue a small-boat operation with a minimum own-survival condition. | Account for the opposing boat force and surviving own hulls. | S | 4 |
| Battle of Latakia | Conduct a port-area raid and retain an own boat; the file also has a separate neutral-trawler defeat trigger. | Distinguish the designated force from local shipping. A surviving boat and progress on the main objective do not override the neutral loss. | SL | 4 |
| CombatRecon | Land-only vignette, despite the title and naval game; two explicit installation objectives. | Use the owned ground unit's advertised actions; do not assume a ship or a reconnaissance-only task. | L | 3 |
| Encounter Off Diu | A hunted submarine has both frigate and escape objectives. | Keep the exit assignment after contact resolution and check Hangor's survival. | SUA | 4 area rev |
| Operation Morvarid | Complete an offshore action with air and surface forces and keep an own ship afloat. | Reconcile changing actors and contacts; a shore event is not the flotilla's result. | SAL | 6 area plot cast |
| Operation Trident | Raid the port area and preserve an own ship. | Update the local picture from released contacts and report qualifying ship outcomes. | S | 6 plot |
| PLAN 01 Clash in the Paracels | Investigate the disputed area and repel the opposing force. | Distinguish reported opposing craft from other local shipping and retain an own ship. | S | 3 |
| PLAN 02 Battle of the South China Sea | Reinforce an outpost while facing a counterattack. | Own the landing convoy's delivery and survival, distinct from dealing with the counterattack. | SA | 5 area cast |
| PLAN 03 Operation Silent Spear | Recover a detected submarine from an intelligence mission. | Route to the published escape area; further contact is not in itself progress. | SUA | 4 area plot |
| PLAN 04 Escape from the Sulu Sea | Exit with surviving surface forces and account for the named submarine. | Carry both surface transit and submarine preservation through released changes. | SAH | 7 area plot rev cast |

### `missions/Warsaw Pact`

| Scenario file stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| Breakthrough | Carrier passage through a strait with shore objectives and carrier preservation. | Track the carrier's passage separately from results ashore and released intel. | SUL | 23 area plot |
| HuntersOrHunted | Locate a submarine threatening the flotilla; preserve at least one own unit. | Maintain the distinction between an unresolved report and a confirmed outcome. | U | 4 |
| Northern Passage | A disrupted replenishment situation becomes a convoy mission, from **Taskforce2**. | Distinguish transport results and own support-ship preservation from optional results. | SUA | 8 |
| Operation Polar Fury 1985 | Submarines tasked against a surface group, with a named own submarine to preserve. | Track distinct submarine commitments as intelligence and native routes change. | SUA | 5 plot route |
| Strawberries Can Kill (Red Side) | Fleet advance toward Hawaii; descriptive orders but **no numbered triggers or objective section**. | Report progress against the brief; do not synthesize the blue version's victory test. | SUA | 0 |
| Sub Duel Running the Denmark Strait 1985 | Opposite-side submarine passage/duel; the briefing emphasizes transit but the scored items name the two boats. | Track the reported objectives for this side; do not invert the NATO policy or score. | U | 4 rev |
| UnderCoverOfTheRain | Interdict reinforcement shipping while protecting civilian traffic; weather limits air support in the brief. | Develop identity and report transport outcomes and civilian constraint separately. | SUL | 10 area plot |
| Valuable Target 1985 | Distinguish one military transport amid civilians; preserve the flagship. | Own identification of the relevant track; nearby shipping does not inherit its identity. | SA | 7 plot |

## Named campaign mission directories (45)

### `campaigns/pacific-strike-task-force/missions` (14)

| Scenario file stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| 01 Raid on Okinawa | Prevent a raid involving a merchant-looking vessel and a supporting group. | Account for the raider, support group and actual campaign flagship separately. | SAL | 5 area plot rev cast |
| 02 Action in the Taiwan Strait | Prevent an opposition landing while keeping the assigned flagship. | Follow the released updates and landing-force objective rather than fixed source-file unit slots. | SUAL | 6 area plot rev cast |
| 03 Running the Palawan Passage | Transfer the force to a new base area under submarine pressure. | Own the passage and flagship's arrival; contact work serves that transit. | SUL | 4 area rev |
| 03A Run Silent Run Deep | Submarine sortie against a tender followed by escape; the briefing warns about mine danger. | Preserve the boat and distinguish completing the target objective from making it home. | SUH | 7 area rev |
| 03B Holding the Lombok Strait | One detached campaign unit covers transport escape; later published objectives can change the assignment. | Keep serving the standing cover task until an actual objective or intelligence update warrants revision. | SUA | 6 plot rev |
| 04 Sunda Strait | Withdraw the flagship **and** sealift through contested waters. | Account for both arrivals/survivals; a fast escort reaching the exit is insufficient. | SUAHL | 8 area plot rev route cast |
| 05 Strike on the Monster | Stop a heavy raiding group while preserving the campaign flagship. | Reconcile native course changes with the current task; report the group objective. | SAHL | 5 rev route cast |
| 06 Raid on Lombok | Reopen the strait; naval and shore objectives both matter. | Track the two classes of objective distinctly and retain the flagship. | SAHL | 5 rev |
| 07 Action in the Java Sea | A surface-force objective can be joined by a submarine objective. | Reassess task ownership on the released update without abandoning useful existing work. | SUAHL | 10 plot rev cast |
| 07A Hunt for the Cruiser | A submarine search for a named cruiser, with broader group accounting. | Report the cruiser objective, other group results and Orion's survival separately. | SUA | 8 plot rev route vars |
| 08 Defense of North Borneo | Defend the staging force, including all Allied amphibious ships and the flagship. | Maintain an explicit protected roster and report damage/loss during the defense. | SUAL | 10 area plot rev cast |
| 08A Pathfinders | Reconnaissance, submarine survival and exit; destruction is not the reconnaissance criterion. | Report actual identification progress and later exit; flag an unavailable mast or observation instead of claiming credit. | SUHL | 6 area plot rev vars |
| 09 Shadows off Palawan | Cover a landing while preserving amphibious ships and the flagship. | Track the lift units, their destination and the game's landing result; escort arrival is not delivery. | SUAHL | 8 area plot rev cast |
| 10 Vengeance at Luzon | Prevent reinforcement while meeting named carrier and flagship objectives. | Reconcile the brief's convoy purpose with the actual reported objective list. | SUAL | 9 plot rev |

### `campaigns/south-atlantic-1982-argentina/missions` (13)

| Scenario file stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| AR01 Grytviken Convoy | Bring **both** transports through; the script distinguishes both arrivals from one arrival and one loss. | Count each transport, report partial delivery as partial, and record warship damage separately. | SH | 15 area route cast vars clock |
| AR02 First Blows | Defend the port, drive off the bombardment and recover aircraft as the mission changes phase. | Hand the continuing recovery requirement to the flight owner after the defense objective advances. | SAH | 20 plot rev route cast vars clock |
| AR02A San Luis Patrol | Optional submarine patrol with survival and recovery as well as ship objectives. | Distinguish a partial contact result, continued patrol and return. | SH | 11 area rev cast vars clock |
| AR03 Carriers at War | Find the British carrier force and preserve 25 de Mayo. | Account for own deck commitments, opposing carrier and escort objectives separately. | SA | 15 route cast vars clock |
| AR03A Breaking Contact | Cruiser escape has consequences for the broader campaign. | Keep the cruiser passage assigned; report the safe-area result independently of submarine contact. | U | 10 area route vars clock |
| AR04 Attack on the Screen | Act on an initially uncertain group report and recover the aircraft. | Distinguish the confirmed escort objective, a conditional carrier opportunity and recovery. | SA | 10 rev route cast vars clock |
| AR05 Night in the Sound | Protect runners and a shore post with a very small force at night. | Account for both protected parties even after a frigate objective completes. | S | 16 area route clock |
| AR05A Hunter off the Coast | Submarine activity threatens the carrier's withdrawal. | Track carrier arrival and the different submarine-result thresholds without conflating them. | U | 6 area vars clock |
| AR06 Battle off Stanley | Deliver runway supplies while defending port facilities; weather limits external air support. | Track individual supply ships, depot status and the support actually available. | SUAH | 19 area route cast vars clock |
| AR06A RFA Raid | Disrupt a supply rendezvous and recover the participating aircraft. | Report logistics-vessel results separately from flight recovery. | SH | 9 area plot rev route vars clock |
| AR06B The Outer Picket Station | A time-limited picket raid with a withdrawal obligation. | Retain ownership of the exit task after the picket result. | SAH | 14 area cast vars clock |
| AR07 Attack on the Task Force | Opposing carrier and escort objectives before the landing. | Keep a shared account of which objectives have evidence; a reported contact is not a result. | SUA | 12 area plot cast vars clock |
| AR08 Settlement at San Carlos | Stop the landing; the scenario recognizes alternative damage/carrier outcomes. | Report qualifying damage, not just sinks, and distinguish an optional score from the landing result. | SUA | 48 area plot rev cast vars clock |

### `campaigns/south-atlantic-1982-uk/missions/uk` (13)

| Scenario file stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| UK01 Operation Paraquet | Deliver forces to retake South Georgia, support them ashore and preserve shipping. | Distinguish transport arrival, credited delivery and other objectives; a submarine objective is optional. | SUAL | 12 area route vars clock |
| UK02 Opening off Stanley | Disrupt shore operations, then withdraw. | Report effects against the assigned installations and follow through on the eastern withdrawal. | SAL | 23 area plot rev route cast vars |
| UK02A Gotcha! | Submarine mission with a named ship objective and a withdrawal requirement. | Report Conqueror's survival/withdrawal after the first objective outcome. | SAH | 10 area plot rev route vars |
| UK02B Raid on Fox Bay | Coastal shipping and stores, with a surviving raiding ship required at withdrawal. | Track shipping, installations and the exit instead of treating any one as mission success. | SAHL | 10 area plot rev vars |
| UK03 Carriers at War | Defend the carriers and withdraw; retaliation is conditional in the orders. | Preserve the withdrawal plan even if other ship objectives remain open. | SAL | 20 area plot route cast vars |
| UK04 Raid on Goose Green | Shore support with optional protection and shipping objectives under air pressure. | Give the published main shore objective precedence over optional opportunities. | SUAL | 33 area plot route cast vars |
| UK04A The Deseado Trap | Extract a threatened submarine, rather than clear all contacts. | Report the boat's passage to the withdrawal area and survival. | SA | 8 area plot route vars |
| UK04B Patagonian Intercept | Named carrier objective, withdrawal and own-submarine preservation. | Retain all three conditions through new contact reports. | SAHL | 10 area plot route vars |
| UK05 Falkland Sound | Sweep the sound with one ship before a landing; clear the exit alive. | Report passage and observations, and keep the optional submarine objective distinct. | SUAL | 8 area cast vars |
| UK06 San Carlos Water Part 1 | Keep the anchorage and landing wave viable over a timed unloading period. | Account for lift losses and elapsed mission time across interruptions; one quiet interval is not the end. | AL | 56 area plot route cast vars clock |
| UK07 San Carlos Water Pt2 | Sustain defense of two operating areas and preserve lift; a named auxiliary is an additional commitment. | Report protected-force state across both areas and the timer outcome. | AL | 56 area plot route cast vars clock |
| UK07A Stanley Night Patrol | Multiple supply-denial alternatives; the published main objective accepts a subset. | Track distinct credited tasks and at least one surviving patrol ship; avoid treating every optional item as mandatory. | SAL | 29 area plot cast vars rec |
| UK08 Final Approach | Protect transports unloading while supporting the advance ashore. | Maintain one account of lift survival and another of shore-objective progress. | AL | 47 area plot route cast vars |

### `campaigns/strike-group-molniya-campaign/missions` (5)

| Scenario file stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| 01 Wolves of the South Atlantic | Interdict specified supply shipping and retain the flagship. | Distinguish qualifying merchants from other contacts and count separate outcomes. | SH | 6 plot rev |
| 02 Guns of Port Louis | Raid designated shipping, protect civilians, then withdraw. | Track positive identity, the civilian constraint and the force's exit rather than tally all ship losses. | SAHL | 10 area plot rev |
| 03 Lifeline at the Edge of the World | Rendezvous with and protect the resupply force under surface and submarine pressure. | Keep the support ships and flagship in the protection account as new reports arrive. | SU | 16 area plot rev |
| 04 Chagos Gambit | One named logistics-ship objective distinct from optional shuttle ships. | Keep the assigned ship, optional contacts and flagship survival separate as the situation moves. | SUAL | 9 plot rev route |
| 05 Shadow of the Enterprise | Reach sanctuary with the flagship while pursued. | Maintain the escape-area task; defeating the pursuing force is not the stated end state. | SUA | 8 area rev cast |

## Other shipped definitions (28)

### `missions/Tutorials`, `missions/Video Tutorials`, `missions/Demo`

| File stem | Theater: lesson or purpose | Task commander: interpretable work | Opp. | Script |
|---|---|---|---|---|
| Officer_Training_1 | Basic ship control and shipboard aviation. | Relate issued platform orders and launch/recovery to observed state changes. | S | 5 plot cast |
| Officer_Training_2 | Fleet management. | Distinguish formation membership/station from a logical assignment; no opposing sections needed. | — | 2 |
| Officer_Training_3 | Underwater-contact training with several player platform types. | Keep contact detection/classification and lesson completion separate. | U | 8 plot cast |
| Officer_Training_4 | Carrier operations, including patrol continuity and reconnaissance. | Track deck work, airborne groups and follow-on jobs as distinct stages. | SL | 3 |
| Officer_Training_5 | Limited-resource reconnaissance amid ambiguous shipping. | Account for contact identification and the convoy exercise's scored conclusion. | S | 7 cast |
| tutorial_video_01 | Gameplay basics video. | No playable command assignment in this file. | — | 0 |
| tutorial_video_02 | Battle groups video. | No live formation to command. | — | 0 |
| tutorial_video_03 | Detection and stealth video. | No player plot to evaluate. | — | 0 |
| tutorial_video_04 | Weapon types video. | No actor, order or outcome to score. | — | 0 |
| tutorial_video_05 | Electronic warfare video. | No native EW task is exercised by this file. | — | 0 |
| AircraftEditorMission | Aircraft editor scene. | Utility setup, no authored mission outcome. | — | 0 |
| Attack Waypoints Test | Demonstrate native distribution at waypoints. | Observe the mechanism; it is not an independent command-performance test. | A | 1 |
| EncyclopediaMission | Reference scene. | No side assignment or victory criterion. | — | 0 |
| MissionFileInformation | Annotated file-format example. | Schema illustration, not a benchmark; two numbered sections present despite five declared. | SUA | 2 plot cast |

### `campaigns/campaign-proto-1` · generator specifications (7)

These specify campaign roles/inputs rather than a populated encounter with opposing unit sections. `—` does **not** mean a generated encounter would face no opposition. Do not manufacture an instance outcome.

| File stem | Theater: requested campaign job | Task commander: instance-dependent work | Opp. | Script |
|---|---|---|---|---|
| nato_invasion_land_small | Blue land-assault template. | Account for generated ground force and campaign result, if instantiated. | — | 0 |
| nato_patrol_air_maritime | Maritime air-patrol template. | Station/endurance of the assigned flight; no fixed target list. | — | 0 |
| nato_patrol_air_radar | Radar air-patrol template. | Account for the patrol actor and time on station, not assumed sensor coverage. | — | 0 |
| nato_patrol_surface_maritime | Surface-patrol template. | Track the generated group and mission-critical member. | — | 0 |
| wp_airfieldstrike_standoff_medium | Airfield mission template. | Account for generated air units; the template is not a verified player sortie. | — | 0 |
| wp_invasion_land_small | Red land-assault template. | Track committed ground force and campaign event result. | — | 0 |
| wp_invasion_sea_small | Amphibious mission template. | Track the generated lift group and critical unit, if assigned. | — | 0 |

### `campaigns/linear-campaign-proto-1/missions` · authored linear campaign (7)

Unlike the generator specifications, these have actual units, orders and numbered triggers. The directory name is a source identifier, not an assertion about menu availability.

| File stem | Theater: mission and pressure | Task commander: work to account for | Opp. | Script |
|---|---|---|---|---|
| 01 Operation Shadow | Monitor activity under restrictive opening orders; expect the mission to evolve. | Maintain the observation assignment until new instructions publish; protect the named support asset if tasked. | S | 5 plot rev |
| 02 Operation Revenge | Locate an opposing group with surface and air assets, from Taskforce2. | Reconcile the arrival of support with actual side reports and preserve an own ship. | S | 6 area plot cast |
| 03 Mind the Gap | Cover a submarine breakout with a survival constraint. | Maintain the outstanding search while the roster or objective state changes. | U | 11 area plot rev cast |
| 04A Bargaining Chips - Blue | Prevent an amphibious landing. | Track whether the landing was prevented, rather than only counting opposition losses. | SUA | 13 area route cast |
| 04B Bargaining Chips - Red | Reach the landing area from the opposite side. | Own the delivery force's progress and the actual side's objectives. | SAL | 10 area route cast |
| 05A Operation Blockbuster - Blue | Locate a major surface group and preserve Eisenhower. | Account separately for contact development and own-carrier survival. | SUA | 12 area plot route cast |
| 05B Northern Hammer - Red | Opposing carrier objective and Kirov preservation. | Report side-visible carrier evidence and the own flagship's state. | SUA | 8 plot |
