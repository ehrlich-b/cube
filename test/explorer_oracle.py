#!/usr/bin/env python3
"""Reuse the accepted integer geometry oracle; never import production transforms."""
import json, os, subprocess
from pathlib import Path
from nxn_oracle import Geometry

ROOT=Path(__file__).resolve().parents[1]
OUT=Path(os.environ.get('CUBE_EVIDENCE_DIR',ROOT/'.scratch/explorer'))
OUT.mkdir(parents=True,exist_ok=True)
g=Geometry(3)
home=list(range(54))
inverse=lambda m: m if m.endswith('2') else m[:-1] if m.endswith("'") else m+"'"
moves=[f'{depth}{face}{wide}{suffix}' for face in 'URFDLB' for depth in ('','1','2','3') for wide in ('','w') for suffix in ('',"'",'2')]
moves += [f'{base}{suffix}' for base in 'MESxyz' for suffix in ('',"'",'2')]
algorithms=moves + [f'{m} {inverse(m)}' for m in moves]+[' '.join([m]*4) for m in moves]
grips={tuple(home):''}
queue=['']
for grip in queue:
 for axis in 'xyz':
  candidate=(grip+' '+axis).strip()
  state=tuple(g.replay(home,candidate))
  if state not in grips:
   grips[state]=candidate;queue.append(candidate)
assert len(grips)==24
for grip in grips.values():
 reverse=' '.join(inverse(token) for token in reversed(grip.split()))
 algorithms.append(f"{grip} R U F2 L' D B' {reverse}".strip())
invalid=['R 4U','R 4Rw','R nope','R 2M','R 9U']
algorithms += invalid

def run(command):
 return json.loads(subprocess.check_output(command,input=json.dumps(algorithms).encode(),cwd=ROOT))
def check(actual,expected):
 assert actual==expected, 'complete sticker permutation mismatch'

if __name__=='__main__':
 subprocess.run(['nice','-n','10','go','build','-p','2','-o',str(OUT/'permutation-native'),'./tools/check-permutation'],cwd=ROOT,check=True)
 expected=[g.replay(home,a) if a not in invalid else home for a in algorithms]
 for name,command in [('native',[str(OUT/'permutation-native')]),('wasm',['nice','-n','10','node','web/test/permutations.cjs'])]:
  results=run(command)
  observed={a:r['stickers'] for a,r in zip(algorithms,results)}
  assert len(results)==len(expected)
  for a,result,want in zip(algorithms,results,expected):
   assert bool(result['error'])==(a in invalid),(name,a,result)
   check(result['stickers'],want)
  print(f'PASS {name}: {len(algorithms)} complete 54-sticker permutations, inverses, fourth powers, grips, atomic rejection')
  # Feed observed engine faults to the same full-permutation checker.
  for fault,actual,want in [('wrong-sign',observed["R'"],g.replay(home,'R')),('wrong-layer',observed['2R'],g.replay(home,'R')),('partial-mutation',observed['R'],home)]:
   try: check(actual,want)
   except AssertionError: print(f'PASS {name} negative control rejected:',fault)
   else: raise AssertionError('checker accepted '+fault)
 fixtures={a:{f:g.replay(g.home,a)[i*9:(i+1)*9] for i,f in enumerate('FBLRUD')} for a in ['', 'R','R U','R U F',"R U F2 L' D B'", 'R U F2 L\' D B\' R U']}
 (OUT/'oracle-fixtures.json').write_text(json.dumps(fixtures,indent=2)+'\n')
 (OUT/'permutations.json').write_text(json.dumps({'algorithms':algorithms,'expected':expected,'controls':['wrong-sign','wrong-layer','partial-mutation']})+'\n')
