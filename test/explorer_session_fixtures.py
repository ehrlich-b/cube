#!/usr/bin/env python3
"""Rebuild expected browser states using the independent Python geometry oracle."""
import itertools
import json
from pathlib import Path
from nxn_oracle import Geometry, CFEN_ORDER


def canonical(g, state):
    area = g.n * g.n
    faces = []
    for f in CFEN_ORDER:
        runs = []
        for color, group in itertools.groupby(state[f*area:(f+1)*area]):
            count = len(list(group))
            runs.append(color + (str(count) if count > 1 else ''))
        faces.append(''.join(runs))
    return 'YB|' + '/'.join(faces)


def fixtures():
    result = []
    for n in range(2, 21):
        g = Geometry(n)
        moves = ['R', 'U', f'{n}F', '2Rw', 'x', "D'", 'L', 'B']
        frames, state = [], g.home
        for move in [None] + moves:
            if move:
                state = g.replay(state, move)
            frames.append({'cfen': canonical(g, state), 'stickers': {
                face: ''.join(state[index*n*n:(index+1)*n*n])
                for index, face in enumerate('FBLRUD')}})
        result.append({'size': n, 'moves': moves, 'cursor': 6, 'frames': frames})
    return result


if __name__ == '__main__':
    import sys
    source = json.dumps(fixtures(), indent=2) + '\n'
    target = Path(__file__).parent / 'fixtures/explorer-sessions.json'
    if '--check' in sys.argv:
        assert target.read_text() == source, 'Independent fixtures drifted'
        import subprocess
        binary = Path(__file__).resolve().parents[1] / 'dist/cube'
        for fixture in fixtures():
            for index, frame in enumerate(fixture['frames']):
                actual = subprocess.check_output([str(binary), 'twist', ' '.join(fixture['moves'][:index]), '--dimension', str(fixture['size']), '--cfen'], text=True).strip()
                assert actual == frame['cfen'], (fixture['size'], index, actual, frame['cfen'])
        print('PASS native CLI agrees with all 171 independent session frames, dimensions 2–20')
        print('PASS independent geometry fixtures: 2–20, eight moves, every sticker and canonical CFEN')
    else:
        target.write_text(source)
