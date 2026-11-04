#!/usr/bin/env python3
"""Search witnesses checked with independent sticker geometry."""
import re
import subprocess
import tempfile
import time
from pathlib import Path
from nxn_oracle import Geometry

root = Path(__file__).resolve().parents[1]
cases = [
    (4, "2R2 U2 2R2 Uw2 2R2 Uw2", "2R2 U2 Uw2", 6, "parity"),
    (4, "R 2U R' 2D R 2U' R' 2D'", "R R' 2U 2U' 2D 2D'", 8, "center"),
    (5, "R U R' 2U R U' R' 2U'", "R R' U U' 2U 2U'", 8, "wing"),
]
with tempfile.TemporaryDirectory() as tmp:
    binary = str(Path(tmp) / "cube")
    subprocess.run(["go", "build", "-p", "2", "-o", binary, "./cmd/cube"], cwd=root, check=True)
    for n, witness, alphabet, depth, name in cases:
        geometry = Geometry(n)
        target = geometry.replay(geometry.home, witness)
        args = [binary, "find", "--dimension", str(n), "--target", geometry.cfen(target),
                "--moves", alphabet, "--max-moves", str(depth)]
        start = time.monotonic()
        output = subprocess.check_output(args, cwd=root, text=True)
        elapsed = time.monotonic() - start
        match = re.search(r"^1\. (.*?) \((\d+) moves", output, re.M)
        assert match, output
        solution, count = match.group(1), int(match.group(2))
        assert count <= depth and geometry.replay(geometry.home, solution) == target, output
        labelled = geometry.replay(list(range(6*n*n)), solution)
        changed = [i for i, value in enumerate(labelled) if i != value]
        counts = {k: 0 for k in (1, 2, 3)}
        for i in changed:
            counts[sum(pos == geometry.addresses[i][0] for pos, _ in geometry.addresses)] += 1
        if name == "center": assert counts == {1: 3, 2: 0, 3: 0}, (solution, counts)
        if name == "wing": assert counts == {1: 0, 2: 6, 3: 0}, (solution, counts)
        if name == "parity":
            assert count == 6, output
            args[-1] = "5"
            assert "No sequences found" in subprocess.check_output(args, cwd=root, text=True)
        print(f"{n}x{n} {name}: {solution} ({count} moves, {elapsed:.3f} s), independent replay passed")
