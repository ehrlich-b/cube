# Cube state and move boundary

The screen answers: which layer will turn, and can I replay this exact cube?
Size and layer selectors stay next to the cube and turn controls. Sizes 8–20
are exploration cubes; Solve is disabled and its supported range is visible.

`web/cube-contract.js` is the common browser boundary for UI and session code:

* `parseSize` accepts canonical decimal sizes 2–20, including share imports.
* `parseMove(token, size)` returns `{base, depth, wide, suffix}`. Face letters
  are URFDLB, depth is 1–size, unnumbered wide turns have depth 2, and suffix
  is empty, prime, or 2. `10R` selects only layer 10; `10Rw` selects 1–10.
  Full-width turns are legal. MES require an odd size; xyz are rigid rotations.
* `capabilities(size)` exposes state/twist/sequence for 2–20, solve for 2–7,
  and learn/find for 3. Both asset preparation and the Go dispatcher enforce
  these limits. Unsupported sizes never enter solve or request solver assets.

The Go/Wasm JSON request is `{op, size?, cfen?, moves?, revision?}`. A snapshot
is `{size, cfen, solved, faces}`. `faces` contains all six F/B/L/R/U/D grids in
outside-view row order, each with exactly size² colors. CFEN uses YB storage
orientation and U/R/F/D/L/B order; it carries all 2400 stickers of a 20×20.
Runs are bounded to 400 and the complete CFEN text to 4808 characters before
the general parser allocates sticker arrays. Color multiplicities are checked;
3×3 additionally retains physical-state validation. Native CFEN remains general.

`state` and `twist` return `{state, moves}` with canonical tokens. `sequence`
returns `{frames}` for at most 32 tokens and validates the entire batch before
building frames. Invalid input returns no frames or partial output. Requests
carry their input by value; errors leave the caller's state untouched.

`revision` is an optional opaque string owned by the caller, echoed on success
and dispatch errors in the raw `{ok, data?, error?, revision}` envelope. The
`loadEngine` wrapper includes it alongside the returned data, and workers pass
it through. Session owners should advance it on moves, imports, size changes,
and history navigation; apply a result only if it matches the active revision.
This boundary does not replace the session owner's history or cancellation rules.

## Reproduce the checks

Run `nice -n 10 make test-explorer-bridge`. Set `BRIDGE_OUTPUT` to an external
directory to change the receipt destination (default `../evidence/explorer-bridge`).
Install the pinned web development dependencies and a Playwright Chromium first;
`PLAYWRIGHT_BROWSERS_PATH` or `CHROMIUM_PATH` can select an existing browser.

The frozen checker lock pins its seeds, independent coordinate oracle, runner,
and tagged-sticker probe transports. The native and real Go/Wasm probes compare
every tagged sticker for every face, numbered layer, wide depth, inverse, half
turn, rotation and legal middle slice at each size 2–20. Every class also runs
through the production Wasm CFEN adapter and renderer selection parser. Invalid
batches must preserve all tagged stickers exactly. Public adapter checks replay
80 frozen random turns per size, CFEN round trips, frame batches, revision echoes,
and solved/unsolved capability guards with solve/fetch/install counters.

The checker separately rejects wrong-layer, reversed-sign and valid-prefix
partial-mutation controls in both runtimes. Receipts record source/oracle and
binary hashes, table hashes, actual build commands and logs, seeds, replay inputs
and frames. Embedded solver tables must remain identical to afd417c; this target
exports existing browser assets and does not generate solver tables.

Optional `--packet path.json` inputs admit up to six fixture packets. A packet
has exactly `{version:1, id, family, cases:[{size,moves}]}`; supported families
are turns, adapter, sessions, input and release. Packets cannot supply expected
states, executable code or verdicts. The checker derives expected full sticker
vectors independently. Canonicalized duplicate case sets and excess packets fail.
This fixture verdict is not approval of a parked source candidate; consume such
a candidate only with its separate accepted recovery disposition. None is
bundled with this change.

The browser check serves the actual app over local HTTP, checks all 2400 displayed
colors against oracle replay, reload and invalid-input preservation, and captures
390/1440px screens with 0, 1, 8 and the 32-token batch limit. It blocks external
requests and requires zero solver-table downloads. Raw 20×20 API timing samples
must stay below a 100ms headless p95 regression ceiling. These checks do not
qualify named-device input/frame/memory budgets or replace explorer integration.
