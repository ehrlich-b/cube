#!/usr/bin/env python3
"""Print or step through an independently replayed 4x4/5x5 reduction solution."""
import argparse
from pathlib import Path
import random

from nxn_oracle import Geometry, run


def net(g, state):
    n = g.n
    faces = [[" ".join(state[f*n*n+r*n:f*n*n+(r+1)*n]) for r in range(n)]
             for f in range(6)]
    indent = ' ' * (2*n+1)
    return '\n'.join([*(indent + row for row in faces[4]), '',
                      *('   '.join(faces[f][r] for f in (2, 0, 3, 1)) for r in range(n)), '',
                      *(indent + row for row in faces[5])])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--size', type=int, choices=(4, 5), default=5)
    parser.add_argument('--binary', type=Path, default=Path('dist/cube'))
    parser.add_argument('--baseline', type=Path)
    parser.add_argument('--interactive', action='store_true')
    args = parser.parse_args()
    g = Geometry(args.size)
    rng = random.Random(20261007 + args.size)
    # Uniform case 24 is in the ordinary frame, after the 24 grip fixtures.
    for _ in range(25):
        state = g.uniform_state(rng)
    print(f'{g.n}x{g.n} uniform fixture 24; slice/wide/half/rotation each count once.')
    print('Start CFEN:', g.cfen(state))
    if args.baseline:
        old, _ = run(args.baseline.resolve(), g, state)
        assert g.solved(g.replay(state, old))
        print(f'Baseline ({len(old.split())} turns): {old.strip()}')
    sequence, _ = run(args.binary.resolve(), g, state)
    tokens = sequence.split()
    assert g.solved(g.replay(state, sequence))
    print(f'Candidate ({len(tokens)} turns): {sequence.strip()}')
    if args.interactive:
        step = 0
        while True:
            print(f'\nTurn {step}/{len(tokens)}; previous: {tokens[step-1] if step else "start"}')
            print(net(g, g.replay(state, ' '.join(tokens[:step]))))
            command = input('Enter=next, p=previous, number=jump, q=quit: ').strip()
            if command == 'q':
                break
            if command == 'p':
                step = max(0, step-1)
            elif command.isdigit():
                step = min(len(tokens), int(command))
            elif command == '':
                step = min(len(tokens), step+1)
    else:
        for step in sorted({0, len(tokens)//4, len(tokens)//2, 3*len(tokens)//4, len(tokens)}):
            print(f'\nTurn {step}/{len(tokens)}')
            print(net(g, g.replay(state, ' '.join(tokens[:step]))))
        print('\nIndependent geometry: all stickers solved in the canonical center frame.')


if __name__ == '__main__':
    main()
