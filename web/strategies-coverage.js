// Finite piece coordinates, generated from turns rather than a borrowed case sheet.
// This model plans only a single F2L pair or the six free Roux edges.
const faces = ['F','B','L','R','U','D'];
const faceColors = 'BGORYW';
const geometry = (f,r,c) => {
  const a=c-1,b=1-r;
  return [[[a,b,1],[0,0,1]],[[-a,b,-1],[0,0,-1]],[[-1,b,a],[-1,0,0]],[[1,b,-a],[1,0,0]],[[a,1,-b],[0,1,0]],[[a,-1,b],[0,-1,0]]][f];
};
const addresses = faces.flatMap((_,f)=>Array.from({length:9},(_,i)=>geometry(f,Math.floor(i/3),i%3)));
const addressKey = (p,n) => [...p,...n].join(',');
const addressIndex = new Map(addresses.map(([p,n],i)=>[addressKey(p,n),i]));
const rotate = ([x,y,z],axis) => [[x,z,-y],[-z,y,x],[y,-x,z]][axis];
const identity = Array.from({length:54},(_,i)=>i);
export const undo = text => text.split(/\s+/).filter(Boolean).reverse().map(t=>t.endsWith('2')?t:t.endsWith("'")?t.slice(0,-1):`${t}'`).join(' ');
function permutation(text) {
  let result=identity.slice();
  for(const token of text.split(/\s+/).filter(Boolean)) {
    const base=token[0], [axis,sign]=({R:[0,1],L:[0,-1],U:[1,1],D:[1,-1],F:[2,1],B:[2,-1],M:[0,-1]})[base];
    const turns=((token.endsWith('2')?2:token.endsWith("'")?3:1)*sign+4)%4;
    const map=addresses.map(([original,normal],i)=>{
      let p=original,n=normal;
      if(base==='M'?p[axis]===0:p[axis]===sign) for(let j=0;j<turns;j++){p=rotate(p,axis);n=rotate(n,axis);}
      return addressIndex.get(addressKey(p,n));
    });
    result=result.map(i=>map[i]);
  }
  return result;
}
const flat = state => faces.flatMap(f=>state[f]);
export function physicalTurns(state,text) {
  const before=flat(state), after=[];
  permutation(text).forEach((to,from)=>{after[to]=before[from];});
  return Object.fromEntries(faces.map((f,i)=>[f,after.slice(i*9,i*9+9)]));
}
export const home = Object.fromEntries(faces.map((f,i)=>[f,Array(9).fill(faceColors[i])]));
const piece = (x,y,z) => addresses.flatMap(([p],i)=>p[0]===x&&p[1]===y&&p[2]===z?[i]:[]);
const corner=piece(1,-1,1), edge=piece(1,0,1), target=[...corner,...edge];
const pairKey = positions => positions.join('.');
function locatePair(state) {
  const colors=flat(state);
  return [corner,edge].flatMap(stickers=>{
    const wanted=stickers.map(i=>flat(home)[i]);
    for(let i=0;i<54;i++) {
      const [p]=addresses[i];
      const group=piece(...p);
      if(group.length!==wanted.length||!wanted.every(c=>group.some(j=>colors[j]===c)))continue;
      return wanted.map(c=>group.find(j=>colors[j]===c));
    }
    throw new Error('Find the white-blue-red corner and blue-red edge.');
  });
}
const pairMoves=['U',"U'",'U2',"R U R'","R U' R'","F' U F","F' U' F"];
const pairMaps=pairMoves.map(permutation);
const pairs=new Map([[pairKey(target),{positions:target,path:''}]]), pairQueue=[pairs.values().next().value];
for(let i=0;i<pairQueue.length;i++) {
  const current=pairQueue[i];
  pairMaps.forEach((map,j)=>{
    const positions=current.positions.map(p=>map[p]), key=pairKey(positions);
    if(!pairs.has(key)) {const next={positions,path:`${current.path} ${pairMoves[j]}`.trim()};pairs.set(key,next);pairQueue.push(next);}
  });
}
if(pairs.size!==150)throw new Error('F2L pair coverage is incomplete.');
const up=permutation('U');
const orbit = positions => {
  const keys=[];
  for(let i=0;i<4;i++){keys.push(pairKey(positions));positions=positions.map(p=>up[p]);}
  return keys.sort()[0];
};
const location = p => faces.filter((_,f)=>piece(...addresses[p][0]).some(i=>Math.floor(i/9)===f)).join('');
const description = positions => {
  const white=positions[corner.findIndex(i=>flat(home)[i]==='W')];
  const blue=positions[3+edge.findIndex(i=>flat(home)[i]==='B')];
  return `Corner at ${location(white)}, white on ${faces[Math.floor(white/9)]}; edge at ${location(blue)}, blue on ${faces[Math.floor(blue/9)]}. Hold white down and blue front.`;
};
const seenPairs=new Set([orbit(target)]);
export const f2lCases=[];
for(const node of pairQueue) {
  const key=orbit(node.positions);
  if(seenPairs.has(key))continue;
  seenPairs.add(key);
  const trapped=node.positions.filter(p=>addresses[p][0][1]!==1).length;
  f2lCases.push({name:`${String(f2lCases.length+1).padStart(2,'0')} · ${trapped===5?'Both in slot':trapped===3?'Corner in slot':trapped===2?'Edge in slot':'Both above'}`,moves:undo(node.path),look:description(node.positions)});
}
if(f2lCases.length!==41)throw new Error('Expected all 41 F2L cases.');
export function f2lPlan(state) {
  const node=pairs.get(pairKey(locatePair(state)));
  if(!node)throw new Error('Lift the target pieces out of another slot first.');
  return undo(node.path);
}

// Six oriented edges (four bits each), M center offset and U corner offset.
// The group has 184,320 states, including center alignment and AUF.
const edgeSlots=[piece(0,1,1),piece(1,1,0),piece(0,1,-1),piece(-1,1,0),piece(0,-1,1),piece(0,-1,-1)]
  .map(g=>g.sort((a,b)=>Math.abs(addresses[b][1][1])-Math.abs(addresses[a][1][1])));
const solvedEdges=edgeSlots.map(g=>g.map(i=>flat(home)[i]));
export const lseSolved=edgeSlots.reduce((key,_,i)=>key|((i*2)<<(i*4)),0);
export function lseKey(state) {
  const colors=flat(state);let key=0;
  edgeSlots.forEach((g,i)=>{
    const values=g.map(p=>colors[p]);
    const id=solvedEdges.findIndex(pair=>pair.every(c=>values.includes(c)));
    if(id<0)throw new Error('Finish both Roux blocks before six-edge practice.');
    key|=(id*2+(values[0]===solvedEdges[id][0]?0:1))<<(i*4);
  });
  const center=['Y','G','W','B'].indexOf(state.U[4]);
  const corner=['B','O','G','R'].indexOf(state.F[0]);
  if(center<0||corner<0)throw new Error('Finish the Roux corners before six-edge practice.');
  return key|(center<<24)|(corner<<26);
}
const lseMoves=['M',"M'",'M2','U',"U'",'U2','M U2 M',"M' U2 M'","M U2 M'","M' U2 M"];
const lseMaps=lseMoves.map(text=>{
  const map=permutation(text);
  const edges=edgeSlots.map(group=>group.map(p=>{
    const to=map[p];return [edgeSlots.findIndex(g=>g.includes(to)),edgeSlots.find(g=>g.includes(to)).indexOf(to)];
  }));
  const moved=physicalTurns(home,text);
  return {edges,center:['Y','G','W','B'].indexOf(moved.U[4]),corner:['B','O','G','R'].indexOf(moved.F[0])};
});
export function lseTurn(key,index) {
  const map=lseMaps[index];let next=0;
  map.edges.forEach((group,i)=>{
    const value=(key>>>(4*i))&15;
    const [slot,flip]=group[0];next|=(value^flip)<<(slot*4);
  });
  return next|(((((key>>>24)&3)+map.center)%4)<<24)|(((((key>>>26)&3)+map.corner)%4)<<26);
}
const eo = key => (key&0x111111)===0&&((key>>>24)&1)===0;
const lr = key => eo(key)&&((key>>>4)&15)===2&&((key>>>12)&15)===6&&(key>>>26)===0;
let policies;
function buildPolicies() {
  if(policies)return policies;
  const states=[lseSolved], found=new Set(states);
  for(let i=0;i<states.length;i++) for(let j=0;j<6;j++) {
    const next=lseTurn(states[i],j);if(!found.has(next)){found.add(next);states.push(next);}
  }
  if(states.length!==184320)throw new Error(`Six-edge coverage: ${states.length}`);
  const inverse=[1,0,2,4,3,5,7,6,8,9];
  function policy(seeds,allowed,within=()=>true) {
    const result=new Map(seeds.map(key=>[key,-1])), queue=[...seeds];
    for(let i=0;i<queue.length;i++) for(const j of allowed) {
      const next=lseTurn(queue[i],j);
      if(!result.has(next)&&within(next)){result.set(next,inverse[j]);queue.push(next);}
    }
    return result;
  }
  const orient=policy(states.filter(eo),[0,1,2,3,4,5]);
  const sides=policy(states.filter(lr),[2,3,4,5,6,7,8,9],eo);
  const finish=policy([lseSolved],[0,1,2,5]);
  if(orient.size!==states.length||states.filter(eo).some(k=>!sides.has(k))||states.filter(lr).some(k=>!finish.has(k)))throw new Error(`Six-edge stages: all ${states.length}/${orient.size}, EO ${states.filter(eo).length}/${sides.size}, LR ${states.filter(lr).length}, finish ${finish.size}, missing ${states.filter(lr).filter(k=>!finish.has(k)).length}`);
  return policies={orient,sides,finish,states};
}
export function lsePlan(state) {
  const {orient,sides,finish}=buildPolicies();let key=lseKey(state);
  return [orient,sides,finish].map(policy=>{
    const moves=[];
    while(policy.get(key)!==-1) {
      const j=policy.get(key);if(j===undefined||moves.length>40)throw new Error('This cube is outside the six-edge stage.');
      moves.push(lseMoves[j]);key=lseTurn(key,j);
    }
    return moves.join(' ');
  });
}
export function coverageCounts() {
  const p=buildPolicies();
  return {pairs:pairs.size,f2lCases:f2lCases.length,lse:p.states.length,oriented:p.sides.size,lr:p.states.filter(lr).length};
}
