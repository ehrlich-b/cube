#!/usr/bin/env python3
"""Record the last-layer candidate's host and commit contract, without mutation."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys


def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()


host = socket.gethostname()
assert os.geteuid() != 0, 'Run ordinary product checks without root'
assert git('branch', '--show-current') == 'codex/cube-pll-oll-library-1108-20261108'
assert git('merge-base', 'a9cf738', 'HEAD') == git('rev-parse', 'a9cf738')
authors = git('log', 'a9cf738..HEAD', '--format=%an <%ae>|%cn <%ce>').splitlines()
assert authors, 'Candidate must be committed'
assert all(a == 'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>' for a in authors)
assert not git('status', '--porcelain'), 'Candidate source must be clean'
report = dict(host=host, isForge=host == 'forge', uid=os.geteuid(),
              head=git('rev-parse', 'HEAD'), authors=authors,
              choice='Headless local product tests; explicit brief widths; 12-case batches; cached browser; no dialogs, privileged kernel work, remote writes or deployment required.')
if len(sys.argv) > 1:
    output = Path(sys.argv[1])
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
