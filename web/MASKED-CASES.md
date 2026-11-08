# Masked 3×3 cases

Open **Find routes for your case** from the home page or **Mask pieces** from the explorer. Tap any non-center sticker to toggle the entire piece. Select a position, piece and orientation to describe the pieces you care about. Grey positions are unconstrained; selecting the same piece twice is an error.

The three-corner example initially holds every other piece solved. **Keep three corners** relaxes the rest, so shorter solutions become possible. A masked state is reachable exactly when the missing pieces can balance twists, flips and permutation parity. With one missing piece its permutation is forced; with two missing pieces either parity is available.

Library routes cover every 3×3 record in `internal/cube/algorithms_data.json`, with all 24 conjugate grips and all 16 pairs of U adjustments. A final grip restores the editor's centers. Rows show the inverse, which solves the displayed case; expand **From solved** to see the generating algorithm. Equal sequences from different named cases or adjustments remain separate entries. Filter by name or case ID and reveal eight more rows at a time.

HTM counts outer and wide turns as one, slice turns as two, and rotations as zero. STM also counts slice turns as one. Half turns count as one in both metrics. One-tap playback uses a complete library representative; live playback leaves unknown stickers grey.

Live search runs only on request, in a separate worker. Exact breadth-first pruning tables track groups of up to three selected pieces. IDA* searches increasing HTM depths, streams each shortest solution it finds, then exhausts that first solution depth or stops at the chosen time limit. Repeated faces and interchangeable orders of opposite faces are suppressed. The result states whether enumeration completed or the time limit left more routes possible. There is no guarantee a route exists within the chosen depth or can be found within the time budget. Editing or Stop terminates the search worker and rejects old results.

Fragment checks, from the repository root:

```sh
make build
node web/test/masked.mjs all
PLAYWRIGHT_BROWSERS_PATH=/work/cache/ms-playwright node web/test/masked-browser.mjs --record
```

Browser checks use the shared installed browser, or `CHROMIUM_PATH` if that cache differs from the locked Playwright revision. The recording captures actual Chromium screencast frames with the shared VP9 encoder. The algorithm file is a generated browser projection of the checked source, and the library check verifies it has not drifted.
