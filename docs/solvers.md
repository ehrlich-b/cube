# Solver status and contracts

Updated 2026-11-04.

## Fast full-cube solving

`cube solve` defaults to Kociemba; both `--method kociemba` and the existing
`--algorithm kociemba` select it. `--method beginner` keeps the full beginner
solver. `cube learn` and `--goal first-layer` continue to use the beginner path.
`Solver`, `SolverResult`, `GetSolver`, and the existing solver signatures are
unchanged. Solving accepts only validated physical 3×3 states. Every nonempty
result is replayed and checked on all six faces before it is returned, and the
CLI checks it again before printing. Planning does not mutate the input.

The implementation follows [Kociemba's two-phase coordinate construction](https://kociemba.org/math/twophase.htm).
Ordered facelets are shared with physical validation. Cubie moves are extracted
from the corrected sticker engine, then tested against 6,000 sticker
transitions. Phase one tracks corner twist (2187), edge flip (2048) and the slice
edge subset (495). Phase two tracks corner permutation (40320), U/D edge
permutation (40320) and slice permutation (24), using U/D turns and side-face
half turns. Phase-one pruning takes the maximum of exact twist/slice, flip/slice
and twist/flip distances. Three reduction axes and their inverses search with
resumable DFS stacks, sharing a single budget without restarting at each switch.
Default fast stages increase total phase-one depth (including pre-moves) up
to 12 and cap phase two at 12 turns. Every new incumbent tightens the total
bound to one less than its length. For timed targets 19 and 18, continuation
shares work among total phase-one depths 12, 11 and 13 in a 4:1:4 ratio,
retaining every DFS cursor. Depth 13 exposes useful endpoints that the earlier
fast stages omit; a small depth-11 share retains cheap shorter reductions.
After the fast stages exhaust, unrestricted phase-one/phase-two splits provide
the complete fallback.
The default Kociemba search is deterministic and has no search deadline: it
continues until it finds a verified solution of at most 20 face turns, with
grip rotations counted separately. Explicit `--target-length` or `--time-limit`
flags select the timed API (20 turns and one second unless overridden).
That API stops at the target or deadline; expiry returns a verified incumbent
only within `max(20, --target-length)` face turns, otherwise an explicit error.
A target below 20 is a stopping goal, so expiry may still return a ≤20-turn
incumbent. Table setup is separate from this explicit search budget.
`--optimal` retains its distinct timeout contract, including setup and rejecting
unproved answers. Kociemba does not promise a globally shortest sequence.
These flags are rejected for beginner/CFOP and
the partial first-layer goal rather than silently ignored.

### Shorter targets: length versus time

The fixed population is the existing uniform legal cubie generator, seed
2026100709: 1,000 states for `--target-length 19`, and the first 200 for
`--target-length 18`. These measurements use one search worker (`GOMAXPROCS=1`),
warm embedded compact tables, Go 1.27.3 on a machine with 16 logical cores and
15.2 GiB of memory. No optional large tables are used. Table setup is excluded;
attempt times include validation and final replay. Every improving incumbent
is replayed through the independent checker in `test/kociemba_oracle.py`.

| Target | Reached by 10 s | Mean attempt (ms) | p99 attempt (ms) | Mean among reached (ms) |
|---|---:|---:|---:|---:|
| 19 | 998/1000 (99.8%) | 294.53 | 3178.28 | 275.08 |
| 18 | 143/200 (71.5%) | 4076.59 | 10000.11 | 1715.49 |

Timeouts remain in attempt mean/p99 at their observed elapsed time: these are
censored measurements, not estimates of eventual time to target. Reached-only
means exclude those timeouts. Budget checkpoints use the last incumbent
available at that instant; a solve holds its answer after reaching its target.
Mean length excludes states with no incumbent yet, whose count is shown
explicitly. Thus the 10 ms column does not silently assign 20 to missing answers.

| Budget | Target 19 mean length | Returned | At ≤19 | Target 18 mean length | Returned | At ≤18 |
|---|---:|---:|---:|---:|---:|---:|
| 10 ms | 19.861 | 895/1000 | 117/1000 | 19.881 | 185/200 | 2/200 |
| 100 ms | 19.479 | 998/1000 | 466/1000 | 19.400 | 200/200 | 22/200 |
| 1000 ms | 18.941 | 1000/1000 | 941/1000 | 18.600 | 200/200 | 83/200 |
| 10000 ms | 18.882 | 1000/1000 | 998/1000 | 18.235 | 200/200 | 143/200 |

The performance goal has a measured shortfall: the requested 1,000/1,000 at
19 turns with mean ≤150 ms and 200/200 at 18 turns with mean ≤5 s are not both
met. Compact bounds still leave large depth-13 subtrees, especially when
seeking 18 turns. Sharing those depths improves reachability but spends work
on several reductions before knowing which will yield the shorter answer.
A 50-state unchanged-search pilot reached 19 on 48/50 within 10 s, with
464.13 ms mean; adding depth 13 resolved its two failures. A deferred depth-14
experiment solved one remaining difficult state in isolation but worsened the
full population to 996/1000 and 326.91 ms mean, so it is omitted. These are measured
improvements, not a proof that this search cannot be improved further.

Default solving remains deterministic. Three interleaved pairs over 200 fixed
states produced identical move strings and DFS operation counts for every
state. Median mean latency was
3.085 → 2.983 ms
(-3.32%), within the 5% regression limit;
mean length was 19.890 before and after. The reference source is
`0ea1d095693620c8fffc112c6a3900aeb163f66a`; only an incumbent-observation
callback is added when measuring that reference.

Reproduce the target curves and per-state independent replay with:

```sh
nice -n 10 make bench-kociemba-shorter CURVE_OUTPUT=../cube-curve
```

Each target emits per-state CFEN, every improving move sequence with its time
and reduction depth, DFS work, and errors, plus a JSON summary with returned
coverage, mean length and target reach counts at 10 ms, 100 ms, 1 s and 10 s.
`test/kociemba_curve.py --default-before` also checks the paired default
performance and exact-output contract using two measurement test executables.

Native executables embed the engine-owned compact asset
`internal/cube/tables/coordinates-v5.bin.gz` (**3,337,787 bytes**). An untimed
first use with an empty cache decodes the asset and writes `coordinates-flat-v1.bin`
to the user's cache directory under `cube/`. `CUBE_CACHE_DIR` overrides that
directory. Later processes read the verified flat file directly. The browser
WASM embeds no solver tables: Kociemba, 2×2 reduction and pattern search lazily
fetch `coordinates-web-v1.bin.gz` (3,010,837 bytes); 4×4–7×7 reduction also
fetches the selected size's `nxn-N-v1.bin.gz`. The CFOP comparison also loads
the coordinate asset. Basic turns, beginner lessons, CFOP stage planning and
solved cubes in any grip need no table download. Verified compressed assets
stay cached for the page's lifetime (at most 4,544,007 bytes across all sizes),
so replacing or canceling workers does not require another download. Reloading
the page clears this memory cache. Ordinary Kociemba does not generate large
tables. The embedded fallback and native cache sizes include their checksums
and move fingerprints:

| File | Bytes | Used by |
|---|---:|---|
| `coordinates-v5.bin.gz` | 3,337,787 | Embedded fallback asset for Kociemba and coordinate search |
| `coordinates-flat-v1.bin` | 4,495,608 | Native compact tables for Kociemba and coordinate search |
| `coordinates-2x2-v1.bin` | 5,538,536 | Optional native 2×2 cache of the same tables using stored gzip blocks |
| `edges-v1.bin` | 14,256,064 | Four-edge databases for CFOP and exact-state search, generated on first use |
| `phase1-sym8-v1.bin` | 147,502,144 | Optional large phase-one table (140.67 MiB) |
| `optimal-v1.bin` | 134,568,064 | Full-corner and two six-edge databases for deep optimal search (128.33 MiB) |
| `optimal-phase1-sorted-sym16-cap11-v1.bin` | 1,021,870,144 | Saturated sorted phase-one database for deep optimal search (974.53 MiB) |

Versioned filenames, checksums, dimensions and move fingerprints guard cached
data. Loaders reject non-regular files before opening them, including FIFOs and
symlinks to FIFOs. Missing, unreadable or corrupt compact caches use the embedded
asset; other requested databases rebuild in memory. A read-only filesystem does
not prevent solving. Writes use temporary files in the destination directory and
atomic rename, and failures leave any existing complete cache intact. WASM
verifies lazy assets against the release manifest and keeps decoded tables in
worker memory; failed downloads preserve the cube and can be retried.

`cube tables build --large` explicitly builds and persists the optional phase-one
file, allowing a few minutes and about 1.6 GiB of temporary memory. The command
reports success only after persistence and exits nonzero with a diagnostic on
failure. `CUBE_LARGE_TABLES=1` selects that table for Kociemba; ordinary solves
ignore it even when it exists. Deep `--optimal` search generates `optimal-v1.bin`
lazily (about one minute in the recorded run) and the saturated sorted table
`optimal-phase1-sorted-sym16-cap11-v1.bin` (23m08.27s in the recorded run).
The latter fixes the four slice edges in place, uses sixteen symmetries and stores
two-bit modulo-three distances through ten, with an admissible bound of eleven
for remaining states. Its three oriented bounds, inverse root selection and two
search workers strengthen deep optimal search. The two optimal files total
**1,156,438,208 bytes**; ordinary solves use neither. Optimal initialization,
including cache I/O and generation, counts toward `--time-limit`; timed compact/edge setup skips
optional writes, and expired large-database writes never publish partial caches.

Two Go oracles check 200 seeded scrambles and 200 uniformly generated legal
cubie states, requiring mean length ≤20, maximum 20 and 100% at ≤20 turns.
The separate Python oracle constructs 200 uniform physical states and replays
every returned move through independent geometry, including all 24 grips.
It measured mean/max **19.775/21 turns**, **98.5% at ≤20**, and mean/max process
latency **162.53/1069.96 ms** on this Mac under background QoS (before:
**21.730/22**, **2.5% at ≤20**, **68.51/256.60 ms**). The loaded-table Go uniform
sample averaged **19.790 turns**, maximum **21**, at **89.47/1000.19 ms** mean/max
(before: **21.675/22**, **18.47/267.90 ms**). Expanded table generation took
**1.83 s** in that earlier runtime-generated implementation; the current default
loads the embedded compact asset described above. These are reproducible
historical samples, not latency guarantees; current compact-table measurements
are in [README](../README.md).
Grip normalization uses rotation notation and its moves
are separate from face-turn distance.

## Shortest sequence and pattern search

`cube find sequence`, `cube find pattern` and `cube find --target CFEN` use IDA*
for representable 3×3 states. `--start` takes a concrete CFEN, `--from` retains
scramble input and also accepts CFEN, and `--moves` selects an alphabet. Exact
targets are reduced to a relative cubie state. The heuristic is the maximum of
orientation/slice bounds, corner-permutation distance, and three four-edge
pattern databases (12P4×16 states each). Their transition table is shared and
generated on first use and optionally cached as `edges-v1.bin`. Targets with wildcard stickers use
multi-source single-piece distance tables and are checked exactly at endpoints.
Centers stay in the starting frame: search cannot insert grip rotations into a
face-turn-only alphabet.

Iterative deepening proves shortestness in the supplied alphabet. Same-face
pruning only removes adjacent moves when their composition is identity or an
allowed single move; this preserves answers such as `R R` when only `R` is
allowed. Opposite faces commute and are searched in one canonical order.
The result is one shortest sequence. On 3×3, slices (M, E, S), wide turns,
numbered layers and rotations use a separate IDA* path in fixed color labels.
It tracks the center permutation as well as every corner and edge. Seven
three-piece projections and the center permutation use reverse distances in the
supplied alphabet; their maximum is admissible, including for alphabets missing
inverse turns. Wildcards seed every compatible projected goal. Adjacent moves
are pruned only when their complete composition is identity or an allowed
single move. No persistent solver assets are generated by this path.
`find sequence` and `find pattern solved` search all 24 solved grips together;
explicit targets retain their exact sticker orientation. Multi-grip projection
bounds are relaxed independently, so endpoints are also checked against one
complete solved grip. The existing face-turn search path remains unchanged.
Non-3×3 or unsupported states retain sticker BFS. The original CLI BFS and its
correctness harness remain available for differential tests.

Forty random cases match the retained BFS through depth four. Sixty random
start/target pairs match two independent radius-three sticker BFS frontiers,
which prove the same forward BFS distances through depth six without the huge
forward frontier. Another 100 randomized wildcard cases match sticker BFS.
Slice/wide search adds 40 seeded random start/target comparisons with sticker
BFS through depth six, covering M/E/S, wide turns on three axes, rotations,
numbered layers and one-way alphabets. Additional wildcard comparisons and
independent 3D replay check center movement and exact endpoints.

On a machine with 16 logical cores and 15.2 GiB memory, fresh CLI searches plus
repeated rejection at one fewer move proved U perm and H perm shortest at
7 moves and Z perm at 9 in M,U; sune was shortest at 7 in R,U. Each proof
finished within 0.23 s, checking both exact and solved-in-any-grip endpoints. The alphabets include clockwise, inverse and half turns,
with each half turn counted as one move. The 14-move R,U,F input
`R U F R2 U' F2 R' U2 F' R U' F R2 U` returned a shortest 14-move answer in
**0.108 s**, including process startup and cached table loading. Its answer was
`U' R2 F' U R' F U2 R F2 U R2 F' U' R'`. These are measured samples;
`test/center_search_oracle.py` independently replays all five fixtures and checks
the 10 s fixture and 60 s deep-search limits. `TestFaceSearchFourteenMoves`
also enforces the 60 s limit in the Go suite.

Earlier measurements of ten exact targets at each depth 8/9/10 averaged **0.29/1.58/9.40 ms** with tables
loaded; fresh CLI processes took **0.72/0.46/0.52 s**, including setup.

`cube solve --optimal --time-limit 1s` uses the same admissible exact-state
search, counting each half turn as one move. The limit includes table loading
and generation. A timeout returns an explicit error with no unproved answer.
Deep optimal searches can time out; use Kociemba for general solving.

## Complete beginner goal

`cube solve [scramble] --method beginner` and `cube learn [scramble]` finish all six faces of
a validated physical 3×3. `--start` accepts a complete YB-storage CFEN; its real
centers determine the grip. `--goal first-layer` keeps the prior explicit
white-layer sublesson. See [the beginner guide](../examples/beginner.md).

The complete planner follows this path:

1. Validate shape, colors, rigid center frame, unique cubies, edge flips,
   corner twists/handedness and permutation parity. An already solved cube
   needs no moves, including when held in a rotated grip.
2. Normalize unsolved input to white down, blue front. Solve the white cross
   using incremental bounded search, then four corners with setup turns and
   repeated `R U R' U'`. Verify earlier pieces at each endpoint.
3. Insert the four middle edges using left/right eight-turn insertions.
   Eject misplaced edges first. Verify white and earlier middle edges.
4. Make the yellow cross with U setups and `F R U R' U' F'`.
5. Match yellow edges to their side centers with U setups and
   `R U R' U R U2 R'`.
6. Put yellow corners into their home slots using y-conjugated
   `U R U' L' U R' U' L`, ignoring their twists at this stage.
7. Orient all yellow corners in one checkpoint using counted `R' D' R D`
   repetitions and U advances, including the final U. The lower layers are
   temporarily mixed inside this sweep and restored at its endpoint.
8. Verify all six faces are solved before returning.

Last-layer planning searches only named algorithm groups over tiny finite
stage keys (8 cross patterns, 24 edge permutations, 12 corner permutations),
with explicit depths and a 64-state limit. It does not search arbitrary face
turns on a full scramble. The complete plan has a 600-move safety bound;
[measured counts and timings](./verification-full-2026-10-03.md) are smaller,
but are samples rather than a performance guarantee.

`BeginnerLesson` reuses action groups and checkpoint snapshots from the partial
lesson. Planning never mutates input. `BeginnerSolver` flattens only complete
plans into the full-cube `Solver` interface. The unchanged full-solver contract
now actively checks all five beginner cases, with no empty-result skips.
The CLI also independently reapplies the returned full solution before output.

## Recoverable interaction

A `FirstLayerSession` supports both goals via `NewFirstLayerSession` and
`NewBeginnerSession`. It replans after each checkpoint or recorded actual-move
batch. Undo stores snapshots and exact physical inverses; reset returns the
initial state. Repeated next after completion preserves both state and grip.
Quit and EOF print executable resume commands retaining the selected goal.
Input errors and bounded oversized lines leave the current state unchanged.

The final corner sweep is atomic as a lesson checkpoint. A user who interrupts
it can record the true prefix with `moves` and replan; intermediate lower-layer
scrambling is a physical state, not an assumed completed checkpoint. The
independent live oracle exercises this path, wrong turns and grip changes.

## Engine corrections retained from the first-layer milestone

Scramble/inverse tests alone could pass when both used the same incorrect
mapping. The independent 3D oracle exposed grid-orientation errors, repeated
whole-cube rotations, reversed x/E directions and missing far-face turns.
The first-layer commit repaired these mappings. Unique-label tests check
rotations, faces, wide widths and numbered layers for sizes 2–6, slices for
sizes 3 and 5, and standard rotation/slice identities. x/y/z follow R/U/F and
E follows D. Load-bearing conservation and inverse invariants remain intact.

## Remaining work

CFOP solves a complete 3×3 using `FindPattern` for a shortest white cross,
then named F2L insertions after bounded extraction triggers and top-face alignment.
All 57 OLL and 21 PLL cases have verified library entries. Direct recognition
with alignment covers 216 OLL orientations and 288 PLL permutations. Algorithms
are selected for the actual case; unrelated last-layer algorithms are never
presented as matched cases. Some supplemental sequences combine existing
algorithms and are longer than common variants.

Every checkpoint and full solution are replayed. The site exposes seven named
stages, their goals, recognition pictures from the engine, step/back playback,
and CFOP's turn count beside Kociemba's count for the same starting state.
The 200-state Go oracle measures 66.195 mean and 84 maximum turns; an independent
geometry oracle and 200 random scramble case-recognition checks cover playback.
See README for stage lengths and the turn-count convention.

CFOP color neutrality, extended cross and F2L look-ahead remain future work.
Full CLI solving supports 2×2 through 7×7: the 2×2 follows a 3×3 corners path,
and 4–7 solve centers and pair wings before running the Kociemba search.
The final 3×3 stage treats its time limit as an optimization budget: if no
solution has been found at expiry, it continues until a verified solution
within `max(20, TargetLength)` face turns is available. A slow host cannot turn
budget expiry into a reduction failure; the search order and length bound stay
unchanged. The browser shows elapsed progress and allows cancellation.
Native 2×2 first loads the validated flat coordinate cache when available.
The optional 5.54 MB stored-block gzip cache preserves the same table values
and search order. When neither cache is usable, native solves load the compact
asset. WASM keeps its existing loading path.
In the earlier stored-block comparison, fresh cached 2×2 mean/max improved
from **147.37 / 363.01 ms** to
**56.63 / 119.07 ms** on the 200-case independent oracle. Its mean latency guard
allows **max(120 ms, 75% of an interleaved compact 3×3 reference mean)** to
account for machine contention, in addition to the unchanged 5% move-count guard.
Reduction corrects odd wing permutations before restoring centers and chooses
a reduced edge state whose permutation parity matches the corners. This handles
OLL/PLL parity, while odd fixed centers define the orientation. Pure center and
wing three-cycles preserve completed pieces. The complete solution permutation
checks every sticker against the solved center frame. Embedded setup trees and
commutators are compared with full regeneration in the unit tests. See
[NxN examples and measurements](../examples/solving.md#solve-other-sizes).
Beginner, CFOP, optimal search and lessons still support 3×3 only.
`solving_db.go` remains an unwired historical experiment. All 129 database
entries carry inverse-to-solved verification patterns; 44 raw rows are quarantined.
Shorter big-cube solutions, dimensions above 7, stronger deep optimal search and human usability work remain
future milestones.

## 5×5 independent replay

On a machine with 16 available logical CPUs and 15.2 GiB memory, the independent
geometry oracle replayed 100 uniform legal states and 100 scrambles in fresh
processes. Slice, wide and half turns each count as one move. The uniform batch
averaged **111.82 moves** (maximum 124) and the scramble batch **113.35 moves**
(maximum 133). Process latency averaged **545.51 ms** and **538.38 ms**,
respectively, with p99 **658.98 ms** and **649.71 ms** and maxima **661.57 ms**
and **669.40 ms**. These are samples, not latency guarantees.

Replay the full matrix with:

```sh
nice -n 10 make test-nxn
```

## Verification

```sh
make build-all-local test-all test-first-layer test-beginner
make test-kociemba test-cfop
make fmt vet
go test ./internal/cube -run '^$' -bench '^BenchmarkBeginnerFull$' -benchmem
```

Go tests include 500 deterministic full-solve scrambles, checkpoint replay,
recovery, repeated steps and illegal states. The separate Python oracle
constructs legal physical cubies without the Go engine, then independently
replays headless moves, printed checkpoints and interactive commands. Its
last-layer cases cover every orientation/permutation class. A human holding a
physical cube has not tested the lesson. Historical first-layer evidence is
preserved in [the earlier receipt](./verification-2026-10-03.md).

### Big-cube pattern search

`cube find --dimension 4` and `--dimension 5` search sticker states from
both ends. `--target` accepts wildcard CFEN, and `--moves` specifies the move
alphabet. The search visits depths in order and reports a shortest sequence in
that alphabet. Its search storage is budgeted at 4 GB; exceeding the budget
returns an error. Wildcard masks can make a broad alphabet expensive.

On a 16-core machine with 82 GiB memory, `python3 test/big_find_oracle.py`
measured the following searches (times are individual runs):

| Dimension | Target | Alphabet | Depth | Time |
| --- | --- | --- | --- | --- |
| 4 | PLL parity | 2R2 U2 Uw2 | 6 | 0.006 s |
| 4 | Center three-cycle | R R' 2U 2U' 2D 2D' | 8 | 0.005 s |
| 5 | Wing three-cycle | R R' U U' 2U 2U' | 8 | 0.008 s |

The parity target has no solution through depth five in its stated alphabet.
The oracle replays all three results with independent 3D sticker geometry.

### Improving a browser solution

On 3×3 with Kociemba, select **Keep searching** before Solve to keep looking
for up to five seconds. The move count updates whenever a shorter verified
solution arrives. **Cancel** stops immediately and retains the latest path;
playback becomes available when searching stops. Changing the cube discards
results for the previous position. The label **not proven shortest** applies
to these two-phase answers. Leaving the option unchecked keeps the usual first
answer of at most 20 face turns.

`docs/scoreboard-wasm.json` records a small sample of the first 20 uniform
states from seed 2026100709, using the production worker and real Go/Wasm in
Node. It includes every improving answer, latency to the first answer, and
length at one and five seconds. Preparation and message delivery are timed;
the compiled module and verified assets are reused after the first sample.
Every recorded answer is independently replayed with the physical sticker
logic used by `test/kociemba_oracle.py`. These measurements describe this small
sample and machine, rather than a browser-wide performance guarantee.

To repeat the measurement after `make web`, run
`python3 test/progressive_wasm.py --measure /your/output/scoreboard-wasm.json`.
`make test-web-progressive` checks the retained report and the responsive
browser path; set `CUBE_PROGRESSIVE_EVIDENCE` to an external screenshot directory.

## Four-dimensional 2⁴ and 3⁴

Choose a 4D size, mix or open a reachable exact state, and press **Solve**.
**Play**, Step, the slider and piece-type checkpoints follow the verified
solution. Cancel stops the worker and preserves the puzzle and current history.
4D playback accepts up to 8,192 twists; 4D sessions retain up to 16,383 moves so a
complete solution and its scramble fit together. The move list shows 64 moves
initially, with **+N more** to reveal another 64.
Saved sessions, shared links and reloads preserve prepared playback, its current
step and selected checkpoint, including each committed step during Play.
Reload resumes paused at that step. Imports replay the moves and verify checkpoint
states before restoring them; older 4D sessions without playback still open.

`internal/hypercube/solve.go` uses sticker state alone. It first normalizes the
coupled odd permutation of the three- and two-sticker orbits, then positions
four-, three- and two-sticker pieces in that order, finishing orientation last.
Three fixed commutator expressions isolate an order-three cycle on exactly
three pieces of one type. Initialization checks their support and order against
every sticker. A deterministic breadth-first setup search tracks two complete
oriented frames and a third position. Each conjugated cycle inserts a piece
without changing earlier pieces or another piece type. The final three pieces
of each type retain the residual orientation; a finite group search finishes
those after all positions are home. A fresh puzzle independently replays all
emitted moves and requires exact sticker identity before returning a solution.
No offline solve tables are generated or committed.

Malformed, split, merged, reflected and unreachable residual states are refused.
An explicit `unverified` snapshot or solve request is refused before search.
This flag is a refusal marker, not proof that an unmarked import is reachable;
the constructive solve and replay perform that check. Native callers can cancel
through a context; browser cancellation terminates the worker in any phase,
including initial setup or playback preparation, before committing its result.

The independent Python oracle constructs exact states and replays every solution
and checkpoint using complex coordinates, with no Go imports. The full fixture
uses seed 441104 and 300 twists per scramble. On a 16-core machine with 15.15 GiB
of memory, it solved **1,000/1,000 3⁴** and **200/200 2⁴** cases to both color
and sticker identity. Percentiles use the nearest-rank method:

| Size | Solution twists mean / p95 / max | Native solve ms mean / p95 / p99 / max |
|---|---:|---:|
| 3⁴ | 2,470.805 / 2,658 / 2,799 | 36.055 / 41.047 / 57.151 / 363.435 |
| 2⁴ | 407.32 / 456 / 517 | 6.397 / 7.258 / 8.037 / 88.056 |

Reproduce the full seeded sample (the output directory must be outside the checkout):

```sh
nice -n 10 python3 test/hypercube_oracle.py ../hypercube-results --solve --fixture test/fixtures/hypercube-solver-full.json
```

The oracle writes all scrambles, exact states, solutions and timings to
`../hypercube-results/solver.json`, and enforces the 2-second per-solve and native p99, and
2,500-twist 3⁴ mean limits. The smaller default fixture contains 30 3⁴ and 20 2⁴
cases. These seeded samples are not uniform-state surveys; physical-device timing
is not measured.

## Enumerating shortest sequences

`cube find sequence "R L" --all` lists shortest solutions. `--raw` includes
opposite-face commuting variants, including wide and numbered layer turns;
`--limit N` bounds the number returned and
`--extra K` also searches through K moves beyond the shortest length, subject
to `--max-moves`. `--json` emits a JSON array of move strings. An empty string
represents the zero-move solution. Results follow move-alphabet order within
increasing lengths. Repeated alphabet entries count once, including in raw
mode, so they cannot consume the result limit.

On a machine with 16 logical cores and 15 GiB of memory, the following
single-process measurements enumerate canonical shortest solutions with the
18 face turns. Each case found one solution; seconds include process startup.
Reproduce with `make build` and `python3 test/find_enumeration_benchmark.py`;
the script independently replays every result using sticker geometry.

| Scramble | Maximum moves | Seconds |
| --- | ---: | ---: |
| `R U F L D B R2 U2 F2 L2` | 10 | 0.055 |
| `R U F L D B R2 U2 F2 L2 D2 B2` | 12 | 0.332 |
| `R U F L D B R2 U2 F2 L2 D2 B2 R U` | 14 | 76.029 |
