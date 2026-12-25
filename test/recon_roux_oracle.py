#!/usr/bin/env python3
"""Audit second-block misses with an independent geometric, breadth-first search.

The five tracked stickers identify all five rigid pieces of the second block.
U/R/Rw/M preserve the first block. Reverse BFS keeps every nondominated
(STM, HTM) cost through every recorded STM budget, including equal-STM
ways with fewer HTM. An unanswered request is certified only after its entire
budget has been searched; the CLI depth cap is not an oracle depth cap.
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
    deepest = max(stm for budgets in requests.values() for _, stm, _ in budgets)
    shift = 4 * deepest
    mask = (1 << shift) - 1
    frontier, best = {goal: 0}, {goal: 0}
    answers = {}
    for depth in range(deepest + 1):
        for key, budgets in requests.items():
            if key not in frontier:
                continue
            value = frontier[key]
            htm = value >> shift
            for identifier, max_stm, max_htm in budgets:
                if (identifier not in answers and depth <= max_stm and htm <= max_htm
                        and (depth < max_stm or htm < max_htm)):
                    path = value & mask
                    # This path goes from solved to start; reverse and invert it.
                    words = []
                    for _ in range(depth):
                        words.append(inverse(WORDS[path & 15]))
                        path >>= 4
                    answers[identifier] = ' '.join(words)
        print(f'oracle depth {depth}: {len(frontier)} nondominated states; '
              f'{len(answers)} shorter second blocks', flush=True)
        if depth == deepest:
            break
        following = {}
        for key, value in frontier.items():
            htm, path = value >> shift, value & mask
            for i, table in enumerate(tables):
                moved = key.translate(table)
                next_htm = htm + (2 if WORDS[i][0] == 'M' else 1)
                if best.get(moved, 255) <= next_htm:
                    continue
                packed = (next_htm << shift) | (path << 4) | i
                if moved not in following or packed < following[moved]:
                    following[moved] = packed
        for key, value in following.items():
            best[key] = value >> shift
        frontier = following
    return answers, depth


def corners_stand(g, state):
    return any(all(held[p] == p for p in TRACKED + (0, 2, 6, 8))
               for held in (g.replay(state, top) for top in ('', 'U', 'U2', "U'")))


def layers(g, starts, deepest):
    """Enumerate Pareto costs on a geometric permutation graph, without pruning."""
    tables = [bytes(g.permutation(w)) + bytes(range(54, 256)) for w in WORDS]
    frontier = {key: (0, ()) for key in starts}
    best = {key: 0 for key in starts}
    for depth in range(deepest + 1):
        yield depth, frontier
        if depth == deepest:
            break
        following = {}
        for key, (htm, path) in frontier.items():
            for i, table in enumerate(tables):
                moved = key.translate(table)
                value = (htm + (2 if WORDS[i][0] == 'M' else 1), path + (i,))
                if best.get(moved, 255) <= value[0]:
                    continue
                if moved not in following or value < following[moved]:
                    following[moved] = value
        best.update((key, value[0]) for key, value in following.items())
        frontier = following


def search_corners(g, state, max_stm, max_htm):
    # A CMLL skip is part of the second block's goal. Track all four top
    # corners as well as the block, with four allowed top alignments. Meeting
    # two exhaustive half-budget searches covers every admissible full path.
    tracked = TRACKED + (0, 2, 6, 8)
    goals = []
    for top in ('', 'U', 'U2', "U'"):
        end = g.replay(list(range(54)), top)
        goals.append(bytes(end.index(p) for p in tracked))
    half = max_stm // 2
    reverse = defaultdict(list)
    for depth, frontier in layers(g, goals, half):
        print(f'corner oracle reverse depth {depth}: {len(frontier)} states', flush=True)
        for key, (htm, path) in frontier.items():
            reverse[key].append((depth, htm, path))
    start = bytes(state.index(p) for p in tracked)
    for depth, frontier in layers(g, [start], max_stm - half):
        print(f'corner oracle forward depth {depth}: {len(frontier)} states', flush=True)
        for key, (htm, path) in frontier.items():
            for back_depth, back_htm, back_path in reverse.get(key, ()):
                stm, total_htm = depth + back_depth, htm + back_htm
                if stm <= max_stm and total_htm <= max_htm and (stm < max_stm or total_htm < max_htm):
                    return ' '.join([WORDS[i] for i in path] +
                                    [inverse(WORDS[i]) for i in reversed(back_path)])
    return None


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
        assert bool(reading['steps'][2].get('skip')) == bool(record['steps'][2].get('skip')), record['id']
        key, state, roll = position_key(geometry, record, step)
        requests[key].append((record['id'], step['stm'], step['htm']))
        states[record['id']] = (state, roll, step)
    answers, searched_depth = search(geometry, requests)
    corner_checks = []
    for record, reading in zip(records, got):
        identifier = record['id']
        # A block-only impossibility also proves impossibility with more goals.
        # Otherwise certify or replace the witness against the skipped CMLL.
        if not record['steps'][2].get('skip') or identifier not in answers:
            continue
        assert not reading['steps'][3].get('skip'), (identifier, 'additional end goal')
        state, roll, step = states[identifier]
        held = geometry.replay(state, roll)
        if not corners_stand(geometry, geometry.replay(held, answers[identifier])):
            print(f'checking CMLL skip for solve {identifier}', flush=True)
            answer = search_corners(geometry, held, step['stm'], step['htm'])
            corner_checks.append({'solve': identifier, 'stm_budget': step['stm'],
                                  'htm_budget': step['htm'], 'shorter': answer})
            if answer is None:
                del answers[identifier]
            else:
                answers[identifier] = answer
    missed, stopped, shown = [], [], 0
    witnesses = []
    coverage = []
    for record, reading in zip(records, got):
        identifier = record['id']
        state, roll, step = states[identifier]
        better = step['better']
        shown += bool(better.get('search'))
        if better.get('search_stopped'):
            stopped.append(identifier)
        coverage.append({
            'solve': identifier, 'stm_budget': step['stm'], 'htm_budget': step['htm'],
            'outcome': 'shorter' if identifier in answers else 'no shorter way',
            'cli_shorter': bool(better.get('search')),
            'cli_cut_off': bool(better.get('search_stopped')),
        })
        if identifier not in answers:
            assert searched_depth >= step['stm'], (identifier, searched_depth, step)
            assert not better.get('search'), (identifier, 'CLI found an oracle miss')
            continue
        witness = (roll + ' ' + answers[identifier]).strip()
        after = geometry.replay(state, witness)
        assert all(after[p] == p for p in (48, 21, 23, 45, 51) + TRACKED), (identifier, witness)
        if record['steps'][2].get('skip'):
            assert corners_stand(geometry, after), (identifier, witness)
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
    assert len(coverage) == len(records)
    report = {'solves': len(records), 'independent_shorter': len(answers),
              'independent_not_shorter': len(records) - len(answers),
              'searched_depth': searched_depth, 'coverage': coverage,
              'corner_checks': corner_checks,
              'cli_shorter': shown, 'cli_percent': shown / len(records) * 100,
              'searches_cut_off': stopped, 'missed_not_cut_off': missed,
              'examples': example_results, 'witnesses': witnesses}
    (args.evidence / 'roux-audit.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({k: v for k, v in report.items() if k not in ('witnesses', 'coverage')}, indent=2))
    assert not missed, missed
    assert f"{report['cli_percent']:.1f}% of\nsecond blocks" in (ROOT / 'docs/RECON.md').read_text()


if __name__ == '__main__':
    main()
