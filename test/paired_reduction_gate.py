#!/usr/bin/env python3
"""Compare two executables on the unchanged 1,000 independent NxN fixtures.

Each slice, wide turn, half turn and rotation counts once. Both executables run
in fresh processes, alternating first/second order per fixture. Setup is warmed
once per size before timing, using the same cache and CPU environment.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import statistics
import subprocess

import nxn_oracle as oracle


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def metrics(records):
    result = {}
    for n in (2, 4, 5, 6, 7):
        cases = [r for r in records if r['size'] == n]
        result[n] = {}
        for name in ('baseline', 'candidate'):
            lengths = [len(r[name]['sequence'].split()) for r in cases]
            uniform = [len(r[name]['sequence'].split()) for r in cases
                       if r['batch'] == 'uniform']
            times = [r[name]['ms'] for r in cases]
            result[n][name] = dict(mean=statistics.mean(lengths), max=max(lengths),
                                  uniform_mean=statistics.mean(uniform), uniform_max=max(uniform),
                                  ms=statistics.mean(times), max_ms=max(times))
        old, new = result[n]['baseline'], result[n]['candidate']
        result[n]['combined_improvement'] = 1 - new['mean'] / old['mean']
        result[n]['uniform_improvement'] = 1 - new['uniform_mean'] / old['uniform_mean']
        result[n]['latency_ratio'] = new['ms'] / old['ms']
    return result


def check_paired_limits(n, row):
    for batch in ('combined', 'uniform'):
        assert row[batch + '_improvement'] >= .10 - 1e-9, (
            f'{n}x{n} {batch}: improvement below 10%')
    assert row['latency_ratio'] <= 1.10, (
        f'{n}x{n}: fresh CLI latency regressed more than 10%')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=Path, required=True)
    parser.add_argument('--candidate', type=Path, default=Path('dist/cube'))
    parser.add_argument('--output', type=Path, default=Path('.scratch/reduction-paired.json'))
    args = parser.parse_args()
    binaries = dict(baseline=args.baseline.resolve(), candidate=args.candidate.resolve())
    assert binaries['baseline'] != binaries['candidate']
    assert all(p.is_file() for p in binaries.values()), 'build both executables first'
    scratch = Path('.scratch').resolve()
    scratch.mkdir(exist_ok=True)
    os.environ.setdefault('CUBE_CACHE_DIR', str(scratch / 'cube-cache'))
    documented = oracle.documented_metrics()
    records, parity_records = [], []
    references = {name: [] for name in binaries}
    g = oracle.Geometry(4)
    for parity, alg in (('OLL', oracle.OLL), ('PLL', oracle.PLL),
                        ('both', oracle.OLL + ' ' + oracle.PLL)):
        state = g.replay(g.home, alg)
        for grip in g.orientations():
            source = g.replay(state, grip)
            record = dict(parity=parity, grip=grip, source=g.cfen(source))
            for name, binary in binaries.items():
                seq, ms = oracle.run(binary, g, state, (grip,) if grip else ())
                assert g.solved(g.replay(source, seq)), (name, parity, grip)
                record[name] = dict(sequence=seq.strip(), ms=ms)
            parity_records.append(record)
    print('Both executables: OLL, PLL and combined parity replayed in all 24 grips.', flush=True)
    for n in (2, 4, 5, 6, 7):
        g = oracle.Geometry(n)
        rng = random.Random(20261007 + n)
        grips = g.orientations()
        # Exclude first cache creation/OS page faults from cached CLI latency.
        for binary in binaries.values():
            warm = g.replay(g.home, 'R U')
            seq, _ = oracle.run(binary, g, warm)
            assert g.solved(g.replay(warm, seq))
        for batch in ('uniform', 'scramble'):
            for index in range(100):
                state = (g.uniform_state(rng) if batch == 'uniform'
                         else g.replay(g.home, g.scramble(rng)))
                extra = (grips[index],) if index < 24 and grips[index] else ()
                source = g.replay(state, extra[0]) if extra else state
                record = dict(size=n, batch=batch, index=index, start=g.cfen(state),
                              extra=list(extra), source=g.cfen(source))
                order = list(binaries) if index % 2 == 0 else list(reversed(binaries))
                for name in order:
                    seq, ms = oracle.run(binaries[name], g, state, extra)
                    replay = g.replay(source, seq)
                    assert seq.strip() or g.solved(source), (name, n, batch, index)
                    assert g.solved(replay), (name, n, batch, index, seq)
                    assert sorted(source) == sorted(replay)
                    record[name] = dict(sequence=seq.strip(), ms=ms)
                records.append(record)
                if n == 2 and index % 10 == 0:
                    ref = oracle.Geometry(3)
                    source3 = ref.replay(ref.home, "R U R' U'")
                    for name in order:
                        seq, ms = oracle.run(binaries[name], ref, source3)
                        assert ref.solved(ref.replay(source3, seq))
                        references[name].append(ms)
            cases = [r for r in records if r['size'] == n and r['batch'] == batch]
            print(f'{n}x{n} {batch}: 100 cases per executable; ' + '; '.join(
                f'{name} {statistics.mean(len(r[name]["sequence"].split()) for r in cases):.2f} moves, '
                f'{statistics.mean(r[name]["ms"] for r in cases):.2f} ms' for name in binaries), flush=True)
            progress = args.output.with_name(args.output.stem + '-progress.json')
            progress.parent.mkdir(parents=True, exist_ok=True)
            progress.write_text(json.dumps(dict(cases=records, parity=parity_records)) + '\n')
        # Preserve the original full-output/step-count and solved CFEN contracts.
        state = g.uniform_state(rng)
        for binary in binaries.values():
            seq, _ = oracle.run(binary, g, state, headless=False)
            assert g.solved(g.replay(state, seq))
            result = subprocess.run([str(binary), 'solve', '--dimension', str(n), '--start',
                                     g.cfen(state), '--cfen', '--headless'],
                                    capture_output=True, text=True, timeout=10)
            expected = 'YB|' + '/'.join(oracle.COLORS[f] + str(n*n) for f in oracle.CFEN_ORDER)
            assert result.returncode == 0 and result.stdout == expected
    summary = metrics(records)
    failures = []
    for n, row in summary.items():
        for name in binaries:
            cases = [r for r in records if r['size'] == n]
            try:
                # Keep the established size-2/6/7 move gates unchanged.
                if n in (2, 6, 7):
                    oracle.check_move_mean(n, 'combined',
                        [len(r[name]['sequence'].split()) for r in cases], documented[n][0])
                    oracle.check_move_mean(n, 'uniform',
                        [len(r[name]['sequence'].split()) for r in cases if r['batch'] == 'uniform'],
                        documented[n][2])
                if n == 2:
                    oracle.check_two_by_two_latency([r[name]['ms'] for r in cases], references[name])
            except AssertionError as error:
                failures.append(str(error))
        if n in (4, 5):
            try:
                check_paired_limits(n, row)
            except AssertionError as error:
                failures.append(str(error))
        print(f'{n}x{n}: {row}', flush=True)
    fixture_bytes = json.dumps([{k: r[k] for k in ('size', 'batch', 'index', 'start', 'extra')}
                                for r in records], sort_keys=True).encode()
    payload = dict(metric='slice/wide/half/rotation each count once', cases_per_executable=1000,
                   fixture_sha256=hashlib.sha256(fixture_bytes).hexdigest(),
                   gomaxprocs=os.environ.get('GOMAXPROCS'),
                   cache_mode='cached tables; fresh CLI per case',
                   binary_sha256={name: digest(p) for name, p in binaries.items()},
                   oracle_sha256=digest(Path(oracle.__file__)), summary=summary,
                   failures=failures, parity=parity_records, cases=records,
                   compact_reference_ms=references)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, indent=2) + '\n')
    assert not failures, failures
    print('PASS: 2,000 fixture solutions plus parity and CLI contracts; all paired gates.', flush=True)


if __name__ == '__main__':
    main()
