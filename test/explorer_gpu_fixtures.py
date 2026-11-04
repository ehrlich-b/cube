"""Small independent geometry fixtures for browser raycasts and raster readback."""
import json
import random
import re
from nxn_oracle import Geometry, quarter


def faces(g, state):
    area = g.n * g.n
    return {f: state[i * area:(i + 1) * area] for i, f in enumerate('FBLRUD')}


def fixtures():
    cases = []
    for n in (2, 3, 4, 7, 13, 20):
        g = Geometry(n)
        for face in 'FRU':
            row, col = n // 2, n // 2
            offset = 'FBLRUD'.index(face) * n * n + row * n + col
            position, normal = g.addresses[offset]
            # Quarter-turn tangent comes from the oracle's integer geometry.
            for axis in range(3):
                if normal[axis]:
                    continue
                sign = -1 if position[axis] < 0 else 1
                base = (('L', 'R'), ('D', 'U'), ('B', 'F'))[axis][sign > 0]
                depth = max(1, n // 2)
                token = (str(depth) if depth > 1 else '') + base
                point = [p / 2 + v * .491 for p, v in zip(position, normal)]
                q = quarter(point, axis)
                tangent = list(q)
                # Removing the parallel component gives the infinitesimal tangent.
                tangent[axis] = 0
                tangent = [v * sign for v in tangent]
                cases.append(dict(size=n, face=face, index=row*n+col, axis=axis,
                                  depth=depth, token=token, point=point, tangent=tangent,
                                  selected=[f'{f}:{j}' for f in 'URFDLB' for j in range(n*n)
                                            if g.addresses['FBLRUD'.index(f)*n*n+j][0][axis]*sign == n-1-2*(depth-1)],
                                  expected=faces(g, g.replay(g.home, token))))
    g = Geometry(20)
    rng = random.Random(20261104)
    mix = ' '.join(str(rng.randrange(1,21)) + rng.choice('RULDFB') + rng.choice(('', "'", '2')) for _ in range(200))
    wrong = mix.split()
    original = wrong[99]
    depth = int(re.match(r'[0-9]+', original)[0])
    wrong[99] = str(depth % 20 + 1) + re.sub(r'^[0-9]+', '', original)
    return dict(drags=cases, mix=mix, mixed=faces(g,g.replay(g.home,mix)),
                wrongMove=dict(index=99, expected=original, mutated=wrong[99]),
                wrong=faces(g,g.replay(g.home,' '.join(wrong))))


if __name__ == '__main__':
    print(json.dumps(fixtures()))
