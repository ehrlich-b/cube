"""Replay the consumer's results using the independent physical geometry oracle."""
import sys
import re
from pathlib import Path
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import first_layer_oracle as physical

scramble, start, solution, final = sys.argv[1:]
state = physical.physical_sequence(physical.fresh(), scramble)
assert physical.cfen(state) == start
state = physical.physical_sequence(state, solution)
assert all(color == face[1][1] for face in state for row in face for color in row)
expanded = re.sub(r"([WYROGB])(\d+)", lambda m: m[1] * int(m[2]), final)
assert physical.cfen(state) == expanded, (physical.cfen(state), final)
print(f"{scramble}: {solution} -> {final}")
