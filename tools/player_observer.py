"""Explicit read-only observer preflight/install/rollback/launch and private export summary. No model calls."""
from __future__ import annotations

import argparse
import base64
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "src"))
from tools.native_experiment import PLAYER_OBSERVER_FILES, install_player_observer, require_stopped_game, rollback, sha256

SUPPORTED_SHA256 = "5e9d1a19fb48fefdc1647eeab028021085dc3f34d6151591ec2c6865503a8b44"
SUPPORTED_MVID = "f8b0a944-adb6-4c08-bf6c-352196ebb729"
MAX_EXPORT_BYTES = 16 * 1024 * 1024
MAX_LINE_BYTES = 1048576


def preflight(game: Path, plugin_dir: Path, *, files=PLAYER_OBSERVER_FILES) -> dict:
    assembly = game / "Sea Power_Data/Managed/Seapower-Scripts.dll"
    if not (game / "Sea Power.exe").is_file() or not assembly.is_file():
        raise ValueError("explicit_game_install_required")
    files = [plugin_dir / name for name in files]
    if any(not path.is_file() or path.is_symlink() for path in files):
        raise ValueError("complete_own_code_bundle_required")
    actual = sha256(assembly)
    if actual != SUPPORTED_SHA256:
        raise ValueError("unsupported_game_assembly")
    return {"read_only": True, "game_assembly_sha256": actual, "expected_loaded_module_version_id": SUPPORTED_MVID,
            "plugin_files": {path.name: sha256(path) for path in files}, "installation_performed": False}


def launch_environment(environment: dict, steam: Path, game: Path, output: Path, seconds: int | None, stop_file: Path | None = None,
                       *, bridge_port: int | None = None, bridge_key: bytes | None = None, surface_commands: bool = False) -> dict:
    if not (surface_commands and seconds is None) and (type(seconds) is not int or seconds < 10 or (not surface_commands and seconds > 3600)):
        raise ValueError("bounded_duration_required")
    # Do not inherit an older native-AI/handoff experiment or any cloud credentials.
    result = {key: value for key, value in environment.items()
              if not key.upper().startswith("SPAI_") and not re.search(r"AZURE|OPENAI|API_KEY|TOKEN|PASSWORD|SECRET", key, re.I)}
    result.update(STEAM_COMPAT_CLIENT_INSTALL_PATH=str(steam), STEAM_COMPAT_DATA_PATH=str(steam / "steamapps/compatdata/1286220"),
                  STEAM_COMPAT_INSTALL_PATH=str(game), SteamAppId="1286220", SteamGameId="1286220", STEAM_COMPAT_APP_ID="1286220",
                  WINEDLLOVERRIDES="winhttp=n,b", WINEDEBUG="-all", SPAI_NATIVE_EXPERIMENT="disabled", SPAI_PLAYER_OBSERVER="yes",
                  SPAI_PLAYER_OBSERVER_OUTPUT="Z:" + str(output.resolve()).replace("/", "\\"))
    if seconds is not None:
        result["SPAI_PLAYER_OBSERVER_SECONDS"] = str(seconds)
    if stop_file is not None:
        if stop_file.exists() or stop_file.is_symlink():
            raise ValueError("fresh_stop_signal_required")
        result["SPAI_PLAYER_OBSERVER_STOP_FILE"] = "Z:" + str(stop_file.resolve()).replace("/", "\\")
    if bridge_port is not None or bridge_key is not None:
        if type(bridge_port) is not int or not 1<=bridge_port<=65535 or type(bridge_key) is not bytes or len(bridge_key)!=32:
            raise ValueError("invalid_private_bridge_bootstrap")
        result["SPAI_PLAYER_OBSERVER_BRIDGE_PORT"]=str(bridge_port)
        result["SPAI_PLAYER_OBSERVER_BRIDGE_KEY"]=base64.b64encode(bridge_key).decode("ascii")
    return result


def prepare_launch(args, *, bridge_port=None, bridge_key=None, plugin_files=PLAYER_OBSERVER_FILES, plugin_name="SeaPowerAi.PlayerObserver"):
    require_stopped_game()
    preflight(args.game_dir,args.plugin_dir,files=plugin_files)
    game, steam, output = args.game_dir.resolve(), args.steam_dir.resolve(), args.output.resolve()
    command = [str(args.runtime.resolve()), "--verb=waitforexitandrun", "--", str(args.proton.resolve()), "waitforexitandrun", str(game / "Sea Power.exe")]
    if not all(path.is_file() for path in [args.runtime, args.proton]):
        raise ValueError("explicit_runtime_and_proton_required")
    for name in plugin_files:
        installed = game / "BepInEx/plugins" / plugin_name / name
        if not installed.is_file() or installed.is_symlink() or sha256(installed) != sha256(args.plugin_dir / name):
            raise ValueError("matching_explicit_install_required")
    if not (game / "winhttp.dll").is_file():
        raise ValueError("explicit_loader_install_required")
    log_path = output.with_name(output.stem + "-launch.log")
    if output.exists() or output.is_symlink() or log_path.exists():
        raise ValueError("refusing_existing_output")
    output.parent.mkdir(parents=True, exist_ok=True)
    environment = launch_environment(os.environ, steam, game, output, args.seconds, getattr(args, "stop_file", None),
                                      bridge_port=bridge_port,bridge_key=bridge_key,surface_commands=plugin_name=="SeaPowerAi.PlayerBridge")
    # This private return value contains a credential-bearing environment. Never serialize,
    # log or include it in a result/artifact; only pass it directly to the owned child.
    return command,game,environment,log_path,output


def launch(args, *, bridge_port=None, bridge_key=None) -> dict:
    command,game,environment,log_path,output=prepare_launch(args,bridge_port=bridge_port,bridge_key=bridge_key)
    # No settings/save writes, automatic mission load, UI input, automatic quit, or forced termination.
    # The observer stops itself at the wall deadline; the user closes the game normally.
    with log_path.open("x", encoding="utf-8") as log:
        log.write('{"event":"read_only_observer_launch","automatic_game_exit":false}\n'); log.flush()
        completed = subprocess.run(command, cwd=game, env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, check=False)
        log.write(json.dumps({"event": "game_exit", "returncode": completed.returncode}) + "\n")
    return {"returncode": completed.returncode, "observer_output_exists": output.is_file(), "automatic_game_exit": False}


def _object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate_json_field")
        result[key] = value
    return result


def _fields(value, required, optional=()):
    if type(value) is not dict or not set(required) <= value.keys() or value.keys() - set(required) - set(optional):
        raise ValueError("unexpected_export_shape")


def _number(value):
    return type(value) in (float, int) and math.isfinite(value)


def _point(value):
    _fields(value, {"latitude_deg", "longitude_deg"})
    if not _number(value["latitude_deg"]) or not -90 <= value["latitude_deg"] <= 90 or not _number(value["longitude_deg"]) or not -180 <= value["longitude_deg"] <= 180:
        raise ValueError("invalid_export_position")


def _token(value):
    return type(value) is str and re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", value) is not None


def _positive(value):
    return type(value) is int and 0 < value <= 9223372036854775807


def _observation(row, profile, classification_supported=False, reported_knowledge=False):
    """Narrow read-only smoke shape, not a second general-purpose production protocol codec."""
    if reported_knowledge:
        from sea_power_ai.readonly_bridge import validate_observation
        from sea_power_ai.transport import TransportError
        if profile is None:raise ValueError("missing_profile_declaration")
        try:validate_observation(row,profile)
        except TransportError:raise ValueError("invalid_readonly_observation") from None
        return
    _fields(row, {"schema_version", "session_id", "scene_generation", "objective_generation", "execution_profile_id", "snapshot_sequence",
                  "simulation_s", "simulation_rate", "lane", "own_units", "contacts"})
    if any(type(row[key]) is not int or row[key] != value for key, value in (("schema_version", 1), ("lane", 1), ("objective_generation", 0))) or not _token(row["session_id"]) or not _positive(row["scene_generation"]) or not _positive(row["snapshot_sequence"]):
        raise ValueError("invalid_export_stamp")
    if profile is None or row["execution_profile_id"] != profile["profile_id"]:
        raise ValueError("missing_profile_declaration")
    if any(not _number(row[key]) or row[key] < 0 for key in ("simulation_s", "simulation_rate")):
        raise ValueError("invalid_export_clock")
    if type(row["own_units"]) is not list or len(row["own_units"]) > 64 or type(row["contacts"]) is not list or len(row["contacts"]) > 384:
        raise ValueError("export_collection_limit")
    actors, tracks = set(), set()
    for unit in row["own_units"]:
        _fields(unit, {"actor_id", "kind", "position", "speed_knots", "movement_owner", "formation_control", "movement_owner_reason_code",
                       "navigation", "maximum_waypoints", "speed", "maximum_speed_knots", "exclusive_navigation_handoff", "cancel_own_task", "owned_tasks_known", "owned_tasks"})
        if not _token(unit["actor_id"]) or unit["actor_id"] in actors or type(unit["kind"]) is not int or unit["kind"] not in range(6):
            raise ValueError("invalid_own_record")
        actors.add(unit["actor_id"]); _point(unit["position"])
        if not _number(unit["speed_knots"]) or unit["speed_knots"] < 0:
            raise ValueError("invalid_own_speed")
        if any(type(unit[key]) is not int or unit[key] != 0 for key in ("movement_owner", "formation_control", "maximum_waypoints")) or (unit["movement_owner_reason_code"], unit["maximum_speed_knots"], unit["owned_tasks"]) != ("controller_not_mapped", None, []) or unit["owned_tasks_known"] is not True:
            raise ValueError("not_read_only_observer_semantics")
        for key in ("navigation", "speed", "exclusive_navigation_handoff", "cancel_own_task"):
            _fields(unit[key], {"availability", "reason"})
            if any(type(unit[key][field]) is not int or unit[key][field] != value for field, value in (("availability", 1), ("reason", 2))):
                raise ValueError("unexpected_action_authority")
    for contact in row["contacts"]:
        _fields(contact, {"track_id", "age_sim_s", "affiliation", "affiliation_basis", "location_kind"},
                {"position_estimate", "classification"} if classification_supported else {"position_estimate"})
        if not _token(contact["track_id"]) or contact["track_id"] in tracks:
            raise ValueError("invalid_plot_record")
        tracks.add(contact["track_id"])
        if contact["age_sim_s"] is not None or any(type(contact[key]) is not int or contact[key] != 0 for key in ("affiliation", "affiliation_basis")):
            raise ValueError("unexpected_contact_knowledge")
        if type(contact["location_kind"]) is not int:
            raise ValueError("invalid_contact_kind")
        if contact["location_kind"] == 1:
            _point(contact.get("position_estimate"))
        elif contact["location_kind"] != 0 or "position_estimate" in contact:
            raise ValueError("unexpected_contact_geometry")
        if "classification" in contact:
            if not any(s["code"] == "nato_unit_names" and s["known"] is True for s in profile["native_settings"]):
                raise ValueError("classification_without_resolved_display_option")
            assessment = contact["classification"]
            _fields(assessment, {"label", "basis"})
            label = assessment["label"]
            if type(label) is not str or not label.strip() or len(label.encode("utf-16-le")) > 256 or any(ord(ch) < 32 or 127 <= ord(ch) <= 159 for ch in label):
                raise ValueError("invalid_classification_label")
            if type(assessment["basis"]) is not int or assessment["basis"] != 1:
                raise ValueError("unexpected_classification_basis")


def summarize(path: Path) -> dict:
    if path.stat().st_size > MAX_EXPORT_BYTES:
        raise ValueError("export_byte_limit")
    header = profile = session = footer = None
    previous_sequence, invalidated_generation = 0, -1
    scenes, profiles, snapshots, faults, waiting, max_own, max_contacts, unknown, classified = {}, 0, 0, 0, 0, 0, 0, 0, 0
    diagnostic_counts, diagnostic_sequence, latest_tracks = {}, 0, {}
    with path.open("rb") as source:
        for index in range(12001):
            line = source.readline(MAX_LINE_BYTES + 1)
            if not line:
                break
            limit = 12000 if header is not None and header["plugin_version"] in {"0.1.2", "0.1.3", "0.2.0", "0.2.1"} else 2000
            if index >= limit or len(line) > MAX_LINE_BYTES or not line.endswith(b"\n"):
                raise ValueError("truncated_or_oversized_export")
            row = json.loads(line.decode("utf-8"), object_pairs_hook=_object, parse_constant=lambda _: (_ for _ in ()).throw(ValueError("nonfinite_json")))
            if type(row) is not dict:
                raise ValueError("invalid_export_record")
            if footer is not None:
                raise ValueError("records_after_stop")
            if index == 0:
                _fields(row, {"observer_format", "read_only", "source_kind", "plugin_version", "game_assembly_sha256", "game_module_version_id"})
                if type(row["observer_format"]) is not int or row["observer_format"] != 1 or row["read_only"] is not True or row["source_kind"] not in ("native", "authored_fixture") or row["plugin_version"] not in ("0.1.0", "0.1.1", "0.1.2", "0.1.3", "0.2.0", "0.2.1") or row["game_assembly_sha256"] != SUPPORTED_SHA256 or row["game_module_version_id"] != SUPPORTED_MVID:
                    raise ValueError("unsupported_observer_provenance")
                header = row
            elif "profile_id" in row:
                _fields(row, {"schema_version", "profile_id", "game_assembly_sha256", "controlled_side_id", "role", "scope", "native_settings", "automatic_behaviors"})
                if any(type(row[key]) is not int or row[key] != 1 for key in ("schema_version", "role", "scope")) or row["game_assembly_sha256"] != SUPPORTED_SHA256 or not _token(row["profile_id"]) or not _token(row["controlled_side_id"]) or row["automatic_behaviors"] != []:
                    raise ValueError("invalid_read_only_profile")
                settings = row["native_settings"]
                expected = {"sub_ai_gate", "aircraft_ai_player", "experimental_aircraft_ai", "advanced_evasion", "enemy_control", "aircraft_missile_evasion"}
                if header["plugin_version"] != "0.1.0":
                    expected |= {"nato_unit_names", "unit_metadata_cache_version"}
                if header["plugin_version"] in {"0.1.3", "0.2.0", "0.2.1"}: expected.add("unit_catalog_revision")
                if type(settings) is not list or len(settings) != len(expected) or any(type(s) is not dict or not _token(s.get("code")) for s in settings) or {s["code"] for s in settings} != expected:
                    raise ValueError("invalid_setting_declaration")
                for setting in settings:
                    _fields(setting, {"code", "known"}, {"value"})
                    if setting["code"] == "aircraft_missile_evasion" or (setting["code"] == "nato_unit_names" and setting["known"] is False):
                        if setting["known"] is not False or "value" in setting:
                            raise ValueError("invented_native_setting")
                    elif setting["code"] == "unit_catalog_revision" and setting["known"] is False:
                        if "value" in setting: raise ValueError("invented_catalog_revision")
                    elif setting["code"] in {"unit_metadata_cache_version", "unit_catalog_revision"}:
                        version = setting.get("value")
                        if setting["known"] is not True or type(version) is not str or re.fullmatch(r"-?[0-9]{1,10}", version) is None or not -2147483648 <= int(version) <= 2147483647:
                            raise ValueError("invalid_metadata_version")
                    elif setting["known"] is not True or setting.get("value") not in ("true", "false") or (setting["code"] == "enemy_control" and setting["value"] != "false"):
                        raise ValueError("invalid_native_setting")
                profile = row; profiles += 1
            elif "snapshot_sequence" in row:
                _observation(row, profile, header["plugin_version"] != "0.1.0", header["plugin_version"] in {"0.2.0", "0.2.1"})
                if row["snapshot_sequence"] <= previous_sequence or (session is not None and row["session_id"] != session):
                    raise ValueError("stale_export_identity")
                session, previous_sequence = row["session_id"], row["snapshot_sequence"]
                generation, seconds = row["scene_generation"], row["simulation_s"]
                if generation <= invalidated_generation or (scenes and generation < max(scenes)):
                    raise ValueError("stale_export_generation")
                if generation in scenes and seconds < scenes[generation][1]:
                    raise ValueError("unmarked_clock_rewind")
                first = scenes[generation][0] if generation in scenes else seconds
                scenes[generation] = (first, seconds)
                snapshots += 1; max_own = max(max_own, len(row["own_units"])); max_contacts = max(max_contacts, len(row["contacts"]))
                unknown += sum(c["location_kind"] == 0 for c in row["contacts"])
                classified += sum("classification" in c for c in row["contacts"])
                latest_tracks = {c["track_id"]: "classification" in c for c in row["contacts"]}
            elif "classification_diagnostics" in row:
                if header["plugin_version"] not in {"0.1.2", "0.1.3", "0.2.0", "0.2.1"}:
                    raise ValueError("unexpected_diagnostic_version")
                _fields(row, {"classification_diagnostics"}); diagnostic = row["classification_diagnostics"]
                _fields(diagnostic, {"snapshot_sequence", "scene_generation", "states"})
                if diagnostic["snapshot_sequence"] != previous_sequence or diagnostic["snapshot_sequence"] <= diagnostic_sequence or not scenes or diagnostic["scene_generation"] != max(scenes):
                    raise ValueError("stale_diagnostic")
                states = diagnostic["states"]
                if type(states) is not list or len(states) != len(latest_tracks) or len(states) > 384:
                    raise ValueError("diagnostic_limit")
                seen = set()
                allowed = {"notidentified", "optionsunavailable", "metadataunavailable", "noreportedclass", "invalidreportedclass", "deferredbybudget", "nocatalogmatch", "nodefaultvariant", "invaliddisplaylabel", "ambiguousdisplaylabel", "labelemitted"}
                for state in states:
                    _fields(state, {"track_id", "state"})
                    if not _token(state["track_id"]) or state["track_id"] not in latest_tracks or state["track_id"] in seen or state["state"] not in allowed or (state["state"] == "labelemitted") != latest_tracks[state["track_id"]]:
                        raise ValueError("invalid_diagnostic")
                    seen.add(state["track_id"]); diagnostic_counts[state["state"]] = diagnostic_counts.get(state["state"], 0) + 1
                diagnostic_sequence = diagnostic["snapshot_sequence"]
            elif row.get("capture_state") == "stopped":
                _fields(row, {"capture_state", "reason_code"})
                allowed_stops = {"stopped", "outputlimit", "sourcefault", "unsupportedassembly", "bindingfailed", "workerfault"}
                if header["plugin_version"] in {"0.1.2", "0.1.3", "0.2.0", "0.2.1"}: allowed_stops |= {"hostrequested", "watchdogexpired"}
                if row["reason_code"] not in allowed_stops:
                    raise ValueError("invalid_stop_marker")
                footer = row["reason_code"]
            else:
                _fields(row, {"capture_state", "scene_generation", "reason_code"})
                if type(row["scene_generation"]) is not int or row["scene_generation"] < 0 or row["capture_state"] not in {"waiting", "fault"} or row["reason_code"] not in {"scene_invalidated", "mission_unavailable", "native_capture_failed"}:
                    raise ValueError("invalid_capture_marker")
                faults += row["capture_state"] == "fault"; waiting += row["capture_state"] == "waiting"
                invalidated_generation = max(invalidated_generation, row["scene_generation"])
    if header is None:
        raise ValueError("missing_observer_provenance")
    return {"format": "read-only-player-observer-v1", "observer_plugin_version": header["plugin_version"], "source_kind": header["source_kind"], "snapshot_count": snapshots, "profile_count": profiles,
            "scene_count": len(scenes), "max_own_count": max_own, "max_contact_count": max_contacts,
            "unknown_location_records": unknown, "classified_records": classified, "classification_availability_counts": diagnostic_counts, "waiting_markers": waiting, "fault_markers": faults, "stop_reason": footer,
            "export_completed_without_fault": footer in {"stopped", "hostrequested", "watchdogexpired"} and not faults and snapshots > 0,
            "evidence_stop_requested": footer == "hostrequested", "watchdog_reached": footer == "watchdogexpired",
            "observed_simulation_advancement_s": sum(last - first for first, last in scenes.values()),
            "gameplay_readiness_verified": False, "source_information_boundary_verified_by_summary": False,
            "native_command_execution": False, "model_calls": False}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("preflight", "install", "launch"):
        sub = commands.add_parser(name); sub.add_argument("--game-dir", type=Path, required=True); sub.add_argument("--plugin-dir", type=Path, required=True)
        if name == "install":
            sub.add_argument("--staged-loader", type=Path, required=True); sub.add_argument("--manifest", type=Path, required=True)
        if name == "launch":
            for flag in ("steam-dir", "runtime", "proton", "output"):
                sub.add_argument("--" + flag, type=Path, required=True)
            sub.add_argument("--seconds", type=int, default=3600, help="Safety watchdog only, not a required measurement interval (10..3600 seconds)")
            sub.add_argument("--stop-file", type=Path, help="Fresh private stop-signal path; checked by the observer worker only")
    sub = commands.add_parser("rollback"); sub.add_argument("--manifest", type=Path, required=True)
    sub = commands.add_parser("summarize"); sub.add_argument("--input", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "preflight":
        result = preflight(args.game_dir, args.plugin_dir)
    elif args.command == "install":
        preflight(args.game_dir, args.plugin_dir); require_stopped_game()
        state = install_player_observer(args.game_dir, args.staged_loader, args.plugin_dir, args.manifest)
        result = {"installed_files": len(state["files"]), "read_only_plugin": True}
    elif args.command == "rollback":
        require_stopped_game(); result = rollback(args.manifest)
    elif args.command == "launch":
        result = launch(args)
    else:
        result = summarize(args.input)
    print(json.dumps(result, indent=2)); return 0


if __name__ == "__main__":
    raise SystemExit(main())
