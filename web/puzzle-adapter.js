// Revision changes only when committed puzzle identity or stickers change.
export class PuzzleAdapter {
  revision = 0;
  state = null;
  get capabilities() { return Object.freeze({ explorer: this.state?.dimension === 4 || this.state?.size === 3, knownStateSolve: this.state?.dimension !== 4 && this.state?.size <= 7, minSize: 2, maxSize: this.state?.dimension === 4 ? 3 : 20 }); }
  connect(bridge) {
    const call=request=>{
      if((request.dimension===4||request.cfen?.startsWith('H4|'))&&!['state','twist'].includes(request.op))throw new Error('Choose an explicit 4D twist.');
      return bridge(request);
    };
    call.module=bridge.module;call.prepare=bridge.prepare;return call;
  }
  commit(state) {
    if (this.state?.cfen !== state.cfen || this.state?.size !== state.size) this.revision++;
    this.state = structuredClone(state);
    return this.snapshot();
  }
  snapshot() { return { revision: this.revision, capabilities: this.capabilities, state: structuredClone(this.state) }; }
  accepts(revision) { return revision === this.revision; }
}
export function practiceMix(seed, size = 3) {
  let n = 2166136261;
  for (const c of seed) n = Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0;
  n ||= 0x9e3779b9;
  const random = () => { n ^= n << 13; n ^= n >>> 17; n ^= n << 5; return n >>> 0; };
  const moves = []; let last;
  while(moves.length < 20) {
    const face = 'RULDFB'[random()%6]; if(face === last) continue;
    const depth = size > 3 ? 1+random()%Math.floor(size/2) : 1;
    moves.push((depth===1?'':depth)+face+['',"'",'2'][random()%3]); last=face;
  }
  return moves;
}
export const sessionFits = (url) => new TextEncoder().encode(url).length <= 8192;

export function hyperMix(seed) {
 let n=2166136261;
 for(const c of seed)n=Math.imul(n^c.charCodeAt(0),16777619)>>>0;
 const random=()=>{n^=n<<13;n^=n>>>17;n^=n<<5;return n>>>0;};
 n ||= 1;
 return Array.from({length:50},()=>{
  const axis=random()%4,tangent=[...'XYZW'].filter((_,i)=>i!==axis),pair=[[0,1],[0,2],[1,2]][random()%3];
  return 'XYZW'[axis]+(random()%2?'+':'-')+':'+pair.map(i=>tangent[i]).join('')+['',"'",'2'][random()%3];
 });
}
