# Four dimensional experiments

Choose **2⁴** or **3⁴** in Cube size. The screen answers two questions: which cell
will turn, and in which tangent plane? The atlas always offers all eight cells,
including both W cells hidden by projection. Each cell has three plane rows with
+90°, −90° and 180° buttons. Touch and keyboard use the same controls. Selecting a
sticker highlights the other stickers belonging to its physical piece. A drag
opens the inline plane chooser; it does not guess a turn from a projected line.

The six view sliders rotate the projection in XY, XZ, XW, YZ, YW and ZW. Cell focus,
spacing, sticker size, clipping and selection change the view without changing
the puzzle or its undo history. Rendering uses a perspective 4D to 3D projection
followed by the spatial camera. Picking renders sticker IDs from the same
triangles, depth test and clipping to a separate GPU target on demand. Browser
checks compare analytical rays at pixel centers; half-pixel triangle boundaries
also require agreement with actual rasterized color pixels. The atlas
uses DOM swatches. A single mesh batches the visible sticker solids into one
color draw call. Rendering sleeps between changes.

The exact Go model represents each boundary piece by dimension-length integer
coordinates and each sticker by its outward normal. A twist rotates **all**
stickers on each selected piece, including stickers crossing cell boundaries.
The browser offers 2⁴ and 3⁴ (16/64 and 80/216 pieces/stickers respectively).

Our explicit notation is `X+:YZ`, `X+:YZ'`, or `X+:YZ2`: facet X+, plane YZ,
positive quarter turn, inverse, or half turn. A positive quarter turn maps
`(y,z)` to `(-z,y)`, independently of the facet sign. Plane letters are sorted,
and exclude the facet normal. This notation is not a MagicCube4D log reader.
**Solve** finds a verified solution for reachable 2⁴ and 3⁴ states. Play it,
step through piece-type checkpoints, or use the slider. Cancel preserves the
current puzzle. See [solver details and the seeded sample](solvers.md#four-dimensional-2⁴-and-3⁴).
**Rewind scramble** navigates
to the history frame before the 50-move practice mix; Redo retraces that history.

The existing P0 undo/redo records and revision checks own committed states.
Session version 2 stores the initial exact state, explicit moves, cursor, seed,
selected piece, cell and six view angles, shrink and clipping. This keeps a
50-move experiment in a portable URL. Version 1 and legacy link readers remain.
Version 1 applications cannot open version 2 files; retain the new files when
rolling back the static application. Import checks bijections and piece coupling;
this is not a general proof that an arbitrary supplied base state is reachable.

`test/hypercube_oracle.py` uses unique sticker-center coordinates and complex
multiplication independently of the Go implementation. The pinned prior-art
fixture is derived from [cube4d's exported MagicCube4D geometry and golden
permutations](https://github.com/cranmer/cube4d/tree/6e0a75c2789e4bcde961c00e4096e178e479f035/fixtures).
`test/fixtures/hypercube-prior-art.json` retains the upstream commit, compressed
input SHA-256 hashes, coordinate mapping, grip, direction, slice mask and complete
permutation. Tests validate all mapped quarter-turn fixtures on both sizes and
compare complete native and Wasm snapshots. No runtime prior-art code is bundled.

Physical device qualification is separate from desktop automation. The performance
artifact records raw headless browser samples at 390×844 and 1440×900, explicitly
labeled as emulation. On 3⁴ after a 50-move mix, the harness rotates XY for 150
animation frames, discards 30 warm-up frames, and retains 120 intervals. It records
nearest-rank p95 and p99 frame times, source SHA, host, browser and viewport.
The validator rejects stale, incomplete, nonfinite or mislabeled samples.
`performance.json` links and hashes the raw samples; `release-packet.json` pins
that artifact. Physical-device timing is not measured and does not gate this release.
Unavailable Pixel 6a Chrome, iPhone 13 Safari and M1 MacBook Air Chrome measurements
remain `not_measured`. Software rendering and JavaScript heap readings cannot
qualify those devices or whole-tab memory.

The immutable Pages export minifies module bodies while retaining readable static
imports for asset-graph audits. Its fingerprint includes both source inputs and
prepared bytes, so source-only edits and minifier output changes get new URLs.

The retained DOM gesture regression runs as `test-web-smoke-css`, explicitly
selecting the supported CSS fallback with WebGL disabled. Its assertions and
3D differential fixtures are unchanged. `test-explorer-gpu` separately exercises
live 3D WebGL colors, keyboard/buttons, mouse and native touch raycast twists,
preview cancellation and history against the independent coordinate oracle.

## Exact higher dimensional model

`internal/hypercube.NewND(dimension, size)` supports 4D sizes 2–9, 5D sizes 2–7,
and size 3 in 6D and 7D. `New(size)` remains the 4D constructor. The coordinate
axis order is `XYZWVUT`; every vector has exactly `dimension` entries. With
size `n`, piece coordinates are `1-n, 3-n, …, n-1`. Boundary pieces number
`n^d-(n-2)^d`; stickers number `2*d*n^(d-1)`.

| Puzzle | Pieces | Stickers |
| --- | ---: | ---: |
| 4⁴ | 240 | 512 |
| 5⁴ | 544 | 1000 |
| 9⁴ | 4160 | 5832 |
| 3⁵ | 242 | 810 |
| 3⁷ | 2186 | 10206 |

`Move.Layers` is an explicit set of zero-based layer indices counted from the
negative end of `Move.Axis`. An omitted set keeps the original `Sign` facet
semantics; an explicit set uses `Sign=0`. `X[1]:YZ` selects one inner slice on
sizes at least 3; `X[0,1]:YZ` is a two-layer wide turn; `X[0,3]:YZ'` selects two
nonadjacent layers on size 4. Sets cannot be empty, repeated or out of range.
The rotation axes must be ordered in `XYZWVUT` and tangent to the slice axis.
The facet sign chooses a slice and never reverses the rotation direction.
A text batch validates every dimension and layer before mutating the puzzle.

States use `Hd|n|` followed by the destination-ordered base-36 sticker IDs.
For 4D the existing `H4` bytes, slot order, hashes and session version 2 payloads
are preserved. `DispatchND` accepts dimension 0 to infer an imported state's
dimension; an explicit size or dimension must agree with the state. Imports
check canonical encoding, bijection and coupled pieces. They do not certify
reachability. The existing browser controls and session schema remain 4D.
Snapshots own their coordinate slices and IDs.

`make test-hypercube` runs all supported geometry and layer-set generators,
fourth powers, inverses, determinant +1, coupling, disjoint-set commutation,
transactional rejection, and seeded trace fragments. The independent Python
oracle uses sticker-center complex coordinates, preserves the pinned cube4d
fixture unchanged, and rejects wrong-sign, wrong-slice and partial-mutation
controls on all 16 pairs. Its ten shallow fixtures are pinned to source
`3269c0031ee2327aa62ba903799377d44203bf02`, seed `0x4c0be`, and exact state
hashes; bounded independent search solutions replay through the native model.
The target builds Wasm directly with Go, without preparing renderer or solver
assets, and compares complete legacy snapshots with the matching Go runtime.
`make test-hypercube-wasm` reruns the independent oracle and Wasm comparison.

Full qualification is **DEFERRED**, never PASS before
2026-11-06 18:27 America/New_York (2026-11-06T23:27:00Z). After that instant run:

```sh
nice -n 10 python3 test/hypercube_full.py ../evidence
```

This retains seed `0x4c0be`, 10,000 move/reverse traces **per supported pair**,
and 8–24 moves per trace, with outer, inner, wide and nonadjacent layer sets.
It then measures five one-second samples of `Puzzle.Apply` on both 9⁴ and 3⁷,
including permutation construction and sticker transfer. Every sample must be
at most 1,000,000 ns/op for PASS. `bench.txt` records the source commit, core
count, memory and raw samples; `full-run.json` records the verdict. Before the
first subprocess starts, a new RUNNING receipt replaces any previous verdict.
Execution errors, interruptions, incomplete traces, missing samples and failed
thresholds persist FAIL with a diagnostic; only a complete successful run records
PASS. The runner's receipt transitions are covered by mocked subprocess tests in
`make test-hypercube`, without executing full qualification. Before the
scheduled instant, or with `--status`, the command records DEFERRED without
running the full traces or benchmarks. No higher dimensional solving speed or
optimality claim follows from the shallow fixtures. No pruning table is generated.
