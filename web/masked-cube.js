// Physical 3×3 pieces. Orientations follow the U/D-first cubie convention.
export const cornerNames = ['URF','UFL','ULB','UBR','DFR','DLF','DBL','DRB'];
export const edgeNames = ['UR','UF','UL','UB','DR','DF','DL','DB','FR','FL','BL','BR'];
export const cornerFacelets = [[8,9,20],[6,18,38],[0,36,47],[2,45,11],[29,26,15],[27,44,24],[33,53,42],[35,17,51]];
export const edgeFacelets = [[5,10],[7,19],[3,37],[1,46],[32,16],[28,25],[30,43],[34,52],[23,12],[21,41],[50,39],[48,14]];
export const colors = ['#ffd91a','#d8303a','#2468e0','#ffffff','#ff8420','#1fa452'];
export const solved = () => ({cp:[0,1,2,3,4,5,6,7],co:Array(8).fill(0),ep:[0,1,2,3,4,5,6,7,8,9,10,11],eo:Array(12).fill(0)});
export const blank = () => ({cp:Array(8).fill(null),co:Array(8).fill(0),ep:Array(12).fill(null),eo:Array(12).fill(0)});
export const cycleCase = () => { const s=solved(); [s.cp[0],s.cp[1],s.cp[2]]=[1,2,0]; return s; };
export function parity(p) { let v=0; for(let i=0;i<p.length;i++)for(let j=i+1;j<p.length;j++)v^=Number(p[i]>p[j]); return v; }
export function validity(s) {
  for(const [p,o,n,m] of [[s.cp,s.co,8,3],[s.ep,s.eo,12,2]]) {
    if(!Array.isArray(p)||!Array.isArray(o)||p.length!==n||o.length!==n) return {valid:false,reason:'Choose eight corner positions and twelve edge positions.'};
    const used=p.filter(x=>x!==null);
    if(used.some(x=>!Number.isInteger(x)||x<0||x>=n)||o.some(x=>!Number.isInteger(x)||x<0||x>=m))return {valid:false,reason:'Choose a piece and its orientation.'};
    if(new Set(used).size!==used.length)return {valid:false,reason:'The same piece cannot occupy two places.'};
    if(used.length===n && o.reduce((a,x)=>a+x,0)%m) return {valid:false,reason:m===3?"One twisted corner can't happen alone. Corner twists must balance in threes.":"One flipped edge can't happen alone. Edge flips must come in pairs."};
  }
  // With two free pieces either parity is possible; one free piece is forced.
  const options=p=>{
    const missing=Array.from({length:p.length},(_,i)=>i).filter(i=>!p.includes(i));
    if(missing.length>=2)return [0,1];
    let j=0; return [parity(p.map(x=>x===null?missing[j++]:x))];
  };
  if(!options(s.cp).some(p=>options(s.ep).includes(p)))return {valid:false,reason:'A lone two-corner or two-edge swap cannot happen. Corners and edges must have matching swap parity.'};
  return {valid:true,reason:'Valid · the grey pieces can complete a reachable cube.'};
}
export function matches(full,mask) { return ['c','e'].every(k=>mask[k+'p'].every((p,i)=>p===null || p===full[k+'p'][i]&&mask[k+'o'][i]===full[k+'o'][i])); }
export function stickers(s,masked=true) {
  const out=Array.from({length:54},(_,i)=>i%9===4?Math.floor(i/9):null);
  for(const [p,o,fs] of [[s.cp,s.co,cornerFacelets],[s.ep,s.eo,edgeFacelets]])p.forEach((piece,pos)=>{if(piece!==null)fs[pos].forEach((f,j)=>out[f]=Math.floor(fs[piece][(j-o[pos]+fs[pos].length)%fs[pos].length]/9));});
  return masked?out:out.map((v,i)=>v??Math.floor(i/9));
}
export function decode(out) {
  const s=solved();
  for(const [p,o,fs] of [[s.cp,s.co,cornerFacelets],[s.ep,s.eo,edgeFacelets]])fs.forEach((faces,pos)=>{
    const cols=faces.map(f=>out[f]);
    const piece=fs.findIndex(home=>home.every(f=>cols.includes(Math.floor(f/9))));
    if(piece<0)throw Error('Unrecognized piece');
    p[pos]=piece; o[pos]=cols.indexOf(Math.floor(fs[piece][0]/9));
  });
  return s;
}
const geometry=[];
for(let f=0;f<6;f++)for(let r=0;r<3;r++)for(let c=0;c<3;c++) {
  const p=[[c-1,1,r-1],[1,1-r,1-c],[c-1,1-r,1],[c-1,-1,1-r],[-1,1-r,c-1],[1-c,1-r,-1]][f];
  const n=[[0,1,0],[1,0,0],[0,0,1],[0,-1,0],[-1,0,0],[0,0,-1]][f]; geometry.push({p,n});
}
const key=(p,n)=>p.join(',')+'/'+n.join(',');
const address=new Map(geometry.map(({p,n},i)=>[key(p,n),i]));
const rotate=(v,a,d)=>{const w=[...v],b=(a+1)%3,c=(a+2)%3;w[b]=-d*v[c];w[c]=d*v[b];return w;};
const permutations=new Map();
export function tokens(notation) { const t=notation.trim().split(/\s+/).filter(Boolean); if(t.some(x=>!/^([URFDLB]w?|[MESxyz])[2']?$/.test(x)))throw Error('Unsupported move notation'); return t; }
export function inverse(notation) {return tokens(notation).reverse().map(t=>t.endsWith('2')?t:t.endsWith("'")?t.slice(0,-1):t+"'").join(' ');}
export function stickerMove(token) {
  if(permutations.has(token))return permutations.get(token);
  const name=token.replace(/[2']/g,''),base=name[0];
  const axis={R:0,L:0,M:0,x:0,U:1,D:1,E:1,y:1,F:2,B:2,S:2,z:2}[base];
  const sign={R:1,L:-1,M:-1,x:1,U:1,D:-1,E:-1,y:1,F:1,B:-1,S:1,z:1}[base];
  const steps=token.endsWith('2')?2:token.endsWith("'")?3:1;
  const perm=Array(54);
  geometry.forEach(({p,n},i)=>{
    const layer=p[axis],affected='xyz'.includes(base)||('MES'.includes(base)?layer===0:name.endsWith('w')?layer*sign>=0:layer===sign);
    let q=p,v=n;
    if(affected)for(let j=0;j<steps;j++){q=rotate(q,axis,-sign);v=rotate(v,axis,-sign);}
    perm[address.get(key(q,v))]=i;
  });
  permutations.set(token,perm);return perm;
}
export function applyStickers(out,notation) { for(const t of tokens(notation)){const p=stickerMove(t);out=p.map(i=>out[i]);}return out; }
export function apply(s,notation) { return decode(applyStickers(stickers(s,false),notation)); }
export function counts(notation) { const ts=tokens(notation).filter(t=>!/[xyz]/.test(t)); return {htm:ts.reduce((n,t)=>n+(/^[MES]/.test(t)?2:1),0),stm:ts.length}; }
export const rotations=(()=>{
  const result=[{notation:'',out:Array.from({length:54},(_,i)=>Math.floor(i/9))}],seen=new Set();
  for(let i=0;i<result.length;i++) {
    const r=result[i];seen.add(r.out.join(''));
    for(const t of ['x','y','z']){const out=applyStickers(r.out,t),k=out.join('');if(!seen.has(k)){seen.add(k);result.push({notation:[r.notation,t].filter(Boolean).join(' '),out});}}
  }
  return result.map(r=>r.notation);
})();
// Exact one-piece moves also drive the masked pattern databases.
export function pieceMoves(faces='URFDLB') {
  return [...faces].flatMap(f=>[f,f+'2',f+"'"]).map(token=>{
    const s=apply(solved(),token);
    const map=(p,o,m)=>Array.from({length:24},(_,x)=>{const pos=p.indexOf(Math.floor(x/m));return pos*m+(x%m+o[pos])%m;});
    return {token,corner:map(s.cp,s.co,3),edge:map(s.ep,s.eo,2)};
  });
}
