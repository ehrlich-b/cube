#!/usr/bin/env python3
"""Independently replay Wasm receipts with integer 3D sticker geometry."""
import json
import os
from collections import defaultdict
from pathlib import Path
from nxn_oracle import Geometry, CFEN_ORDER, parity


def cfen_state(g, cfen):
    result = [None] * len(g.home)
    for face, text in zip(CFEN_ORDER, cfen.split('|')[1].split('/')):
        # CFEN's run lengths can span multiple digits on larger cubes.
        import re
        colors = []
        for color, count in re.findall(r'([BGORYW])(\d*)', text):
            colors.extend([color] * int(count or '1'))
        assert len(colors) == g.n * g.n
        result[face*g.n*g.n:(face+1)*g.n*g.n] = colors
    assert None not in result
    return result


def properties(g, state):
    last = g.n - 1
    centers = True
    sides = defaultdict(list)
    for index, (position, normal) in enumerate(g.addresses):
        boundaries = sum(abs(x) == last for x in position)
        if boundaries == 1:
            centers &= state[index] == g.home[index]
        elif boundaries == 2:
            group = tuple(x if abs(x) == last else 0 for x in position)
            sides[group, normal].append(state[index])
    paired = all(len(set(colors)) == 1 for colors in sides.values())
    oll = pll = legal = False
    if centers and paired:
        reduced = Geometry(3)
        sample = []
        for position, normal in reduced.addresses:
            full = tuple(x * last // 2 if x else -(last - 2) for x in position)
            # Choose the same interior representative on either face side.
            sample.append(state[g.lookup[full, normal]])
        cp, ep, twists, flips = [], [], [], []
        for slots, permutation, orientation in ((reduced.corners, cp, twists), (reduced.midges, ep, flips)):
            homes = [tuple(reduced.home[i] for i in slot) for slot in slots]
            for slot in slots:
                colors = tuple(sample[i] for i in slot)
                matches = [i for i, home in enumerate(homes) if set(colors) == set(home)]
                assert len(matches) == 1
                identity = matches[0]
                permutation.append(identity)
                orientation.append(colors.index(homes[identity][0]))
            assert sorted(permutation) == list(range(len(slots)))
        oll, pll = bool(sum(flips) % 2), parity(cp) != parity(ep)
        legal = not oll and not pll and sum(twists) % 3 == 0
    return dict(centersSolved=centers, edgesPaired=paired, ollParity=oll, pllParity=pll, reducedLegal=legal)


def main():
    root = Path(__file__).resolve().parents[1]
    evidence = Path(os.environ.get('WEB_EVIDENCE', root / '.scratch'))
    receipts = json.loads((evidence / 'reduction-receipts.json').read_text())
    assert {r["size"] for r in receipts} == {4, 5, 6, 7}
    assert all(not r["start"]["solved"] for r in receipts)
    summary = []
    for receipt in receipts:
        g = Geometry(receipt['size'])
        start = g.replay(g.home, receipt['scramble'])
        assert start == cfen_state(g, receipt['start']['cfen'])
        state, offset, joined, boundaries = start, 0, [], []
        for stage in receipt['stages']:
            assert stage['start'] == offset
            state = g.replay(state, ' '.join(stage['moves']))
            offset += len(stage['moves'])
            joined.extend(stage['moves'])
            assert stage['end'] == offset
            assert state == cfen_state(g, stage['after']['cfen']), (receipt['name'], stage['name'], 'CFEN')
            actual = properties(g, state)
            assert actual == stage['receipt'], (receipt['name'], stage['name'], actual, stage['receipt'])
            assert actual['centersSolved']
            if stage['name'] in ('Edge pairing', 'PLL parity', 'Final 3x3'):
                assert actual['edgesPaired']
            if stage['name'] in ('PLL parity', 'Final 3x3'):
                assert actual['reducedLegal']
            if receipt['size'] == 4 and stage['name'] == 'Edge pairing':
                assert (actual['ollParity'], actual['pllParity']) == (receipt['oll'], receipt['pll'])
            boundaries.append(dict(name=stage['name'], end=offset, **actual))
        assert joined == receipt['moves']
        assert state == g.home == cfen_state(g, receipt['state']['cfen'])
        # Reverse every physical turn, then replay the exact same sequence.
        inverse = ' '.join(m if m.endswith('2') else m[:-1] if m.endswith("'") else m + "'" for m in reversed(joined))
        assert g.replay(state, inverse) == start
        summary.append(dict(name=receipt['name'], moves=offset, boundaries=boundaries))
        print(f"PASS independent geometry: {receipt['name']}, all boundaries, parity, final CFEN and inverse replay")
    (evidence / 'reduction-oracle.json').write_text(json.dumps(summary, indent=2) + '\n')


if __name__ == '__main__':
    main()
