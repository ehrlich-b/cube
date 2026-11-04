#!/usr/bin/env python3
"""Pinned native reference builds, independent shallow checks and deferred paired runs.

All subprocesses run at nice 10. Reference sources and tables remain in .scratch.
Evidence is written to --output; no package installation is performed.
"""
import argparse
from contextlib import ExitStack
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import resource
import selectors
import shutil
import signal
import statistics
import subprocess
import sys
import threading
import time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'test'))
import first_layer_oracle as physical

BASE = '0ea1d095693620c8fffc112c6a3900aeb163f66a'
NOT_BEFORE = datetime(2026, 11, 6, 23, 27, tzinfo=timezone.utc)
MAX_BYTES = 24_000_000_000
POPULATION_SHA256 = {
    'reference-uniform-1000.txt': 'f29439c1d9bd35a44324e0d7c59a385d659b66c391dce660883ce5a0d7b5bf8e',
    'reference-optimal-10.txt': '68559f52dacda340af5501488bc74951057b678004a63dc770cb3fb3de3b20c2',
}
MAX_SECONDS = 7200
FIXTURES = ROOT / 'test/fixtures/reference'
SOURCES = {
    'min2phaseCXX': ('https://github.com/lilborgo/min2phaseCXX', 'db0ee5f431178f2153f9aa60581bd6ca59e89391'),
    'vcube': ('https://github.com/Voltara/vcube', '9f5bc2cce18f29437879ace825f22917f6705378'),
    'nissy-classic': ('https://github.com/sebastianotronto/nissy-classic', '486e051ce56f5c028a69217122bcd7d5a5431425'),
}


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def save(path, value):
    path.write_text(json.dumps(value, indent=2) + '\n')


def git(*args, cwd=ROOT):
    return subprocess.check_output(['git', *args], cwd=cwd, text=True).strip()


def state_from_facelets(text):
    if len(text) != 54 or any(text.count(f) != 9 for f in 'URFDLB'):
        raise ValueError('invalid URFDLB facelets')
    state = physical.fresh()
    colors = dict(zip('URFDLB', 'YRBWOG'))
    for offset, face in enumerate(physical.CFEN_ORDER):
        for i in range(9):
            state[face][i // 3][i % 3] = colors[text[offset * 9 + i]]
    return state


def facelets(state):
    letters = dict(zip('YRBWOG', 'URFDLB'))
    return ''.join(letters[physical.color(state, (f, r, c))]
                   for f in physical.CFEN_ORDER for r in range(3) for c in range(3))


def replay(state, answer):
    tokens = answer.split()
    if any(not re.fullmatch(r"[URFDLB](?:2|')?", token) for token in tokens):
        raise ValueError('invalid answer: ' + answer)
    result = physical.physical_sequence(state, answer)
    if result != physical.fresh():
        raise ValueError('answer failed independent sticker replay: ' + answer)
    return len(tokens)


def inverse(answer):
    return ' '.join(t if t.endswith('2') else t[:-1] if t.endswith("'") else t + "'"
                    for t in reversed(answer.split()))


def statistics_row(rows):
    times = sorted(r['solve_ms'] for r in rows)
    return {'count': len(rows), 'mean_ms': statistics.mean(times),
            'p99_ms': times[math.ceil(len(times) * .99) - 1], 'max_ms': max(times),
            'mean_length': statistics.mean(r['length'] for r in rows)}


def two_phase_verdict(rows):
    if len(rows) != 1000:
        return 'INCOMPLETE'
    summary = statistics_row(rows)
    return 'PASS' if (summary['mean_ms'] < 50 and summary['p99_ms'] < 250
                      and all(r['length'] <= 20 for r in rows)) else 'FAIL'


def require_full_time(now=None):
    if (now or datetime.now(timezone.utc)) < NOT_BEFORE:
        raise ValueError('DEFERRED until 2026-11-06 18:27 America/New_York')


def restrict():
    # Bound individual table files and process address space before allocation.
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_BYTES, MAX_BYTES))
    memory = os.sysconf('SC_PHYS_PAGES') * os.sysconf('SC_PAGE_SIZE')
    address_limit = min(MAX_BYTES, memory * 4 // 5)
    resource.setrlimit(resource.RLIMIT_AS, (address_limit, address_limit))


class Process:
    """Watch every child for two hours and 24 GB, including table initialization."""
    def __init__(self, command, output, label, scratch, timeout=MAX_SECONDS, stdout_to_file=False):
        self.started = time.monotonic()
        self.started_at = datetime.now(timezone.utc).isoformat()
        self.timeout = min(timeout, MAX_SECONDS)
        self.output = output
        self.label = label
        self.scratch = scratch
        self.stopped = None
        self.peak_rss_bytes = 0
        self.result = {}
        self.log = (output / (label + '.stderr.log')).open('w')
        self.stdout_log = (output / (label + '.stdout.log')).open('w') if stdout_to_file else None
        env = dict(os.environ, CUBE_CACHE_DIR=str(scratch / 'cube-cache'),
                   NISSYDATA=str(scratch / 'nissy-data'), GOMAXPROCS='1', OMP_NUM_THREADS='1')
        self.p = subprocess.Popen(['nice', '-n', '10', *map(str, command)], cwd=ROOT,
                                  env=env, text=True, bufsize=1, stdin=subprocess.PIPE,
                                  stdout=self.stdout_log if stdout_to_file else subprocess.PIPE, stderr=self.log,
                                  start_new_session=True, preexec_fn=restrict)
        self.selector = selectors.DefaultSelector()
        if self.p.stdout is not None:
            self.selector.register(self.p.stdout, selectors.EVENT_READ)
        self.done = threading.Event()
        self.watch = threading.Thread(target=self._watch, daemon=True)
        self.watch.start()

    def _watch(self):
        while not self.done.wait(.1):
            if self.p.poll() is not None:
                return
            try:
                pages = int(Path(f'/proc/{self.p.pid}/statm').read_text().split()[1])
                self.peak_rss_bytes = max(self.peak_rss_bytes, pages * os.sysconf('SC_PAGE_SIZE'))
                oversized = any(p.stat().st_size > MAX_BYTES
                                for p in self.scratch.rglob('*') if p.is_file())
                if time.monotonic() - self.started > self.timeout or oversized:
                    self.stopped = 'time limit or table larger than 24 GB'
                    os.killpg(self.p.pid, signal.SIGKILL)
                    return
            except (FileNotFoundError, ProcessLookupError):
                pass

    def line(self):
        if not self.selector.select(self.timeout):
            raise TimeoutError('process response deadline')
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError(self.stopped or f'process exited {self.p.poll()}; see stderr log')
        with (self.output / (self.label + '.protocol.log')).open('a') as log:
            log.write(line)
        return line.rstrip('\n')

    def send(self, text):
        with (self.output / (self.label + '.input.log')).open('a') as log:
            log.write(text + '\n')
        self.p.stdin.write(text + '\n')
        self.p.stdin.flush()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.done.set()
        if self.p.poll() is None:
            os.killpg(self.p.pid, signal.SIGKILL)
        self.p.wait()
        self.watch.join()
        self.selector.close()
        self.p.stdin.close()
        if self.p.stdout is not None:
            self.p.stdout.close()
        if self.stdout_log is not None:
            self.stdout_log.close()
        self.log.close()
        self.result = {'process_started_at': self.started_at,
                       'process_ms': (time.monotonic() - self.started) * 1000,
                       'table_bytes': table_bytes(self.scratch),
                       'peak_rss_bytes': self.peak_rss_bytes,
                       'returncode': self.p.returncode, 'stopped': self.stopped}
        save(self.output / (self.label + '.process.json'), self.result)


def run(command, output, label, scratch, input_text='', timeout=MAX_SECONDS, metadata=None):
    # Write directly to disk so timeouts and watchdog kills retain even partial lines.
    process = Process(command, output, label, scratch, timeout, stdout_to_file=True)
    try:
        with process:
            try:
                process.p.communicate(input_text, timeout=process.timeout)
            except subprocess.TimeoutExpired:
                process.stopped = process.stopped or 'process exceeded time budget'
                raise TimeoutError('process exceeded time budget')
            if process.p.returncode:
                raise RuntimeError(f'{label} exited {process.p.returncode}; {process.stopped or "see logs"}')
    finally:
        if metadata is not None:
            metadata.update(process.result)
    stdout = (output / (label + '.stdout.log')).read_text()
    return stdout, process.result['process_ms'], process.started_at


def build(output, scratch):
    compiler = shutil.which('g++') or shutil.which('clang++')
    if compiler is None:
        raise RuntimeError('installed g++ or clang++ required; no installation attempted')
    records = {}
    for name, (url, commit) in SOURCES.items():
        source = scratch / name
        record = {'url': url, 'commit': commit, 'status': 'not_measured'}
        records[name] = record
        try:
            if not source.exists():
                run(['git', 'clone', url, source], output, 'clone-' + name, scratch)
            if git('rev-parse', 'HEAD', cwd=source) != commit:
                run(['git', '-C', source, 'checkout', '--detach', commit], output, 'pin-' + name, scratch)
            if git('status', '--porcelain', '--untracked-files=no', cwd=source):
                raise ValueError('reference source has tracked modifications')
            record['verified_commit'] = git('rev-parse', 'HEAD', cwd=source)
            if name == 'min2phaseCXX':
                command = [compiler, '-O3', '-std=c++14', '-pthread', '-I' + str(source / 'include'), '-I' + str(source / 'src'),
                           ROOT / 'scripts/reference_min2phase.cpp',
                           *[source / ('src/' + f + '.cpp') for f in
                             ('info', 'CubieCube', 'coords', 'Search', 'tools', 'min2phase', 'http', 'tests')],
                           '-o', source / 'reference-worker']
            elif name == 'vcube':
                command = [compiler, '-O3', '-std=c++17', '-pthread', '-mlzcnt', '-mbmi', '-mbmi2', '-mavx2',
                           *[source / ('src/' + f + '.cpp') for f in
                             ('alloc', 'cube', 'nxprune', 'nxsolve', 'util', 'vc-optimal')],
                           '-o', source / 'vc-optimal']
            else:
                # This repository is C99; use the installed g++ driver in C mode.
                command = [compiler, '-x', 'c', '-std=c99', '-pthread', '-O3', '-DVERSION="2.0.8"',
                           *[arg for p in sorted(source.glob('src/*.c')) for arg in ('-x', 'c', p)], '-lm', '-o', source / 'nissy']
            record['command'] = [str(p).replace(str(ROOT) + '/', '') for p in command]
            run(command, output, 'build-' + name, scratch, timeout=300)
            record['build'] = 'built'
            binary = source / {'min2phaseCXX': 'reference-worker', 'vcube': 'vc-optimal', 'nissy-classic': 'nissy'}[name]
            record['binary_sha256'] = sha(binary)
        except (OSError, RuntimeError, ValueError, TimeoutError, subprocess.SubprocessError) as error:
            record['error'] = str(error)
            record['build'] = 'failed'
    save(output / 'builds.json', records)
    return records


def shallow(output, scratch):
    # All states are in the independently enumerated radius-three ball.
    from collections import deque
    labels = [[[f * 9 + r * 3 + c for c in range(3)] for r in range(3)] for f in range(6)]
    permutations = []
    for face in 'URFDLB':
        for suffix in ('', '2', "'"):
            moved = physical.physical_move(labels, face + suffix)
            permutations.append(tuple(v for f in moved for row in f for v in row))
    def key(state):
        return bytes(physical.FACE_COLORS.index(v) for f in state for row in f for v in row)
    distances = {key(physical.fresh()): 0}
    queue = deque(distances)
    while queue:
        state = queue.popleft()
        if distances[state] == 3:
            continue
        for perm in permutations:
            child = bytes(state[i] for i in perm)
            if child not in distances:
                distances[child] = distances[state] + 1
                queue.append(child)
    assert [sum(v == d for v in distances.values()) for d in range(4)] == [1, 18, 243, 3240]
    rows = []
    for i, case in enumerate(json.loads((FIXTURES / 'shallow-10.json').read_text())):
        state = physical.physical_sequence(physical.fresh(), case['scramble'])
        assert facelets(state) == case['facelets']
        distance = distances[key(state)]
        assert case['distance'] == distance
        for method in ('two-phase', 'optimal'):
            command = [scratch / 'cube', 'solve', '--start', physical.cfen(state), '--headless']
            if method == 'optimal':
                command += ['--optimal', '--time-limit', '5s']
            answer, elapsed, started = run(command, output, f'shallow-{i}-{method}', scratch, timeout=10)
            length = replay(state, answer)
            if method == 'optimal' and length != distance:
                raise ValueError('short optimal answer differs from independent BFS')
            rows.append({'id': i, 'solver': method, 'facelets': case['facelets'],
                         'answer': answer.strip(), 'length': length, 'oracle_distance': distance,
                         'process_ms': elapsed, 'process_started_at': started})
    worker_rows = []
    with Process([scratch / 'cube-worker'], output, 'shallow-worker', scratch, timeout=30) as worker:
        assert worker.line() == 'READY'
        for i, case in enumerate(json.loads((FIXTURES / 'shallow-10.json').read_text())):
            state = state_from_facelets(case['facelets'])
            worker.send(physical.cfen(state))
            ns, answer = worker.line().split('\t', 1)
            worker_rows.append({'id': i, 'answer': answer, 'length': replay(state, answer),
                                'solve_ms': int(ns) / 1e6})
    result = {'full_run': 'DEFERRED', 'shallow': 'PASS', 'states': 10,
              'oracle_spheres': [1, 18, 243, 3240], 'rows': rows, 'worker_rows': worker_rows}
    save(output / 'shallow.json', result)
    return result


def read_population(name, count):
    path = FIXTURES / name
    if sha(path) != POPULATION_SHA256[name]:
        raise ValueError('fixture population differs from pinned seeded export')
    rows = path.read_text().splitlines()
    if len(rows) != count:
        raise ValueError('wrong fixture count')
    for row in rows:
        state_from_facelets(row)
    return rows


def full(output, scratch, builds):
    require_full_time()
    result = {'full_run': 'INCOMPLETE', 'parallelism': 1, 'two_phase': {}, 'optimal': {},
              'not_measured': {'Cube Explorer': 'Windows-only'}}
    save(output / 'full.json', result)
    population = read_population('reference-uniform-1000.txt', 1000)
    rows = {'cube': [], 'min2phaseCXX': []}
    try:
        if builds['min2phaseCXX'].get('build') != 'built':
            raise RuntimeError('min2phaseCXX not_measured: build failed')
        with ExitStack() as stack:
            workers = {}
            for name, binary in [('cube', scratch / 'cube-worker'),
                                 ('min2phaseCXX', scratch / 'min2phaseCXX/reference-worker')]:
                worker = stack.enter_context(Process([binary], output, name, scratch))
                greeting = worker.line().split('\t')
                if greeting[0] != 'READY':
                    raise ValueError('invalid worker greeting')
                # Warm up on the same nontrivial state; exclude setup from solve latency.
                warm = physical.physical_sequence(physical.fresh(), 'R U F2')
                worker.send(physical.cfen(warm) if name == 'cube' else facelets(warm))
                _, answer = worker.line().split('\t', 1)
                replay(warm, answer)
                workers[name] = worker
                result['two_phase'][name] = {'process_started_at': worker.started_at,
                    'status': 'not_measured', 'process_start_ms': (time.monotonic() - worker.started) * 1000, 'threads': 1,
                    'in_memory_table_bytes': int(greeting[1]) if len(greeting) > 1 else None}
            with (output / 'paired.jsonl').open('w') as log:
                for i, text in enumerate(population):
                    state = state_from_facelets(text)
                    for name in (('cube', 'min2phaseCXX') if i % 2 == 0 else ('min2phaseCXX', 'cube')):
                        worker = workers[name]
                        worker.send(physical.cfen(state) if name == 'cube' else text)
                        ns, answer = worker.line().split('\t', 1)
                        row = {'id': i, 'solver': name, 'facelets': text, 'answer': answer,
                               'solve_ms': int(ns) / 1e6, 'length': replay(state, answer)}
                        rows[name].append(row)
                        log.write(json.dumps(row) + '\n')
                        log.flush()
            for name in rows:
                result['two_phase'][name].update(statistics_row(rows[name]), status='measured')
                result['two_phase'][name]['verdict'] = two_phase_verdict(rows[name])
                result['two_phase'][name]['table_bytes'] = table_bytes(scratch)
                result['two_phase'][name]['peak_rss_bytes'] = workers[name].peak_rss_bytes
    except (OSError, ValueError, RuntimeError, TimeoutError) as error:
        result['not_measured']['paired'] = str(error)
    finally:
        save(output / 'full.json', result)
    optimal = read_population('reference-optimal-10.txt', 10)
    for name in ('cube', 'vcube', 'nissy-classic'):
        answers = []
        result['optimal'][name] = {'threads': 1 if name != 'cube' else 2, 'rows': answers}
        try:
            if name != 'cube' and builds[name].get('build') != 'built':
                raise RuntimeError('reference build failed')
            for i, text in enumerate(optimal):
                attempt = {'id': i, 'facelets': text}
                try:
                    state = state_from_facelets(text)
                    if name == 'cube':
                        command = [scratch / 'cube', 'solve', '--optimal', '--time-limit', '600s',
                                   '--headless', '--start', physical.cfen(state)]
                        input_text = ''
                    else:
                        # Convert to moves through cube, then independently prove identity.
                        setup, _, _ = run([scratch / 'cube', 'solve', '--headless', '--start', physical.cfen(state)],
                                          output, f'convert-{name}-{i}', scratch, timeout=30)
                        replay(state, setup)
                        scramble = inverse(setup)
                        if physical.physical_sequence(physical.fresh(), scramble) != state:
                            raise ValueError('reference input identity mismatch')
                        if name == 'vcube':
                            command = [scratch / 'vcube/vc-optimal', '--coord=208', '--workers=1', '--ordered']
                            input_text = scramble + '\n'
                        else:
                            command = [scratch / 'nissy-classic/nissy', 'solve', 'optimal', '-t', '1', '-n', '1', *scramble.split()]
                            input_text = ''
                    stdout, _, _ = run(command, output, f'optimal-{name}-{i}', scratch,
                                       input_text, metadata=attempt)
                    answer = parse_reference(name, stdout)
                    attempt.update(answer=answer, length=replay(state, answer))
                    answers.append(attempt)
                    save(output / 'full.json', result)
                except (OSError, ValueError, RuntimeError, TimeoutError) as error:
                    attempt.update(status='not_measured', error=str(error))
                    answers.append(attempt)
                    save(output / 'full.json', result)
                    # A reference resource stop ends that solver's attempt rather
                    # than repeatedly trying to generate the same failed table.
                    if name != 'cube' and (isinstance(error, TimeoutError) or 'limit' in str(error) or 'exited -' in str(error)):
                        break
            result['optimal'][name].update(optimal_summary(answers))
        except (OSError, ValueError, RuntimeError, TimeoutError) as error:
            result['optimal'][name].update(status='not_measured', error=str(error))
        save(output / 'full.json', result)
    # Numerical verdicts apply only to complete verified populations.
    cube_rows = result['optimal']['cube']['rows']
    result['optimal']['cube']['median_process_ms'] = statistics.median(r['process_ms'] for r in cube_rows) if len(cube_rows) == 10 and all('length' in r for r in cube_rows) else None
    result['optimal']['cube']['target'] = 'median <60000ms and every state <600000ms'
    complete = (all(len(rows[n]) == 1000 for n in rows)
                and all(r.get('status') == 'measured' for r in result['optimal'].values()))
    if complete:
        lengths = [[r['length'] for r in result['optimal'][n]['rows']] for n in ('cube', 'vcube', 'nissy-classic')]
        if not lengths[0] == lengths[1] == lengths[2]:
            result['full_run'] = 'FAIL'
        else:
            median = statistics.median(r['process_ms'] for r in cube_rows)
            result['full_run'] = 'PASS' if (two_phase_verdict(rows['cube']) == 'PASS' and median < 60000
                and all(r['process_ms'] < 600000 for r in cube_rows)) else 'FAIL'
    save(output / 'full.json', result)
    return result


def optimal_summary(rows):
    if len(rows) != 10 or any('length' not in r for r in rows):
        return {'status': 'not_measured', 'verdict': 'INCOMPLETE'}
    median = statistics.median(r['process_ms'] for r in rows)
    return {'status': 'measured', 'median_process_ms': median,
            'process_summary': statistics_row([dict(r, solve_ms=r['process_ms']) for r in rows]),
            'verdict': 'PASS' if median < 60000 and all(r['process_ms'] < 600000 for r in rows) else 'FAIL'}


def parse_reference(name, stdout):
    if name == 'vcube':
        match = re.fullmatch(r"0 ([0-9.]+) (\d+) (.*?)\s*", stdout.strip())
        if not match:
            raise ValueError('unrecognized vcube answer; see raw output')
        count, answer = int(match[2]), match[3]
    elif name == 'nissy-classic':
        match = re.fullmatch(r"\s*([URFDLB][URFDLB2'\s]*)\s*\((\d+)\)\s*", stdout)
        if not match:
            raise ValueError('unrecognized nissy answer; see raw output')
        answer, count = match[1].strip(), int(match[2])
    else:
        return stdout.strip()
    if len(answer.split()) != count:
        raise ValueError('reported reference length differs from answer')
    return answer


def table_bytes(scratch):
    roots = [scratch / 'cube-cache', scratch / 'vcube/tables', scratch / 'nissy-data']
    return {str(p.relative_to(scratch)): p.stat().st_size
            for root in roots if root.exists() for p in root.rglob('*') if p.is_file()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['prepare', 'shallow', 'full'])
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    if output == ROOT or ROOT in output.parents:
        parser.error('keep evidence outside the checkout')
    output.mkdir(parents=True, exist_ok=True)
    scratch = ROOT / '.scratch'
    scratch.mkdir(exist_ok=True)
    metadata = {'base_head': BASE, 'head': git('rev-parse', 'HEAD'),
                'machine': {'cores': os.cpu_count(), 'memory_bytes': os.sysconf('SC_PHYS_PAGES') * os.sysconf('SC_PAGE_SIZE')},
                'fixtures': {p.name: sha(p) for p in sorted(FIXTURES.iterdir())},
                'full_run': 'DEFERRED', 'not_before': NOT_BEFORE.isoformat()}
    save(output / 'metadata.json', metadata)
    if args.mode == 'full':
        if datetime.now(timezone.utc) < NOT_BEFORE:
            save(output / 'full.json', {'full_run': 'DEFERRED', 'not_before': NOT_BEFORE.isoformat()})
        require_full_time()
    if args.mode == 'prepare':
        build(output, scratch)
    else:
        for package, name in [('./cmd/cube', 'cube'), ('./tools/reference-solver', 'cube-worker')]:
            run(['go', 'build', '-p', '2', '-o', scratch / name, package], output, 'build-' + name, scratch, timeout=300)
        if args.mode == 'shallow':
            print(json.dumps(shallow(output, scratch), indent=2))
        else:
            result = full(output, scratch, build(output, scratch))
            print(json.dumps(result, indent=2))
            return 0 if result['full_run'] == 'PASS' else 1


if __name__ == '__main__':
    sys.exit(main())
