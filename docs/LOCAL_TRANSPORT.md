# Bounded local transport primitives

Tracking: [#9](https://github.com/heyustudio/sea-power-ai-mod/issues/9), using application decoding from [candidate contracts](CONTRACTS_V1_DRAFT.md). These are tested **transport libraries**, not an installed production bridge, native command backend, provider or commander loop. The optional [read-only observer integration](READONLY_BRIDGE.md) now wires detached snapshots to these workers and a strict Python knowledge receiver; its new native bootstrap/mappings remain offline/static-checked only.

## Choice and scope

Use a **single IPv4 loopback TCP connection** between one dependency-free Python service process and a managed adapter worker. Fixed `127.0.0.1`, an ephemeral service port and one authenticated adapter avoid external listeners/DNS, a heavyweight HTTP framework, Unix-only socket paths and separate inbound ports. TCP works conceptually both Linux-hosted through Proton and native Windows; hosted Linux/Windows checks exercise the ordinary .NET/Python endpoints, **not Unity Mono/Proton transport compatibility**.

HTTP would add request/session/polling machinery or another push connection; Unix sockets are not portable to the required Windows runtime. A framed duplex stream is sufficient for the first bounded connection. No claim is made about superiority from synthetic timing or measured native performance.

`src/sea_power_ai/transport.py` implements the Python service and a Python adapter endpoint. `SeaPowerAi.Transport` targets `netstandard2.0`, references no game/Unity/types/contracts, and builds through a net472 consumer. Its managed client owns two background workers. The Python side uses one asyncio event loop, no extra processes, process pool, UI or model runtime.

## Authentication and threat model

The host generates a **fresh 32-byte cryptographic key per run** and provides it only through private process memory/bootstrap pipes, or the explicitly launched child's private environment for the optional Proton observer. It must not be printed, included in arguments, model input, exported run data, issues or logs. The interop helpers demonstrate private stdin bootstrap; they do not install or launch the game. Production service/game launch/bootstrap packaging remains an integration task.

The service sends `SPAI\x00\x01` and a fresh 32-byte server nonce. The adapter returns its fresh 32-byte nonce plus HMAC-SHA256 over `magic || "adapter" || server_nonce || adapter_nonce`. The service verifies in constant-time and returns the role-separated `"service"` proof. **The key itself is never sent.** Connect/authentication have deadlines; only one adapter can become active; at most eight connection attempts are handled per service lifetime. A disconnected transport is never silently reconnected/replayed. The optional [explicit attachment workflow](SURFACE_COMMAND_BACKEND.md#late-attach-and-disconnect) starts a new service and native command session instead.

This authenticates possession of a run key, **not DTO contents, native ownership, data fairness or model competence**. It is not encryption or protection against a privileged/root/same-process attacker reading memory or rewriting loopback traffic. Keep the port/key under a trusted local launcher; never widen the listener or reuse keys. Error reasons exclude keys, MACs, payloads and native exceptions. Python cannot promise secure erasure of immutable key bytes; the managed client clears its own key copy after stopping.

## Framing, bounds and direction

Each frame is `uint32 big-endian body_length || uint8 kind || payload`. Length includes the kind byte; payload must be nonempty. Kinds and payload caps:

| Kind | Direction | Maximum payload |
|---|---|---|
| 1 Profile | adapter → service | 64 KiB |
| 2 Observation | adapter → service | 1 MiB |
| 3 Command | service → adapter | 16 KiB |
| 4 Feedback | adapter → service | 16 KiB |
| 5 Invalidate | adapter → service | 1 KiB |

Lengths/directions are checked **before allocating/reading the body**. Invalid kinds, oversized/truncated input and wrong directions terminate the connection. Idle reads block without a heartbeat/busy loop. Once a frame starts, a single five-second deadline covers its remaining header/body; a slow trickle cannot reset that deadline. Writes have a deadline; receives are capped at 256 messages per second. These are resource limits, not native timing/budget evidence.

Python receives into one latest-observation slot plus a **64-entry reliable FIFO**. New profile/invalidation barriers clear obsolete pending observations, even when reliable capacity is full. Full reliable queues backpressure reading, not evict accepted messages. The managed client mirrors this with latest-only outgoing observations, 64 outgoing reliable entries and 64 incoming command entries; a full outgoing reliable queue explicitly returns false and the caller retains/retries its record rather than claiming delivery. Incoming full queues block the worker, not Unity. Python also caps pending sends at 64.

Payload bytes are immutable/defensively copied and opaque here. They are **not automatically JSON, trusted model observations or admitted native commands**. Application integration must apply the fixed DTO codecs/validators, controlled-side source filtering, lifecycle/profile freshness, actor/task authority, idempotency ledger and main-thread actuator admission. Do not feed raw transport frames or private observer JSONL directly to a model. The transport supplies no reflection RPC or game-script escape hatch.

## Shutdown and ownership

Python service/client close wakes blocked inbox producers/consumers and closes owned clients **before** awaiting listener closure (required for Python 3.14). Shared stream-close waiters are shielded from receiver cancellation. Context shutdown is explicit; no automatic reconnect or command replay.

The managed public enqueue/take/`RequestStop` methods only move detached buffers, locks and signals. Socket connect/auth/read/write/close, RNG and receiver joining happen on its workers, never the `RequestStop` caller. `WaitForCommand`/`WaitForStop` are blocking **host/test worker APIs**, forbidden in Unity callbacks. Stop/disconnect invalidates queued **unadmitted transport work**. Domain-accepted tasks, irreversible commands and required feedback must remain in the native broker's owned registry/ledger; disconnect is neither a success acknowledgment nor permission to cancel native safety/guidance/human tasks. That broker/feedback integration is still #7/#8 work.

The basic library does not spawn a service or game, change Steam/Proton options, touch saves, call a model or enable debug AI. The separate read-only host requires explicit `--live`; native command integration and the functional #10 command smoke remain open. A Linux development host does not imply a Windows user must use Proton, a shell or WSL; future Windows bootstrap/packaging is separate from the portable stream implementation.

## Verification

```text
python3 tools/dev.py check
dotnet build SeaPowerAi.slnx --configuration Release
dotnet run --project adapter/SeaPowerAi.Experiment.Tests --configuration Release --no-build
python3 tools/loopback_interop.py --dotnet <dotnet-executable>
```

The ordinary Python checks now include **local loopback sockets only**, never internet/game/model work. Managed invariants check immutable payloads, per-kind bounds, reliable-queue backpressure, latest replacement and terminal/no-reconnect behavior. The real Python service ↔ managed client probe checks mutual authentication, profile/observation ordering, latest replacement, command receipt, feedback and normal worker shutdown; the key travels only through private stdin. CI runs that probe on Windows and Linux after the game-free build. This is cross-language protocol/lifecycle evidence, not native source-fidelity, native command execution, a model decision or a measured performance pass.
