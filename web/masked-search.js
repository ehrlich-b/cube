import { pieceMoves, validity } from './masked-cube.js';
// Exact BFS distances for groups of at most three cared-about pieces. Unknown
// pieces never enter a coordinate, so the goal means only the selected pieces.
function database(goal,maps,deadline) {
  const size=24**goal.length,dist=new Uint8Array(size).fill(255),queue=new Uint16Array(size);
  const encode=xs=>xs.reduce((a,x)=>a*24+x,0),root=encode(goal);
  dist[root]=0;queue[0]=root;let read=0,write=1;
  while(read<write) {
    const key=queue[read++],xs=[];let q=key;
    for(let i=0;i<goal.length;i++){xs.unshift(q%24);q=Math.floor(q/24);}
    for(const map of maps){const next=encode(xs.map(x=>map[x]));if(dist[next]===255){dist[next]=dist[key]+1;queue[write++]=next;}}
    if((read&1023)===0&&performance.now()>deadline)return null;
  }
  return dist;
}
export function search(mask,{faces='URFDLB',maxDepth=9,timeMs=5000}={},emit=()=>{}) {
  if(!['URFDLB','RU','RUF','RUD'].includes(faces))throw Error('Choose a supported move set.');
  if(!Number.isInteger(maxDepth)||maxDepth<0||maxDepth>12||!Number.isFinite(timeMs)||timeMs<1||timeMs>30000)throw Error('Choose 0–12 moves and up to 30 seconds.');
  if(!validity(mask).valid)throw Error(validity(mask).reason);
  const started=performance.now(),deadline=started+timeMs,moves=pieceMoves(faces),groups=[];
  for(const [p,o,m,type] of [[mask.cp,mask.co,3,'corner'],[mask.ep,mask.eo,2,'edge']]) {
    const cared=p.flatMap((id,pos)=>id===null?[]:[{start:pos*m+o[pos],goal:id*m}]);
    for(let i=0;i<cared.length;i+=3){
      const g=cared.slice(i,i+3),maps=moves.map(move=>move[type]),dist=database(g.map(x=>x.goal),maps,deadline);
      if(!dist){const result={type:'done',solutions:0,depth:null,timedOut:true,nodes:0,ms:Math.round(performance.now()-started)};emit(result);return result;}
      groups.push({start:g.map(x=>x.start),maps,dist});
    }
  }
  const encode=xs=>xs.reduce((a,x)=>a*24+x,0);
  const heuristic=states=>states.reduce((h,s,i)=>Math.max(h,groups[i].dist[encode(s)]),0);
  const initial=groups.map(g=>g.start);let nodes=0,solutions=0,timedOut=false,foundDepth=null;
  const path=[];
  function visit(states,left,last) {
    if((++nodes&1023)===0&&performance.now()>=deadline){timedOut=true;return;}
    if(heuristic(states)>left)return;
    if(left===0){solutions++;emit({type:'solution',notation:path.join(' '),depth:path.length});return;}
    for(let i=0;i<moves.length;i++){
      const f=moves[i].token[0];if(f===last)continue;
      // Canonical order for commuting opposite faces; no distinct state is lost.
      if(['DU','LR','BF'].includes(last+f))continue;
      path.push(moves[i].token);
      visit(states.map((s,j)=>s.map(x=>groups[j].maps[i][x])),left-1,f);
      path.pop();if(timedOut)return;
    }
  }
  for(let depth=heuristic(initial);depth<=maxDepth;depth++){
    emit({type:'depth',depth});visit(initial,depth,'');
    if(solutions){foundDepth=depth;break;}if(timedOut)break;
  }
  const result={type:'done',solutions,depth:foundDepth,timedOut,nodes,ms:Math.round(performance.now()-started)};emit(result);return result;
}
