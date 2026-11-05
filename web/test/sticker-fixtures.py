import json, random, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'test'))
from nxn_oracle import Geometry, CFEN_ORDER
geo = Geometry(3)
if len(sys.argv) > 1:
    rows = sys.argv[1].split('|')[1].split('/')
    state = [None] * 54
    for row, face in zip(rows, CFEN_ORDER):
        state[face*9:(face+1)*9] = list(row)
    assert geo.solved(geo.replay(state, sys.argv[2])), 'independent replay did not solve'
    sys.exit(0)
rng = random.Random(1104)
states = [geo.cfen(geo.uniform_state(rng)) for _ in range(20)]
home = geo.home[:]
def swapped(a, b):
    x = home[:]; x[a], x[b] = x[b], x[a]; return geo.cfen(x)
e = geo.midges
c = geo.corners
flip = swapped(*e[0])
twist = home[:]
for i, dst in enumerate(c[0]): twist[dst] = home[c[0][(i + 1) % 3]]
parity = home[:]
for a, b in zip(e[0], e[1]): parity[a], parity[b] = parity[b], parity[a]
duplicate = swapped(e[0][0], e[6][0])
wrong = home[:]; wrong[e[0][0]] = home[e[0][1]]
print(json.dumps(dict(states=states, illegal=dict(flip=flip, twist=geo.cfen(twist), parity=geo.cfen(parity), duplicate=duplicate, wrong=geo.cfen(wrong)))))
