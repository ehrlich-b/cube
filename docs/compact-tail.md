# Compact search tail measurements

The search cursor stores three unsigned 16-bit coordinates and an unsigned
32-bit candidate mask. The largest coordinate is an eight-piece permutation
rank, 40,319; the move mask needs 18 bits. On 64-bit native builds each node
shrinks from 32 to 12 bytes, and a view's two 31-node stacks shrink from 1,984
to 744 bytes. Widen coordinates to `int` **before** multiplying by the 18-move
stride. This avoids overflow for high permutation ranks. Search scheduling,
pruning, deadlines, solution quality and table/cache formats are unchanged.

The initial three interleaved pairs on an AMD Ryzen 9 6900HX, Linux amd64,
Go 1.27.2, `nice -n 10` (effective niceness 19), `GOMAXPROCS=1`, measured median run p99 **60.00 →
48.47 ms (19.2% lower)**. Changed means were **6.46–6.78 ms**. This compares
against the unmodified `bb0bcbc` solver on the same host, rather than the
older Mac measurement in README. Background load can affect timings.
Every solution and DFS operation count matched the baseline across all three
1,000-state pairs. All 6,000 answers independently replayed to solved with at
most 20 face turns. These are sampled latencies, not worst-case bounds.

To reproduce, use separate baseline and changed checkouts with the same Go
compiler. Copy only `internal/cube/compact_tail_test.go` into the baseline
checkout (measurement instrumentation, no production changes), then build each
Go test executable:

```sh
go test -p 2 -c -o before.test ./internal/cube  # in baseline checkout
go test -p 2 -c -o after.test ./internal/cube   # in changed checkout
# In the changed checkout, with executable paths adjusted as needed:
nice -n 10 python3 test/compact_tail.py --before ../baseline/before.test --after ./after.test --output .scratch/tail-pairs
```

Give both processes the same private `HOME` and `CUBE_CACHE_DIR`. The runner
sets one Go worker, clears optional large-table selection, and runs B/A, A/B,
B/A sequentially. Each process loads compact tables before timing. JSON files
retain seed 2026100709, every state's CFEN, solution, elapsed time, operation
count, mean and nearest-rank p99. `summary.json` records toolchain, CPU, niceness,
load before each run, independent replay results and the explicit 100 ms /
10% / 50 ms acceptance gate. An existing output directory is never overwritten.
`make bench-compact-tail` writes a single distribution to
`.scratch/compact-tail.json` (override with `CUBE_TAIL_JSON`).

Play through the three states requiring the most search work:

```sh
make build
python3 test/compact_tail_demo.py --report .scratch/tail-pairs/1-after.json --interactive
```

Press Enter for each face turn, or `q` to exit. Omit `--interactive` for a
terminal capture showing the scrambled and solved nets. The demo solves each
CFEN again through the CLI, then replays it using the separate Python physical
sticker geometry, rather than trusting a stored solved flag. The highest-work
fixtures (including states 642 and 758) also run in the ordinary Go tests.
