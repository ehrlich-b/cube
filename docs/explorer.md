# Cube explorer preview

Explore cubes from 2×2 through 20×20 and the 2⁴ and 3⁴ hypercubes.
Physical-device timing is not measured.

The default 3×3 answers “what happens if I make this turn?” Drag a sticker to
preview a layer and release to commit it; drag the background or use arrow keys
to orbit. Layer and Wide choose the same moves for drags, buttons and keys.
A second touch, a canceled pointer, Escape or lost focus cancels the preview.
Use the labeled net for a flat view of every sticker.

Practice seed repeats a 20-move mix. Undo, redo and the compact move log restore
committed positions. The log shows up to nine positions with an inline remainder.
An algorithm adds verified playback; size 2–7 known-state solving, lessons,
search, cancellation and saved links remain available in the existing controls.
Only the 3×3 surface uses Three.js 0.180.0 and WebGL2.

Choose **Follow with my cube** on a prepared solution to see each turn in words
and an arrow over the cube. The Top and Front labels anchor your grip. Next
previews the result; make that turn on your real cube and confirm it matches.
Back describes the reverse turn and also waits for confirmation.
**My cube looks different** lets you apply an extra turn or re-enter the six
faces by color. A verified replacement solution starts at that corrected state.

Run `node web/test/follow-along.mjs` after building the web assets, with
`FOLLOW_EVIDENCE` pointing to an absolute directory outside the checkout.
The fixture checks both viewport widths, physical turn geometry, confirmation,
backtracking, mismatch recovery, reduced motion and the full plan limit.

Share saves the current cube, editor draft, prepared sequence and playhead,
plus the seed, log, camera, solve method, 2D/3D view and lesson in the portable version 1 session. Original
explorer links and session files remain readable.
The limit is 8 KiB of encoded URL bytes. A longer experiment downloads a lossless
JSON session instead; Save session and Open session are always available.
The engine validates a whole imported experiment before replacing the current
one. Sessions are local files, with no remote solver or storage service.

PuzzleAdapter publishes capabilities, a copied state snapshot and a monotonic
revision. Committed state or puzzle changes increment the revision. Camera and
preview changes do not. Solver results must match the revision that requested
them; state changes cancel the pending computation.

Build with `make web-pages` (Go, Node and npm are required). It installs the
locked local renderer dependency when needed and exports a static `dist/web`.
Serve that directory with an ordinary HTTP server. The HTTP acceptance fixture
is `web/test/explorer.mjs`; the independent geometry fixture is the retained
`test/nxn_oracle.py`, exercised by `test/explorer_oracle.py` against both native
and real Wasm. `web/release.mjs` binds release metadata and checksums to the
current committed source after the HTTP run records its runtime requests.

The four browser gates (`test-explorer-gpu`, `test-explorer-input`,
`test-web-smoke`, `test-web-smoke-css`) use `web-browser-build` instead of the
full website setup. They rebuild the current renderer and Go/Wasm engine but
never install packages or export solver tables. Provision `web/node_modules`
from the locked dependencies and supply the existing browser coordinate export
as `WEB_COORDINATES=/path/to/coordinates-web-v1.bin.gz` (or put it in `web/`).
`web/browser-inputs.json` pins the package lock, native coordinate table and
its browser export; preparation checks those hashes and installed package
versions before building. Missing or mismatched inputs fail with a setup error.
When deliberately changing those inputs, update the manifest from the checked
native asset and its matching export. `CHROMIUM_PATH` selects an existing
Chromium executable; these gates do not download a browser.

Run `make scoreboard` with a provisioned Chromium to measure committed source.
It installs locked JavaScript dependencies when needed and converts the checked
native coordinates to the browser format unless `WEB_COORDINATES` supplies a
matching export. It writes `.scratch/scoreboard.json`. Set `SCOREBOARD_OUT` to
choose a different path.
The report records warm 3×3 p99 latency over 1,000 seeded uniform states,
the combined 5×5 oracle move mean, the initial gzip bytes of the Pages export,
and six journey results. A failed journey is recorded and makes the command
exit nonzero. `python3 scripts/scoreboard.py --check docs/scoreboard.json`
validates the baseline and checks that its measurement commit matches the
current tracked source, with the baseline file excluded from the comparison.

This is a playable static preview. Desktop Chromium and a 390×844 touch viewport
are automated checks; physical-device timing is not measured and gates nothing.

Solve and Learn answers “what should I check after these moves?” The shared
timeline shows Beginner and CFOP stages on 3×3, corners on 2×2, and centers,
wing pairing, parity and the reduced finish on 4×4–7×7. The larger cubes show
each wing orbit separately. Click a checkpoint to see its exact completed state;
a skipped checkpoint still has its own label at a shared move boundary.

Explore 4×4 parity opens a physical paired-edge orientation example. The net
keeps both sides of the outlined wings visible while the verified correction
plays. Make your own turn to replan from the changed cube. Share preserves
the lesson, selected checkpoint, playback step, history cursor and view.
