#!/usr/bin/env python3
"""Measure real production Wasm and independently replay every incumbent."""
import argparse
import json
from pathlib import Path
import statistics
import subprocess
import sys

sys.dont_write_bytecode = True
import first_layer_oracle as physical

ROOT = Path(__file__).resolve().parents[1]


def qualify(report):
    fixtures = json.loads((ROOT / 'test/fixtures/progressive.json').read_text())
    assert report['seed'] == 2026100709 and 'small sample' in report['sample']
    assert [s['cfen'] for s in report['samples']] == fixtures and len(fixtures) == 20
    first, at_one, at_five = [], [], []
    checked = 0
    for sample in report['samples']:
        state = physical.decode(sample['cfen'])
        last, last_ms = 21, -1
        for incumbent in sample['stream']:
            moves, ms = incumbent['moves'], incumbent['ms']
            assert 0 < len(moves) < last and ms >= last_ms
            replay = physical.physical_sequence(state, ' '.join(moves))
            assert all(color == face[1][1] for face in replay for row in face for color in row), sample['index']
            last, last_ms = len(moves), ms
            checked += 1
        first.append(sample['stream'][0]['ms'])
        for limit, lengths in ((1000, at_one), (5000, at_five)):
            eligible = [s for s in sample['stream'] if s['ms'] <= limit]
            assert eligible, (sample['index'], 'no answer by', limit)
            lengths.append(len(eligible[-1]['moves']))
    stats = {'firstAnswerMs': {'mean': statistics.mean(first), 'p50': statistics.median(first), 'max': max(first)},
             'meanLengthAfter1s': statistics.mean(at_one), 'meanLengthAfter5s': statistics.mean(at_five),
             'independentReplays': checked}
    assert stats['meanLengthAfter5s'] <= 19.0, stats
    return stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--measure', type=Path)
    parser.add_argument('--check', type=Path)
    args = parser.parse_args()
    assert args.measure or args.check
    if args.measure:
        result = subprocess.run(['node', 'web/test/progressive-wasm.mjs'], cwd=ROOT, text=True,
                                stdout=subprocess.PIPE, check=True, timeout=180)
        report = json.loads(result.stdout)
        report['metrics'] = qualify(report)
        args.measure.parent.mkdir(parents=True, exist_ok=True)
        args.measure.write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps(report['metrics'], sort_keys=True))
    if args.check:
        report = json.loads(args.check.read_text())
        assert report['metrics'] == qualify(report)
        print('PASS stored small-sample measurements and independent physical replay:', report['metrics'])


if __name__ == '__main__':
    main()
