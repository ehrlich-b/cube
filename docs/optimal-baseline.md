# Optimal solver baseline

On a 16-core machine with 82.42 GiB of memory, the unchanged solver was measured on 50 deterministic uniformly sampled legal states, using two workers and a 180-second per-state limit. Other workloads shared the machine, so wall times include contention. Solution lengths are in face turns. The sample is fixed by seed 2026100714.

| Measure | Result |
| --- | --- |
| Median | 32.18 s |
| 90th percentile (nearest rank) | 118.42 s |
| Maximum | >180 s (lower bound) |
| Timeouts | 1 of 50 |

The median uses the mean of the 25th and 26th ordered times; p90 is the 45th. Timeouts are right-censored at 180 seconds. Bounds reflect all 50 states, not just completed searches. Timeouts may report slightly more than 180 seconds as the solver checks its deadline.

Cold large-table initialization, including generation and any loading, took 684.69 seconds; a separate warm initialization took 4.01 seconds. Both exclude the preceding coordinate-table setup and are excluded from the per-state search times. The data and SHA-256 hashes of the raw benchmark and warm-load logs are in `docs/optimal-baseline.json`. Per-thread node rates divide aggregate nodes by elapsed search time and two configured workers; depths below 13 use one worker, so these are normalized rates rather than measured per-thread CPU throughput.
