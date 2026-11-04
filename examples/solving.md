# Solving 2×2 through 7×7

Run from the repository root after `make build`. The default full solver supports
**2×2 through 7×7**; beginner, CFOP, optimal search and lessons support **3×3 only**.
The quoted moves describe a scramble applied to a solved cube;
for an already scrambled physical cube, provide its observed state with
`--start`. A new random scramble describes a different cube.

## Inspect moves, then solve

```sh
./dist/cube twist "R U R' U'" --color
./dist/cube solve "R U R' U'" --headless
```

Face turns are clockwise when looking directly at that face. An apostrophe
reverses the turn; `2` means a half turn. Keep spaces between moves.

The default method is Kociemba, a two-phase solver. It returns verified moves;
default 3×3 solves keep searching until they find at most 20 face turns, even
past the former one-second budget. It does not promise a shortest solution.
With explicit `--time-limit` or `--target-length` flags, the search honors a hard
deadline and errors unless it has a solution within `max(20, target)` face turns.
A target below 20 is a stopping goal; expiry can return a ≤20 incumbent.
Table setup is separate from that search deadline. Beginner uses layer-by-layer move
groups. CFOP prints Cross, F2L, OLL and PLL checkpoints with database case names.

```sh
./dist/cube solve "R U F2 L' B" --method kociemba --headless
./dist/cube solve "R U F2 L' B" --method beginner --headless
./dist/cube solve "R U F2 L' B" --method cfop
```

Return the final solved state instead of moves:

```sh
./dist/cube solve "R U F2 L' B" --cfen --headless
```

```text cube-output
YB|Y9/R9/B9/W9/O9/G9
```

## Learn or stop after the white layer

For a complete physical-cube walkthrough, follow
[the beginner lesson](./beginner.md). Its interactive mode waits for your
checkpoint confirmations and can record actual moves and recover mistakes.

```sh
./dist/cube learn "R U F2 L' B" --interactive --color
./dist/cube solve "R U F2 L' B" --goal first-layer --headless
```

`--goal first-layer` solves only the white cross and white corners; the other
layers can remain scrambled. See [the white-layer guide](./first-layer.md).

## Solve other sizes

For 4×4 through 7×7, reduction solves centers and pairs every edge orbit, then
finishes through the public 3×3 Kociemba solver. Odd fixed centers determine
the cube's orientation. The 2×2 uses the same solver's corners path.

On 4×4, small searches build opposite center blocks using coordinates for
four centers of one color. On 5×5, search first groups opposite colors into
blocks, then splits those blocks into face bars. Eight-center membership
pattern databases guide both center orbits; duplicate grouped states ignore
color order within the blocks. Side grouping also chooses even wing parity,
avoiding a separate correction. Half-slice turns preserve the grouped blocks
while bars are completed. These pattern databases are built in memory and optionally reused from a
validated disposable cache; they are absent from source assets. On 6×6/7×7, bar
commutators place several center rows together. Color-based three-piece cycles
finish incomplete blocks without assigning unnecessary labels to centers.

Edges use [slice–extract–restore pairing](https://speedcubing.com/chris/4speedsolve21.html)
and slice–flip–slice for the last pairs. The 5×5 search also transfers
both wing rows together and keeps free slices open across several
extractions, sharing the opening and restoration turns. A two-turn outer
setup search chooses
useful pairings; pure wing cycles finish remaining cases while preserving
centers and earlier edge orbits. Even cubes keep naturally paired edges rather
than sending every wing to a predetermined slot. Fifteen-turn OLL correction
and a half-width PLL algorithm make that reduced edge state legal; later
orbits match it. Odd cubes pair their wings to the central edges. Adjacent
turns on one physical axis are canceled and packed into wide blocks.

On 4×4, three center orders are compared through the end of edge pairing:
U/D then L/R, U/D then F/B, and the original single-face-first order. The
shortest complete reduction proceeds to the common 3×3 finish. Candidates count
the emitted moves packed within each stage, including parity correction; turns
cannot cancel across checkpoint boundaries. Packed wing
pair scores keep that comparison inexpensive. On 5×5, two side-center orders
share a joint U/D prefix. Block searches use a bounded beam of 8,192 states,
with constructive color cycles available when a stage cannot finish. Center
cycles on both sizes reuse the existing setup
trees in all 24 spatial frames; face renaming emits actual turns without adding
grip rotations. Each selected cycle has an exhaustively replayed witness.

The full sequence is verified on the original cube. Solutions are not promised
to be optimal. `--time-limit` and `--target-length` control the final 3×3 search;
the reduction happens first.

```sh
./dist/cube solve "R U R' U'" --dimension 2 --headless
./dist/cube solve "Rw U2 Rw'" --dimension 4 --headless
./dist/cube solve "2R 3L' Uw2" --dimension 5 --headless
```

```sh
./dist/cube solve "2R 3U Fw" --dimension 6 --cfen
```

```text cube-output
YB|Y36/R36/B36/W36/O36/G36
```

```sh
./dist/cube solve "M E S x Rw" --dimension 7 --cfen
```

```text cube-output
YB|Y49/R49/B49/W49/O49/G49
```

The two even-cube parity cases also solve completely:

```sh
./dist/cube solve "2R2 B2 U2 2L U2 2R' U2 2R U2 F2 2R F2 2L' B2 2R2" --dimension 4 --headless
./dist/cube solve "2R2 U2 2R2 Uw2 2R2 Uw2" --dimension 4 --headless
```

For a terminal playback of uniform fixture 24, build the CLI and run
`python3 test/reduction_demo.py --size 5 --interactive`. Enter advances a turn,
`p` steps back, and a turn number jumps directly to that state. Add
`--baseline ../baseline/dist/cube` to print and independently replay the old
sequence alongside the candidate. Without `--interactive`, it prints five cube
nets suitable for a terminal capture. Use size 4 for the smaller cube.

The historical README comparison measures source `7d64b34`, which packed
across stage boundaries. Current 4×4/5×5 output preserves checkpoints and needs
a fresh comparison. Build the untouched reference separately, then compare both
executables with
`make test-paired-reduction BASELINE_BINARY=../baseline/dist/cube`. The paired
gate uses the unchanged oracle's 100 uniform states and 100 scrambles for each
of sizes 2/4/5/6/7. It alternates executable order, warms table caches before
measurement, and creates a fresh CLI process for every solve. Its JSON receipt
records every input, solution and duration; 4×4 and 5×5 must each improve both
move means by at least 10%, with at most 10% fresh-process latency regression.
It also replays isolated and combined parity in every one of the 24 grips and
retains the ordinary 2×2/6×6/7×7 gates. The receipt defaults to
`.scratch/reduction-paired.json`; `--output` selects a different path.

Use `--dimension N --start "YB|..."` for an observed NxN state. The CFEN must
contain exactly N² concrete stickers per face; wildcards are search patterns.
An optional scramble is applied after that saved state, as for 3×3 solving.

`make test-nxn` independently samples and replays 100 uniform legal states and
100 uniform-move scrambles per size in fresh CLI processes. It also checks all
24 grips, isolated/combined OLL and PLL parity, printed step counts and final
CFEN. The table retains the 2026-10-08 Mac background-QoS measurements for
sizes 2, 4, 6 and 7, over 200 cases per size (100 uniform). The updated 5×5
row measures 10 uniform states and 10 scrambles on 2026-11-04, on a 16-core,
15.2 GiB Linux system using `nice -n 10`; the uniform column covers its
10 uniform states. Every fresh 5×5 process finished below one second.
This fragment measures no tail percentile; a 200-state measurement remains
to be done. Reproduce it with `make test-nxn NXN_CASES=10`.

| Size | Mean / max moves | Uniform mean / max | Fresh process mean / max |
|---|---:|---:|---:|
| 2×2 | 18.79 / 20 | 18.66 / 20 | 56.63 / 119.07 ms |
| 4×4 | 92.72 / 128 | 92.16 / 115 | 138.46 / 286.04 ms |
| 5×5 | 113.45 / 125 | 113.80 / 121 | 557.81 / 654.75 ms |
| 6×6 | 457.31 / 522 | 452.05 / 508 | 172.16 / 462.87 ms |
| 7×7 | 638.53 / 712 | 640.83 / 712 | 162.76 / 369.73 ms |

Outer, numbered-slice, wide and half turns, and grip rotations each count once. Times
include startup, decoding embedded reduction tables and loading already
populated coordinate disk caches. Native 4–7 solves load the 3×3 cache alongside
reduction; native 2×2 uses an optional 5.54 MB cache of the same tables with
stored gzip blocks to avoid repeated inflation. Its first use creates the
cache, and unavailable or corrupt caches fall back to the compact asset.
The search order and answers are unchanged. These are sample results, not
worst-case guarantees. The oracle
fails if the combined or uniform mean moves for any size exceeds its
documented value by more than 5%, and requires both documentation tables
to agree. The 2×2 fresh-process mean also has a budget of
**max(120 ms, 75% of the same-run compact 3×3 reference mean)**. Twenty short
3×3 solves are interleaved to scale the budget on busy machines; isolated
maxima do not gate the mean. Profiling put 68% of cold 2×2 CPU in gzip
inflation; before/after process mean/max was **147.37 / 363.01 ms** versus
**56.63 / 119.07 ms**, with every seeded move sequence preserved. An empty-cache
first solve took **247.44 ms**, with **8,876,323 total cache bytes**.

See [advanced examples](./advanced.md) for CFEN verification and bounded search,
and [algorithm lookup](./algorithms.md) for stored case IDs.
