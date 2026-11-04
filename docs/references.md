# Native reference comparison

The full comparison is **DEFERRED** until after **2026-11-06 18:27
America/New_York (23:27 UTC)**. No full-sample speed or optimality target has
been established by these checks. Native references have been built without
running their table generators. Cube Explorer is Windows-only and is
`not_measured` for that reason.

## Pinned sources and inputs

| Solver | Source commit | Build | Full result |
|---|---|---|---|
| cube | `0ea1d095693620c8fffc112c6a3900aeb163f66a` (base) | Go, plus the benchmark protocol tool | DEFERRED |
| [min2phaseCXX](https://github.com/lilborgo/min2phaseCXX) | `db0ee5f431178f2153f9aa60581bd6ca59e89391` | g++ 13.3.0, C++14, O3 | not_measured; DEFERRED |
| [vcube](https://github.com/Voltara/vcube) | `9f5bc2cce18f29437879ace825f22917f6705378` | g++ 13.3.0, C++17, O3, AVX2/BMI/BMI2/LZCNT | not_measured; DEFERRED |
| [nissy-classic](https://github.com/sebastianotronto/nissy-classic) | `486e051ce56f5c028a69217122bcd7d5a5431425` | g++ 13.3.0 driver, C99, O3, pthread | not_measured; DEFERRED |
| Cube Explorer | unavailable | Windows-only | not_measured |

The source tree at the base commit exports the exact populations with
`nice -n 10 make export-reference-fixtures`. Copies are committed under
`test/fixtures/reference/`; no reference solver source or table is committed.
The harness rejects changed population hashes and tracked reference-source
modifications. `metadata.json` records the tested cube HEAD, machine core count,
memory, and fixture hashes; `builds.json` records verified reference commits,
compiler commands, binary hashes, and any build error. A clone/build failure
leaves the corresponding result `not_measured` and preserves stdout/stderr.

| Input | Seed | Count | SHA-256 |
|---|---:|---:|---|
| `reference-uniform-1000.txt` | 2026100709 | 1,000 | `f29439c1d9bd35a44324e0d7c59a385d659b66c391dce660883ce5a0d7b5bf8e` |
| `reference-optimal-10.txt` | 2026100714 | 10 | `68559f52dacda340af5501488bc74951057b678004a63dc770cb3fb3de3b20c2` |
| `shallow-10.json` | explicit move sequences | 10 | `250c0c6cfc7c81c9db9a77ff3c41906bf900b02f6f18a462b853fd7bb90407b1` |

## Shallow correctness numbers

A machine with 16 logical cores and 16,267,804,672 bytes of memory checked the
same ten fixed states, from solved through three turns, with both cube methods.
Every answer replayed through `test/first_layer_oracle.py`, a Python geometry
model independent of the Go solver. The optimal lengths matched independent
breadth-first enumeration, whose radius-zero through radius-three sphere counts
are 1, 18, 243, and 3,240. The persistent two-phase protocol is checked on the
same ten states as well. These shallow cases are not the uniform optimal sample.

| Method | Independently replayed | Exact-distance checks | Mean length |
|---|---:|---:|---:|
| cube default two-phase | 10/10 | not an optimality claim | 7.3 |
| cube `--optimal` | 10/10 | 10/10 | 1.8 |
| Native reference solvers | not_measured | not_measured | not_measured |

Shallow timings are not used as speed evidence. The full results table remains:

| Population / solver | Mean | p99 | Max | Mean length | Process start | Threads | Table bytes |
|---|---|---|---|---|---|---:|---|
| 1,000 two-phase / cube | DEFERRED | DEFERRED | DEFERRED | DEFERRED | DEFERRED | 1 | DEFERRED |
| 1,000 two-phase / min2phaseCXX | DEFERRED | DEFERRED | DEFERRED | DEFERRED | DEFERRED | 1 | DEFERRED |
| 10 optimal / cube | DEFERRED | DEFERRED | DEFERRED | DEFERRED | DEFERRED | 2 search workers, 1 CPU budget | DEFERRED |
| 10 optimal / vcube | DEFERRED | DEFERRED | DEFERRED | DEFERRED | DEFERRED | 1 | DEFERRED |
| 10 optimal / nissy-classic | DEFERRED | DEFERRED | DEFERRED | DEFERRED | DEFERRED | 1 | DEFERRED |

## Commands and measurement contract

Set `RESULTS` to an output directory outside the checkout. No dependencies are
installed; only the existing g++ or clang++ driver is used for native references.
All children run at nice 10 with `CUBE_CACHE_DIR=.scratch/cube-cache` and
`NISSYDATA=.scratch/nissy-data` (resolved against the repository).

```sh
nice -n 10 python3 scripts/reference_bench.py prepare --output "$RESULTS"
nice -n 10 python3 -m unittest discover -s test -p 'reference_bench_test.py'
nice -n 10 python3 scripts/reference_bench.py shallow --output "$RESULTS"
# Available only after the date above; no early-execution override exists.
nice -n 10 python3 scripts/reference_bench.py full --output "$RESULTS"
```

`prepare` clones pinned sources into `.scratch/`, checks their identities, and
builds only. It does not run reference solvers. The min2phase adapter links the
upstream library source list, including `tests.cpp` required by `tools.cpp`.
Nissy is C99; each source is explicitly passed as `-x c` to the g++ driver.
vcube is built directly from its executable/library sources, avoiding a
requirement for an additional compiler or Cpputest installation. The complete
argument arrays are emitted in `builds.json`.

The full two-phase comparison starts one persistent process per solver,
initializes it with the same shallow warm-up state, then alternates cube-first
and min2phase-first for each identical exported state. Only one solve is active
at a time; both have one CPU budget and one search worker. `paired.jsonl` keeps
state identity, answer, engine solve time, and independently replayed length.
The JSON summary reports arithmetic mean, nearest-rank p99, max and mean length.
Process start means launch through readiness and warm-up, recorded separately
from solve latency, with a UTC launch timestamp. The min2phase initialization
uses its in-memory tables and reports their byte count; it is not a cached-file
startup benchmark. cube's first measured state does not pay table setup.

The optimal commands are `cube solve --optimal --time-limit 600s --headless
--start CFEN`, `vc-optimal --coord=208 --workers=1 --ordered`, and `nissy solve
optimal -t 1 -n 1 SCRAMBLE`. Coordinate 208 uses the smaller supported vcube
table suited to the stated memory. Reference move inputs are obtained by
inverting a cube answer and independently checking that the resulting scramble
constructs the exact exported state. Reference answers must pass the same
independent sticker replay; reported native lengths must match parsed moves.
Raw outputs, thread counts, UTC process starts, end-to-end durations, table
file sizes and failures are retained. Optimal process times include setup;
no cold process result is presented as warm search latency.
One-shot stdout streams directly to `.stdout.log`, preserving partial lines
even on timeout or a resource stop; stderr remains in `.stderr.log`.
Each launched process writes `.process.json` with its UTC start, elapsed time,
return code, stop reason, peak RSS and table file sizes after shutdown. Failed
optimal rows retain that metadata alongside their `not_measured` error, including
when output parsing or independent replay fails after a successful process exit.

Original two-phase thresholds remain mean <50 ms, p99 <250 ms, every length
at most 20. The practical optimal target remains median <60 seconds and every
state <10 minutes. A full PASS additionally requires all three optimal solvers
to complete all ten states and agree on lengths; missing/censored populations
remain INCOMPLETE, never PASS. The full command exits nonzero on an incomplete
or failed numerical verdict; cube timeouts are recorded per state and the
remaining states are still attempted. The historical twenty-state benchmark is not
replaced by these ten exported reference states.

Tables remain in `.scratch/`. Every child has a two-hour wall-clock ceiling,
a 24,000,000,000-byte individual-file ceiling, and an address-space ceiling of
the smaller of 24 GB and 80% of physical memory. The watchdog checks table file
sizes and kills the process group on a size/time violation. These stricter
whole-process limits also bound table generation; failures remain explicit.
No production pruning table is generated by `prepare` or the shallow check.
No UI is changed, so browser journeys do not apply to this harness.
