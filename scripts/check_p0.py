#!/usr/bin/env python3
"""Independent geometry, native/Wasm moves and complete portable-state checks.

Expected states come only from the integer 3D oracle. Acceptance compares every
sticker, not a checksum, solved flag, or agreement between two engine builds.
This runner does not certify physical devices or general NxN reachability.
"""
import argparse
import json
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'test'))
from nxn_oracle import Geometry  # noqa: E402
from explorer_session_fixtures import canonical  # noqa: E402


def run(command, payload=None):
    result = subprocess.run(command, cwd=ROOT, input=None if payload is None else json.dumps(payload),
                            capture_output=True, text=True, timeout=180)
    if result.returncode:
        raise RuntimeError(f'{command}: {result.returncode}\n{result.stdout}\n{result.stderr}')
    return result.stdout


def inverse(move):
    return move if move.endswith('2') else move[:-1] if move.endswith("'") else move + "'"


def compare(g, actual, expected):
    assert actual['size'] == g.n
    assert actual['cfen'] == canonical(g, expected), 'canonical CFEN differs'
    assert actual['faces'] == {f: expected[i*g.n*g.n:(i+1)*g.n*g.n]
                               for i, f in enumerate('FBLRUD')}, 'complete sticker state differs'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--evidence', required=True, type=Path)
    args = parser.parse_args()
    out = args.evidence.resolve()
    assert out != ROOT and ROOT not in out.parents, 'keep evidence outside the checkout'
    out.mkdir(parents=True, exist_ok=True)
    run(['go', 'build', '-p', '2', '-o', str(out/'native'), './tools/check-p0'])
    results, sessions = [], []
    for n in range(2, 21):
        g = Geometry(n)
        rng = random.Random(20261023 + n)
        scramble = ' '.join(f'{rng.randrange(1,n+1)}{rng.choice("URFDLB")}{rng.choice(["", "2", chr(39)])}' for _ in range(40))
        start = g.replay(g.home, scramble)
        bases = [f'{k}{f}{w}' for k in range(1, n+1) for f in 'URFDLB' for w in ['', 'w']]
        bases += list('xyz') + (list('MES') if n % 2 else [])
        moves = [base + suffix for base in bases for suffix in ['', "'", '2']]
        algorithms = moves + [f'{base} {inverse(base)}' for base in bases] + [' '.join([base]*4) for base in bases]
        invalid = ['R nope', f'R {n+1}U', f'R {n+1}Rw'] + (['R M', 'R E', 'R S'] if n % 2 == 0 else [])
        requests = [{'op': 'twist', 'size': n, 'cfen': canonical(g, start), 'moves': a} for a in algorithms + invalid]
        expected = [g.replay(start, a) for a in algorithms]
        observations = {}
        for name, command in [('native', [str(out/'native')]), ('wasm', ['node', 'scripts/check_p0_wasm.cjs'])]:
            observed = json.loads(run(command, requests))
            assert len(observed) == len(requests)
            for index, (request, actual) in enumerate(zip(requests, observed)):
                if index >= len(algorithms):
                    assert not actual['ok'], (n, name, request, 'invalid move accepted')
                else:
                    assert actual['ok'], (n, name, request, actual)
                    compare(g, actual['data']['state'], expected[index])
            # Deliberately feed wrong sign/layer and a one-sticker mutation
            # into exactly the comparator that accepted real snapshots.
            first = observed[0]['data']['state']
            faults = [observed[1]['data']['state'], observed[36]['data']['state']]
            mutated = json.loads(json.dumps(first)); mutated['faces']['F'][0] = 'invalid'
            faults.append(mutated)
            for fault in faults:
                try: compare(g, fault, expected[0])
                except AssertionError: pass
                else: raise AssertionError((n, name, 'negative control escaped'))
            observations[name] = {'legal': len(algorithms), 'invalid': len(invalid), 'negativeControls': 3}
        # Cross the serialization boundary in both directions and compare all
        # stickers, including redo frames after the selected history cursor.
        history_moves = ['R', 'U', f'{n}F', '2Rw', 'x', "D'", 'L', 'B']
        frames, state = [], g.home
        for move in [None] + history_moves:
            if move: state = g.replay(state, move)
            text = canonical(g, state)
            native = run(['dist/cube', 'twist', '', '--dimension', str(n), '--start', text, '--cfen']).strip()
            assert native == text, (n, native, text)
            frames.append({'cfen': text, 'move': move, 'position': -1})
        sessions.append({'version': 1, 'size': n, 'history': frames, 'cursor': 6, 'draft': 'unfinished\nR U',
                         'scramble': '', 'base': '', 'sequence': None,
                         'explorer': {'seed': '20261023', 'labels': ['Start'] + history_moves, 'camera': [-31, 47]}})
        row = {'size': n, 'stickersPerState': 6*n*n, 'backends': observations, 'nativeRoundTrips': len(frames), 'scramble': scramble,
               'startCFEN': canonical(g, start), 'legalAlgorithms': algorithms, 'rejectedAlgorithms': invalid,
               'negativeControlKinds': ['wrong-sign', 'wrong-layer', 'damaged-sticker']}
        results.append(row)
        print(f'PASS {n}x{n}: {len(algorithms)} legal/inverse/fourth-power cases per backend, {len(invalid)} rejections, complete {6*n*n}-sticker states', flush=True)
    portable = json.loads(run(['node', 'scripts/check_p0_wasm.cjs', '--sessions'], sessions))
    assert len(portable) == 19
    for row, data in zip(portable, sessions):
        g = Geometry(data['size'])
        assert row['exactRoundTrip'] and row['cursor'] == 6 and len(row['frames']) == 9
        for index, state in enumerate(row['frames']):
            expected = g.replay(g.home, ' '.join(entry['move'] for entry in data['history'][1:index+1]))
            compare(g, state, expected)
            native = run(['dist/cube', 'twist', '', '--dimension', str(g.n), '--start', state['cfen'], '--cfen']).strip()
            assert native == data['history'][index]['cfen']
    report = {'source': run(['git','rev-parse','HEAD']).strip(), 'sizes': results, 'portable': portable,
              'validity': 'bounded structure, color counts and exact canonical round trips; 3x3 engine validation',
              'reachability': 'legal-move provenance only; no general NxN reachability claim',
              'physicalDevices': 'not exercised by this runner'}
    (out/'results.json').write_text(json.dumps(report, indent=2)+'\n')
    print('PASS 171 complete native-to-Wasm-to-native history frames; exact session encoding, cursor and redo; 95 atomic rejection controls', flush=True)


if __name__ == '__main__':
    main()
