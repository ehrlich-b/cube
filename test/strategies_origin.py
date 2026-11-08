"""Prove that this candidate retains the previous attempt's committed history."""
import json
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
previous = root.parent / 'sources' / 'previous'
expected = 'c6e315ffd8ea3aff9be61b19ac9dc7bda827555c'
def git(repo, *args):
    return subprocess.check_output(['git', '-C', str(repo), *args], text=True).strip()
assert git(previous, 'rev-parse', 'HEAD') == expected
subprocess.run(['git','merge-base','--is-ancestor',expected,'HEAD'],cwd=root,check=True)
receipt = {'previous':expected,'candidate':git(root,'rev-parse','HEAD'),'previous_tree':git(previous,'rev-parse','HEAD^{tree}'),'kept_history':True,'changed_files':git(root,'diff','--name-only',expected,'HEAD').splitlines()}
(root.parent/'evidence'/'previous-origin.json').write_text(json.dumps(receipt,indent=2)+'\n')
print('PASS',json.dumps(receipt))
