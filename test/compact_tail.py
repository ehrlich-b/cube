#!/usr/bin/env python3
"""Run three interleaved compact-search pairs and independently replay every answer.

Both arguments are Go test executables containing TestCompactTailDistribution.
Build the before executable from the baseline solver plus that measurement-only
_test.go file, then build the after executable with the same Go toolchain.
Run this script under nice with a private HOME and CUBE_CACHE_DIR.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import statistics
import subprocess
import sys

sys.dont_write_bytecode = True
import first_layer_oracle as physical


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--before", required=True, type=Path)
    parser.add_argument("--after", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    env = dict(os.environ, GOMAXPROCS="1", CUBE_TAIL="1")
    env.pop("CUBE_LARGE_TABLES", None)
    cpu = next(line.split(":", 1)[1].strip() for line in
               Path("/proc/cpuinfo").read_text().splitlines() if line.startswith("model name"))
    report = {"cpu": cpu, "toolchain": subprocess.check_output(
        ["go", "version"], text=True).strip(), "gomaxprocs": 1,
        "nice": os.getpriority(os.PRIO_PROCESS, 0),
        "binary_sha256": {label: hashlib.sha256(getattr(args, label).read_bytes()).hexdigest()
                          for label in ("before", "after")}, "runs": []}
    populations = {"before": [], "after": []}
    reference = None
    checked = 0
    for pair, order in enumerate((("before", "after"), ("after", "before"),
                                  ("before", "after")), 1):
        for label in order:
            path = (args.output / f"{pair}-{label}.json").resolve()
            load = os.getloadavg()
            output = subprocess.check_output(
                [str(getattr(args, label).resolve()),
                 "-test.run=^TestCompactTailDistribution$", "-test.v"],
                env=dict(env, CUBE_TAIL_JSON=str(path)), text=True,
                stderr=subprocess.STDOUT)
            (args.output / f"{pair}-{label}.txt").write_text(output)
            data = json.loads(path.read_text())
            assert data["seed"] == 2026100709 and len(data["samples"]) == 1000
            identities = [(s["index"], s["cfen"], s["solution"], s["nodes"])
                          for s in data["samples"]]
            if reference is None:
                reference = identities
            assert identities == reference, "search order, work or fixture population changed"
            for sample in data["samples"]:
                assert len(sample["solution"].split()) == sample["turns"] <= 20
                state = physical.decode(sample["cfen"])
                solved = physical.physical_sequence(state, sample["solution"])
                assert all(value == face[1][1] for face in solved
                           for row in face for value in row), sample["index"]
                checked += 1
            populations[label].append(data)
            report["runs"].append(dict(pair=pair, variant=label, load=load,
                                       mean_ms=data["mean_ms"], p99_ms=data["p99_ms"]))
            print(f"pair {pair} {label}: mean {data['mean_ms']:.3f}, "
                  f"p99 {data['p99_ms']:.3f} ms; independent replay passed", flush=True)
    before, after = (statistics.median(d["p99_ms"] for d in populations[label])
                     for label in ("before", "after"))
    report.update(before_median_p99_ms=before, after_median_p99_ms=after,
                  improvement_percent=100*(1-after/before), physical_replays=checked,
                  identical_solutions_and_nodes=True)
    report["passed"] = (after <= 100 and after <= before*.9 and
                        all(d["mean_ms"] < 50 for d in populations["after"]))
    (args.output / "summary.json").write_text(json.dumps(report, indent=2)+"\n")
    print(f"median p99 {before:.3f} -> {after:.3f} ms "
          f"({report['improvement_percent']:.1f}% lower); "
          f"{checked} physical replays; gate {'PASS' if report['passed'] else 'FAIL'}")
    assert report["passed"], "paired latency acceptance failed"


if __name__ == "__main__":
    main()
