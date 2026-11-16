"""Offline, explicitly selected-entity Tacview referee review. Never constructs model inputs or launches anything."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
from pathlib import Path
import zipfile


def fields(text: str) -> list[str]:
    result, current = [], []
    escaped = False
    for char in text:
        if escaped:
            current.append(char)
            escaped = False
        elif char == "\\":
            escaped = True
        elif char == ",":
            result.append("".join(current)); current = []
        else:
            current.append(char)
    if escaped:
        current.append("\\")
    result.append("".join(current))
    return result


def own_track(lines, entity_id: str) -> tuple[dict, list[dict]]:
    selected = int(entity_id, 16)
    if selected <= 0:
        raise ValueError("An explicit positive own-entity hexadecimal ID is required")
    header = {}
    current_time = 0.0
    transform = [None] * 6
    points = {}
    valid_type = False
    for raw in lines:
        if len(raw) > 1024 * 1024:
            raise ValueError("Oversized ACMI line")
        line = raw.lstrip("\ufeff").strip()
        if line.startswith("FileType="):
            valid_type = line == "FileType=text/acmi/tacview"
            continue
        if line.startswith("#"):
            new_time = float(line[1:])
            if not math.isfinite(new_time) or new_time < current_time:
                raise ValueError("Non-monotonic or invalid recording time")
            current_time = new_time
            continue
        if line.startswith("-"):
            if int(line[1:], 16) == selected:
                transform = [None] * 6
            continue
        parts = fields(line)
        if len(parts) < 2:
            continue
        try:
            entity = int(parts[0], 16)
        except ValueError:
            continue
        # Do not retain other entities' transforms, names, affiliations or hidden state.
        if entity not in {0, selected}:
            continue
        for field in parts[1:]:
            key, separator, value = field.partition("=")
            if not separator:
                continue
            if entity == 0 and key in {"ReferenceTime", "RecordingTime", "Title"}:
                header[key] = value
            elif entity == selected and key == "T":
                values = value.split("|")
                for index, value in enumerate(values[:6]):
                    if value:
                        number = float(value)
                        if not math.isfinite(number):
                            raise ValueError("Non-finite selected transform")
                        transform[index] = number
                if transform[0] is not None and transform[1] is not None:
                    if not -180 <= transform[0] <= 180 or not -90 <= transform[1] <= 90:
                        raise ValueError("Invalid selected geographic position")
                    points[current_time] = {"time_s":current_time,"longitude":transform[0],"latitude":transform[1],
                                            "exported_yaw_deg":None if transform[5] is None else transform[5] % 360}
    if not valid_type or not points:
        raise ValueError("Valid ACMI header and selected-entity geographic records required")
    return header, list(points.values())


def bearing(first: dict, last: dict) -> float | None:
    lat1, lat2 = math.radians(first["latitude"]), math.radians(last["latitude"])
    delta = math.radians(last["longitude"]-first["longitude"])
    y = math.sin(delta)*math.cos(lat2)
    x = math.cos(lat1)*math.sin(lat2)-math.sin(lat1)*math.cos(lat2)*math.cos(delta)
    if abs(x)+abs(y) < 1e-12:
        return None
    return math.degrees(math.atan2(y,x)) % 360


def review(path: Path, entity_id: str, intervals: list[tuple[str,float,float]]) -> dict:
    if path.stat().st_size > 128*1024*1024:
        raise ValueError("Recording exceeds the bounded review size")
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as archive:
            entries = [item for item in archive.infolist() if item.filename.lower().endswith(".acmi")]
            if len(entries) != 1 or entries[0].file_size > 128*1024*1024:
                raise ValueError("Exactly one bounded ACMI stream is required")
            with archive.open(entries[0]) as source:
                header, points = own_track(io.TextIOWrapper(source, encoding="utf-8-sig"), entity_id)
    else:
        with path.open(encoding="utf-8-sig") as source:
            header, points = own_track(source, entity_id)
    summaries = []
    for name,start,end in intervals:
        chosen = [point for point in points if start <= point["time_s"] < end]
        if not chosen:
            summaries.append({"interval":name,"records":0}); continue
        first,last = chosen[0],chosen[-1]
        summaries.append({"interval":name,"records":len(chosen),"first_s":first["time_s"],"last_s":last["time_s"],
                          "first_exported_yaw_deg":first["exported_yaw_deg"],"last_exported_yaw_deg":last["exported_yaw_deg"],
                          "derived_course_over_ground_deg":bearing(first,last)})
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda:source.read(1024*1024),b""):
            digest.update(chunk)
    return {"schema":1,"purpose":"privileged_referee_review_not_model_input","raw_source_sha256":digest.hexdigest(),
            "source_basename":path.name,"selected_entity_id_hex":format(int(entity_id,16),"x"),"headers":header,
            "selected_transform_records":len(points),"first_s":points[0]["time_s"],"last_s":points[-1]["time_s"],"intervals":summaries,
            "limitations":["Raw recording may contain hidden opposing state; only the explicitly selected entity is summarized.",
                           "Sea Power exports transform Euler yaw here; it is not automatically geographic course. Course over ground is derived separately from selected positions.",
                           "Interval association with diagnostic mission time must be established separately; this is not proof of command causality or waypoint completion."]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input",type=Path,required=True)
    parser.add_argument("--entity-id",required=True)
    parser.add_argument("--interval",action="append",default=[],help="Authored label:start_seconds:end_seconds; repeatable")
    parser.add_argument("--output",type=Path,required=True)
    args = parser.parse_args()
    try:
        intervals = []
        for text in args.interval:
            label,start,end = text.split(":")
            start,end = float(start),float(end)
            if not label or not math.isfinite(start) or not math.isfinite(end) or start >= end:
                raise ValueError("Invalid review interval")
            intervals.append((label,start,end))
        result = review(args.input,args.entity_id,intervals)
        with args.output.open("x",encoding="utf-8") as out:
            json.dump(result,out,indent=2)
        print(json.dumps({"output":str(args.output),"selected_transform_records":result["selected_transform_records"],"first_s":result["first_s"],"last_s":result["last_s"]}))
    except (OSError,ValueError,zipfile.BadZipFile) as error:
        print("Referee review stopped:",type(error).__name__,str(error)); return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
