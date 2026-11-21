"""Offline Python-service / managed-client loopback probe. No game, model or external network."""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from sea_power_ai.transport import LoopbackService, Message, MessageKind, TransportError, new_run_key


async def run_probe(dotnet: str, assembly: Path) -> dict:
    service = LoopbackService(key := new_run_key())
    process = None
    try:
        port = await service.start()
        process = await asyncio.create_subprocess_exec(dotnet, str(assembly.resolve()), "--loopback-probe",
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        # Secret exists only in process memory/private stdin, never argv, stdout or an artifact.
        bootstrap = json.dumps({"port": port, "key": base64.b64encode(key).decode("ascii")}).encode() + b"\n"
        process.stdin.write(bootstrap); await process.stdin.drain(); process.stdin.close()
        endpoint = await asyncio.wait_for(service.wait_for_adapter(), 8)
        profile = await asyncio.wait_for(endpoint.inbox.get(), 5)
        observation = await asyncio.wait_for(endpoint.inbox.get(), 5)
        if profile != Message(MessageKind.PROFILE, b"probe-profile") or observation != Message(MessageKind.OBSERVATION, b"probe-snapshot"):
            raise TransportError("unexpected_managed_probe_message")
        await endpoint.send(Message(MessageKind.COMMAND, b"probe-command"))
        feedback = await asyncio.wait_for(endpoint.inbox.get(), 5)
        if feedback != Message(MessageKind.FEEDBACK, b"probe-feedback"):
            raise TransportError("unexpected_managed_probe_feedback")
        await endpoint.send(Message(MessageKind.COMMAND, b"probe-stop"))
        output, _ = await asyncio.wait_for(process.communicate(), 8)
        if process.returncode != 0 or output.strip() != b"probe_ok":
            raise TransportError("managed_probe_failed")
        return {"interop": "passed", "transport": "authenticated_ipv4_loopback", "managed_command_received": True,
                "latest_observation_replaced": True, "feedback_received": True, "normal_probe_exit": True,
                "authentication_key_in_argv_or_artifacts": False, "game_calls": False, "model_calls": False}
    finally:
        await service.close()
        if process is not None and process.returncode is None:
            # Only the probe process created above, never a game or an arbitrary host PID.
            process.terminate()
            try: await asyncio.wait_for(process.wait(), 3)
            except TimeoutError:
                process.kill(); await process.wait()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dotnet", default="dotnet")
    parser.add_argument("--assembly", type=Path, default=ROOT.parents[1] / "adapter/SeaPowerAi.Experiment.Tests/bin/Release/net10.0/SeaPowerAi.Experiment.Tests.dll")
    args = parser.parse_args()
    result = asyncio.run(run_probe(args.dotnet, args.assembly))
    print(json.dumps(result, indent=2)); return 0


if __name__ == "__main__":
    raise SystemExit(main())
