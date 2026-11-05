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

The exact Go kernel represents every boundary piece by four integer coordinates
and every sticker by its outward normal. A twist rotates **all** stickers whose
piece belongs to the chosen outer slice. Stickers cross cell boundaries. There
are 16 pieces and 64 stickers on 2⁴, and 80 pieces and 216 stickers on 3⁴.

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
