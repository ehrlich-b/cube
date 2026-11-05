import { capabilities as cubeCapabilities } from './cube-contract.js';
// Revision changes only when committed puzzle identity or stickers change.
export class PuzzleAdapter {
  revision = 0;
  state = null;
  // Describe the composed runtime without constructing a puzzle or loading tables.
  capabilitiesFor({dimension = 3, size = 3} = {}) {
    const available = dimension >= 5 && dimension <= 7 ? size === 3 : dimension === 4 ? [2, 3].includes(size) : dimension === 3 && Number.isInteger(size) && size >= 2 && size <= 20;
    const mode = dimension === 3 && available ? cubeCapabilities(size) : {state:available, twist:available, solve:dimension === 4 && available};
    return Object.freeze({...mode, explorer:available, knownStateSolve:mode.solve,
      minSize:2, maxSize:dimension >= 4 ? 3 : 20});
  }
  get capabilities() { return this.capabilitiesFor(this.state || {}); }
  connect(bridge) {
    const call=request=>{
      if ((request.dimension>=5 || /^H[567]\|/.test(request.cfen||'')) && !['state','twist'].includes(request.op)) throw new Error('Choose an explicit hypercube twist.');
      if((request.dimension===4||request.cfen?.startsWith('H4|'))&&!['state','twist','sequence','solve'].includes(request.op))throw new Error('Choose an explicit 4D twist.');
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

export function hyperMix(seed, dimension = 4) {
 let n=2166136261;
 for(const c of seed)n=Math.imul(n^c.charCodeAt(0),16777619)>>>0;
 const random=()=>{n^=n<<13;n^=n>>>17;n^=n<<5;return n>>>0;};
 n ||= 1;
 return Array.from({length:dimension>=5?30:50},()=>{
  const axes='XYZWVUT'.slice(0,dimension),axis=random()%dimension,tangent=[...axes].filter((_,i)=>i!==axis);
  const pairs=tangent.flatMap((a,i)=>tangent.slice(i+1).map(b=>a+b)),pair=pairs[random()%pairs.length];
  return axes[axis]+(random()%2?'+':'-')+':'+pair+['',"'",'2'][random()%3];
 });
}
