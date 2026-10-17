#!/usr/bin/env python3
"""Solve and physically replay the three highest-work states from a timing JSON."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True
import first_layer_oracle as physical


def render(state):
    for row in state[4]:
        print("        " + " ".join(row))
    for row in range(3):
        print("  ".join(" ".join(state[f][row]) for f in (2, 0, 3, 1)))
    for row in state[5]:
        print("        " + " ".join(row))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--binary", type=Path,
                        default=Path(__file__).resolve().parents[1]/"dist"/"cube")
    parser.add_argument("--interactive", action="store_true",
                        help="press Enter to apply each face turn; q exits")
    args = parser.parse_args()
    data = json.loads(args.report.read_text())
    for sample in sorted(data["samples"], key=lambda row: row["nodes"], reverse=True)[:3]:
        print(f"\nUniform state {sample['index']}: {sample['nodes']:,} DFS operations; "
              f"recorded warm solve {sample['ms']:.2f} ms")
        print("CFEN:", sample["cfen"])
        state = physical.decode(sample["cfen"])
        render(state)
        moves = subprocess.check_output([str(args.binary.resolve()), "solve", "--start",
                                         sample["cfen"], "--headless"], text=True).strip()
        assert len(moves.split()) <= 20
        print(f"Solution ({len(moves.split())} turns): {moves}")
        for index, move in enumerate(moves.split(), 1):
            if args.interactive and input(f"Enter for turn {index}: {move} (q quits) ").lower() == "q":
                return
            state = physical.physical_move(state, move)
            if args.interactive:
                render(state)
        assert all(value == face[1][1] for face in state for row in face for value in row)
        if not args.interactive:
            render(state)
        print("Physical sticker replay: SOLVED")


if __name__ == "__main__":
    main()
