#!/usr/bin/env python3
"""Measure native and WebAssembly solvers on reproducible state populations."""
import argparse
import collections
import json
import os
from pathlib import Path
import random
import statistics
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'test'))
import nxn_oracle as oracle


def validate(result):
    def number(x):
        if isinstance(x, bool) or not isinstance(x, (int, float)) or not __import__('math').isfinite(x):
            raise ValueError('expected finite number')
    def fields(obj, names):
        for name in names:
            number(obj[name])
    try:
        fields(result, ('first_process_ms', 'cached_process_ms', 'initial_download_bytes', 'replay_pass_rate'))
        fields(result['machine'], ('cores', 'memory_bytes', 'load_average'))
        if not isinstance(result['machine']['go_version'], str) or not result['machine']['go_version']:
            raise ValueError('missing Go version')
        fields(result['warm_3x3'], ('seed', 'count', 'mean_ms', 'p99_ms', 'max_ms'))
        hist = result['warm_3x3']['length_histogram']
        if not hist: raise ValueError('empty histogram')
        for k, v in hist.items(): number(int(k)); number(v)
        for n in ('2', '4', '5', '6', '7'):
            fields(result['nxn'][n], ('count', 'mean_moves', 'max_moves', 'mean_process_ms', 'max_process_ms'))
        fields(result['wasm_3x3'], ('count', 'mean_ms', 'p99_ms', 'replay_passed'))
        if result['optimal'] not in ('not_measured', 'passed'):
            raise ValueError('invalid optimal status')
    except (KeyError, TypeError, ValueError) as e:
        raise ValueError('invalid scoreboard: ' + str(e)) from e


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--optimal', action='store_true')
    parser.add_argument('--full', action='store_true')
    args = parser.parse_args()
    os.chdir(ROOT)
    env = dict(os.environ)
    if not (ROOT / 'web/node_modules/.package-lock.json').is_file():
        raise RuntimeError('web dependencies must be provisioned before running the scoreboard')
    original_cache = env.get('CUBE_CACHE_DIR') or str(Path(env.get('XDG_CACHE_HOME', Path.home() / '.cache')) / 'cube')
    env.pop('CUBE_LARGE_TABLES', None)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        binary = tmp / 'cube'
        subprocess.run(['go', 'build', '-p', '2', '-o', str(binary), './cmd/cube'], check=True, env=env)
        env['CUBE_CACHE_DIR'] = str(tmp / 'cache')
        os.environ['CUBE_CACHE_DIR'] = env['CUBE_CACHE_DIR']
        os.environ.pop('CUBE_LARGE_TABLES', None)
        g = oracle.Geometry(3)
        state = g.replay(g.home, "R U F2 D' L B2 U R' F D2 L' B U2")
        process = []
        for _ in range(2):
            solution, duration = oracle.run(binary, g, state)
            if not g.solved(g.replay(state, solution)): raise RuntimeError('process replay failed')
            process.append(duration)
        tail = tmp / 'tail.json'
        subprocess.run(['go', 'test', '-p', '2', './internal/cube', '-run', '^TestCompactTailDistribution$', '-count=1', '-timeout=20m'], env=dict(env, CUBE_TAIL='1', CUBE_TAIL_JSON=str(tail)), check=True)
        warm = json.loads(tail.read_text()); samples = warm['samples']
        result = {'first_process_ms': process[0], 'cached_process_ms': process[1],
                  'machine': {'go_version': subprocess.check_output(['go', 'version'], text=True).strip(), 'cores': os.cpu_count(), 'memory_bytes': os.sysconf('SC_PAGE_SIZE') * os.sysconf('SC_PHYS_PAGES'), 'load_average': os.getloadavg()[0]},
                  'warm_3x3': {'seed': warm['seed'], 'count': len(samples), 'mean_ms': warm['mean_ms'], 'p99_ms': warm['p99_ms'], 'max_ms': max(s['ms'] for s in samples), 'length_histogram': dict(sorted(collections.Counter(str(s['turns']) for s in samples).items()))}, 'nxn': {}}
        passed = total = len(samples) + len(process)
        nxn_count = 100 if args.full else 20
        wasm_count = 200 if args.full else 20
        for n in (2, 4, 5, 6, 7):
            g = oracle.Geometry(n); rng = random.Random(20261007 + n); durations, lengths = [], []
            for _ in range(nxn_count):
                state = g.uniform_state(rng); sequence, duration = oracle.run(binary, g, state)
                if not g.solved(g.replay(state, sequence)): raise RuntimeError(f'{n}x{n} replay failed')
                durations.append(duration); lengths.append(len(sequence.split()))
            passed += nxn_count; total += nxn_count
            result['nxn'][str(n)] = {'count': len(lengths), 'mean_moves': statistics.mean(lengths), 'max_moves': max(lengths), 'mean_process_ms': statistics.mean(durations), 'max_process_ms': max(durations)}
            print(f'{n}x{n}: {nxn_count} states replayed', flush=True)
        # Build the same fingerprinted, optimized artifact served by the site.
        subprocess.run(['node', 'web/prepare-browser-inputs.mjs'], env=env, check=True)
        subprocess.run(['node', 'web/build-renderer.mjs'], env=env, check=True)
        subprocess.run(['cp', 'web/node_modules/three/LICENSE', 'web/THREE-LICENSE.txt'], check=True)
        subprocess.run(['go', 'build', '-p', '2', '-trimpath', '-gcflags=github.com/ehrlich-b/cube/...=-l', '-gcflags=runtime=-l', '-ldflags=-s -w', '-o', 'web/cube.wasm', './cmd/cubewasm'], env=dict(env, GOOS='js', GOARCH='wasm'), check=True)
        subprocess.run(['node', 'web/optimize-wasm.mjs'], env=env, check=True)
        subprocess.run(['node', 'web/build-solver-assets.mjs'], env=env, check=True)
        goroot = subprocess.check_output(['go', 'env', 'GOROOT'], text=True).strip()
        subprocess.run(['cp', str(Path(goroot) / 'lib/wasm/wasm_exec.js'), 'web/wasm_exec.js'], check=True)
        subprocess.run(['node', 'web/build-pages.mjs'], env=env, check=True)
        wasm = ROOT / 'web/cube.wasm'
        asset = ROOT / 'web/coordinates-web-v1.bin.gz'
        states = tmp / 'states.json'; states.write_text(json.dumps([s['cfen'] for s in samples[:wasm_count]]))
        wasm_exec = ROOT / 'web/wasm_exec.js'
        data = subprocess.check_output(['node', 'scripts/scoreboard_wasm.cjs', str(wasm_exec), str(wasm), str(asset), str(states)], text=True)
        result['wasm_3x3'] = json.loads(data); passed += result['wasm_3x3']['replay_passed']; total += wasm_count
        result['replay_pass_rate'] = passed / total
        # Observe a fresh landing-page load up to engine initialization.
        result['initial_download_bytes'] = int(subprocess.check_output(
            ['node', 'scripts/scoreboard_page.mjs'], text=True, env=env).strip())
        result['optimal'] = 'not_measured'
        if args.optimal:
            cache_env = dict(env, CUBE_CACHE_DIR=original_cache, CUBE_CACHE_ONLY='1')
            probe = subprocess.run(['go', 'test', '-p', '2', './internal/cube', '-run', '^TestScoreboardOptimalCaches$', '-count=1'], env=cache_env)
            if probe.returncode == 0:
                subprocess.run(['make', 'test-optimal'], env=cache_env, check=True)
                result['optimal'] = 'passed'
        validate(result)
        output = Path(os.environ.get('SCOREBOARD_OUTPUT_DIR', ROOT / 'docs'))
        output.mkdir(parents=True, exist_ok=True)
        (output / 'solver-scoreboard.json').write_text(json.dumps(result, indent=2) + '\n')
        (output / 'SCOREBOARD.md').write_text('# Solver scoreboard\n\nGenerated by `make solver-scoreboard`. Times are milliseconds. Initial download bytes are uncompressed response bodies observed on a fresh landing-page load through engine initialization, excluding solver data fetched for a solve. The build requires locked web dependencies, the checksum-verified browser coordinates (`WEB_COORDINATES` may point to them), and a cached Playwright Chromium (`CHROMIUM_PATH` may select it).\n\n```json\n' + json.dumps(result, indent=2) + '\n```\n')

if __name__ == '__main__': main()
