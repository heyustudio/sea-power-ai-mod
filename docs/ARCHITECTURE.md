# How the companion works

```text
Sea Power under Proton  ↔  C# bridge  ↔  local TypeScript host  ↔  browser
                                             ↕
                              Pi Durable conversations / Copilot
```

**The game** supplies mission intent, the controlled side’s plot and native execution. The bridge captures bounded observations and applies admitted work on the Unity thread. Serialization and authenticated loopback transport run on a worker. The native opponent, objectives and scoring stay in the game.

**The host** receives and records snapshots even with the browser closed or AI Commander off. Theater allocates units and commands flight decks. Task commanders see the same side picture and issue orders to their assigned units. Each conversation tracks its own report cursor. Disabling AI interrupts turns and withdraws queued prompts without closing the bridge or canceling native orders. Re-enabling schedules one catch-up review per commander from the current picture, not a replay of missed alerts or reviews. The first automatic Theater review waits for 30 simulated seconds; subsequent review intervals use **wall time** (defaults: five minutes for Theater, two for tasks). Role and model profiles are fixed for the match. See the [tool reference](COMMANDER_TOOL_REVIEW.md) for handoffs, on-demand contact detail and native orders.

**The browser** displays Live and Replays, sends operator prompts and edits future match settings. A game-attested match ID lets a fresh connection reopen the same recording and durable conversations. Commands with uncertain outcomes are not replayed. Snapshot replay uses recorded side information; Tacview is a separate recorder perspective, never a source for live decisions.

For the evidence behind individual bindings, see the [native action catalog](NATIVE_ACTIONS.md), [contact information catalog](NATIVE_CONTACT_INFO.md) and [research index](../research/README.md). The [Python MVP](../archive/mvp-python/README.md) is historical and is not on the active runtime path.
