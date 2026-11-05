# Portable explorer sessions

The explorer answers “where am I in this experiment?” Turn and explore sizes
2–20; solving supports 2–7. Save session preserves every recorded state, its
undo/redo cursor, the algorithm draft (including unfinished text), and the
prepared sequence and playback position. Scrubbing records one history entry;
a new move after undo replaces the redo branch. Imports are validated in full
before replacing the open experiment. Cancellation and worker failure leave
its input, history and playback available. Changing a cube invalidates pending
computation by revision and request ID.

Share copies a link only when its complete UTF-8 URL is at most 8 KiB
(8192 bytes). Larger experiments download `cube-session.json` instead; send that
file and use Open session to restore it. Save session always downloads a file.
The browser also saves the complete current experiment locally for reloads.
A `#local` address refers to that tab's saved experiment; share the file
with someone else. If browser storage is full or unavailable, save a file before
reloading a large experiment. Original scramble/state/algorithm links remain
readable within the same link cap.

## Decoded file schema, version 1

A session is UTF-8 JSON, at most 16 MiB **before parsing**. There is no archive,
compression or executable macro format. Unknown top-level, history-entry and
sequence fields are rejected. Required fields:

```json
{"version":1,"size":3,"history":[{"cfen":"YB|Y9/R9/B9/W9/O9/G9","move":null,"position":-1}],"cursor":0,"draft":"","scramble":"","base":"","sequence":null}
```

- `size`: integer 2–20. `history`: 1–2048 entries in order, with the redo branch
  included. `cursor`: integer index into that array. A full history stops new
  entries with a save prompt; it never silently discards earlier turns.
- Each entry's `cfen` is a canonical concrete YB state for this size (at most
  4808 characters). Its `move` is null for the initial state or a scrub, or one
  WCA token that must replay from the preceding entry to this state.
  `position` is -1, or an index into the prepared sequence's verified frames.
- `draft` and `scramble`: strings of at most 65536 characters each. The draft
  is not interpreted. `base`: empty or a canonical CFEN of at most 4808
  characters. Scramble notation and provenance are validated for this size.
- Optional `explorer`: `{seed,labels,camera,method,mode,view}` retains the practice seed (up to
  100 characters), one log label per history entry (up to 256 characters each),
  and two finite camera angles bounded to ±36000 degrees. Older portable files
  without this field use the default camera and labels derived from moves.
  Optional `method` is kociemba/beginner/cfop on size 3 or reduction otherwise;
  `mode` is practice/lesson/search and `view` is 3d/net. Older files omit these.
- `sequence`: null, or `{base,moves,index,kind,title,stages,selectedStage,lesson}`.
  `base` is canonical CFEN. `moves` contains at most 4096 individual WCA tokens,
  each at most 8 characters. `index` is an integer from zero to the move count.
  `kind` is ALGORITHM, SOLUTION, CHECKPOINT or SEARCH RESULT. CHECKPOINT
  supports sizes 2–7; SEARCH RESULT requires size 3. `title` is at most 256 characters. SOLUTION must finish solved.
  Frames are rebuilt from the base; the cursor's history state and position
  must exactly match the sequence's frame and index.
- `stages`: at most 32 stage objects and 262144 JSON characters in total. Each
  has a name (up to 256 characters), integer turns (0–4096), cases (at most 64
  strings of up to 256 characters), and moves. Concatenated stage moves must
  equal the full sequence. Optional `after.cfen` must match its replay boundary.
  Solver stage receipts and offsets are retained as bounded descriptive data.
  `selectedStage` is null or an integer stage index.
- Optional CHECKPOINT `lesson` retains title (up to 256 characters), check (2048),
  and at most 64 actions with instruction text (2048) and bounded move tokens.
  The 4×4 parity lesson may set `focus` to wings. Turns and checkpoint states
  are validated by replay independently of these descriptive instructions.
  Legacy beginner checkpoint sessions without this metadata are replanned.

CFEN decoding permits at most 400 stickers per face and bounded numeric runs.
All recorded states are checked for size, color counts and canonical encoding;
3×3 also uses the engine's physical validity check. This schema does not claim
physical reachability for arbitrary imported larger-cube sticker arrangements.
The file bound, state/move counts and string bounds limit decoding and replay
work. Import errors leave the open session unchanged. The UI shows 64 sequence
moves initially, with “+N more” to reveal further moves in compact batches.

Run `nice -n 10 make test-explorer-p0-sessions`. The committed fixtures come
from the independent Python integer-geometry oracle, not the browser engine.
The browser test intercepts workers only for reproducible cancellation,
failure, mismatched-request and late-result controls; solve/replay checks use
real Go/Wasm workers. Set `EXPLORER_EVIDENCE` to store logs and screenshots in
an external directory, and provision Chromium or set `CHROMIUM_PATH`.
