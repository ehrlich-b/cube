#!/usr/bin/env python3
"""Measure warm single-worker target curves and replay every incumbent independently.

Build with: go test -p 2 -c -o "$CURVE_OUTPUT"/cube-curve.test ./internal/cube
Run with: python3 test/kociemba_curve.py --test-binary "$CURVE_OUTPUT"/cube-curve.test --output "$CURVE_OUTPUT"/cube-curve --target 19
Use --target 18 for the first 200 states or --default-before for paired defaults.
The fixtures are the uniform cubie population of seed 2026100709.
"""
import argparse
import json
import math
import os
from pathlib import Path
import statistics
import subprocess
import sys

sys.dont_write_bytecode = True
from kociemba_oracle import check_solution


def measure(binary, target, cases, output, label, budget, offset=0):
    path = output / (label + ".json")
    env = dict(os.environ, GOMAXPROCS="1", CUBE_CURVE="1",
               CUBE_CURVE_CASES=str(cases), CUBE_CURVE_OFFSET=str(offset), CUBE_CURVE_TARGET=str(target),
               CUBE_CURVE_MS=str(budget), CUBE_CURVE_JSON=str(path.resolve()))
    env.pop("CUBE_LARGE_TABLES", None)
    log = output / (label + ".log")
    with log.open("w") as stream:
        result = subprocess.run([str(binary.resolve()), "-test.run=^TestKociembaCurve$",
                                 "-test.v", "-test.timeout=40m"], env=env,
                                stdout=stream, stderr=subprocess.STDOUT, timeout=2400)
    assert result.returncode == 0, log.read_text()
    data = json.loads(path.read_text())
    assert data["seed"] == 2026100709 and len(data["samples"]) == cases
    assert data["target"] == target and data["budget_ms"] == budget
    replays = 0
    for index, row in enumerate(data["samples"]):
        assert row["index"] == index+offset
        previous = 21
        for answer in row["history"]:
            turns = check_solution(row["cfen"], answer["solution"])
            assert turns == answer["turns"] < previous
            previous = turns
            replays += 1
        assert not row.get("error"), row
    timings = [r["ms"] for r in data["samples"]]
    reached = [r for r in data["samples"] if r["history"] and r["history"][-1]["turns"] <= target]
    checkpoints = []
    for limit in (10, 100, 1000, 10000):
        lengths = []
        for row in data["samples"]:
            available = [h["turns"] for h in row["history"] if h["ms"] <= limit]
            if available:
                lengths.append(available[-1])
        checkpoints.append(dict(budget_ms=limit, returned=len(lengths),
                                mean_turns=statistics.mean(lengths) if lengths else None,
                                target_reached=sum(any(h["ms"] <= limit and h["turns"] <= target
                                                       for h in r["history"]) for r in data["samples"])))
    summary = dict(offset=offset, target=target, cases=cases, reached=len(reached), fraction=len(reached)/cases,
                   mean_ms=statistics.mean(timings), p99_ms=sorted(timings)[math.ceil(.99*cases)-1],
                   reached_mean_ms=statistics.mean(r["ms"] for r in reached) if reached else None,
                   physical_replays=replays, checkpoints=checkpoints,
                   final_mean_turns=statistics.mean(r["history"][-1]["turns"] for r in data["samples"]),
                   unreached_indices=[r["index"] for r in data["samples"] if r not in reached])
    print(json.dumps(dict(label=label, **summary)), flush=True)
    return data, summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test-binary", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--target", type=int, choices=(18, 19))
    parser.add_argument("--cases", type=int)
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--budget-ms", type=int, default=10000)
    parser.add_argument("--default-before", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    if args.default_before:
        runs = {"before": [], "after": []}
        reference = None
        for pair, order in enumerate((("before", "after"), ("after", "before"), ("before", "after")), 1):
            for label in order:
                binary = args.default_before if label == "before" else args.test_binary
                data, summary = measure(binary, 20, 200, args.output, f"default-{pair}-{label}", 10000)
                identity = [(r["index"], r["cfen"], r["nodes"], r["history"][-1]["solution"])
                            for r in data["samples"]]
                if reference is None:
                    reference = identity
                assert reference == identity, "default output or deterministic search work changed"
                runs[label].append(summary["mean_ms"])
        ratio = statistics.median(runs["after"]) / statistics.median(runs["before"])
        summary = dict(default_mean_ratio=ratio, identical_solutions_and_nodes=True, means_ms=runs)
        assert ratio <= 1.05, summary
    else:
        assert args.target is not None
        count = args.cases or (1000 if args.target == 19 else 200)
        _, summary = measure(args.test_binary, args.target, count, args.output, f"target-{args.target}", args.budget_ms, args.offset)
        # Eighteen is explicitly a measured best-effort goal, not a false pass.
        summary["performance_goal_met"] = (summary["reached"] == count and
                                           summary["mean_ms"] <= (150 if args.target == 19 else 5000))
    (args.output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    main()
