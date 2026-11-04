"""Independent complex-coordinate replay and pinned upstream permutation mapping."""
import itertools,json,subprocess,pathlib,sys,hashlib
ROOT=pathlib.Path(__file__).resolve().parents[1]
OUT=pathlib.Path(sys.argv[1]).resolve();OUT.mkdir(parents=True,exist_ok=True)
assert not OUT.is_relative_to(ROOT)
subprocess.run(['go','build','-p','2','-o',str(OUT/'hyperprobe'),'./test/hyperprobe'],cwd=ROOT,check=True)
p=subprocess.Popen([str(OUT/'hyperprobe')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
wasm_requests=[];native_states=[]
def call(n,moves):
 p.stdin.write(json.dumps({'size':n,'moves':' '.join(moves)})+'\n');p.stdin.flush();state=json.loads(p.stdout.readline());wasm_requests.append({'op':'twist','dimension':4,'size':n,'moves':' '.join(moves)});native_states.append(state);return state
def slots(n):
 out=[]
 for axis in range(4):
  for sign in [-1,1]:
   tangent=[a for a in range(4) if a!=axis]
   for values in itertools.product(range(-(n-1),n,2),repeat=3):
    point=[0]*4;point[axis]=sign*n
    for a,v in zip(tangent,values):point[a]=v
    out.append(tuple(point))
 return out
def replay(n,moves):
 # Each sticker is a unique point: its normal coordinate lies beyond its piece.
 # Complex multiplication rotates that point without calling kernel helpers.
 points=slots(n);labels=dict(zip(points,range(len(points))))
 for token in moves:
  axis='XYZW'.index(token[0]);sign=1 if token[1]=='+' else -1;a,b=map('XYZW'.index,token[3:5]);q=2 if token.endswith('2') else -1 if token.endswith("'") else 1
  next_={}
  for point,label in labels.items():
   moved=list(point)
   if sign*point[axis]>=n-1:
    z=complex(point[a],point[b])*(1j**q);moved[a],moved[b]=round(z.real),round(z.imag)
   next_[tuple(moved)]=label
  assert len(next_)==len(labels);labels=next_
 return [labels[x] for x in points]
prior=json.load(open(ROOT/'test/fixtures/hypercube-prior-art.json'));checks=[]
for fixture in prior['puzzles']:
 n=fixture['size'];canonical=slots(n);index={p:i for i,p in enumerate(canonical)};mapping=[]
 for q in fixture['coordinates']:
  v=q[:4];normal=q[4:];a=next(i for i,x in enumerate(normal) if x);v[a]=normal[a]*n;mapping.append(index[tuple(v)])
 assert sorted(mapping)==list(range(len(canonical)))
 for move in fixture['moves']:
  actual=call(n,[move['token']]);expected=replay(n,[move['token']]);assert actual['ids']==expected
  for dest,src in enumerate(move['permutation']):assert actual['ids'][mapping[dest]]==mapping[src]
 checks.append({'size':n,'prior_art_mappings':len(fixture['moves']),'pieces':actual['pieces'],'stickers':len(actual['ids'])})
 # Exhaust every legal facet/plane/direction independently before browser input.
 for axis in range(4):
  tangent=[a for a in 'XYZW' if a!='XYZW'[axis]]
  for sign in ['-','+']:
   for a,b in itertools.combinations(tangent,2):
    for suffix in ['', "'", '2']:
     token='XYZW'[axis]+sign+':'+a+b+suffix
     actual=call(n,[token]);assert actual['ids']==replay(n,[token]),token
     checks.append({'size':n,'exhaustive_turn':token,'hash':actual['hash']})
 sequences=json.load(open(ROOT/'test/fixtures/hypercube-sequences.json'))
 for sequence in sequences:
  actual=call(n,sequence['moves']);expected=replay(n,sequence['moves']);assert actual['ids']==expected,sequence['name']
  assert hashlib.sha256(actual['cfen'].encode()).hexdigest()==actual['hash']
  checks.append({'size':n,'sequence':sequence['name'],'hash':actual['hash']})
p.stdin.close();assert p.wait()==0
wasm=json.loads(subprocess.check_output(['node','scripts/check_p0_wasm.cjs'],input=json.dumps(wasm_requests),cwd=ROOT,text=True))
for actual,want in zip(wasm,native_states):
 assert actual['ok'],actual
 assert actual['data']['state']==want,'native/Wasm full snapshot differs'
assert len(wasm)==len(native_states)
checks.append({'native_wasm_complete_snapshots':len(wasm)})
(OUT/'oracle.json').write_text(json.dumps({'source':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),'prior_art_commit':prior['commit'],'checks':checks},indent=2)+'\n')
print('PASS independent complex-coordinate sequences and 192 prior-art quarter-turn mappings')
