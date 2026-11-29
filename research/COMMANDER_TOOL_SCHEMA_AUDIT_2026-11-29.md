# Commander tool schema audit — 29 November 2026

`act` declares its two required IDs once, saving 2,016 Qwen tokens per tool list for both Theater and Task, with all 23 operations intact. Factoring the `flight_deck` and `formation` IDs and sharing `plan` waypoint fields saves a further **925 tokens for Theater and 637 for Task**. The `plan` call format is unchanged.

## Inventory: what each role actually gets

Counts below are tokens for one serialized OpenAI-compatible function definition, including its description, arguments and wrapper. They use Qwen3.5-9B's tokenizer. The [runtime registration](../companion/host/theater.ts) selects the same tool definitions for either side. An enabled second side has its own conversations; it doesn't double the size of an individual request.

| Tool | Roles | Tokens | Finding |
|---|---|---:|---|
| `plan` | Theater, Task | 3,524 | Absolute and relative legs share 11 optional fields and two validation rules. Five copies of the point-reference schema remain. |
| `act` | Theater, Task | 2,523 | Previously 4,539. `actor_id` and `link_id` moved out of 22 branches. Keep the operation-specific arguments and validators. |
| `formation` | Theater, Task | 880 | All six branches use a top-level `actor_id`. Only the five write branches take `action.link_id`. |
| `flight_deck` | Theater | 654 | All four branches use top-level IDs; the two `cancel_launch` operand forms remain mutually exclusive. |
| `codemode` | Analysis | 424 | Pi-generated tool. A larger cost is its separate inline list of callable tools in the worker prompt. |
| `lookup_reference` | All three | 320 | Two selectors repeat the optional `section` enum. Moving it outside `query` saves only 45 tokens and changes calls; leave it alone. |
| `read_report` | All three | 292 | Paging and scoped reads share one tool. Preserve the continuation rules; result size is a separate concern. |
| `sample_terrain` | All three | 283 | One coordinate object; no repeated branches. The description explains how to interpret the returned grid. |
| `send_message` | Theater, Task | 278 | Flat schema; queue/steer and replacement fields have distinct behavior. Omit in a single-commander mode rather than changing the full tool. |
| `preview_engagement_range` | All three, capability-dependent | 229 | Three distinct required IDs. Already omitted if the bridge lacks the capability. |
| `assign_task_group` | Theater | 220 | Single object; omission and an empty roster mean different things. No common fields to lift. |
| `release_units` | Task | 168 | One roster and one handoff; no repeated schema. |
| `read_changes` | All three | 146 | A single optional cursor. Keep exact sequence validation. |
| `read_fuel_range` | All three | 146 | One bounded batch of IDs, not a union of per-unit calls. |
| `contact_info` | All three | 140 | One required track ID. |
| `delegate_analysis` | Theater, Task | 114 | Only a question. Its main cost is the additional model conversation, not these tokens. |

The provider setup probe's `inspect_counter` is not registered in gameplay. With the optional preview present, the serialized **tool arrays** measured **9,764 tokens for Theater (14 tools), 9,057 for Task (13), and 1,989 for Analysis (8)**. Whole arrays are tokenized together. For the same fixture, the rendered **first requests**, including messages and template instructions, were 11,334, 11,023 and 3,505 tokens respectively. Real briefings, reports, and later history add variable cost.

## Implemented changes and remaining alternatives

| Candidate | Before → after | Saving | Call-format and behavior tradeoff |
|---|---:|---:|---|
| [`flight_deck`](../companion/host/deck.ts): lift both IDs | 942 → 654 | 288 | Implemented. Same envelope as `act`; every operation addresses a deck. Native checks, receipts, and authority are unchanged. |
| [`formation`](../companion/host/formation.ts): lift just `actor_id` | 1,119 → 880 | 239 | Implemented. `inspect` rejects a link ID; writes require one inside `action`. |
| [`plan`](../companion/host/native-route.ts): share the waypoint fields | 3,922 → 3,524 | 398 | Implemented with the same call format. Exactly one geometry is required; absolute-only fields, relative hold restrictions, and the separate line variant are preserved. The model must interpret conditional rules. |
| `plan`: define [`pointRef`](../companion/host/point-ref.ts) once inside the tool using `$defs` and five `$ref`s | 3,922 → 3,250 | 672 | Same call format and one source for point semantics. Depends on the provider and serving runtime preserving **and resolving** local references. |
| `plan`: combine both changes | 3,922 → 2,852 | 1,070 | Largest remaining schema reduction. Treat the two changes independently in testing; only the second requires reference support. |

**Why `plan` is different.** Sharing a TypeScript constant already makes the code easier to maintain, but a JSON serializer expands it wherever it occurs. For route legs, two copies of the arrival options can be replaced by one ordinary waypoint object with conditional checks. For point references, five declarations permit the same three input forms: explicit coordinates, a charted area's center, or a reported track estimate. Keeping those forms inline costs tokens; replacing them with a tool-local reference changes the schema a provider must interpret. Neither saving requires dropping route edits, loops, or immediate movement orders.

I compared the original `plan` and all three candidate schemas with Pi's validator using `coerce: true` and `unresolvedRefs: 'reject'`. On **887 authored inputs** (190 accepted, 697 rejected), they agreed on acceptance and on every accepted parsed value. Cases crossed absolute/relative/mixed/missing geometry, hold and arrival options, route edits, loops, immediate operations and line endpoints; they included bad IDs/forms, out-of-range coordinates and numeric strings. This checks local validation on a finite sample. It does not show that a model will make the same calls or that an inference server accepts the schema.

**Provider finding:** Pi 1.6.0's Copilot Responses converter preserved all five references and their definition. Its Google JSON-schema converter also preserved them. Its **legacy Google OpenAPI converter preserved the five references but removed `$defs`**, leaving dangling references. Pi's strict-schema conversion also does not support `$ref`; the sampled Luna functions were sent with `strict: false`. Don't enable a blanket reference rewrite. If pursuing this optimization, test the actual supported transport and local server/template; keep an inline form for paths without verified support. Anthropic's non-strict converter also omits root combinators, so keep ordinary object properties visible and retain validation at the host. See the pinned Pi [provider implementations](https://github.com/earendil-works/pi/tree/v1.6.0/packages/ai/src/api).

**Worker finding:** The worker's `<codemode>` prompt section cost **1,155 tokens** in addition to the tools table. It repeats read-tool descriptions and TypeScript declarations that help the model call the same reads from JS. Rendering Pi's own catalog with `inlineBudget: 500` reduced that section to **484 tokens**; zero reduced it to **38**, including the discovery hint. This is a Full-mode worker opportunity, not a Theater saving. Compare actual calculation tasks before reducing the budget: extra discovery calls or malformed scripts could outweigh the smaller first request.

**Implication for Lite:** With the existing Theater prompt and just `act`, `plan`, `flight_deck`, `lookup_reference`, `read_report`, and `read_changes`, the fixture rendered at **9,722 tokens** after the global `act` change. Factoring deck IDs and sharing waypoint fields brought it to **9,036**. Adding `plan` point references brought it to **8,364**. Even the last variant exceeds an 8,192-token slot before a substantive briefing, report or response. Test a dedicated Lite prompt and the size of actual review packets separately. A smaller tool definition alone is not an 8K mode.

## Measurement method

- Baseline: `426fd60`; updated host measurements include the `act`, `flight_deck`, and `formation` envelopes and shared `plan` waypoint fields. The point-reference, `lookup_reference`, and worker budget alternatives were offline comparisons only.
- Started the real `openTheater` registration with a one-unit authored fixture, empty briefing and Pi's scripted `fauxProvider`. Scripted a task assignment and a read-only analysis question to capture the first context for all three roles. Advertised the optional range-preview capability so the inventory includes it. No game, private trace, model inference, or credentials were used.
- Passed those contexts through Pi 1.6.0's OpenAI Chat Completions serializer and the `github-copilot/gpt-6-luna` Responses serializer, intercepting `onPayload` before network I/O. For Luna, the tool list was in `input[].type: additional_tools`; its function parameters matched the local path. `codemode` used a custom grammar on Luna and a JSON function on the local-compatible path.
- For an individual definition or array, count `json.dumps(value, ensure_ascii=False)` using the [Qwen3.5-9B tokenizer at `c202236`](https://huggingface.co/Qwen/Qwen3.5-9B/tree/c202236235762e1c871ad0ccb60c8ee5ba337b9a), with no tokenizer-added special tokens. For complete first requests, render the checkpoint's chat template with the captured messages, tools, `enable_thinking=False`, and a generation prompt. The earlier prospective `act` count of 2,522 differed by one token because of property order in the prototype.
- Token counts are comparable within this rendering. They are **not** Luna billing, cache misses, model latency or measured gameplay quality. The next live check for a shortened schema is the rate of correct tool calls and completed reviews, not just its token count.
