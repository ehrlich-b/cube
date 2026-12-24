#!/usr/bin/env python3
"""Audit second-block misses with an independent geometric, breadth-first search.

The five tracked stickers identify all five rigid pieces of the second block.
U/R/Rw/M preserve the first block. Reverse BFS keeps every nondominated
(STM, HTM) cost through ten STM, including equal-STM ways with fewer HTM.
No recon search, bounds, state representation or generator tables are imported.
"""
import argparse
from collections import defaultdict
import gzip
import json
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True
from nxn_oracle import Geometry

ROOT = Path(__file__).resolve().parents[1]
WORDS = [face + suffix for face in ('U', 'R', 'Rw', 'M')
         for suffix in ('', '2', "'")]
TRACKED = (50, 30, 32, 47, 53)
SHIFT = 40
MASK = (1 << SHIFT) - 1


def inverse(word):
    return word if word.endswith('2') else word[:-1] if word.endswith("'") else word + "'"


def cost(words):
    tokens = [w for w in words.split() if w[0] not in 'xyz']
    return len(tokens), sum(2 if w[0] in 'MES' else 1 for w in tokens)


def readings(binary, records, evidence, tag, limit):
    source = evidence / (tag + '.tsv')
    source.write_text(''.join(r['scramble'] + '\t' + r['solve'] + '\n' for r in records))
    result = subprocess.run([str(binary), 'recon', '--file', str(source), '--json',
                             '--better', '--better-limit', limit],
                            capture_output=True, check=True)
    with gzip.open(evidence / (tag + '.jsonl.gz'), 'wb') as out:
        out.write(result.stdout)
    lines = [json.loads(line) for line in result.stdout.splitlines()]
    assert len(lines) == len(records)
    assert all('reading' in line and line['reading']['solved'] for line in lines)
    return [line['reading'] for line in lines]


def position_key(g, record, step):
    # The committed corpus has unshared token boundaries. Assert this rather
    # than silently treating a hidden part-turn as a whole-turn boundary.
    assert not step.get('shared') and not step.get('cancelled'), record['id']
    assert (step['start'], step['end']) == (
        record['steps'][1]['start'], record['steps'][1]['end']), record['id']
    tokens = record['solve'].split()
    state = g.replay(list(range(54)), record['scramble'])
    state = g.replay(state, ' '.join(tokens[:step['start']]))
    # Hold the first block down by its actual stickers, independently of centers.
    # All corpus solves start with the orange/white block. A tracked sticker
    # from each rigid piece suffices to test its physical orientation.
    left = (48, 21, 23, 45, 51)
    for roll in ('', 'x', 'x2', "x'"):
        held = g.replay(state, roll)
        if all(held[p] == p for p in left):
            return bytes(held.index(p) for p in TRACKED), state, roll
    raise AssertionError(('no first block', record['id']))


def search(g, requests):
    tables = [bytes(g.permutation(w)) + bytes(range(54, 256)) for w in WORDS]
    goal = bytes(TRACKED)
    # packed path has one four-bit move index per depth; high bits hold HTM.
    frontier, best = {goal: 0}, {goal: 0}
    answers = {}
    for depth in range(11):
        for key, budgets in requests.items():
            if key not in frontier:
                continue
            value = frontier[key]
            htm = value >> SHIFT
            for identifier, max_stm, max_htm in budgets:
                if (identifier not in answers and depth <= max_stm and htm <= max_htm
                        and (depth < max_stm or htm < max_htm)):
                    path = value & MASK
                    # This path goes from solved to start; reverse and invert it.
                    words = []
                    for _ in range(depth):
                        words.append(inverse(WORDS[path & 15]))
                        path >>= 4
                    answers[identifier] = ' '.join(words)
        print(f'oracle depth {depth}: {len(frontier)} nondominated states; '
              f'{len(answers)} shorter second blocks', flush=True)
        if depth == 10:
            break
        following = {}
        for key, value in frontier.items():
            htm, path = value >> SHIFT, value & MASK
            for i, table in enumerate(tables):
                moved = key.translate(table)
                next_htm = htm + (2 if WORDS[i][0] == 'M' else 1)
                if best.get(moved, 255) <= next_htm:
                    continue
                packed = (next_htm << SHIFT) | (path << 4) | i
                if packed < following.get(moved, 1 << 60):
                    following[moved] = packed
        for key, value in following.items():
            best[key] = value >> SHIFT
        frontier = following
    return answers


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binary', type=Path, required=True)
    parser.add_argument('--evidence', type=Path, required=True)
    parser.add_argument('--limit', default='10s')
    parser.add_argument('--build', action='store_true')
    args = parser.parse_args()
    args.binary = args.binary.resolve()
    args.evidence = args.evidence.resolve()
    assert not args.evidence.is_relative_to(ROOT)
    args.evidence.mkdir(parents=True, exist_ok=True)
    if args.build:
        subprocess.run(['go', 'build', '-p', '2', '-o', str(args.binary), './cmd/cube'],
                       cwd=ROOT, check=True)
    records = [json.loads(line) for line in (ROOT / 'testdata/recon/roux-1000.jsonl').read_text().splitlines()]
    got = readings(args.binary, records, args.evidence, 'roux', args.limit)
    geometry = Geometry(3)
    requests = defaultdict(list)
    states = {}
    for record, reading in zip(records, got):
        step = next(s for s in reading['steps'] if s['step'] == 'second block')
        key, state, roll = position_key(geometry, record, step)
        requests[key].append((record['id'], step['stm'], step['htm']))
        states[record['id']] = (state, roll, step)
    answers = search(geometry, requests)
    missed, stopped, shown = [], [], 0
    witnesses = []
    for record, reading in zip(records, got):
        identifier = record['id']
        state, roll, step = states[identifier]
        better = step['better']
        shown += bool(better.get('search'))
        if better.get('search_stopped'):
            stopped.append(identifier)
        if identifier not in answers:
            continue
        witness = (roll + ' ' + answers[identifier]).strip()
        after = geometry.replay(state, witness)
        assert all(after[p] == p for p in (48, 21, 23, 45, 51) + TRACKED), (identifier, witness)
        stm, htm = cost(witness)
        assert stm <= step['stm'] and htm <= step['htm'] and (stm < step['stm'] or htm < step['htm'])
        witnesses.append({'solve': identifier, 'moves': witness, 'stm': stm, 'htm': htm})
        if not better.get('search') and not better.get('search_stopped'):
            missed.append(identifier)
    # The three concrete failures also exercise physical replacement of the
    # CLI's own step, including the two deliberately wasted solves.
    examples = []
    for identifier in (21, 6, 1):
        record = dict(records[identifier - 1])
        tokens = record['solve'].split()
        if identifier == 6:
            tokens[record['steps'][1]['start']:record['steps'][1]['start']] = 'U U2 U'.split()
        elif identifier == 1:
            tokens[record['steps'][-1]['start']:] = "U U' U M2 U2".split()
        record['solve'] = ' '.join(tokens)
        examples.append(record)
    example_readings = readings(args.binary, examples, args.evidence, 'examples', args.limit)
    example_results = []
    for record, reading in zip(examples, example_readings):
        kind = 'last four' if record['id'] == 1 else 'second block'
        step = next(s for s in reading['steps'] if s['step'] == kind)
        option = step['better'].get('search')
        assert option, (record['id'], step)
        state = geometry.replay(list(range(54)), record['scramble'] + ' ' + ' '.join(record['solve'].split()[:step['start']]))
        end = geometry.replay(state, option.get('first', '') + ' ' + option['moves'])
        if kind == 'last four':
            assert all(end[p] // 9 == end[p // 9 * 9 + 4] // 9 for p in range(54))
        else:
            assert any(all(geometry.replay(end, roll)[p] == p for p in (48, 21, 23, 45, 51) + TRACKED)
                       for roll in ('', 'x', 'x2', "x'"))
        stm, htm = cost(option['moves'])
        join_s, join_h = cost(option.get('first', ''))
        assert (stm, htm) == (option['stm'], option['htm'])
        assert stm + join_s <= step['stm'] and htm + join_h <= step['htm']
        assert stm + join_s < step['stm'] or htm + join_h < step['htm']
        example_results.append({'solve': record['id'], 'step': kind, 'as_done_htm': step['htm'],
                                'as_done_stm': step['stm'], 'shorter': option})
    report = {'solves': len(records), 'independent_shorter': len(answers),
              'cli_shorter': shown, 'cli_percent': shown / len(records) * 100,
              'searches_cut_off': stopped, 'missed_not_cut_off': missed,
              'examples': example_results, 'witnesses': witnesses}
    (args.evidence / 'roux-audit.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({k: v for k, v in report.items() if k != 'witnesses'}, indent=2))
    assert not missed, missed


if __name__ == '__main__':
    main()
