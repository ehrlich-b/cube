# Cube — a CLI Rubik's Cube Toolkit

A Go command-line toolkit for Rubik's cubes: a correct NxNxN move engine, full WCA
move notation, a CFEN state/pattern language with verification, move optimization,
and shortest-sequence pattern search.

> **Honest status:** the move engine, verification, optimization, and search all work
> and are covered by tests. **Kociemba solves a complete 3×3 by default.** The
> complete beginner solver and [lesson](./examples/beginner.md) remain available.
> CFOP solves a complete 3×3 with named stage playback. **Dimensions 2–7 now solve
> completely:** 4–7 use center/edge reduction with parity correction, then Kociemba.

## Try it

[Cube](https://cube.ehrlich.dev) is live; its [release receipt](https://cube.ehrlich.dev/release.json)
identifies the installed source and assets. The browser
release lets you turn, scramble and solve cubes from 2×2 through 7×7,
with step playback; the 3×3 also has an interactive 3D view.
Explore 2×2 through 20×20 cubes and the 2⁴ and 3⁴ hypercubes. Solving is available for 2×2 through 7×7 and for both 4D puzzles.
Beginner offers a complete guided walkthrough; CFOP and Roux offer independent browser practice cases.
The numbered layer rail, magnifier and `make test-explorer-input` gate exist in main.
Physical-device timings and full explorer release acceptance remain open.

To run it locally, build with `make web-pages`, then serve `dist/web` with a
static file server, for example `python3 -m http.server 8000 --directory dist/web`.

## Status

**Works today**
- `cube learn` — a complete layer-by-layer 3×3 solve, with checkpoints, orientation
  guidance and interactive recovery (`next`, `moves`, `undo`, `reset`, saved CFEN)
- `cube solve` — complete 3×3 Kociemba solution; `--method beginner` retains
  the beginner solver; `--method cfop` solves Cross, F2L, OLL and PLL with case names.
  `--algorithm` remains a supported alias
- `cube solve --dimension N` — complete 2×2 through 7×7 solutions; 2×2 uses the
  3×3 corners path, 4–7 reduce centers and edges, including both even-cube parities
- `cube solve --optimal --time-limit 1s` — shortest face-turn solution if proved
  before the deadline; an explicit error if the search times out
- `--goal first-layer` retains the explicit white-layer sublesson
- Physical 3×3 state validation: color counts, centers, cubie identity, flips, twists, parity
- NxNxN move engine (2x2 through large N), all WCA notation, whole-cube rotations
- `cube twist` — apply moves, render the cube (ASCII / colored / Unicode)
- `cube verify` — check an algorithm against CFEN start/target states (wildcards supported)
- `cube optimize` — cancel/merge moves (`R R R` → `R'`)
- `cube find` — IDA* with cubie coordinates and admissible pruning tables for
  exact/wildcard 3×3 targets; sticker BFS for other dimensions or move alphabets
- CFEN search targets and concrete start states, restricted `--moves`, and
  checkerboard/cross patterns; returns one shortest sequence
- `cube lookup`, `cube show`, the CFEN utility commands, and the `verify-*` database tools

**Not implemented yet**
- CFOP color neutrality, extended cross and F2L look-ahead remain future work.
- Full solving above dimension 7 is unsupported. Big-cube solutions prioritize
  correctness and currently use hundreds or thousands of slice turns.
- The dump contains incorrect descriptions and missing cases; quarantined rows need
  curation, and some OLL/PLL cases use multiple verified database algorithms.
- Optimal search is exponential on deep states; wildcard heuristics are weaker
  than exact-state heuristics. Use Kociemba for general scramble solving.

Native measurements use **1,000 uniform legal states in one process**, seed
`2026100709`, one search thread, Go 1.26.2 and Mac background QoS
(`taskpolicy -b nice -n 15`). Every answer is replayed against the original
stickers and the input is checked for mutation. `make test-kociemba` gates
**100% at ≤20 turns, warm mean <50 ms and p99 <250 ms**, runs a first-ever plain
solve in a fresh process with an empty cache (**≤1 second and ≤10,000,000 cache
bytes**), and independently constructs/replays 200 Python physical states,
including all 24 grips. `make bench-kociemba` runs the warm sample alone;
`make test-kociemba-cold` runs the cold gate alone.

Default 3×3 solves keep searching until they find **≤20 face turns**, independent
of wall-clock time. The search never relaxes that length bound at a deadline.
If the fast reductions exhaust, a complete fallback enumerates phase-one depths
0–20 with unrestricted phase-two suffixes; any ≤20-turn solution splits at its
last non-subgroup turn. This guarantees finite coverage without imposing an
empirical node cap. Whole-cube grip rotations are counted separately.

Explicit CLI search flags select the timed API: `--time-limit` is a hard search
deadline, with table setup separate. An expired search returns an explicit error
unless it already has a solution within `max(20, --target-length)` face turns.
A target below 20 remains a stopping goal; expiry may return a ≤20 incumbent.
`KociembaSolver.Solve` provides the untimed default, while `SolveKociemba` honors
the explicit options. Correctness tests inject clocks rather than relying on
machine speed. The larger deterministic sample can be rerun with
`CUBE_DETERMINISM=1 go test -p 2 ./internal/cube -run '^TestTwoPhaseDeterminism10000$' -count=1 -v`.

A 10,000-state run after the deadline fix (same seed and policy) solved **100%
at ≤20 turns**, with **15.71 ms warm mean / 122.69 ms p99 / 1,658.64 ms max**.
The largest observed work was **17,504,500 DFS cursor operations**, at zero-based
state 5466. This is a sampled maximum, not a universal work or latency bound;
the default search has no node cap. Forced-clock regression case 198 used
**6,705,422 operations** and returned 20 turns.

The compact default measured **19.889 mean / 20 max turns, 100% at ≤20**, with
**12.29 ms warm mean / 106.08 ms p99 / 475.02 ms max**. The first-ever plain solve
of the cold-gate scramble took **214.45 ms**, including setup, and wrote
**3,337,787 bytes (3.338 MB)**. A fresh cached Go subprocess including a uniform
solve took **156.81 ms**. The independent 200-state CLI oracle measured **19.935
mean / 20 max turns**, **192.92 ms process mean / 821.07 ms max**, including
cached table setup in each process. These are seeded measurements under the
policy above, rather than worst-case bounds.

A bounded cursor compaction reduces search-view copying without changing the
compact tables or search order. [Paired tail measurements and an interactive
hardest-state terminal replay](docs/compact-tail.md) document the fixed-seed
comparison and commands to reproduce it.

Default tables quotient phase-one twist/slice and slice/flip coordinates under
**16 U/D-axis symmetries (eight rotations and their mirrors)**, giving **168
twist classes and 45 slice classes**. Twist/flip uses the eight symmetries that
preserve flip independently of slice
(**324 twist classes**), with four-bit distances in two frames. An exact
**7,646-entry symmetry-reduced radius-five frontier** quickly rejects shallow
dead ends; tests check every descending witness and closure of all layers below
the frontier. Phase two has **2,768 corner and edge permutation classes**,
paired with slice permutation and the other group's four-piece combination
plus parity; inverse bounds preserve the existing correlation pruning.
Three axes, inverse views and up to three pre-moves share a resumable total-length
budget. A turn and its inverse share phase-one work; both phase-two endings are
checked. Reductions advance together by phase-one plus pre-move length.

The native executable embeds the **3,337,787-byte** compressed compact asset.
First use decodes it and writes `cube/coordinates-flat-v1.bin` in the user's
cache. `CUBE_CACHE_DIR` overrides the directory. Later processes load the flat
cache directly, with checks for the version, checksum, dimensions and move
fingerprint. A missing or invalid flat cache uses the embedded asset. The
browser fetches a compressed binary export on demand. `make generate-tables`
rebuilds the embedded asset from this engine's moves and exhaustively compares
every symmetry-reduced pair distance with unquotiented BFS.

The embedded asset and native cache files have the following on-disk sizes:

| File | Bytes | Used by |
|---|---:|---|
| `coordinates-v5.bin.gz` | 3,337,787 | Embedded fallback asset for Kociemba and coordinate search |
| `coordinates-flat-v1.bin` | 4,495,608 | Native compact tables for ordinary Kociemba and coordinate search |
| `coordinates-2x2-v1.bin` | 5,538,536 | Optional native 2×2 cache of the same tables with stored gzip blocks, used when the flat cache is unavailable |
| `edges-v1.bin` | 14,256,064 | Four-edge databases for CFOP and exact-state search, generated on first use |
| `phase1-sym8-v1.bin` | 147,502,144 | Optional large phase-one table, explicitly built with `cube tables build --large` |
| `optimal-v1.bin` | 134,568,064 | Full-corner and two six-edge databases, generated lazily for deep `--optimal` search |
| `optimal-phase1-sorted-sym16-cap11-v1.bin` | 1,021,870,144 | Saturated sorted phase-one database, generated lazily for deep `--optimal` search (974.53 MiB) |

Native caches share one cache directory. Ordinary Kociemba uses the flat
coordinate cache. Missing, unreadable, corrupt or non-regular cache files fall back
to the embedded compact asset or an in-memory rebuild of the requested database.
Optional writes use temporary files and atomic rename; an unwritable cache does
not prevent solving. The explicit `tables build --large` command requires
persistence and exits nonzero with a diagnostic if a write or rename fails.
Timed optimal setup checks its deadline throughout cache I/O and generation;
an expired budget returns an error without an unproved solution or partial cache.

The previous large-table solver measured **19.932 mean / 20 max turns, 100% at
≤20**, **5.68 ms warm mean / 57.22 ms p99 / 187.94 ms max**, with a **625.88 ms
fresh cached Go subprocess**. Its CLI oracle measured **19.935 mean / 20 max
turns**, **558.76 ms process mean / 890.13 ms max**. Its phase-one table had
**295,004,160 states / 147,502,080 packed bytes**; generation measured **120.99 s**
under background QoS with roughly **1.6 GiB** of temporary memory. A first-ever
plain solve regressed to about **37 s on performance cores / 161 MB of cache**.
That table is now optional: **`cube tables build --large`** explicitly persists
`phase1-sym8-v1.bin` (**147,502,144 bytes including its 64-byte header**),
and **`CUBE_LARGE_TABLES=1 cube solve ...`** explicitly selects it. Ordinary solves
ignore it even if it already exists. `make test-phase1-tables` checks the optional
table's admissibility, consistency and descending witnesses (maximum distance 12).
For comparison, c862379 with CPU profiling measured **19.801 mean / 21 max turns,
98.8% at ≤20**, **88.80 ms mean / 1000.08 ms p99 / 1000.52 ms max**.

The pruning/search strategy is informed by
[min2phase](https://github.com/cs0x7f/min2phase). A paired private reference run
used [min2phaseCXX](https://github.com/lilborgo/min2phaseCXX), built with installed
Clang (`-std=c++14 -O3`) inside ignored `.scratch/`, on the identical 1,000 fixtures
and process policy. It returned **19.746 mean / 20 max turns, 100% at ≤20**, with
**5.28 ms warm mean / 53.22 ms p99 / 316.64 ms max**, **991,712 cache bytes**,
**156.14 ms generation** and **24.73 ms fresh cached process**. Every answer
passed independent Python physical replay. Reference code and outputs are not
committed. `make export-reference-fixtures` writes the same 1,000 two-phase and
ten optimal URFDLB inputs into `.scratch/` without fetching code or dependencies.
Cube Explorer and nissy/vcube paired timings remain outstanding.

Optimal search retains the small databases for states within ten turns. Deep
`--optimal` states lazily build full-corner and two disjoint six-edge databases:
**88,179,840 corner states** and **42,577,920 states per edge group**, packed into
**44,089,920 + 21,288,960 + 21,288,960 bytes**. Factorized six-edge transitions
use **47,900,160 bytes**. Their checksummed `optimal-v1.bin` is
**134,568,064 bytes (128.33 MiB)**; earlier generation took **67.53 seconds**.

The stronger heuristic follows [Kociemba’s huge optimal coordinate](https://kociemba.org/math/optimal.htm):
it fixes the four slice edges in place as well as orienting all cubies. Sixteen U/D-axis symmetries reduce corner twists to **168 classes**,
with **4,087,480,320 combined entries**. The [modulo-three encoding](https://kociemba.org/math/pruning.htm) uses two bits
for exact distances through ten turns; remaining entries give the admissible lower bound
**eleven**. Saturation retains consistency across moves. The parent's bound
and a small lookup recover each child's bound, avoiding division in the search.
The cache is **1,021,870,144 bytes (974.53 MiB)**, including its checksum and move
fingerprint; the two optimal caches total **1,156,438,208 bytes**. Metadata and
moves are reconstructed from native coordinates and occupy about 1.2 MB.
Generation took **23m08.27s**, with **2,822,651,904 bytes peak RSS** and
**5,500,473,664 bytes peak memory footprint**, measured directly on the test
executable under Mac background QoS. A fresh cached setup took **1.75 s**;
a profiled warm search peaked at **1.20 GB RSS**.

Sorted-table allocation uses separate **1 MiB backing arrays**, with deadline
checks every **64 KiB** during filling, cache reads and hashing. This also bounds
the heap clearing on retries while preserving the existing cache bytes and
optimal bounds. With the smaller databases ready and the sorted cache missing,
a **200 ms** solver budget previously took **1.285 s**; it now returns the
explicit time-limit error in **200.04–200.12 ms** across three interrupted
attempts. A large cache load stopped in **200.03 ms**. Regression tests check
that cancellation publishes no partial table or cache, that a later cache
load still works, and that storage block boundaries preserve the cache format.
The four depth-16 fixtures retained identical search node counts.

Search takes the maximum of the corner, six-edge and three oriented sorted
phase-one bounds. Three equal positive phase-one bounds imply one additional
turn. Forward and inverse root bounds select the search direction. Within
eleven remaining turns, search also probes the inverse in three orientations.
Unknown entries give eleven; exact residues are rounded upward from the compact
phase-one lower bound. A tight inverse bound excludes next turns on its U/D
axis, because those turns would be redundant final subgroup moves in the
inverse solution. This follows the inverse move pruning described in
[Rokicki's nxopt design](https://github.com/rokicki/cube20src/blob/master/nxopt.md).
The strongest forward axis is checked first, and the sorted coordinate replaces
the unused slice-membership transition in the large-table path. At depth
thirteen and above, two workers partition the eighteen root moves; both must
finish to disprove a depth. Tables are shared and `GOMAXPROCS=2` bounds CPU work.
Compared with the previous phase-one heuristic, completed depth-fifteen searches
on the first two uniform fixtures visited **126,450 / 141,599 nodes**, versus
**957,974 / 1,077,891**: about **7.6 times fewer**. The two-worker measurements
were **0.306 / 0.432 s**, versus **2.78 / 3.78 s** for the smaller heuristic in
one worker. An eight-edge pattern-table experiment reduced nodes less and
increased elapsed time, so it is not part of the solver.

Completed depth-sixteen iterations on the first four uniform fixtures visited
**1,447,263 / 1,567,130 / 1,122,403 / 945,251 nodes**, versus
**1,695,840 / 1,895,546 / 1,397,075 / 1,157,518** before inverse pruning:
**14.7–19.7% fewer nodes**. The initial inverse-pruning trial took **11.25 s**
of search versus **18.17 s** for the baseline; these short timing comparisons
are sensitive to background scheduling and cache residency. Moving every
corner/six-edge lookup before the large-table lookups instead took **21.10 s**
and was dropped. The 147.5 MB exact phase-one fallback reduced visits by only
another **1.3–3.1%** without a consistent timing gain. Dynamic inversion within
the tree was slower (the first fixture rose from **4.07 s to 8.07 s**) and was
also dropped. Carrying final-move restrictions did not reduce visits.

A separate combined-coordinate experiment paired corner twist and U/D corner
membership with edge flip and slice membership under sixteen symmetries.
Its **9,930 corner classes / 10,066,636,800 entries** required
**2,516,659,264 cache bytes**. A five-byte chunked frontier stayed within the
memory budget, but generation hit its **40-minute limit** before finishing
depth ten. No cache was published, and the experimental coordinate is not in
the solver. The retained changes add no tables or cache bytes.

Large generation is opt-in through deep `--optimal` calls, with a one-time
stderr message. Ordinary solves retain the compact default tables and cache.
Optimal setup is included in `--time-limit`; interrupted builds never publish
partial tables. `make test-optimal` checks short distances against the separate
IDA* finder through ten turns, independently proves six fixed distances by
physical-sticker BFS, checks deeper finder fixtures, tests 14,000 known solving
suffixes against inverse pruning, and replays superflip in every grip.

The uniform-state benchmark (seed `2026100714`, **twenty states**, two search
workers, background QoS, no CPU profiling, **180-second limit per state**)
now proves **15/20**, versus **9/20** before inverse pruning. Five states remain
right-censored at 180 seconds. **Eight of twenty finish within 60 seconds**,
versus five previously. The **full-sample median is 91.02 seconds**, the mean of
the tenth and eleventh observations (87.02 and 95.02 seconds); both are observed,
so this median includes all twenty states without conditioning on success.
Eight proven answers have distance **17**, and seven have distance **18**.
Every answer passes full-cube replay and input-immutability checks. On the first
ten fixtures, **8/10** now finish, versus **5/10** previously.

| State | Proven FTM distance | Seconds | Large-search DFS nodes |
| --- | --- | ---: | ---: |
| 0 | 18 | 63.17 | 39,116,581 |
| 1 | 18 | 114.52 | 80,292,989 |
| 2 | 17 | 7.79 | 5,629,483 |
| 3 | 18 | 157.99 | 83,294,939 |
| 4 | 17 | 10.32 | 5,477,308 |
| 5 | 18 | 151.83 | 65,663,233 |
| 6 | 17 | 21.79 | 12,966,187 |
| 7 | 17 | 7.69 | 4,649,875 |
| 8 | unproved | >180 | 70,873,877 |
| 9 | unproved | >180 | 33,948,645 |
| 10 | unproved | >180 | 72,713,600 |
| 11 | 18 | 115.97 | 50,712,366 |
| 12 | 18 | 95.02 | 38,230,865 |
| 13 | 17 | 37.05 | 17,258,922 |
| 14 | 17 | 19.45 | 11,213,903 |
| 15 | unproved | >180 | 78,098,880 |
| 16 | 18 | 87.02 | 41,484,219 |
| 17 | 17 | 42.71 | 20,484,697 |
| 18 | unproved | >180 | 63,547,815 |
| 19 | 17 | 12.39 | 6,028,667 |

Node counts sum both workers and every IDA* iteration, including pruned DFS
entries; they exclude table setup and the preliminary short-state finder.
`make bench-optimal` logs each iteration's depth, visits and duration, including
the incomplete final iteration on timeouts. Cached setup took **9.67 seconds**
after the memory-intensive rejected table build; the timed benchmark command
reported **1,214,332,928 bytes (1.21 GB) maximum RSS**. Existing table generation
measurements remain **67.53 s** for corner/six-edge tables and **23m08.27s / 2.82
GB peak RSS** for sorted phase one; this run reused both caches.

**The practical optimal target is not met.** The median still exceeds sixty
seconds, and the three-minute censored trials do not establish completion within
ten minutes for all twenty states. `make bench-optimal` preserves the same
fixtures and budgets. A stronger combined coordinate that can be generated and
searched within the memory and time budgets remains useful future work. All
generated native caches and rejected experiments stay outside Git.

Superflip is recognized by exact cubie coordinates and uses
[Reid's published 20-turn lower bound](https://www.math.rwth-aachen.de/~Martin.Schoenert/Cube-Lovers/michael_reid__superflip_requires_20_face_turns.html)
plus a replayed 20-turn witness. General states exhaust every shorter IDA* depth
before an answer is returned; a timeout remains an explicit error.

NxN reduction measurements (5×5 updated below; other sizes retain the
2026-10-08 Mac background-QoS measurements):
`make test-nxn` independently replayed **1,000 solutions**, with **100 uniform
legal states and 100 uniformly sampled single-layer scrambles per size**. States
are generated with independent integer 3D geometry; scrambles use 40×N turns.
The oracle covers all 24 grips, isolated and combined 4×4 OLL/PLL parity,
printed step counts and final CFEN. Every solve runs in a fresh CLI process.
For the older rows, mean/max and times cover all 200 cases; the uniform column
isolates the 100 uniform-state cases used for the move-length targets.
The 5×5 row measures 10 uniform states and 10 scrambles on 2026-11-04, on a
16-core, 15.2 GiB Linux system using `nice -n 10`; its uniform column covers
those 10 states. Each fresh process finished below one second. This fragment
measures no tail percentile; a 200-state measurement remains to be done.
Reproduce the fragment with `make test-nxn NXN_CASES=10`.

| Size | Mean / max moves | Uniform mean / max | Fresh CLI mean / max |
|---|---:|---:|---:|
| 2×2 | 18.79 / 20 | 18.66 / 20 | 56.63 / 119.07 ms |
| 4×4 | 92.72 / 128 | 92.16 / 115 | 138.46 / 286.04 ms |
| 5×5 | 113.45 / 125 | 113.80 / 121 | 557.81 / 654.75 ms |
| 6×6 | 457.31 / 522 | 452.05 / 508 | 172.16 / 462.87 ms |
| 7×7 | 638.53 / 712 | 640.83 / 712 | 162.76 / 369.73 ms |

Outer, numbered-slice, wide and half turns, and grip rotations each count
once. Times include process startup, coordinate cache loading and decoding embedded
reduction tables; the coordinate disk caches were already populated. Native 4–7
solves load the 3×3 cache alongside reduction. These are sample
measurements, not worst-case bounds. The oracle fails if either combined
or uniform mean moves exceeds the documented value by more than 5%, or
if this table disagrees with the solving guide. The 2×2 fresh-process mean must
also stay within **max(120 ms, 75% of the same-run compact 3×3 reference mean)**.
The oracle interleaves 20 fresh 3×3 solves of a short fixed scramble to allow
headroom for busy machines; isolated maxima do not gate this mean budget.
The former per-piece
reduction averaged 371.87, 532.82, 1058.29 and 1378.36 moves on sizes 4–7.

A historical same-run Linux comparison (2026-10-17, `GOMAXPROCS=2`, `nice -n 10`)
used the unchanged independent fixtures and an untouched
`codex/cube-full-20261007` reference at `bb0bcbca` against source commit
`7d64b34`, before integration of reduction playback. Every solution ran in a
fresh CLI with populated coordinate caches; executable order alternated.
All 1,000 fixtures per executable physically replayed, with isolated and combined
OLL/PLL parity additionally replayed in all 24 grips. The 2×2/6×6/7×7 move and
latency contracts remain in force. Each slice, wide turn, half turn and grip
rotation counts once; the percentages below are reductions in printed turns.

| Size | Combined moves, reference → 7d64b34 | Uniform moves, reference → 7d64b34 | Fresh CLI, reference → 7d64b34 |
|---|---:|---:|---:|
| 4×4 | 92.72 → 79.44 (14.33%) | 92.16 → 78.95 (14.33%) | 121.42 → 122.74 ms |
| 5×5 | 192.65 → 171.96 (10.74%) | 193.19 → 170.71 (11.64%) | 112.15 → 115.13 ms |

These are historical source measurements, not measurements of the current
solver. Source `7d64b34` packed the whole solution across reduction boundaries;
current 4×4/5×5 playback packs within each stage to preserve checkpoints.
Candidate ranking counts those same emitted stage moves, through parity
correction, before the final 3×3 search. Cross-stage cancellations therefore
cannot be credited to current printed lengths. Measure the current executable
with the paired command below; the historical percentages do not certify it.
The earlier five-size table retains the Mac measurements for sizes 2, 4, 6 and 7
and identifies the newer 5×5 fragment separately. The paired gate
requires at least 10% improvement for both move means on both sizes and allows
at most 10% fresh-CLI mean latency regression. Run
`make test-paired-reduction BASELINE_BINARY=../baseline/dist/cube` after building
the reference separately. Its receipt preserves every source state, full
solution, process duration, executable hash and fixture hash. For a terminal
playback, run `python3 test/reduction_demo.py --size 5 --interactive`; see the
[solving guide](examples/solving.md) for reference comparison and controls.

Profiling 100 cold 2×2 loads found 89% of sampled CPU in coordinate decoding,
including 68% in gzip inflation and 17% in gob decoding. The native 2×2 can
persist an optional 5.54 MB cache using stored gzip blocks, bound to the exact
embedded asset and checked by the same checksum, fingerprint and dimension
validation. This preserves every table and the search order; all 1,000 seeded
answers matched the previous executable move for move. Fresh 2×2 processes
measured **147.37 / 363.01 ms** before and **56.63 / 119.07 ms** after.
Native 2×2 uses the validated flat cache when present and the optional 2×2
cache otherwise. A first solve with no usable cache loads the compact asset.
An earlier empty-cache first solve took **247.44 ms**, with
**8,876,323 total cache bytes**. Interleaved old/new runs found no material
change on sizes 4–7 (6×6/7×7 differed by less than 2%). WASM retains its
existing loading path and embedded size.

Reduction uses center block searches on 4×4/5×5, batched bar commutators on
6×6/7×7, and slice-based edge pairing with short parity corrections.
The 5×5 search groups opposite colors before splitting bars and shares free
slices across multi-wing extractions. Eight-center membership tables are built
in memory and optionally reused from a validated disposable cache; none are
committed or added to the 629,581-byte lazy 5×5 browser asset.
Adjacent turns on one axis are canceled and packed into wide blocks.
Setup trees, optimized cycle costs, 5×5 center patterns and commutators use
1.5 MB of embedded compressed tables. Unit tests regenerate all four sizes and compare every byte
of their decoded content. Regenerate after changing generators with
`CUBE_GENERATE_NXN=1 go test -p 2 ./internal/cube -run '^TestNxNEmbeddedTables$'`.
All answers are verified, with no optimality guarantee. `--time-limit`
applies to the final Kociemba search.
See [the solving guide](./examples/solving.md#solve-other-sizes) for the reduction
method, parity examples and saved-state usage.

## Algorithm database and CFOP

The ten CSV files contain **180 rows** (including an empty `zz_misc.csv`). The
reproducible importer accepts **136**, merges **12** duplicate move sequences
across files/categories, and quarantines **44** with original rows and reasons
in [quarantine.json](./alg_dumps/quarantine.json). Together with the five existing
algorithms this produces **129 unique entries: 115 for 3×3, 14 for other sizes**.
Every entry has a concrete inverse-to-solved CFEN recognition pattern and passes
CFEN verification. The importer also checks that 3×3 OLL/PLL preserve F2L,
PLL preserves orientation, and F2L preserves the cross. Independent named
fixtures validate the 3×3 F2L/OLL/PLL case IDs. F2L descriptions and recognition
text derive corner/edge positions and sticker directions from those fixtures
in the standard FR frame before yaw/AUF. The importer does not independently
validate the claimed 2×2/big-cube case or parity description.

| Category | Entries |
|---|---:|
| F2L / OLL / PLL | 23 / 57 / 21 |
| Trigger / Advanced | 8 / 7 |
| Roux CMLL / LSE | 2 / 2 |
| 2×2 CLL / EG1 / EG2 / OLL / PBL | 6 / 1 / 1 / 1 / 2 |
| 4×4 / 5×5 / 6×6 parity | 2 / 1 / 1 |

Counts are category memberships; merged entries preserve aliases, categories,
and file/row provenance. **26 inverse pairs and 8 mirror pairs** are detected
from exact sticker permutations (including self-inverse/self-mirror cases).
Unknown relationships stay empty. Mirror means reflection in the left/right
plane; this does not claim every familiar case mirror matches without AUF.
Counts come from [import-report.json](./alg_dumps/import-report.json); a Go test
checks this section and TODO.md against the report so stale counts fail validation.

```sh
CUBE_CACHE_DIR=$PWD/.scratch/cube-cache taskpolicy -b nice -n 15 make import-algorithms
./dist/tools/verify-database
./dist/cube lookup --category F2L
./dist/cube solve "R U F2 L' B" --method cfop
```

CFOP uses `FindPattern` for a shortest white cross (at most eight face turns).
For each F2L pair, it recognizes a library case after top-face alignment. If a
piece is trapped in an unfinished slot, at most two extraction triggers free
it before a named insertion. The cross and every finished pair stay protected;
there is no generic pair-search fallback.

The library covers all **57 OLL and 21 PLL cases**. Last-layer recognition uses
yellow-sticker masks for OLL and full permutations for PLL, with top-face
alignment before and after the selected algorithm. Direct recognition covers
**216 OLL orientations and 288 PLL permutations**. Supplemental entries in
`alg_dumps/cfop_completed.csv` are engine-composed sequences checked against
independent standard physical fixtures; their explanations and pictures are
our own. Some combinations are longer than familiar speedcubing variants.
Every checkpoint and the complete solution are replayed and verified.

The seeded 200-uniform-state Go oracle measures these turn counts:

| Stage | Mean turns | Max turns |
|---|---:|---:|
| Cross | 5.790 | 8 |
| F2L 1 | 8.685 | 15 |
| F2L 2 | 9.010 | 15 |
| F2L 3 | 9.315 | 15 |
| F2L 4 | 9.355 | 15 |
| OLL | 10.725 | 18 |
| PLL | 13.315 | 22 |
| Total | **66.195** | **84** |

A separate Python 3D geometry oracle replays every checkpoint on **200
independent uniform physical states**, including all 24 rigid grips: **67.675
mean, 84 maximum turns**. A second Go sample solves **200 seeded 25-turn random
scrambles** and checks every named case against independent physical fixtures
at its point of use. A face, wide or slice turn counts as one, including half
turns; grip rotations are excluded. Stage maxima can occur on different states.
These samples are not worst-case runtime or solution-length guarantees.

## Quick Start

```bash
git clone https://gitlab.com/ehrlich-b/cube
cd cube
make build            # builds dist/cube
make build-tools      # builds dist/tools/verify-algorithm and verify-database

# Apply moves and see the result
./dist/cube twist "R U R' U'" --color

# Finish a scrambled 3x3, one beginner checkpoint at a time
./dist/cube learn "R U F2 L' B" --interactive --color

# Return moves that solve all six faces
./dist/cube solve "R U F2 L' B" --headless
./dist/cube solve "R U F2 L' B" --target-length 19 --time-limit 500ms --headless
./dist/cube solve "R U F2 L' B" --method beginner --headless
./dist/cube solve "R U F2 L' B" --method cfop --headless

# Return moves that solve the first layer (other layers may remain scrambled)
./dist/cube solve "R U F2 L' B" --goal first-layer --headless

# Verify an algorithm against CFEN states (sexy move x6 = identity → solved)
./dist/cube verify "R U R' U' R U R' U' R U R' U' R U R' U' R U R' U' R U R' U'" \
    --start "YB|Y9/R9/B9/W9/O9/G9" --target "YB|Y9/R9/B9/W9/O9/G9"

# Optimize a sequence
./dist/cube optimize "R R R"            # → R'

# Search for a short sequence that reaches a pattern
./dist/cube find sequence "R U"         # → U' R'
./dist/cube find sequence "R U F2 L' B D2 R' F U2 L" --max-moves 10
./dist/cube find --target 'YB|Y9/?9/?9/?9/?9/?9' --start 'YB|Y9/R9/B9/W9/O9/G9'
./dist/cube find sequence R2 --moves R --max-moves 2  # → R R
```

See [examples/](./examples/) for checked CLI commands, the beginner lesson,
algorithm IDs and short verification/search workflows. Run `make test-docs`
to check the runnable CLI examples against the built binary.

## Interactive Website

The static [cube playground](./web/) uses the real Go engine compiled to
WebAssembly. The build bundles locked local renderer dependencies; the exported
site runs entirely from its own static files.

The front page is for looking up algorithms for the 21 PLL and 57 OLL cases
(`library/` shows the same page, for older links). Find a case by name, number
or moves, or tap the yellow stickers you see on your own cube. Each case leads
with the algorithms cubers use, beside a moving cube; a computer search of other
ways opens below, which you can narrow by the layers you want to turn. The way
you pick, and the cases you know, stay in your browser. The solver is at
`solver.html`; old links to it at `/` still arrive there.

**Last pair: dodge the dot** (linked from "Learn to solve"; its lasting
address is `/#last-pair`) shows two inserts for each of the 41 front-right pairs and the one sticker that
tells which of them leaves at least two yellow edges up. `make last-pair` rebuilds
the page from `lesson/`. `make test-last-pair` checks it against the Go engine on
all 2,550,528 positions (41 pairs, 62,208 last layers each) and `node lesson/browser.cjs` plays it.

`go run ./tools/find-variations` finds those ways. It tries every short sequence
of turns, one set of layers at a time, and keeps the easiest 24 for each set.
The well-known ones (`usual` in its source) were picked by hand; `-known` checks
that list and marks it in a second, without searching again.
"Easiest" is an estimate, tuned so that the algorithms cubers use most rank near
the top. `make test-library` plays every listed way on a separate cube and checks
the exported page at 390 and 1440 pixels using cached Chromium (`CHROMIUM_PATH`
can select the executable). `go run ./tools/export-library` regenerates the case
list.

```bash
make web
python3 -m http.server --bind 127.0.0.1 8080
# Open http://127.0.0.1:8080/web/
```

Turn the 3D cube with WCA keys (`R U F L D B`, `M E S`, `x y z`); hold Shift
for prime turns. Drag to orbit the view, or use arrow keys while the cube is
focused. The buttons, algorithm box, undo/redo, reset, scramble, and 2D net
work on phones too. Solving produces a verified sequence with play/pause,
step forward/back, clickable moves, a position slider, and adjustable speed.
The selector beside Solve defaults to Kociemba and also offers Beginner and
CFOP. CFOP playback groups moves into Cross, F2L 1–4, OLL and PLL with case names,
turn counts and skips. Each stage explains its goal and shows engine-generated
recognition nets before its setup and named algorithm. Every move retains click,
step, back and scrub playback. The heading compares CFOP's turn count with
Kociemba on the same starting cube. Kociemba uses two-phase search and does not
claim a globally shortest solution.
Beginner playback preserves each lesson checkpoint; 2×2 has a corner checkpoint.
4×4–7×7 reduction playback exposes Centers, Edge pairing, OLL parity,
PLL parity and Final 3x3 checkpoints. Click a checkpoint to reach its exact
boundary, including skipped stages, or scrub and step through its moves.
The receipt reports solved centers, paired edges and reduced 3×3 legality;
undo/redo and shared links retain the verified playback sequence. Larger cubes
show each wing orbit separately. On odd cubes,
a wing-orbit OLL correction, when needed, runs before pairing; this restores
centers but does not yet claim that all edges are paired. No PLL correction
is needed on an odd cube with legal fixed middle edges.

Receipts come from the Go reduction engine. Search choices and parity algorithms
are unchanged. Move packing stays within reduction stages so cancellation cannot
remove a checkpoint; this can retain a few turns formerly merged across stages.
2×2 keeps its compact corner solution. `make test-reduction-playback` runs
seven fixed Wasm fixtures spanning 4×4–7×7 and independently verifies every boundary with Python
3D geometry. `make test-web-smoke` also checks checkpoint clicks, back/step,
scrub, undo/redo, reload and desktop/390px layouts, alongside cold-worker animation
and cancellation regressions. Install browser test dependencies with
`npm --prefix web ci`; provision Playwright Chromium or set `CHROMIUM_PATH` to
an existing Chromium executable. The browser gate uses software rendering on Linux.
For a quick checkpoint inspection after `make web`, run
`node web/test/explore.cjs 4 "2R2 U 2R2 F R U'"`.
Kociemba uses the CLI's deterministic default search: it continues until a
verified solution of at most 20 face turns is found, with grip rotations counted
separately. The default has no engine search deadline. Explicit CLI time/target
flags select the timed API; its deadline excludes table setup and returns an
incumbent only within `max(20, target-length)` turns, otherwise an error. Browser
computations remain cancellable and have a 30-second worker limit for 3×3.
Browser smoke tests check that
Solve finishes and animation frames keep running during a cold-worker solve.
Solve and Learn uses the same timeline for Beginner/CFOP hints on 3×3 and
corner/reduction checkpoints on the other supported sizes. Explore 4×4 parity
opens a real paired-wing example in the net and plays its verified correction.
All wing stickers stay visible; making your own turn replans from the new state.
Shared lessons preserve their step, history cursor, selected checkpoint,
solve method, camera and 2D/3D view. Larger sessions use the existing file fallback.

Search accepts a 3×3 CFEN target with `?` wildcards and a depth of 0–10. It runs
in a cancellable Web Worker with a 30-second limit; start with short searches.
Solver and lesson planning also run in workers. The WASM binding calls
`ParseMoves` / `ApplyMoves`, `GetSolver`, `PlanBeginner`, `FindPattern`, and
the existing CFEN and physical validation APIs. Search uses the CLI's shortest
IDA* path, including its sticker BFS fallback, without a separate JavaScript
solver or searcher.

Import/export uses concrete CFEN in YB storage order (`U/R/F/D/L/B`); actual
center colors preserve rotated grips. [Portable sessions](docs/explorer-sessions.md)
preserve the full undo/redo history, cursor, draft and playback on sizes 2–20.
Share uses an 8 KiB link limit with a session-file fallback; Save session and
Open session also work directly. Solving remains available on sizes 2–7.

```bash
taskpolicy -b nice -n 15 make test-web
cd web && npm install && cd ..   # Playwright is only a web devDependency
taskpolicy -b nice -n 15 make test-web-smoke
```

The smoke test uses headless Playwright Chromium with a disposable profile,
starts Python on a random loopback port, stops it on exit, and saves
`.scratch/screens/{cube,search,cfop}-{1280x800,390x844}.png`. It uses the cached
Chromium on macOS; elsewhere install Chromium with `cd web && npx playwright
install chromium`. All test temporary files stay in `.scratch/`.

If an execution sandbox denies loopback sockets, `taskpolicy -b nice -n 15
node web/test/smoke.mjs --in-memory` runs the same browser assertions using
local-file request routing. This alternate transport does not check Python
serving; the normal smoke target continues to require the Python server. The
2026-10-07 validation used this transport because the sandbox refused loopback
bind; WASM API checks and the full desktop/mobile browser assertions passed,
including hard-state Solve completion and 55 animation frames during its cold
worker's setup/search. Go tests, vet, all 133 CLI E2E cases and both 200-state
independent Kociemba/CFOP oracles also passed under background QoS.

`make web-pages` rebuilds `dist/web` from a fixed list of runtime files. It
includes `index.html`, `solver.html`, `library/index.html` and `.nojekyll`, fingerprints every other asset with a
SHA-256 digest of the complete release, and rewrites the HTML, module imports,
worker URLs, WASM URL and lazy solver data URLs to those relative filenames.
Changing JS, WASM or a solver asset gives the entire dependency graph new URLs,
including the Go runtime and integrity manifest.
Cached binaries from a previous release therefore cannot be paired with new
JavaScript. Pages controls caching of `index.html`; a cached document can still
show the previous release until it revalidates.

Run the publishing readiness gate without starting a server or publishing:

```bash
taskpolicy -b nice -n 15 make test-pages
```

It builds the exact Pages artifact, then serves only those static files through
headless Playwright request routing at `https://ehrlich-b.github.io/cube/`.
Unknown paths return 404 rather than falling back to the app. Direct links use
`/cube/index.html#...` or `/cube/#...`; the hash restores the cube and playback
without server-side routing. The harness checks relative paths and correct
`.wasm` / JS module MIME types, denies external requests and APIs, and supplies
no COOP/COEP headers. It verifies `crossOriginIsolated === false` and that
`SharedArrayBuffer` is unavailable while face turns, cold Solve and Search
workers still work. Workers receive a compiled WebAssembly module and create
their own runtime memory; they do not share a buffer.

The WASM binary embeds no solver tables. Kociemba, 2x2 reduction and pattern
search fetch the coordinates on first use; 4x4–7x7 reduction also fetches only
the selected size's table. The CFOP comparison also loads the coordinate asset.
Basic interaction, beginner lessons, CFOP stage planning and solved cubes in any
orientation need no table download. Verified compressed assets
remain in a page-lifetime cache, bounded by the manifest's 4,544,007 bytes for
all five assets. Repeat solves and returning to a loaded size work without
another table download, including after worker cancellation; a page reload
clears this cache. Only the active size's worker retains expanded reduction
tables, and termination still interrupts synchronous search.
Fetch integrity, SHA-256, sizes, coordinate dimensions and move fingerprints
protect the data. Failed/corrupt downloads preserve the cube and allow retry.
The browser coordinate format contains every native coordinate, with a checked
binary decoder. Native executables retain the embedded tables and cache them in
the uncompressed flat format. A second NxN wasm would duplicate the
Go runtime; the site shares compiled code and loads only data instead.

`make web` strips symbols, uses `-trimpath`, and installs locked build tools
with `npm ci` when needed. Esbuild bundles only the Three.js exports used by
the explorer; the runtime graph and MIT attribution remain included. The
browser uses its own JSON implementation for requests, responses and the same
embedded algorithm database, avoiding a duplicate JSON runtime in Wasm.
`nice -n 10 bash test/browser_json.sh` checks browser/native database and wire
format parity, including nulls, Unicode, receipts and request type bounds.

The locked Binaryen dependency supplies `wasm-opt -Oz`. Set `WASM_OPT` to an
explicit executable, or `WASM_OPT=off` to use just Go. Both paths have unchanged
size budgets in `test-pages`; no browser operation downloads build tools.

The gate also checks console/runtime errors, copied share links, control names,
DOM focus order, keyboard tab navigation, help, face/prime turns and playback,
and computed control text and focus-outline contrast. This is a basic control
accessibility pass, not a full screen-reader audit. A fresh 390×844 load uses
4× Chromium CPU throttling and must become interactive within 15 seconds.
Transfer is local and unthrottled, so this timing excludes an internet download.
The test reports raw, gzip (level 9) and Brotli (quality 11) byte estimates for
initial assets, each lazy asset, the whole export and WASM; actual Pages
compression is not assumed. It times first 3x3 and 7x7 solves, including lazy
loading and playback preparation, and tests missing/corrupt data recovery. It changes
WASM alone and JS alone and tests redeploys with poisoned old asset URLs.
Reports and screenshots stay in `.scratch/pages-readiness.json` and
`.scratch/pages-390x844.png`. The existing Playwright devDependency and a
provisioned Chromium are required; the test installs nothing. It can run in CI
with `make test-pages` (omit the macOS-only `taskpolicy` prefix on Linux).

The 2026-10-08 check (Go 1.26.2, Chromium 153, Mac background QoS) measured
**1.371 seconds to interactive** at 390×844 with 4× CPU throttling and local
transfer. Initial load requested **9,671,932 uncompressed bytes**; the worker
entry point loads on demand. The enabled controls passed the checks above,
with a minimum measured text contrast of **5.22:1** on the initial view.

| Pages export | Raw bytes | Gzip estimate | Brotli estimate |
|---|---:|---:|---:|
| All runtime assets | 9,673,579 | 5,009,496 | 4,530,967 |
| WASM alone | 9,573,518 | 4,979,772 | 4,505,423 |

### Publish to the owned host

The live domain uses the archive route in [deploy/SHIP.md](deploy/SHIP.md).
Qualify the candidate, seal a clean committed source with `node web/release.mjs`,
check it with `node web/release.mjs --check`, then run
`bash scripts/deploy.sh package`. Retain the archive and manifest SHA-256 receipts.
The owner uses the packaged script for dry-run, ship and rollback after reviewed
landing, with the existing configured target. A prepared package is not an
installed release.

The local release fixture denies external runtime requests; that describes its
test environment, not the public edge or a private/offline hosting guarantee.
The full explorer and physical-device qualification remain open.

### Optional GitHub Pages hosting

GitHub Pages is a separate hosting mode, not the publication route for
cube.ehrlich.dev. After `make test-pages` passes, an owner who chooses this mode
can publish `dist/web` to the intended repository's `gh-pages` branch with their
provisioned publishing tools, then configure that branch as the Pages source.

## Command Overview

For an owned-host release, `nice -n 10 make test-explorer-release` builds the
complete `dist/web` bundle, source/toolchain/byte receipts, `release.json`,
deterministic gzip companions and `SHA256SUMS`, then exercises nginx and real
Chromium over loopback. Set `RELEASE_EVIDENCE` to an output directory outside
the checkout; optional `NGINX_BIN` and `CHROMIUM_PATH` select provisioned tools.
The gate denies external runtime requests, tests supported 2–7 solves and
corrupt-table retry, and rehearses additive assets, activation and rollback.
See [the archive shipping procedure](deploy/SHIP.md) for publication and rollback,
and [the hosting design](docs/hosting-design.md) for infrastructure context. Publication remains Bryan's action;
the shared dl-cube migration and 20×20 explorer qualification remain outstanding.

| Command | Purpose | Status |
|---------|---------|--------|
| `twist` | Apply moves and render the cube | works |
| `verify` | Check an algorithm vs. CFEN start/target (`--start`/`--target`) | works |
| `show` | Render a cube with cross/OLL/PLL/F2L highlighting | works |
| `lookup` | Search the algorithm database | works |
| `optimize` | Cancel/merge a move sequence | works |
| `find` | Shortest exact/wildcard pattern search | works (3×3 IDA*, BFS fallback) |
| `parse-cfen` / `generate-cfen` / `verify-cfen` / `match-cfen` | CFEN utilities | works |
| `identify` / `show-alg` | Pattern identify / algorithm display | partial |
| `learn` | Teach a complete beginner solve, with recovery and checkpoints | works (3×3) |
| `solve --goal first-layer` | Solve the white first layer | works (3×3 beginner) |
| `solve` / `solve --goal full` | Kociemba; reduction for 4–7, corners for 2; beginner/CFOP on 3 | works (2×2–7×7) |
| `solve --optimal` | Prove a shortest face-turn solution within a time limit | works (deep states may time out) |

Note: `verify` takes a single positional argument — the algorithm — plus `--start`/`--target` flags.

## Move Notation

Full WCA (World Cube Association) notation:

| Type | Syntax | Description | Cube Sizes |
|------|--------|-------------|------------|
| Basic | `R`, `U'`, `F2` | Face moves (F/B/R/L/U/D) | Any |
| Slice | `M`, `E'`, `S2` | Middle-layer moves | Odd only (3x3, 5x5, …) |
| Wide | `Rw`, `Fw'`, `Uw2`, `3Rw` | Outer layers (default depth 2) | 2x2+ (depth ≤ dimension) |
| Layer | `2R`, `3L'`, `4U2` | One layer, counted from the named face | 2x2+ (layer number ≤ dimension) |
| Rotation | `x`, `y'`, `z2` | Whole-cube rotations | Any |

Modifiers: `'` (counter-clockwise), `2` (double turn).

Wide turns may span the whole cube, and numbered turns may select the far outer layer:

```bash
cube twist Rw -d 2 --cfen
cube twist 2R -d 2 --cfen
cube twist 2R -d 3 --cfen
cube twist 3Rw -d 3 --cfen
cube twist "3L'" -d 3 --cfen
cube twist 4U2 -d 4 --cfen
```

## Cube Orientation (canonical)

Yellow up, White down, Blue front, Green back, Orange left, Red right. The default CFEN
orientation is `YB` (yellow-up, blue-front). Apply `x`/`y`/`z` rotations before a sequence
to work from a different orientation.

## Testing & Invariants

```bash
make test        # Go unit tests, including the invariant suite
make e2e-test    # end-to-end CLI tests
make test-all    # both
make test-first-layer  # independent partial-goal regression oracle (Python 3)
make test-beginner     # independently replay full solutions and last-layer recovery
make test-kociemba     # 200 independent uniform physical states and move replay
make test-cfop         # 200 independent physical states, every CFOP checkpoint
make fmt && make vet   # before committing
```

The **invariant suite** is the project's safety net — it must stay green:

- `internal/cube/invariants_test.go` — sticker conservation, scramble+inverse = solved,
  determinism, and the **solver contract** (any non-empty solution must actually solve the cube;
  stubs SKIP rather than fake a pass).
- `internal/cfen/cfen_test.go` — canonical solved CFEN, cube↔CFEN round-trip (all orientations),
  wildcard matching, verify semantics.
- `internal/cli/commands_test.go` — no command registered twice.

## Architecture

```
cmd/cube/main.go                 # CLI entry point
internal/cli/                    # Cobra commands (twist, verify, solve, find, optimize, ...)
internal/cube/                   # Core engine
  cube.go                        # NxNxN representation, IsSolved, rendering
  moves.go / move_parser.go      # move parsing + application
  ring_generators.go / permutations.go  # the permutation engine
  algorithms.go                  # algorithm database
  solver.go / kociemba.go / cfop.go # full beginner, Kociemba and CFOP solvers
  nxn*.go                        # 2x2 corners, center blocks and wing pairing on 4x4-7x7
  coordinates.go / coordinate_tables.go  # cubie moves and deterministic pruning tables
  pattern_search.go / optimal_search.go  # shortest wildcard/exact search + BFS fallback
  first_layer.go / full_lesson.go / lesson_session.go  # beginner checkpoints and recovery
  state_validation.go            # physical 3x3 legality checks
  solving_db.go                  # experimental 4-look pattern matcher (currently unwired)
  cubie.go                       # piece addresses, ranges and 3×3 selector aliases
internal/cfen/                   # CFEN parsing, generation, conversion, matching
tools/                           # import-algorithms, verify-*, generate-patterns
```

## Repository-internal Go example

This example must live inside this repository (module `github.com/ehrlich-b/cube`).
Go prevents outside modules from importing its `internal/` packages. There is no
supported public solver package for external Go modules; use the CLI boundary
for external integration. The example demonstrates internal implementation use.


The public `solver` package accepts concrete, physically legal 3×3 CFEN. It
uses the default Kociemba search; it does not offer wildcard solving, tuning,
or a cancellation guarantee. `*solver.Error` exposes a stable `Kind`
(`InvalidCFEN`, `UnsupportedSize`, `InvalidState`, or `SolveFailure`) and a
diagnostic `Message`. The returned `Result` has `Solution` (move notation)
and `FinalCFEN` (canonical YB orientation). Install or distribute the module
only when a release is available; the existing clone/build route remains the
way to run the application.

```go
package main

import (
    "fmt"
    "log"

    "github.com/ehrlich-b/cube/solver"
)

func main() {
    result, err := solver.Solve3x3("YB|YYBYYBYYB/R9/BBWBBWBBW/WWGWWGWWG/O9/YGGYGGYGG")
    if err != nil { log.Fatal(err) }
    fmt.Println(result.Solution)
    fmt.Println(result.FinalCFEN)
}
```

## Roadmap

The complete beginner path now finishes all six faces. The unchanged full-solver
contract actively checks it. Partial first-layer results retain a separate result
type and explicit goal. Next improvements should follow a human physical-cube
trial. Database CFOP now complements Kociemba and bounded optimal search;
color neutrality, look-ahead, shorter big-cube solutions and dimensions above 7 remain future work.
See [TODO.md](./TODO.md) and [docs/solvers.md](./docs/solvers.md).

## License

MIT License — see [LICENSE](LICENSE).
