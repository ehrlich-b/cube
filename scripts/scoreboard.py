#!/usr/bin/env python3
"""Measure Cube's solver, web export and product journeys at a clean revision."""

import argparse
import json
import math
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
BASELINE = Path("docs/scoreboard.json")
SCRATCH = ROOT / ".scratch"
SEED = 2026100709
STATES = 1000
NXN_CASES = 200
JOURNEYS = {
    "go_invariants_and_solver_facade": (
        ("go", "test", "-p", "2", "-count=1", "./internal/cube", "./solver",
         "-run", "^(TestInvariant_.*|TestSolve3x3|TestInvalidInputs)$"),
    ),
    "cli_docs_and_e2e": (("python3", "test/docs_check.py"), ("bash", "test/e2e_test.sh")),
    "homepage_showcase": (("node", "web/test/scoreboard-journeys.mjs", "homepage"),),
    "explorer_2_to_20": (("node", "web/test/scoreboard-journeys.mjs", "explorer"),),
    "hypercube_4d_to_7d_lifecycle": (("node", "web/test/scoreboard-journeys.mjs", "hypercube"),),
    "pages_export": (("node", "web/test/pages.mjs", "--startup-only"),),
}
METRICS = ("kociemba_3x3_warm_p99_ms", "nxn_5x5_mean_moves", "web_initial_gzip_bytes")
TOOL_VERSIONS = ("go", "node", "python", "zlib", "chromium")
WARM_EVIDENCE = {"seed": SEED, "states": STATES, "states_at_most_20_turns": STATES}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def fields(value, keys, label):
    require(isinstance(value, dict) and set(value) == set(keys),
            f"{label}: expected fields {', '.join(keys)}")


def positive(value):
    return ((type(value) is int and value > 0)
            or (type(value) is float and math.isfinite(value) and value > 0))


def count_passed(checks):
    return sum(check["status"] == "passed" for check in checks.values())


def validate(report):
    fields(report, ("version", "commit", "toolchain", *METRICS, "kociemba_3x3",
                    "constitution_journey_checks_passed", "constitution_journey_checks"), "scoreboard")
    require(type(report["version"]) is int and report["version"] == 1, "unsupported scoreboard version")
    commit = report["commit"]
    require(isinstance(commit, str) and re.fullmatch(r"[0-9a-f]{40}", commit), "expected a full commit SHA")
    tools = report["toolchain"]
    fields(tools, (*TOOL_VERSIONS, "wasm_optimized"), "toolchain")
    for tool in TOOL_VERSIONS:
        require(isinstance(tools[tool], str) and tools[tool].strip(), f"toolchain.{tool} must be nonempty")
    require(type(tools["wasm_optimized"]) is bool, "toolchain.wasm_optimized must be a boolean")
    for name in METRICS:
        require(positive(report[name]), f"{name} must be positive and finite")
    require(type(report["web_initial_gzip_bytes"]) is int, "web_initial_gzip_bytes must be an integer")
    warm = report["kociemba_3x3"]
    fields(warm, WARM_EVIDENCE, "kociemba_3x3")
    require(all(type(warm[key]) is int and warm[key] == value for key, value in WARM_EVIDENCE.items()),
            "Kociemba requires seed 2026100709 and all 1,000 states at most 20 turns")
    checks = report["constitution_journey_checks"]
    fields(checks, JOURNEYS, "constitution_journey_checks")
    for name, check in checks.items():
        fields(check, ("status", "detail"), name)
        require(check["status"] in ("passed", "failed"), f"{name}: invalid status")
        require(isinstance(check["detail"], str) and check["detail"].strip(), f"{name}: missing detail")
    passed = report["constitution_journey_checks_passed"]
    require(type(passed) is int and passed == count_passed(checks), "journey count does not match statuses")


def decode_json(text):
    def unique_fields(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, f"duplicate JSON field {key!r}")
            result[key] = value
        return result

    return json.loads(text, object_pairs_hook=unique_fields)


def warm_metric(report):
    require(isinstance(report, dict) and type(report.get("seed")) is int and report["seed"] == SEED,
            "Kociemba benchmark reported the wrong seed")
    rows = report.get("samples")
    require(isinstance(rows, list) and len(rows) == STATES, "expected 1,000 Kociemba samples")
    timings = []
    for index, sample in enumerate(rows):
        require(isinstance(sample, dict) and type(sample.get("index")) is int and sample["index"] == index
                and type(sample.get("turns")) is int and 0 <= sample["turns"] <= 20
                and positive(sample.get("ms")), f"invalid Kociemba timing or turn count at state {index}")
        timings.append(sample["ms"])
    p99 = sorted(timings)[989]  # Nearest rank over the fixed 1,000-state population.
    require(positive(report.get("p99_ms")) and report["p99_ms"] == p99, "Kociemba p99 disagrees with samples")
    return p99


def nxn_metric(stdout):
    matches = re.findall(r"^5x5: (\d+) cases; moves mean (\d+\.\d+), max (\d+);", stdout, re.MULTILINE)
    require(len(matches) == 1, "expected one combined 5x5 oracle summary")
    cases, mean, maximum = matches[0]
    value = float(mean)
    require(int(cases) == NXN_CASES and positive(value) and value <= int(maximum),
            "expected a valid 5x5 mean from 200 replayed cases")
    return value


def gzip_metric(report):
    require(isinstance(report, dict) and isinstance(report.get("bytes"), dict), "missing release byte totals")
    value = report["bytes"].get("initialGzip")
    require(type(value) is int and value > 0, "expected positive integer initial gzip bytes")
    return value


def run(command, env=None, *, capture=False):
    result = subprocess.run(command, cwd=ROOT, env=env, text=True, check=False,
                            stdout=subprocess.PIPE if capture else None)
    if result.returncode:
        if result.stdout:
            print(result.stdout, end="", file=sys.stderr)
        raise ValueError(f"{shlex.join(command)} exited {result.returncode}")
    return result.stdout


def run_journeys(env):
    checks = {}
    for name, commands in JOURNEYS.items():
        try:
            for command in commands:
                run(command, env)
        except (OSError, ValueError) as error:
            checks[name] = {"status": "failed", "detail": str(error)}
        else:
            checks[name] = {"status": "passed", "detail": " and ".join(map(shlex.join, commands))}
        print(f"{name}: {checks[name]['status']} ({checks[name]['detail']})", flush=True)
    return checks


def toolchain(env):
    build = decode_json((SCRATCH / "wasm-build.json").read_text())
    require(isinstance(build, dict) and type(build.get("optimized")) is bool,
            "Wasm build report must declare optimization status")
    if env.get("CHROMIUM_PATH"):
        chromium = run((env["CHROMIUM_PATH"], "--version"), env, capture=True).strip()
    else:
        browsers = decode_json((ROOT / "web/node_modules/playwright-core/browsers.json").read_text())["browsers"]
        chromium = next(browser["browserVersion"] for browser in browsers
                        if browser["name"] == "chromium-headless-shell")
    return {
        "go": run(("go", "version"), env, capture=True).strip(),
        "node": run(("node", "--version"), env, capture=True).strip(),
        "python": sys.version.split()[0],
        "zlib": run(("node", "-p", "process.versions.zlib"), env, capture=True).strip(),
        "chromium": chromium,
        "wasm_optimized": build["optimized"],
    }


def clean_head():
    require(not run(("git", "status", "--porcelain", "--untracked-files=no"), capture=True),
            "commit tracked changes before measuring the scoreboard")
    return run(("git", "rev-parse", "HEAD"), capture=True).strip()


def collect():
    commit = clean_head()
    SCRATCH.mkdir(exist_ok=True)
    env = dict(os.environ, CUBE_CACHE_DIR=str(SCRATCH / "cube-cache"))
    env.setdefault("npm_config_cache", str(SCRATCH / "npm-cache"))
    env["CUBE_BIN"] = str(ROOT / "dist/cube")
    env.pop("CUBE_LARGE_TABLES", None)
    env.pop("PYTHONOPTIMIZE", None)  # The replay oracle uses assertions.
    build_env = dict(env, GOFLAGS=(env.get("GOFLAGS", "") + " -trimpath -buildvcs=false").strip())
    run(("make", "four-tables", "build", "web/node_modules/.cube-dependencies"), build_env)
    if not build_env.get("WEB_COORDINATES"):
        run(("go", "run", "-p", "2", "./tools/export-web-tables"), build_env)
    run(("make", "web-browser-pages"), build_env)
    tools = toolchain(env)

    with tempfile.TemporaryDirectory(prefix="scoreboard-", dir=SCRATCH) as directory:
        tail = Path(directory) / "warm.json"
        run(("go", "test", "-p", "2", "./internal/cube", "-run", "^TestCompactTailDistribution$",
             "-v", "-count=1", "-timeout=20m"), dict(env, CUBE_TAIL="1", CUBE_TAIL_JSON=str(tail)))
        p99 = warm_metric(decode_json(tail.read_text()))
    oracle = run(("python3", "test/nxn_oracle.py", "--sizes", "5"), env, capture=True)
    print(oracle, end="", flush=True)
    mean = nxn_metric(oracle)
    release = run(("node", "web/test/release-bytes.mjs", "dist/web"), env, capture=True)
    transfer = gzip_metric(decode_json(release))
    checks = run_journeys(env)
    require(commit == clean_head(), "HEAD changed during measurement")
    return {
        "version": 1,
        "commit": commit,
        "toolchain": tools,
        "kociemba_3x3_warm_p99_ms": p99,
        "kociemba_3x3": WARM_EVIDENCE.copy(),
        "nxn_5x5_mean_moves": mean,
        "web_initial_gzip_bytes": transfer,
        "constitution_journey_checks_passed": count_passed(checks),
        "constitution_journey_checks": checks,
    }


def check_baseline(report, contents):
    # A commit cannot contain its own hash. The baseline-only commit records
    # the measured parent, while Git verifies that every measured input matches.
    head = clean_head()
    path = BASELINE.as_posix()
    require(contents == run(("git", "show", f"{head}:{path}"), capture=True), "baseline must match the committed file")
    measured = report["commit"]
    run(("git", "merge-base", "--is-ancestor", measured, head))
    changed = run(("git", "diff", "--name-only", measured, head, "--", ".", f":(exclude){path}"), capture=True)
    require(not changed, "baseline is stale: tracked source differs from the measurement commit")
    print(f"Baseline measured {measured}; tracked source matches HEAD {head}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--output", type=Path, default=Path(".scratch/scoreboard.json"))
    mode.add_argument("--check", type=Path, help="validate a previously written scoreboard")
    options = parser.parse_args(argv)
    try:
        if options.check:
            contents = options.check.read_text()
            report = decode_json(contents)
            validate(report)
            if options.check.resolve() == ROOT / BASELINE:
                check_baseline(report, contents)
        else:
            report = collect()
            validate(report)
            options.output.parent.mkdir(parents=True, exist_ok=True)
            contents = json.dumps(report, indent=2, allow_nan=False) + "\n"
            with tempfile.TemporaryDirectory(prefix=".scoreboard-", dir=options.output.parent) as directory:
                pending = Path(directory) / "scoreboard.json"
                pending.write_text(contents)
                pending.replace(options.output)
            print(f"Scoreboard written to {options.output}")
        passed = report["constitution_journey_checks_passed"]
        print(f"Product journeys: {passed}/{len(JOURNEYS)} passed")
        return int(passed != len(JOURNEYS))
    except (OSError, ValueError) as error:
        print(f"scoreboard: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
