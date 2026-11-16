"""Explicit local native experiment install/rollback/launch and Linux sampling. No builds or model calls."""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import signal
import subprocess
import threading
import time

try:
    from tools.operation_metrics import summarize_operation_metrics
except ModuleNotFoundError:  # Direct `python tools/native_experiment.py` invocation.
    from operation_metrics import summarize_operation_metrics


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def safe_target(root: Path, relative: str) -> Path:
    parts = PurePosixPath(relative)
    if parts.is_absolute() or not parts.parts or any(p in {"..", "."} for p in parts.parts):
        raise ValueError("Unsafe manifest path")
    target = root.joinpath(*parts.parts)
    if not target.resolve().is_relative_to(root.resolve()):
        raise ValueError("Manifest path escapes install root")
    return target


def loader_path(relative: str) -> bool:
    return relative in {"winhttp.dll", "doorstop_config.ini", "BepInEx/plugins/SeaPowerAi.Experiment.dll"} or relative.startswith("BepInEx/core/")


def require_stopped_game() -> None:
    proc = Path("/proc")
    if not proc.is_dir():
        raise ValueError("This experimental live-operation guard currently requires a Linux host")
    for entry in proc.iterdir():
        if not entry.name.isdigit():
            continue
        try:
            if (entry / "comm").read_text().strip() == "Sea Power.exe":
                raise ValueError("Stop Sea Power before installing or rolling back")
        except (FileNotFoundError, PermissionError):
            pass


def install(game: Path, staged: Path, plugin: Path, manifest: Path) -> dict:
    game, staged = game.resolve(), staged.resolve()
    if not (game / "Sea Power.exe").is_file():
        raise ValueError("Explicit Sea Power install root required")
    if manifest.exists():
        raise ValueError("Refusing to overwrite an experiment manifest")
    sources = {"winhttp.dll": staged / "winhttp.dll", "doorstop_config.ini": staged / "doorstop_config.ini"}
    for source in (staged / "BepInEx/core").rglob("*"):
        if source.is_file():
            sources[source.relative_to(staged).as_posix()] = source
    sources["BepInEx/plugins/SeaPowerAi.Experiment.dll"] = plugin
    if len(sources) < 4 or any(not p.is_file() or p.is_symlink() for p in sources.values()):
        raise ValueError("Incomplete staged loader/plugin or unexpected symlink")
    for relative in sources:
        target = safe_target(game, relative)
        if target.exists() or target.is_symlink():
            raise ValueError("Install collision; no existing file will be replaced")
        for parent in target.parents:
            if parent == game:
                break
            if parent.is_symlink() or (parent.exists() and not parent.is_dir()):
                raise ValueError("Unsafe install parent")
    # Persist a rollback plan before the first game-directory write. Never copy BepInEx's
    # root changelog over the unrelated game's existing changelog.
    state = {"schema": 1, "game_dir": str(game), "status": "planned", "files": [
        {"path": relative, "sha256": sha256(source)} for relative, source in sources.items()],
        "bepinex_preexisting": (game / "BepInEx").exists()}
    manifest.parent.mkdir(parents=True, exist_ok=True)
    with manifest.open("x", encoding="utf-8") as out:
        json.dump(state, out, indent=2)
    for relative, source in sources.items():
        target = safe_target(game, relative)
        target.parent.mkdir(parents=True, exist_ok=True)
        with source.open("rb") as src, target.open("xb") as dst:
            shutil.copyfileobj(src, dst)
    return state


def rollback(manifest: Path) -> dict:
    state = json.loads(manifest.read_text(encoding="utf-8"))
    if state.get("schema") != 1:
        raise ValueError("Unsupported rollback manifest")
    game = Path(state["game_dir"]).resolve()
    targets = []
    for item in state["files"]:
        if not loader_path(item["path"]):
            raise ValueError("Rollback manifest contains a non-loader path")
        target = safe_target(game, item["path"])
        if target.is_symlink() or (target.exists() and (not target.is_file() or sha256(target) != item["sha256"])):
            raise ValueError("An installed file changed; preserve it and resolve the collision manually")
        if target.exists():
            targets.append(target)
    for target in targets:
        target.unlink()
    # Remove only empty directories. Generated logs/config/cache and unknown files are preserved.
    directories = {p for target in targets for p in target.parents if p != game and game in p.parents}
    for directory in sorted(directories, key=lambda p: len(p.parts), reverse=True):
        try:
            directory.rmdir()
        except OSError:
            pass
    return {"removed_files": len(targets), "generated_or_unknown_files_preserved": True}


def process_sample(pid: int, proc: Path = Path("/proc")) -> dict:
    directory = proc / str(pid)
    # comm can contain spaces/parentheses; split after the final closing parenthesis.
    raw = (directory / "stat").read_text()
    fields = raw.rsplit(")", 1)[1].split()
    status = {}
    for line in (directory / "status").read_text().splitlines():
        key, _, value = line.partition(":")
        status[key] = value.strip()
    return {"pid": pid, "start_ticks": int(fields[19]),
            "cpu_ticks": int(fields[11]) + int(fields[12]),
            "rss_bytes": int(status.get("VmRSS", "0 kB").split()[0]) * 1024,
            "threads": int(status.get("Threads", "0"))}


def sample_process(pid: int, seconds: int, output: Path) -> dict:
    if not 1 <= seconds <= 600:
        raise ValueError("Sampling duration must be 1..600 seconds")
    first = process_sample(pid)
    hz = os.sysconf("SC_CLK_TCK")
    started = time.monotonic()
    count = 0
    with output.open("x", encoding="utf-8") as out:
        out.write(json.dumps({"event": "metadata", "clock_ticks_per_second": hz,
                              "cpu_percent_basis": "one logical CPU; whole process, not adapter attribution"}) + "\n")
        previous, previous_time = first, started
        while True:
            now = time.monotonic()
            try:
                item = process_sample(pid)
            except FileNotFoundError:
                break
            if item["start_ticks"] != first["start_ticks"]:
                raise ValueError("PID was reused")
            elapsed = now - previous_time
            item.update(wall_s=now-started, cpu_percent_one_core=(item["cpu_ticks"]-previous["cpu_ticks"])/hz/elapsed*100 if elapsed else 0)
            out.write(json.dumps(item) + "\n")
            out.flush()
            count += 1
            previous, previous_time = item, now
            if now - started >= seconds:
                break
            time.sleep(min(1, seconds-(now-started)))
    return {"samples": count, "duration_s": time.monotonic()-started, "output": str(output)}


def launch_environment(environment: dict, steam: Path, game: Path, mission: Path, output: Path,
                       mode: str, kind: str, seconds: int, operation_metrics: bool = False) -> dict:
    handoff = mode in {"handoff-sequence", "handoff-route-sequence"}
    if mode not in {"observe", "native", "driver", "sequence", "handoff-sequence", "handoff-route-sequence"} or (handoff and kind != "Submarine"):
        raise ValueError("Unsupported native experiment profile/actor")
    result = {k:v for k,v in environment.items() if not re.search(r"AZURE|OPENAI|API_KEY|TOKEN|PASSWORD|SECRET", k, re.I)}
    result.pop("SPAI_CLASSIFICATION_HANDOFF_CONSENT", None)
    result.pop("SPAI_OPERATION_METRICS", None)
    def wine(path):
        return "Z:" + str(path.resolve()).replace("/", "\\")
    result.update(STEAM_COMPAT_CLIENT_INSTALL_PATH=str(steam),
                  STEAM_COMPAT_DATA_PATH=str(steam / "steamapps/compatdata/1286220"),
                  STEAM_COMPAT_INSTALL_PATH=str(game), SteamAppId="1286220", SteamGameId="1286220", STEAM_COMPAT_APP_ID="1286220",
                  WINEDLLOVERRIDES="winhttp=n,b", WINEDEBUG="-all", SPAI_NATIVE_EXPERIMENT=mode,
                  SPAI_EXPERIMENT_OUTPUT=wine(output), SPAI_SIDE_WIDE_CONSENT="yes", SPAI_EXPERIMENT_SECONDS=str(seconds),
                  SPAI_ACTOR_KIND=kind, SPAI_EXPERIMENT_MISSION=wine(mission), SPAI_MISSION_SHA256=sha256(mission),
                   SPAI_EXIT_WHEN_DONE="yes")
    if handoff:
        result["SPAI_CLASSIFICATION_HANDOFF_CONSENT"] = "yes"
    if operation_metrics:
        result["SPAI_OPERATION_METRICS"] = "yes"
    return result


def launch_trial(args) -> dict:
    require_stopped_game()
    game, steam, output = args.game_dir.resolve(), args.steam_dir.resolve(), args.output_dir.resolve()
    mission = safe_target(game / "Sea Power_Data/StreamingAssets/original", args.mission)
    if not mission.is_file() or mission.suffix.lower() != ".ini" or sha256(mission) != args.mission_sha256:
        raise ValueError("An unchanged explicitly fingerprinted original native mission is required")
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", args.name) or not 10 <= args.seconds <= 600:
        raise ValueError("Invalid run name or bounded duration")
    output.mkdir(parents=True, exist_ok=True)
    telemetry, log_path, result_path = [output / (args.name + suffix) for suffix in [".jsonl", "-launch.log", "-launch-result.json"]]
    if any(p.exists() for p in [telemetry, log_path, result_path]):
        raise ValueError("Refusing to overwrite an existing trial")
    command = [str(args.runtime.resolve()), "--verb=waitforexitandrun", "--", str(args.proton.resolve()), "waitforexitandrun", str(game / "Sea Power.exe")]
    if not all(p.is_file() for p in [args.runtime, args.proton, game / "Sea Power.exe"]):
        raise ValueError("Explicit existing runtime, Proton and game entrypoints required")
    environment = launch_environment(os.environ, steam, game, mission, telemetry, args.mode, args.kind, args.seconds, args.operation_metrics)
    environment["SPAI_MANUAL_LOAD"] = "yes"
    started = time.monotonic()
    monitor_stop = threading.Event()
    native_process = {}
    def monitor():
        # Bounded host-side startup discovery, never a Unity per-frame world scan.
        for _ in range(90):
            if monitor_stop.is_set():
                return
            for entry in Path("/proc").iterdir():
                if entry.name.isdigit():
                    try:
                        if (entry / "comm").read_text().strip() == "Sea Power.exe":
                            native_process.update(process_sample(int(entry.name)))
                            sample_process(int(entry.name), min(600, args.seconds+60), output / (args.name+"-process.jsonl"))
                            return
                    except (FileNotFoundError, ProcessLookupError, PermissionError):
                        pass
            time.sleep(1)
    with log_path.open("x", encoding="utf-8") as log:
        process = subprocess.Popen(command, cwd=game, env=environment, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        monitor_thread = threading.Thread(target=monitor, daemon=True)
        monitor_thread.start()
        print("Launched bounded", args.mode, "trial; output:", telemetry, flush=True)
        stop_seen = None
        cleanup = "normal-exit"
        while True:
            try:
                code = process.wait(timeout=1)
                break
            except subprocess.TimeoutExpired:
                now = time.monotonic()
                if telemetry.is_file():
                    with telemetry.open("rb") as source:
                        source.seek(0, 2)
                        source.seek(max(0, source.tell()-65536))
                        tail = source.read().splitlines()
                    if tail:
                        try:
                            if json.loads(tail[-1]).get("event") == "stop" and stop_seen is None:
                                stop_seen = now
                        except (ValueError, UnicodeError):
                            pass
                if now-started >= 660 or (stop_seen is not None and now-stop_seen >= 15):
                    cleanup = "post-stop-shutdown-stall" if stop_seen is not None else "hard-deadline"
                    if native_process:
                        try:
                            current = process_sample(native_process["pid"])
                            if current["start_ticks"] == native_process["start_ticks"]:
                                os.kill(current["pid"], signal.SIGTERM)
                        except (FileNotFoundError, ProcessLookupError):
                            pass
                    os.killpg(process.pid, signal.SIGTERM)
                    code = process.wait(timeout=20)
                    break
        monitor_stop.set()
        monitor_thread.join(timeout=2)
    result = {"mode":args.mode,"name":args.name,"returncode":code,"wall_s":time.monotonic()-started,
              "telemetry_exists":telemetry.exists(),"mission":args.mission,"mission_sha256":args.mission_sha256,
              "persistent_steam_options_modified":False,"model_calls":0,"cleanup":cleanup,
              "operation_metrics":"bounded-operations-v1" if args.operation_metrics else "disabled"}
    with result_path.open("x", encoding="utf-8") as out:
        json.dump(result,out,indent=2)
    return result


def summarize_trial(path: Path) -> dict:
    if path.stat().st_size > 10 * 1024 * 1024:
        raise ValueError("Oversized diagnostic trace")
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8-sig").splitlines() if line.strip()]
    headers = [r for r in rows if r.get("event") == "verified-loader"]
    if len(headers) != 1:
        raise ValueError("Exactly one verified loader record is required")
    samples = [r for r in rows if r.get("event") == "sample"]
    transitions = [{k:r[k] for k in ["event","detail","wall_s","sim_s","native_flag","owned_task_status","owned_task_present","classification_gate_active","handoff_result"] if k in r}
                   for r in rows if r.get("event") in {"profile-acquired","command-admitted","command-rejected","handoff-acquired","owned-task-cancelled","simulation-started","stop"}]
    stops = [r for r in rows if r.get("event") == "stop"]
    elapsed = samples[-1]["sim_s"]-samples[0]["sim_s"] if samples else 0
    unit_records = [u for sample in samples for u in sample.get("units", [])]
    operation_metrics = summarize_operation_metrics(rows)
    if operation_metrics is not None and (headers[0].get("operation_metrics") == "disabled" or
            ("stopwatch_frequency" in headers[0] and headers[0]["stopwatch_frequency"] != operation_metrics["stopwatch_frequency"])):
        raise ValueError("Operation metrics disagree with loader measurement metadata")
    return {"schema":1,"raw_trace_sha256":sha256(path),"assembly_sha256":headers[0]["assembly_sha256"],
            "execution_profile":headers[0].get("profile", "not-recorded"),
            "operation_metrics_declared":headers[0].get("operation_metrics", "not-recorded"),
            "operation_metrics":operation_metrics,
            "mode":next((r["mode"] for r in rows if "mode" in r),"unknown"),
            "sample_count":len(samples),"observed_simulation_advancement_s":elapsed,
            "event_counts":dict(Counter(r.get("event","unknown") for r in rows)),"transitions":transitions,
            "platforms":sorted({u["kind"] for u in unit_records}),
            "native_state_sample_counts":dict(Counter(u["state"] for u in unit_records)),
            "observed_native_flag_values":sorted({r["native_flag"] for r in samples}),
            "native_task_status_sample_counts":dict(Counter(r.get("owned_task_status","not-recorded") for r in samples)),
            "classification_gate_active_samples":sum(r.get("classification_gate_active") is True for r in samples),
            "owned_task_present_samples":sum(r.get("owned_task_present") is True for r in samples),
            "observed_torpedo_alert_samples":sum(bool(u.get("torpedo_alert")) for u in unit_records),
            "observed_missile_alert_samples":sum(bool(u.get("missile_alert")) for u in unit_records),
            "screen_sizes":sorted({(r["screen_width"],r["screen_height"]) for r in samples if "screen_width" in r}),
            "max_diagnostic_main_thread_ms":max((r.get("main_max_ms",0) for r in samples),default=0),
            "last_whole_frame_p95_ms_bucket":samples[-1].get("p95_frame_ms_bucket") if samples else None,
            "dropped_records_max":max((r.get("dropped",0) for r in samples),default=0),
            "stopped_with_native_flag":stops[-1].get("native_flag") if stops else None,
            "limitations":["Static/loaded/paused data is not running behavior; check simulation advancement and stop reason.",
                           "Samples are correlated, not independent episodes or encounters.",
                           "A native flag and admitted task do not alone prove successful evasion or waypoint completion.",
                           "Within-run phases are not fresh-start paired comparisons; frame metrics are instrumented and heap/GC is not allocation attribution."]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Explicit authorization for this local native-experiment operation (not model calls)")
    commands = parser.add_subparsers(dest="command", required=True)
    deploy = commands.add_parser("install")
    deploy.add_argument("--game-dir", type=Path, required=True)
    deploy.add_argument("--staged-loader", type=Path, required=True)
    deploy.add_argument("--plugin", type=Path, required=True)
    deploy.add_argument("--manifest", type=Path, required=True)
    remove = commands.add_parser("rollback")
    remove.add_argument("--manifest", type=Path, required=True)
    sample = commands.add_parser("sample")
    sample.add_argument("--pid", type=int, required=True)
    sample.add_argument("--seconds", type=int, default=30)
    sample.add_argument("--output", type=Path, required=True)
    launch = commands.add_parser("launch")
    for flag in ["game-dir", "steam-dir", "proton", "runtime", "output-dir"]:
        launch.add_argument("--"+flag, type=Path, required=True)
    launch.add_argument("--mission", required=True)
    launch.add_argument("--mission-sha256", required=True)
    launch.add_argument("--name", required=True)
    launch.add_argument("--mode", choices=["observe","native","driver","sequence","handoff-sequence","handoff-route-sequence"], required=True)
    launch.add_argument("--kind", choices=["Vessel","Submarine"], default="Submarine")
    launch.add_argument("--seconds", type=int, default=120)
    launch.add_argument("--operation-metrics", action="store_true", help="Explicit bounded timing/allocation instrumentation; disabled by default")
    launch.add_argument("--manual-load", action="store_true", help="Compatibility flag; normal native UI loading is always required")
    summary = commands.add_parser("summarize")
    summary.add_argument("--input", type=Path, required=True)
    summary.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not args.live and args.command != "summarize":
        parser.error("Explicit --live and task authorization are required; nothing was installed/launched")
    try:
        if args.command == "install":
            require_stopped_game()
            state = install(args.game_dir, args.staged_loader, args.plugin, args.manifest)
            print(json.dumps({"installed_files": len(state["files"]), "manifest": str(args.manifest)}))
        elif args.command == "rollback":
            require_stopped_game()
            print(json.dumps(rollback(args.manifest)))
        elif args.command == "sample":
            print(json.dumps(sample_process(args.pid, args.seconds, args.output)))
        elif args.command == "launch":
            print(json.dumps(launch_trial(args)))
        else:
            result = summarize_trial(args.input)
            with args.output.open("x", encoding="utf-8") as out:
                json.dump(result, out, indent=2)
            print(json.dumps({"output":str(args.output),"sample_count":result["sample_count"],"observed_simulation_advancement_s":result["observed_simulation_advancement_s"]}))
    except (OSError, ValueError, KeyError) as error:
        print("Experiment operation stopped:", type(error).__name__, str(error))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
