#!/usr/bin/env python3
"""Reproduce the old/new regression, CFOP byte comparison, or commit checks."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = '8f6d9f9ceff1d4323f96e6be13af0eb21d2c7569'
IDENTITY = 'Bryan Ehrlich <ehrlich.bryan@gmail.com>'


def run(command, cwd=ROOT):
    return subprocess.run(command, cwd=cwd, capture_output=True)


def logged(command, path, cwd=ROOT):
    result = run(command, cwd)
    path.write_bytes(('$ ' + ' '.join(map(str, command)) + '\n').encode()
                     + result.stdout + result.stderr + f'\nexit={result.returncode}\n'.encode())
    print(f'{path}: exit {result.returncode}', flush=True)
    return result


def baseline(scratch):
    path = scratch / 'baseline'
    if not path.exists():
        result = run(['git', 'worktree', 'add', '--detach', str(path), BASE])
        assert result.returncode == 0, result.stderr.decode()
    assert run(['git', 'rev-parse', 'HEAD'], path).stdout.decode().strip() == BASE
    assert not run(['git', 'status', '--porcelain'], path).stdout
    return path


def regression(args):
    base = baseline(args.scratch)
    overlay = args.evidence / 'regression-overlay.json'
    overlay.write_text(json.dumps({'Replace': {
        str(base / 'internal/recon/better_test.go'): str(ROOT / 'internal/recon/better_test.go')
    }}, indent=2) + '\n')
    command = ['go', 'test', '-p', '2', '-overlay', str(overlay), './internal/recon',
               '-run', '^TestBetterWastedTurns$', '-count=1', '-v']
    old = logged(command, args.evidence / 'wasted-base.log', base)
    assert old.returncode == 1 and b'wasted turns but no shorter option' in old.stdout
    new = logged(['go', 'test', '-p', '2', './internal/recon', '-run',
                  '^TestBetter(WastedTurns|BlockFrames)$', '-count=1', '-v'],
                 args.evidence / 'wasted-head.log')
    assert new.returncode == 0
    print('The strengthened test fails on the unchanged base search and passes on HEAD.')


def cfop(args):
    base = baseline(args.scratch)
    records = [json.loads(line) for line in (ROOT / 'testdata/recon/cfop-2000.jsonl').read_text().splitlines()]
    source = args.evidence / 'cfop.tsv'
    source.write_text(''.join(r['scramble'] + '\t' + r['solve'] + '\n' for r in records))
    outputs = []
    for name, cwd in [('base', base), ('head', ROOT)]:
        binary = args.scratch / ('cfop-' + name)
        build = logged(['go', 'build', '-p', '2', '-o', str(binary), './cmd/cube'],
                       args.evidence / ('build-' + name + '.log'), cwd)
        assert build.returncode == 0
        result = run([str(binary), 'recon', '--file', str(source), '--json',
                      '--better', '--better-limit', '10s'])
        assert result.returncode == 0, result.stderr.decode()
        lines = [json.loads(line) for line in result.stdout.splitlines()]
        assert len(lines) == len(records)
        assert all(line['reading']['method'] == 'cfop' for line in lines)
        assert not any(step['better'].get('search_stopped') for line in lines
                       for step in line['reading']['steps']), 'increase limit for a deterministic comparison'
        with gzip.open(args.evidence / ('cfop-' + name + '.jsonl.gz'), 'wb') as out:
            out.write(result.stdout)
        outputs.append(result.stdout)
        print(f'{name}: {len(lines)} solves, {len(result.stdout)} bytes, '
              f'sha256 {hashlib.sha256(result.stdout).hexdigest()}', flush=True)
    assert outputs[0] == outputs[1], 'CFOP output changed'
    report = {'base': BASE, 'head': run(['git', 'rev-parse', 'HEAD']).stdout.decode().strip(),
              'solves': len(records), 'bytes': len(outputs[0]),
              'sha256': hashlib.sha256(outputs[0]).hexdigest(), 'byte_identical': True}
    (args.evidence / 'cfop-comparison.json').write_text(json.dumps(report, indent=2) + '\n')
    print('CFOP output is byte-identical.')


def policy(args):
    assert os.geteuid() != 0
    commits = run(['git', 'log', '--format=%H|%an <%ae>|%cn <%ce>|%s', BASE + '..HEAD']).stdout.decode().splitlines()
    assert commits
    for commit in commits:
        _, author, committer, subject = commit.split('|', 3)
        assert author == committer == IDENTITY, commit
        assert '\n' not in subject
    allowed = {'internal/recon/search.go', 'internal/recon/better_test.go',
               'docs/RECON.md', 'test/recon_roux_oracle.py', 'test/recon_verify.py',
               'internal/recon/better.go', 'internal/cli/recon_better.go',
               'internal/cli/recon.go', 'internal/cli/recon_better_test.go',
               'test/recon_roux_oracle_test.py'}
    changed = set(run(['git', 'diff', '--name-only', BASE, 'HEAD']).stdout.decode().splitlines())
    assert changed <= allowed, changed - allowed
    assert not run(['git', 'status', '--porcelain']).stdout
    report = {'uid': os.geteuid(), 'commits': commits, 'changed': sorted(changed),
              'decision': 'Use the explicit delivery base; audit every recorded second-block budget independently and extend the second-block cap to fourteen turns to cover its improvements.'}
    (args.evidence / 'commit-policy.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('check', choices=('regression', 'cfop', 'policy'))
    parser.add_argument('--evidence', type=Path, required=True)
    parser.add_argument('--scratch', type=Path, required=True)
    args = parser.parse_args()
    args.evidence = args.evidence.resolve()
    args.scratch = args.scratch.resolve()
    assert not args.evidence.is_relative_to(ROOT)
    assert not args.scratch.is_relative_to(ROOT)
    args.evidence.mkdir(parents=True, exist_ok=True)
    args.scratch.mkdir(parents=True, exist_ok=True)
    globals()[args.check](args)


if __name__ == '__main__':
    main()
