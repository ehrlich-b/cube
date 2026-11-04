#!/usr/bin/env python3
"""Time fixed all-shortest fixtures and independently replay every result."""
import argparse
import json
from pathlib import Path
import subprocess
import time
from nxn_oracle import Geometry

FIXTURES = [
    (10, 'R U F L D B R2 U2 F2 L2'),
    (12, 'R U F L D B R2 U2 F2 L2 D2 B2'),
    (14, 'R U F L D B R2 U2 F2 L2 D2 B2 R U'),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', default='./dist/cube')
    args = parser.parse_args()
    binary = str(Path(args.binary).resolve())
    geometry = Geometry(3)
    for depth, scramble in FIXTURES:
        command = [binary, 'find', 'sequence', scramble, '--all', '--json', '--max-moves', str(depth)]
        begun = time.perf_counter()
        paths = json.loads(subprocess.check_output(command, text=True, timeout=600))
        seconds = time.perf_counter() - begun
        assert paths and len(paths) == len(set(paths)), ('missing or duplicate results', depth)
        lengths = {len(path.split()) for path in paths}
        assert lengths == {depth}, ('fixture shortest depth', depth, lengths)
        state = geometry.replay(geometry.home, scramble)
        for path in paths:
            assert geometry.replay(state, path) == geometry.home, ('replay', depth, path)
        print(json.dumps({'scramble': scramble, 'max_moves': depth, 'seconds': round(seconds, 3),
                          'count': len(paths), 'paths': paths, 'replayed': True}), flush=True)


if __name__ == '__main__':
    main()
