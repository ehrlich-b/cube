// Revision changes only when committed puzzle identity or stickers change.
export class PuzzleAdapter {
  revision = 0;
  state = null;
  get capabilities() { return Object.freeze({ explorer: this.state?.size === 3, knownStateSolve: true, minSize: 2, maxSize: 20 }); }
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
