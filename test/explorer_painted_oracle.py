#!/usr/bin/env python3
"""Independent sticker expectations for the browser's connected-path checks."""
import json, sys
from nxn_oracle import Geometry

request = json.load(sys.stdin)
g = Geometry(request['size'])
initial = [color for face in 'FBLRUD' for color in request['faces'][face]] if 'faces' in request else g.home
state = g.replay(initial, request['moves'])
n = g.n
print(json.dumps({face: state[i*n*n:(i+1)*n*n] for i, face in enumerate('FBLRUD')}))
