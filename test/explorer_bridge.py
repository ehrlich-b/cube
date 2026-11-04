#!/usr/bin/env python3
"""Frozen differential checker for tagged native/Wasm turns and the public API."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import re
import subprocess
import time

from explorer_coordinates import Coordinates, ORDER

ROOT = Path(__file__).resolve().parents[1]


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_equal(actual, expected, context):
    if actual != expected:
        raise AssertionError(context)


class Process:
    def __init__(self, command, log):
        self.log = log.open("w")
        self.process = subprocess.Popen(command, cwd=ROOT, stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=self.log, text=True)

    def call(self, request):
        self.process.stdin.write(json.dumps(request) + "\n")
        self.process.stdin.flush()
        result = self.process.stdout.readline()
        assert result, "driver exited before replying"
        return json.loads(result)

    def close(self):
        self.process.stdin.close()
        assert self.process.wait(timeout=30) == 0
        self.log.close()


def tokens(n):
    bases = []
    for face in "URFDLB":
        bases += [face, face + "w"]
        for depth in range(1, n + 1):
            bases += [str(depth) + face, str(depth) + face + "w"]
    bases += list("xyz") + (list("MES") if n % 2 else [])
    return [base + suffix for base in bases for suffix in ("", "'", "2")]


def flatten(state):
    return [color for face in ORDER for color in state["faces"][face]]


def canonical(sequence):
    return [re.sub(r"^1(?=[URFDLB](?:['2]|$))", "", token) for token in sequence.split()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--section", choices=["all", "permutations", "adapter", "controls", "replay"], default="all")
    parser.add_argument("--output", type=Path, default=ROOT.parent / "evidence/explorer-bridge")
    parser.add_argument("--packet", type=Path, action="append", default=[])
    args = parser.parse_args()
    output = args.output.resolve() / args.section
    assert not output.is_relative_to(ROOT), "evidence must be outside the checkout"
    output.mkdir(parents=True, exist_ok=True)
    lock = json.loads((ROOT / "test/explorer-bridge.lock.json").read_text())
    for name, sha in lock["sha256"].items():
        check_equal(digest(ROOT / name), sha, f"frozen checker changed: {name}")
    seeds = json.loads((ROOT / "test/explorer-bridge-seeds.json").read_text())
    receipt = {"version": 1, "head": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(),
               "section": args.section, "seeds": seeds, "frozenChecker": lock, "commands": [],
               "sourceHashes": {}, "permutations": [], "adapter": [], "controls": [], "packets": [], "replay": []}
    for directory in ("internal/cube", "internal/cfen", "internal/webapi", "cmd/cubewasm", "web", "test/bridgeprobe"):
        for path in sorted((ROOT / directory).glob("*")):
            if path.is_file() and path.suffix in (".go", ".js", ".html", ".css"):
                receipt["sourceHashes"][str(path.relative_to(ROOT))] = digest(path)

    def run(command, env=None):
        begun = time.monotonic()
        result = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, text=True)
        log = output / f"command-{len(receipt['commands'])}.log"
        log.write_text(result.stdout + result.stderr)
        receipt["commands"].append({"command": command, "exitCode": result.returncode,
                                    "seconds": time.monotonic()-begun, "log": str(log)})
        assert result.returncode == 0, log.read_text()

    run(["nice", "-n", "10", "go", "build", "-p", "2", "-o", str(output / "probe"), "./test/bridgeprobe"])
    run(["nice", "-n", "10", "go", "build", "-p", "2", "-o", str(output / "probe.wasm"), "./test/bridgeprobe"],
        {**os.environ, "GOOS": "js", "GOARCH": "wasm"})
    goroot = subprocess.check_output(["go", "env", "GOROOT"], text=True).strip()
    run(["nice", "-n", "10", "git", "diff", "--exit-code", "afd417c", "--", "internal/cube/tables"])
    receipt["tableHashes"] = {str(p.relative_to(ROOT)): digest(p) for p in sorted((ROOT / "internal/cube/tables").glob("*.bin.gz"))}
    receipt["toolchains"] = {"go": subprocess.check_output(["go", "version"], text=True).strip(),
                              "node": subprocess.check_output(["node", "--version"], text=True).strip()}
    native = Process([str(output / "probe")], output / "native.log")
    wasm = Process(["node", "web/test/bridge-driver.mjs", goroot + "/lib/wasm/wasm_exec.js",
                    str(output / "probe.wasm"), str(ROOT / "web/cube.wasm")], output / "wasm.log")

    def probe(runtime, request):
        return native.call(request) if runtime == "native" else wasm.call({"kind": "probe", "request": request})

    def api(request, ok=True):
        response = wasm.call({"kind": "api", "request": request})
        check_equal(response["ok"], ok, response)
        if "revision" in request:
            check_equal(response["revision"], request["revision"], "revision echo")
        return response["data"] if ok else response

    try:
        if args.section in ("all", "permutations"):
            rng = random.Random(seeds["permutationSeed"])
            for n in range(2, 21):
                geometry = Coordinates(n)
                labels = list(range(6*n*n))
                rng.shuffle(labels)
                colors = geometry.replay(geometry.home, " ".join(rng.choice(tokens(n)) for _ in range(seeds["replayTurns"])))
                input_cfen = geometry.cfen(colors)
                color_by_label = dict(zip(labels, colors))
                replay_hash = hashlib.sha256()
                cases = tokens(n)
                for token in cases:
                    expected = geometry.replay(labels, token)
                    for runtime in ("native", "wasm"):
                        actual = probe(runtime, {"size": n, "moves": token, "stickers": labels})
                        check_equal(actual["error"], "", (runtime, n, token))
                        check_equal(actual["stickers"], expected, (runtime, n, token, "full permutation"))
                        check_equal(actual["moves"], canonical(token), (runtime, n, token, "canonical notation"))
                    public = api({"op": "twist", "size": n, "cfen": input_cfen, "moves": token})
                    check_equal(flatten(public["state"]), [color_by_label[label] for label in expected],
                                (n, token, "production Wasm adapter every sticker"))
                    check_equal(public["moves"], canonical(token), (n, token, "public canonical notation"))
                    # Compare renderer selection for every class too, including fixed centers.
                    rendered = wasm.call({"kind": "geometry", "request": {"size": n, "moves": token}})
                    assert "error" not in rendered, rendered
                    parsed = re.fullmatch(r"([1-9][0-9]*)?([URFDLB]w?|[MESxyz])('|2)?", token)
                    base = parsed[2]
                    check_equal(rendered["base"], base, (n, token, "renderer base"))
                    if base in "xyzMES":
                        axis, sign = {"x": (0, 1), "y": (1, 1), "z": (2, 1),
                                      "M": (0, -1), "E": (1, -1), "S": (2, 1)}[base]
                        selected = [base in "xyz" or p[axis] == 0 for p, _ in geometry.addresses]
                    else:
                        axis, sign = {"R": (0, 1), "L": (0, -1), "U": (1, 1),
                                      "D": (1, -1), "F": (2, 1), "B": (2, -1)}[base[0]]
                        # Parse depth independently rather than trusting the renderer result.
                        number = re.match(r"\d+", token)
                        depth = int(number[0]) if number else (2 if "w" in token else 1)
                        boundary = n - 1 - 2*(depth-1)
                        selected = [(sign*p[axis] >= boundary if "w" in token else sign*p[axis] == boundary)
                                    for p, _ in geometry.addresses]
                    check_equal(rendered["positions"], selected, (n, token, "renderer selection"))
                    check_equal(rendered["axis"], axis, (n, token, "renderer axis"))
                    turns = 2 if token.endswith("2") else -1 if token.endswith("'") else 1
                    check_equal(rendered["angle"], sign * (-90 if axis == 1 else 90) * turns,
                                (n, token, "renderer sign"))
                    replay_hash.update(json.dumps(expected).encode())
                invalid = [f"{n+1}R", f"{n+1}Rw", "21R", "21Rw", "0R", "garbage"]
                if n % 2 == 0:
                    invalid += list("MES")
                for token in invalid:
                    for runtime in ("native", "wasm"):
                        for sequence in (token, "R U " + token):
                            actual = probe(runtime, {"size": n, "moves": sequence, "stickers": labels})
                            assert actual["error"], (runtime, n, token)
                            check_equal(actual["stickers"], labels, (runtime, n, token, "atomic invalid batch"))
                receipt["permutations"].append({"size": n, "cases": len(cases), "stickersPerCase": len(labels),
                                                "invalidCases": len(invalid)*4, "replaySha256": replay_hash.hexdigest(), "adapterInputCFEN": input_cfen})
                print(f"PASS {n}x{n}: {len(cases)} full native/Wasm permutations and renderer selections", flush=True)

        if args.section in ("all", "adapter", "replay"):
            rng = random.Random(seeds["stateSeed"])
            for n in range(2, 21):
                geometry = Coordinates(n)
                choices = tokens(n)
                moves = " ".join(rng.choice(choices) for _ in range(seeds["replayTurns"]))
                expected = geometry.replay(geometry.home, moves)
                start = geometry.cfen(expected)
                state = api({"op": "state", "size": n, "cfen": start, "revision": f"state-{n}"})["state"]
                check_equal(flatten(state), expected, (n, "all stickers retained"))
                replay = api({"op": "twist", "size": n, "moves": moves})["state"]
                check_equal(flatten(replay), expected, (n, "public API scramble replay"))
                check_equal(api({"op": "state", "cfen": state["cfen"]})["state"], state, (n, "CFEN round trip"))
                algorithm = [f"{n}R", f"{n}Rw'", "U2", "Fw", "x'"]
                frames = api({"op": "sequence", "cfen": start, "moves": " ".join(algorithm)})["frames"]
                for index, frame in enumerate(frames):
                    check_equal(flatten(frame), geometry.replay(expected, " ".join(algorithm[:index+1])), (n, index, "frame replay"))
                for invalid in ("R U 21R", "R U 21Rw", *(["R " + s for s in "MES"] if n % 2 == 0 else [])):
                    for op in ("twist", "sequence"):
                        api({"op": op, "cfen": start, "moves": invalid, "revision": "invalid"}, ok=False)
                        check_equal(api({"op": "state", "cfen": start})["state"], state, (n, "input preserved"))
                caps = wasm.call({"kind": "capabilities", "request": {"size": n}})
                check_equal(caps["solve"], n <= 7, (n, "solve capability"))
                check_equal(caps["find"], n == 3, (n, "find capability"))
                if n <= 7:
                    check_equal(api({"op": "solve", "size": n})["state"]["solved"], True, "supported cold solve")
                else:
                    for op in ("solve", "find"):
                        for cfen in (start, ""):
                            guard = wasm.call({"kind": "prepare", "request": {"op": op, "size": n, "cfen": cfen}})
                            assert guard["error"], guard
                            check_equal([guard["fetches"], guard["installs"], guard["solves"]], [0, 0, 0], (n, "no solve/table requests"))
                    api({"op": "solve", "size": n, "cfen": start}, ok=False)
                    api({"op": "solve", "size": n}, ok=False)
                receipt["adapter"].append({"size": n, "stickerCount": len(expected), "moves": moves,
                                           "inputCFEN": start, "outputCFEN": state["cfen"], "capabilities": caps})
                receipt["replay"].append({"size": n, "moves": algorithm, "frames": frames})
            for text in ("2", "10", "20"):
                check_equal(wasm.call({"kind": "size", "request": {"text": text}}), {"size": int(text)}, "session size")
            for text in ("0", "1", "21", "020", "2x", "Infinity"):
                assert "error" in wasm.call({"kind": "size", "request": {"text": text}})
            for token in ("1M", "2x", "Mw", "21R", "0R", "01R", "R2'", "R''"):
                assert "error" in wasm.call({"kind": "geometry", "request": {"size": 20, "moves": token}})
                api({"op": "twist", "size": 20, "moves": token}, ok=False)
            for face in ("Y401", "Y0400", "Y0", "Y999999999999999999999999", "Y400Y1"):
                api({"op": "state", "cfen": "YB|" + "/".join([face]*6)}, ok=False)
            print("PASS public adapter: all 2400 stickers, frame replay, revisions and zero unsupported solve/table requests", flush=True)

        if args.section in ("all", "controls"):
            geometry = Coordinates(20)
            labels = list(range(2400))
            for runtime in ("native", "wasm"):
                for name, actual_moves, expected_moves in (("wrong-layer", "9R", "10R"), ("sign", "10R'", "10R"),
                                                          ("partial-mutation", "R", "")):
                    actual = probe(runtime, {"size": 20, "moves": actual_moves, "stickers": labels})
                    expected = geometry.replay(labels, expected_moves)
                    try:
                        check_equal(actual["stickers"], expected, name)
                    except AssertionError:
                        receipt["controls"].append({"runtime": runtime, "name": name, "rejected": True,
                            "actualMoves": actual_moves, "expectedMoves": expected_moves,
                            "differentStickers": sum(a != b for a, b in zip(actual["stickers"], expected))})
                    else:
                        raise AssertionError(f"negative control survived: {runtime} {name}")
                atomic = probe(runtime, {"size": 20, "moves": "R 21R", "stickers": labels})
                assert atomic["error"]
                check_equal(atomic["stickers"], labels, "unmodified invalid batch")
            assert len(args.packet) <= seeds["packetLimit"], "at most six packets"
            fingerprints = set()
            for path in args.packet:
                packet = json.loads(path.read_text())
                assert set(packet) == {"version", "id", "family", "cases"} and packet["version"] == 1
                assert packet["family"] in ("turns", "adapter", "sessions", "input", "release")
                cases = packet["cases"]
                assert isinstance(cases, list) and 0 < len(cases) <= 1000
                normalized = sorted({json.dumps({"size": case["size"], "moves": canonical(case["moves"])}, sort_keys=True) for case in cases})
                fingerprint = hashlib.sha256(json.dumps(normalized).encode()).hexdigest()
                assert fingerprint not in fingerprints, "duplicate packet"
                fingerprints.add(fingerprint)
                for case in cases:
                    assert set(case) == {"size", "moves"} and 2 <= case["size"] <= 20
                    g = Coordinates(case["size"])
                    source = list(range(6*g.n*g.n))
                    try:
                        expected = g.replay(source, case["moves"])
                        valid = True
                    except ValueError:
                        expected, valid = source, False
                    for runtime in ("native", "wasm"):
                        actual = probe(runtime, case)
                        check_equal(not bool(actual["error"]), valid, (path.name, case, "validation"))
                        check_equal(actual["stickers"], expected, (path.name, case, "stickers"))
                receipt["packets"].append({"id": packet["id"], "sha256": digest(path), "caseSha256": fingerprint,
                                            "cases": len(cases), "checkerVerdict": "pass"})
            print(f"PASS six independent mutation controls; {len(args.packet)} supplied packets admitted", flush=True)
    finally:
        native.close()
        wasm.close()
    receipt["artifacts"] = {name: digest(output / name) for name in ("probe", "probe.wasm")}
    receipt["artifacts"]["productionWasm"] = digest(ROOT / "web/cube.wasm")
    (output / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(f"Evidence: {output / 'receipt.json'}", flush=True)


if __name__ == "__main__":
    main()
