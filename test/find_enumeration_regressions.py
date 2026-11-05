#!/usr/bin/env python3
"""Compare complete CLI path sets with exhaustive independent 3D sticker replay."""
import argparse
import itertools
import json
from pathlib import Path
import random
import subprocess
from nxn_oracle import Geometry

FACE_ORDER = {f: i for i, f in enumerate('FBLRUD')}
AXIS = {f: axis for axis, faces in enumerate(('RL', 'UD', 'FB')) for f in faces}


def canonical(path):
    # Sort each uninterrupted axis block stably by face. This represents the
    # equivalence class of all swaps of adjacent opposite-face turns.
    result, block, axis = [], [], None
    for token in (*path, ''):
        face = next((c for c in token if c.isalpha()), '')
        next_axis = AXIS.get(face)
        if block and (next_axis != axis or next_axis is None):
            result.extend(sorted(block, key=lambda m: FACE_ORDER[next(c for c in m if c.isalpha())]))
            block = []
        if next_axis is None:
            if token:
                result.append(token)
        else:
            block.append(token)
        axis = next_axis
    return tuple(result)


def expected(g, scramble, alphabet, bound, extra, raw):
    state = g.replay(g.home, scramble)
    # Repeated notation and aliases denote a single alphabet entry; retain the
    # first spelling by comparing geometric permutations, independently of Go.
    unique = {}
    for move in alphabet.split():
        unique.setdefault(tuple(g.permutation(move)), move)
    moves = list(unique.values())
    found, shortest = set(), None
    for depth in range(bound + 1):
        if shortest is not None and depth > shortest + extra:
            break
        for path in itertools.product(moves, repeat=depth):
            if g.replay(state, ' '.join(path)) == g.home:
                shortest = depth if shortest is None else shortest
                found.add(' '.join(path if raw else canonical(path)))
    return found


def run(binary, n, scramble, alphabet, bound, extra, raw, limit=0, json_output=True):
    g = Geometry(n)
    args = [binary, 'find', '--target', g.cfen(g.home), '--dimension', str(n),
            '--start', scramble, '--moves', alphabet, '--max-moves', str(bound),
            '--all', '--extra', str(extra), '--limit', str(limit)]
    if raw:
        args.append('--raw')
    if json_output:
        args.append('--json')
    return subprocess.check_output(args, text=True, timeout=30)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', default='./dist/cube')
    args = parser.parse_args()
    binary = str(Path(args.binary).resolve())

    # A wildcard must not bypass fixed-center feasibility and trigger a full
    # depth-eight traversal for a target that face turns cannot reach.
    for flags in ([], ['--all', '--limit', '1'], ['--all', '--raw']):
        command = [binary, 'find', '--target', 'YB|W9/?9/?9/?9/?9/?9',
                   '--max-moves', '8', '--json', *flags]
        assert json.loads(subprocess.check_output(command, text=True, timeout=5)) == []

    # A complete target with a single flipped edge is also unreachable even
    # though its centers match. Enumeration must reject it before traversing
    # the depth-eight sticker tree, in both canonical and raw modes.
    for flags in ([], ['--all', '--limit', '1'], ['--all', '--raw'],
                  ['--all', '--moves', "R R' U U'", '--extra', '1']):
        command = [binary, 'find', '--target', 'YB|Y9/R9/B9/W3OW5/O7WO/G9',
                   '--max-moves', '8', '--json', *flags]
        assert json.loads(subprocess.check_output(command, text=True, timeout=5)) == []

    # Even a wildcard at the center must retain coordinate bounds. JSON alone
    # also selects enumeration, so exercise that dispatch as well as all/raw.
    for flags in ([], ['--all', '--limit', '1'], ['--all'], ['--all', '--raw']):
        command = [binary, 'find', '--target', 'YB|Y4?Y4/R9/B9/W9/O9/G9',
                   '--start', 'R U F L D B', '--max-moves', '6', '--json', *flags]
        paths = json.loads(subprocess.check_output(command, text=True, timeout=5))
        assert paths == ["B' D' L' F' U' R'"], paths

    # The two reported failures plus aliases and overlapping wide/layer turns.
    cases = [(3, 'Rw L', "Rw' L'", 2, 0),
             (3, 'R L', "R' R' L' M", 2, 0),
             (3, 'Rw L', "Rw' 2Rw' L'", 2, 0),
             (3, 'Uw Dw', "Uw' Dw'", 2, 0),
             (4, '3Fw Bw', "3Fw' Bw'", 2, 0),
             (5, '2R 2L', "2R' 2L'", 2, 0)]
    rng = random.Random(20261104)
    alphabets = ["R R' L L'", "R R' U U'", "Rw Rw' L L'",
                 "Uw Uw' Dw Dw'", "M M' R R'", "x x' U U'"]
    for i in range(34):
        alphabet = alphabets[i % len(alphabets)]
        scramble = ' '.join(rng.choices(alphabet.split(), k=i % 3))
        cases.append((3, scramble, alphabet, 3, i % 2))
    for case in cases:
        n, scramble, alphabet, bound, extra = case
        g = Geometry(n)
        state = g.replay(g.home, scramble)
        for raw in (False, True):
            want = expected(g, scramble, alphabet, bound, extra, raw)
            output = run(binary, *case, raw)
            paths = json.loads(output)
            assert len(paths) == len(set(paths)), ('duplicate output', case, raw, paths)
            assert set(paths) == want, ('path set differs', case, raw, paths, sorted(want))
            assert output == run(binary, *case, raw), ('nondeterministic output', case)
            assert [len(p.split()) for p in paths] == sorted(len(p.split()) for p in paths)
            for path in paths:
                assert g.replay(state, path) == g.home, ('replay', case, path)
            for limit in (1, 2):
                assert json.loads(run(binary, *case, raw, limit=limit)) == paths[:limit], ('limit', case)
            text = run(binary, *case, raw, json_output=False)
            assert f'Found {len(paths)} sequence(s):' in text
            for i, path in enumerate(paths, 1):
                assert f'{i}. {path} ({len(path.split())} moves)' in text
    # Fresh wildcard masks, including non-center stickers and arbitrary target
    # states, checked against exhaustive geometric paths at small bounds.
    g = Geometry(3)
    for case in range(24):
        alphabet = ("R R' L L'", "R R' U U'", "F F' U U'")[case % 3]
        scramble = ' '.join(rng.choices(alphabet.split(), k=case % 3))
        state = g.replay(g.home, scramble)
        goal = g.replay(g.home, rng.choice(alphabet.split()) if case % 2 else '')
        for i in rng.sample(range(54), 1 + case % 40):
            goal[i] = '?'
        matches = lambda current: all(b == '?' or a == b for a, b in zip(current, goal))
        for raw in (False, True):
            want, shortest = set(), None
            for depth in range(4):
                if shortest is not None and depth > shortest + 1:
                    break
                for path in itertools.product(alphabet.split(), repeat=depth):
                    if matches(g.replay(state, ' '.join(path))):
                        shortest = depth if shortest is None else shortest
                        want.add(' '.join(path if raw else canonical(path)))
            command = [binary, 'find', '--target', g.cfen(goal), '--start', scramble,
                       '--moves', alphabet, '--max-moves', '3', '--extra', '1', '--all', '--json']
            if raw:
                command.append('--raw')
            output = subprocess.check_output(command, text=True, timeout=5)
            paths = json.loads(output)
            assert len(paths) == len(set(paths)) and set(paths) == want, (case, raw, paths, want)
            assert all(matches(g.replay(state, path)) for path in paths), (case, paths)
            assert subprocess.check_output(command, text=True, timeout=5) == output
            for limit in (1, 2):
                limited = json.loads(subprocess.check_output(command + ['--limit', str(limit)], text=True, timeout=5))
                assert limited == paths[:limit], (case, limit, limited, paths)
    print('48 wildcard geometric path-set comparisons passed; arbitrary masks, near-shortest, raw/canonical, limits, replay')

    # Solved-orientation semantics differ from a concrete target.
    for kind in (['sequence', 'x R'], ['pattern', 'solved', '--from', 'x R']):
        command = [binary, 'find', *kind, '--moves', "R' x'", '--max-moves', '1', '--all', '--json']
        assert json.loads(subprocess.check_output(command, text=True)) == ["R'"]
    print(f'{len(cases) * 2} complete geometric path-set comparisons passed; raw/canonical, aliases, limits, extra, text, JSON, solved orientation')


if __name__ == '__main__':
    main()
