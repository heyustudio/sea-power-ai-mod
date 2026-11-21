"""Wait for a bounded read-only export criterion, not a time-based success verdict.

No launch/input/order/model calls. A positive result requests separate UI comparison; it is
not itself native source-fidelity acceptance. No raw native IDs/poses are printed.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import time


class ClassificationCriterion:
    def __init__(self, label, samples=3):
        if type(label) is not str or not label.strip() or len(label)>128 or type(samples) is not int or not 1<=samples<=30:
            raise ValueError("bounded_criterion_required")
        self.label,self.samples=label,samples
        self.identity=None;self.last_sequence=0;self.streak=0;self.matching_track=None

    def observe(self,row):
        if "capture_state" in row:
            self.streak=0;self.matching_track=None
            return None
        if "snapshot_sequence" not in row: return None
        identity=(row.get("session_id"),row.get("scene_generation"),row.get("execution_profile_id"))
        sequence=row["snapshot_sequence"]
        if type(sequence) is not int or sequence<=self.last_sequence: raise ValueError("stale_evidence_snapshot")
        if identity!=self.identity or (self.last_sequence and sequence!=self.last_sequence+1):
            self.streak=0;self.matching_track=None;self.identity=identity
        self.last_sequence=sequence
        matches=[c["track_id"] for c in row.get("contacts",[]) if c.get("classification",{}).get("label")==self.label]
        track=self.matching_track if self.matching_track in matches else matches[0] if matches else None
        self.streak=self.streak+1 if track is not None and track==self.matching_track else 1 if track is not None else 0
        self.matching_track=track
        if self.streak>=self.samples:
            return {"status":"ready_for_ui_review","matching_samples":self.streak,"source_sequence":sequence,
                    "simulation_s":row["simulation_s"],"source_information_boundary_verified":False,"model_calls":False}
        return None


def wait_for_criterion(path, label, samples=3, watchdog=3600):
    if not 1<=watchdog<=3600: raise ValueError("bounded_watchdog_required")
    criterion=ClassificationCriterion(label,samples);started=time.monotonic();partial=b"";total=0
    with path.open("rb") as source:
        while time.monotonic()-started<watchdog:
            data=source.read(65536)
            if not data: time.sleep(.5);continue  # Host-only observation wait, no UI retries or game-thread polling.
            total+=len(data)
            if total>16*1024*1024: raise ValueError("export_byte_limit")
            partial+=data
            while b"\n" in partial:
                line,partial=partial.split(b"\n",1)
                if len(line)>1048576: raise ValueError("export_line_limit")
                row=json.loads(line)
                if row.get("capture_state")=="fault": return {"status":"capture_fault","criterion_met":False}
                if row.get("capture_state")=="stopped": return {"status":"ended_without_criterion","criterion_met":False}
                result=criterion.observe(row)
                if result is not None: return result
            if len(partial)>1048576: raise ValueError("export_line_limit")
    return {"status":"watchdog_without_criterion","criterion_met":False}


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("--input",type=Path,required=True)
    parser.add_argument("--label",required=True);parser.add_argument("--samples",type=int,default=3);parser.add_argument("--watchdog",type=int,default=3600)
    args=parser.parse_args();print(json.dumps(wait_for_criterion(args.input,args.label,args.samples,args.watchdog),indent=2))


if __name__=="__main__": main()
