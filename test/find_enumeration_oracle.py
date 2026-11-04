#!/usr/bin/env python3
"""Independent sticker BFS checks for find enumeration (stdlib only)."""
import argparse
import collections
import json
import random
import subprocess
from first_layer_oracle import fresh, physical_move


def flatten(state):
    return bytes(x for face in state for row in face for x in row)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--drop-output', action='store_true',
                        help='negative control: discard a returned solution before checking')
    args = parser.parse_args()
    # Give each sticker a unique byte, making physical_move produce a permutation.
    labeled = [[[f * 9 + r * 3 + c for c in range(3)] for r in range(3)] for f in range(6)]
    tokens = [f + suffix for f in 'RLUDFB' for suffix in ('', "'", '2')]
    perm = {m: flatten(physical_move(labeled, m)) for m in tokens}
    def apply(state, move):
        return bytes(state[i] for i in perm[move])
    home = bytes(f for f in range(6) for _ in range(9))
    rng = random.Random(1104)
    for alphabet in (tokens, tokens[:3] + tokens[6:9] + tokens[12:15]):
        deepest = 0
        distance = {home: 0}
        counts = {home: 1}
        queue = collections.deque([home])
        while queue:
            state = queue.popleft()
            depth = distance[state]
            if depth == 4:
                continue
            for move in alphabet:
                nxt = apply(state, move)
                if nxt not in distance:
                    distance[nxt] = depth + 1
                    counts[nxt] = 0
                    queue.append(nxt)
                if distance[nxt] == depth + 1:
                    counts[nxt] += counts[state]
        for case in range(30):
            scramble = []
            axes = {'R': 0, 'L': 0, 'U': 1, 'D': 1, 'F': 2, 'B': 2}
            for _ in range(1 + case % 7):
                choices = [m for m in alphabet if not scramble or axes[m[0]] != axes[scramble[-1][0]]]
                scramble.append(rng.choice(choices))
            state = home
            for move in scramble:
                state = apply(state, move)
            # Meet two independent sticker BFS frontiers: depth 3 from the
            # scramble and depth 4 from solved. Count at one fixed split so
            # each shortest path is counted exactly once.
            other_dist = {state: 0}
            other_count = {state: 1}
            frontier = collections.deque([state])
            while frontier:
                current = frontier.popleft()
                d = other_dist[current]
                if d == 3:
                    continue
                for move in alphabet:
                    nxt = apply(current, move)
                    if nxt not in other_dist:
                        other_dist[nxt] = d + 1
                        other_count[nxt] = 0
                        frontier.append(nxt)
                    if other_dist[nxt] == d + 1:
                        other_count[nxt] += other_count[current]
            shortest = min(other_dist[x] + distance[x] for x in other_dist if x in distance)
            deepest = max(deepest, shortest)
            split = min(3, shortest)
            expected = sum(other_count[x] * counts[x] for x in other_dist
                           if other_dist[x] == split and x in distance
                           and distance[x] == shortest - split)
            command = ['./dist/cube', 'find', 'sequence', ' '.join(scramble), '--all', '--raw', '--json', '--max-moves', '7', '--moves', ' '.join(alphabet)]
            paths = json.loads(subprocess.check_output(command, text=True))
            if args.drop_output:
                paths = paths[:-1]
            def check_count(candidate):
                assert len(candidate) == expected, (scramble, len(candidate), expected)
            check_count(paths)
            assert len(paths) == len(set(paths)), ('duplicate solutions', scramble)
            try:
                check_count(paths[:-1])
            except AssertionError:
                pass
            else:
                raise AssertionError('dropped solution was not detected')
            for path in paths:
                current = state
                for move in path.split():
                    current = apply(current, move)
                assert current == home and len(path.split()) == shortest
            print(json.dumps({'alphabet': ' '.join(alphabet), 'case': case,
                              'scramble': ' '.join(scramble), 'depth': shortest,
                              'expected': expected, 'actual': len(paths), 'replayed': True}), flush=True)
        assert deepest == 7, deepest
    print('60 raw sticker BFS comparisons, depths through 7, passed; dropped-output controls rejected')


if __name__ == '__main__':
    main()
