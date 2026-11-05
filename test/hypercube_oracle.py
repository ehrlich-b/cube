"""Independent sticker-center oracle, pinned legacy mappings and shallow solves.

Only the line-oriented test probe invokes Go. Geometry, notation, permutations,
CFEN hashes and the shallow search below are implemented with Python's stdlib.
"""
import argparse
import runpy
import sys
import pathlib

if "--solve" in sys.argv:
    runpy.run_path(str(pathlib.Path(__file__).with_name("hypercube_solver_oracle.py")), run_name="__main__")
import hashlib
import itertools
import json
import pathlib
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
AXES = "XYZWVUT"
PAIRS = [(4, n) for n in range(2, 10)] + [(5, n) for n in range(2, 8)] + [(6, 3), (7, 3)]


def slots(d, n):
    result = []
    for axis in range(d):
        tangent = [a for a in range(d) if a != axis]
        for sign in (-1, 1):
            for values in itertools.product(range(1-n, n, 2), repeat=d-1):
                point = [0] * d
                point[axis] = sign * n
                for a, v in zip(tangent, values):
                    point[a] = v
                result.append(tuple(point))
    return result


def decode(token, n):
    selector, rotation = token.split(":")
    axis = AXES.index(selector[0])
    a, b = map(AXES.index, rotation[:2])
    turns = 2 if rotation.endswith("2") else -1 if rotation.endswith("'") else 1
    if selector[1] == "[":
        layers = set(map(int, selector[2:-1].split(",")))
    else:
        layers = {n-1 if selector[1] == "+" else 0}
    return axis, layers, a, b, turns


def replay(d, n, moves, initial=None, mutation=None):
    points = slots(d, n)
    labels = dict(zip(points, range(len(points)) if initial is None else initial))
    for token in moves:
        axis, layers, a, b, turns = decode(token, n)
        if mutation == "wrong-sign":
            turns = -turns
        if mutation == "wrong-slice":
            layers = {(i+1) % n for i in layers}
        next_labels = {}
        for index, (point, label) in enumerate(labels.items()):
            coordinate = point[axis]
            if abs(coordinate) == n:
                coordinate = (n-1) if coordinate > 0 else (1-n)
            layer = (coordinate+n-1)//2
            moved = list(point)
            if layer in layers and not (mutation == "partial-mutation" and index % 2):
                z = complex(point[a], point[b]) * (1j ** turns)
                moved[a], moved[b] = round(z.real), round(z.imag)
            next_labels[tuple(moved)] = label
        labels = next_labels
    # Missing destinations in a partial-mutation control are explicit bad IDs.
    return [labels.get(point, -1) for point in points]


def base36(value):
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    if value == 0:
        return "0"
    text = ""
    while value:
        value, remainder = divmod(value, 36)
        text = digits[remainder] + text
    return text


def cfen(d, n, ids):
    return f"H{d}|{n}|" + ".".join(map(base36, ids))


def verify(state, d, n, expected):
    assert state["dimension"] == d and state["size"] == n
    assert state["ids"] == expected, "sticker permutation differs"
    assert state["cfen"] == cfen(d, n, expected), "CFEN differs"
    assert state["hash"] == hashlib.sha256(state["cfen"].encode()).hexdigest()
    assert state["pieces"] == n**d - (n-2)**d
    assert len(state["ids"]) == 2*d*n**(d-1)
    assert state["solved"] == (expected == list(range(len(expected))))
    actual_points = []
    for slot in state["slots"]:
        point = slot["position"][:]
        assert len(point) == d and len(slot["normal"]) == d
        normal_axis = next(i for i, x in enumerate(slot["normal"]) if x)
        point[normal_axis] += slot["normal"][normal_axis]
        assert slot["cell"] == 2*normal_axis + int(slot["normal"][normal_axis] > 0)
        actual_points.append(tuple(point))
    assert actual_points == slots(d, n), "slot geometry differs"


def solve_shallow(d, n, ids, generators, depth):
    """Bounded breadth-first search on independently generated permutations."""
    identity = tuple(range(len(ids)))
    permutations = [replay(d, n, [move]) for move in generators]
    frontier = [(tuple(ids), [])]
    seen = {tuple(ids)}
    for level in range(depth+1):
        following = []
        for state, solution in frontier:
            if state == identity:
                return solution
            if level == depth:
                continue
            for move, perm in zip(generators, permutations):
                after = tuple(state[source] for source in perm)
                if after not in seen:
                    seen.add(after)
                    following.append((after, solution+[move]))
        frontier = following
    raise AssertionError("shallow fixture has no solution within its declared depth")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=pathlib.Path)
    parser.add_argument("--wasm", action="store_true", help="also compare prepared browser Wasm for legacy states")
    args = parser.parse_args()
    out = args.output.resolve()
    assert out != ROOT and not out.is_relative_to(ROOT)
    out.mkdir(parents=True, exist_ok=True)
    subprocess.run(["go", "build", "-p", "2", "-o", str(out/"hyperprobe"), "./test/hyperprobe"], cwd=ROOT, check=True)
    checks, wasm_requests, native_states = [], [], []
    process = subprocess.Popen([str(out/"hyperprobe")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def call(d, n, moves, source=""):
        request = {"dimension": d, "size": n, "moves": " ".join(moves), "cfen": source}
        process.stdin.write(json.dumps(request)+"\n")
        process.stdin.flush()
        line = process.stdout.readline()
        assert line, "native probe exited unexpectedly"
        actual = json.loads(line)
        if args.wasm and d == 4 and n in (2, 3) and not source:
            wasm_requests.append(dict(request, op="twist"))
            native_states.append(actual)
        return actual

    try:
        prior = json.loads((ROOT/"test/fixtures/hypercube-prior-art.json").read_text())
        assert prior["commit"] == "6e0a75c2789e4bcde961c00e4096e178e479f035"
        sequences = json.loads((ROOT/"test/fixtures/hypercube-sequences.json").read_text())
        legacy = json.loads((ROOT/"test/fixtures/hypercube-legacy-hashes.json").read_text())
        for fixture in prior["puzzles"]:
            n = fixture["size"]
            canonical = slots(4, n)
            index = {p: i for i, p in enumerate(canonical)}
            mapping = []
            for q in fixture["coordinates"]:
                v, normal = q[:4], q[4:]
                a = next(i for i, x in enumerate(normal) if x)
                v[a] = normal[a]*n
                mapping.append(index[tuple(v)])
            assert sorted(mapping) == list(range(len(canonical)))
            for move in fixture["moves"]:
                actual = call(4, n, [move["token"]])
                verify(actual, 4, n, replay(4, n, [move["token"]]))
                for dest, src in enumerate(move["permutation"]):
                    assert actual["ids"][mapping[dest]] == mapping[src]
            for axis in range(4):
                tangent = [a for a in AXES[:4] if a != AXES[axis]]
                for sign, (a, b), suffix in itertools.product("-+", itertools.combinations(tangent, 2), ("", "'", "2")):
                    token = AXES[axis]+sign+":"+a+b+suffix
                    verify(call(4, n, [token]), 4, n, replay(4, n, [token]))
            for sequence in sequences:
                verify(call(4, n, sequence["moves"]), 4, n, replay(4, n, sequence["moves"]))
            checks.append({"dimension": 4, "size": n, "prior_art_mappings": len(fixture["moves"]), "legacy_sequences": len(sequences), "exhaustive_turns": 72})
        for fixture in legacy:
            actual = call(4, fixture["size"], fixture["moves"].split())
            assert actual["hash"] == fixture["hash"], "legacy state hash changed"
        for d, n in PAIRS:
            moves = ["X+:YZ", "X[1]:YZ'", "X[0,1]:YZ2", AXES[d-1]+"-:XY", f"X[0,{n-1}]:ZW", "X+:"+AXES[d-2]+AXES[d-1], "Y[0,1]:X"+AXES[d-1]+"'" ]
            actual = call(d, n, moves)
            verify(actual, d, n, replay(d, n, moves))
            restored = call(d, n, [], actual["cfen"])
            assert actual == restored
            controls = []
            control = call(d, n, ["X+:YZ"])
            for mutation in ("wrong-sign", "wrong-slice", "partial-mutation"):
                try:
                    verify(control, d, n, replay(d, n, ["X+:YZ"], mutation=mutation))
                except AssertionError:
                    controls.append(mutation)
                else:
                    raise AssertionError(f"undetected {mutation} control")
            checks.append({"dimension": d, "size": n, "pieces": actual["pieces"], "stickers": len(actual["ids"]), "layer_set_roundtrip": True, "rejected_controls": controls})
        shallow = json.loads((ROOT/"test/fixtures/hypercube-shallow.json").read_text())
        assert shallow["source_commit"] == "3269c0031ee2327aa62ba903799377d44203bf02"
        assert shallow["seed"] == 0x4c0be and len(shallow["states"]) == 10
        for fixture in shallow["states"]:
            d, n, moves = fixture["dimension"], fixture["size"], fixture["moves"]
            actual = call(d, n, moves)
            expected = replay(d, n, moves)
            verify(actual, d, n, expected)
            assert actual["hash"] == fixture["hash"], "fixture identity changed"
            solution = solve_shallow(d, n, expected, shallow["generators"], fixture["depth"])
            solved = call(d, n, solution, actual["cfen"])
            verify(solved, d, n, list(range(len(expected))))
            checks.append({"fixture": fixture["id"], "scramble": moves, "hash": actual["hash"], "solution": solution, "shallow_solved": True})
    finally:
        process.stdin.close()
        process.stdout.close()
        assert process.wait() == 0
    if args.wasm:
        wasm = json.loads(subprocess.check_output(["node", "scripts/check_p0_wasm.cjs"], input=json.dumps(wasm_requests), cwd=ROOT, text=True))
        assert len(wasm) == len(native_states)
        for actual, expected in zip(wasm, native_states):
            assert actual["ok"] and actual["data"]["state"] == expected, "native/Wasm full snapshot differs"
        checks.append({"native_wasm_complete_snapshots": len(wasm)})
    report = {"source": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip(), "prior_art_commit": prior["commit"], "checks": checks, "full_run": "DEFERRED", "not_before": "2026-11-06T23:27:00Z"}
    (out/"oracle.json").write_text(json.dumps(report, indent=2)+"\n")
    print("PASS: independent ND layer sets, pinned legacy mappings/hashes, 48 negative controls, 10 shallow solver states")
    print("DEFERRED: 10000 traces per supported pair and <=1ms benchmark verdict")


if __name__ == "__main__":
    main()
