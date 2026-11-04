#!/usr/bin/env python3
"""Shortest restricted-alphabet fixtures, replayed with independent 3D geometry."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import time

from first_layer_oracle import cfen, fresh, physical_sequence

FIXTURES = [
    ("U perm", "M2 U M U2 M' U M2", "M M2 M' U U2 U'", 7),
    ("H perm", "M2 U M2 U2 M2 U M2", "M M2 M' U U2 U'", 7),
    ("Z perm", "M2 U M2 U M' U2 M2 U2 M'", "M M2 M' U U2 U'", 9),
    ("sune", "R U R' U R U2 R'", "R R2 R' U U2 U'", 7),
    ("14-move R,U,F", "R U F R2 U' F2 R' U2 F' R U' F R2 U",
     "R R2 R' U U2 U' F F2 F'", 14),
]


def search(binary, start, alphabet, depth, budget, solved=False):
    command = (["find", "sequence", ""] if solved else
               ["find", "--target", cfen(fresh())])
    result = subprocess.run(
        [str(binary), *command, "--start", cfen(start),
         "--moves", alphabet, "--max-moves", str(depth)],
        text=True, capture_output=True, timeout=budget, check=True)
    match = re.search(r"^1\. (.*?) \((\d+) moves", result.stdout, re.M)
    if match:
        answer, length = match.group(1), int(match.group(2))
        assert len(answer.split()) == length, result.stdout
        assert set(answer.split()) <= set(alphabet.split()), result.stdout
        return answer
    assert "No sequences found" in result.stdout or "No solutions found" in result.stdout, result.stdout
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path, default=Path("dist/cube"))
    args = parser.parse_args()
    binary = args.binary.resolve()
    for name, scramble, alphabet, limit in FIXTURES:
        start = physical_sequence(fresh(), scramble)
        began = time.monotonic()
        budget = 60 if limit == 14 else 10
        answer = search(binary, start, alphabet, limit, budget)
        assert answer is not None, name
        elapsed = time.monotonic() - began
        assert physical_sequence(start, answer) == fresh(), (name, answer)
        length = len(answer.split())
        # Iterative deepening proves every lower depth failed. Repeat at n-1
        # through the public CLI to make its shortestness contract observable.
        shorter = search(binary, start, alphabet, length - 1, budget)
        assert shorter is None, (name, shorter)
        solved_answer = search(binary, start, alphabet, limit, budget, solved=True)
        assert solved_answer is not None and len(solved_answer.split()) == length, name
        endpoint = physical_sequence(start, solved_answer)
        assert all(len({sticker for row in face for sticker in row}) == 1
                   for face in endpoint), (name, solved_answer)
        assert search(binary, start, alphabet, length - 1, budget, solved=True) is None
        total = time.monotonic() - began
        assert elapsed <= budget and (limit == 14 or total <= budget), (name, total)
        print(json.dumps(dict(fixture=name, input=scramble, alphabet=alphabet,
                              shortest=length, answer=answer, solved_answer=solved_answer,
                              search_seconds=elapsed,
                              proof_seconds=total, independent_replay=True)), flush=True)


if __name__ == "__main__":
    main()
