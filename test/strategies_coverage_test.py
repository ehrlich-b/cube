"""Small, independent physical fixtures for complete F2L and Roux stage coverage."""
import itertools
import json
from pathlib import Path
import subprocess
import sys
sys.dont_write_bytecode = True
import first_layer_oracle as physical

root = Path(__file__).resolve().parents[1]
def flatten(state):
    return [v for face in state for row in face for v in row]
def face_map(state):
    return {f: flatten(state)[i*9:i*9+9] for i,f in enumerate('FBLRUD')}
def address_index(p):
    return p[0]*9+p[1]*3+p[2]
def target_group(groups, colors):
    return next(g for g in groups if sorted(physical.color(physical.SOLVED,p) for p in g)==sorted(colors))

def pair_fixture(cp,co,ep,eo):
    corners=[g for g in physical.CORNERS if g[0][0]==4]+[target_group(physical.CORNERS,'WBR')]
    edges=[g for g in physical.EDGES if g[0][0]==4]+[target_group(physical.EDGES,'BR')]
    pc,pe=list(range(5)),list(range(5))
    pc[cp],pc[4]=pc[4],pc[cp];pe[ep],pe[4]=pe[4],pe[ep]
    twists,flips=[0]*5,[0]*5
    twists[cp]=co;twists[(cp+1)%4]=-co%3
    flips[ep]=eo;flips[(ep+1)%4]=eo
    if physical.parity(pc)!=physical.parity(pe):
        a,b=[i for i in range(4) if i!=cp][:2];pc[a],pc[b]=pc[b],pc[a]
    state=physical.fresh()
    for groups,perm,ori in [(corners,pc,twists),(edges,pe,flips)]:
        for i,g in enumerate(groups):
            values=[physical.color(physical.SOLVED,p) for p in groups[perm[i]]]
            for j,p in enumerate(g):physical.put(state,p,values[(j+ori[i])%len(g)])
    return state

pairs=[pair_fixture(*spec) for spec in itertools.product(range(5),range(3),range(5),range(2))]
# Direct permutations and balanced flips, independent of any listed algorithm.
free=[g for g in physical.EDGES if all(p[0] not in (2,3) for p in g) or g[0][0]==4]
assert len(free)==6
lse=[]
perms=list(itertools.permutations(range(6)))
for i in range(96):
    perm=perms[(i*137)%720];mask=i%32
    state=physical.physical_sequence(physical.fresh(),'U' if physical.parity(perm) else '')
    flips=[(mask>>j)&1 for j in range(5)];flips.append(sum(flips)%2)
    for slot,source,flip in zip(free,perm,flips):
        values=[physical.color(physical.SOLVED,p) for p in free[source]]
        for j,p in enumerate(slot):physical.put(state,p,values[j^flip])
    lse.append(state)

program=r'''
import {readFileSync} from 'node:fs';
import {methods} from './web/strategies-data.js';
import {f2lPlan,lsePlan,coverageCounts,physicalTurns,lseKey,lseTurn} from './web/strategies-coverage.js';
const fixtures=JSON.parse(readFileSync(0,'utf8'));
const turns=['M',"M'",'M2','U',"U'",'U2'];
for(const state of fixtures.lse)for(let j=0;j<6;j++) {
 if(lseTurn(lseKey(state),j)!==lseKey(physicalTurns(state,turns[j])))throw new Error('coordinate transition differs from stickers');
}
console.log(JSON.stringify({counts:coverageCounts(),pairs:fixtures.pairs.map(f2lPlan),lse:fixtures.lse.map(lsePlan),cases:methods.cfop.stages[1].algorithms}));
'''
result=subprocess.run(['nice','-n','10','node','--input-type=module','-e',program],cwd=root,input=json.dumps({'pairs':list(map(face_map,pairs)),'lse':list(map(face_map,lse))}),text=True,capture_output=True,check=True)
plans=json.loads(result.stdout)
# Precompute independent 3D sticker permutations for quick case matching.
labels=[[[f*9+r*3+c for c in range(3)] for r in range(3)] for f in range(6)]
def move_map(moves):return flatten(physical.physical_sequence(labels,moves))
def apply(state,mapping):return [state[i] for i in mapping]
home=flatten(physical.SOLVED)
fr=target_group(physical.CORNERS,'WBR')+target_group(physical.EDGES,'BR')
protected=[address_index(p) for g in physical.EDGES+physical.CORNERS if g[0][0]!=4 and not any(p in fr for p in g) for p in g]
target=[address_index(p) for p in fr]
def pair_solved(state):return all(state[i]==home[i] for i in protected+target)
case_maps=[move_map((u+' '+case['moves']).strip()) for case in plans['cases'] for u in ['', 'U','U2',"U'"]]
for state,path in zip(pairs,plans['pairs']):
    assert pair_solved(apply(flatten(state),move_map(path))),path
    assert pair_solved(flatten(state)) or any(pair_solved(apply(flatten(state),m)) for m in case_maps),'Published F2L list misses a physical fixture'
for state,groups in zip(lse,plans['lse']):
    for i,moves in enumerate(groups):
        state=physical.physical_sequence(state,moves)
        # Both blocks and all corner twists survive every complete stage.
        for g in physical.CORNERS:
            assert physical.color(state,g[0])==physical.color(physical.SOLVED,g[0])
        for g in physical.CORNERS+physical.EDGES:
            if g[0][0]!=4 and g not in free:
                assert all(physical.color(state,p)==physical.color(physical.SOLVED,p) for p in g)
        if i<=1:
            assert all(physical.color(state,g[0]) in 'YW' for g in free)
            assert state[4][1][1] in 'YW'
        if i==1:
            for g in free:
                if any(p[0] in (2,3) for p in g):
                    assert all(physical.color(state,p)==physical.color(physical.SOLVED,p) for p in g)
        if i==2:assert state==physical.SOLVED
receipt={'physical_f2l_fixtures':len(pairs),'published_f2l_cases_cover_every_fixture':True,'independent_lse_fixtures':len(lse),'lse_checkpoints_replayed':len(lse)*3,**plans['counts']}
output=root.parent/'evidence'/'stage-coverage.json';output.parent.mkdir(exist_ok=True);output.write_text(json.dumps(receipt,indent=2)+'\n')
print('PASS',json.dumps(receipt))
