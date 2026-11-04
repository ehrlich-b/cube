#!/usr/bin/env python3
"""Require the retained explorer and only the portable-session source parents."""
import json
import subprocess

def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()

baseline = 'd7c4e784e2a6b27cc8ba8fc1479049a31ef250f9'
portable = '1a86adb96a9f7503514e59bb89b63681769b90fa'
head = git('rev-parse', 'HEAD')
assert git('show', '-s', '--format=%P', 'HEAD').split() == [baseline, portable]
expected = {head, portable, git('rev-parse', portable + '^')}
assert set(git('rev-list', baseline + '..HEAD').split()) == expected
for source in [baseline, portable, 'afd417c']:
    subprocess.run(['git', 'merge-base', '--is-ancestor', source, 'HEAD'], check=True)
assert not git('diff', '--name-only', '--diff-filter=U')
assert not git('status', '--porcelain', '--untracked-files=no')
print(json.dumps({'head': head, 'parents': [baseline, portable], 'newCommits': sorted(expected),
                  'scope': 'Retained explorer plus portable sessions; no other owner branch'}, indent=2))
