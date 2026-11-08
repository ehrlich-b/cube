"""Check the prepared teaching change's branch, authorship and headless contract."""
import os
from pathlib import Path
import subprocess


def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()


assert os.geteuid() != 0, 'Run as an ordinary user'
assert git('branch', '--show-current') == 'codex/cube-strategies-home-1108-r11081211-20261108'
identity = 'Bryan Ehrlich|ehrlich.bryan@gmail.com|Bryan Ehrlich|ehrlich.bryan@gmail.com'
commits = git('log', '--format=%an|%ae|%cn|%ce', 'a9cf738..HEAD').splitlines()
assert commits and all(line == identity for line in commits), commits
assert '<dialog' not in Path('web/index.html').read_text()
source = Path('web/strategies.js').read_text()
assert all(call not in source for call in ['alert(', 'confirm(', 'prompt(', 'showModal('])
browser = Path('web/test/strategies.mjs').read_text()
assert '127.0.0.1' in browser and "assert.deepEqual(errors,[])" in browser
print('PASS ordinary user, prepared branch, Bryan author/committer, no teaching dialogs, browser dialog assertions')
