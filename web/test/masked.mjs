import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import {solved,blank,cycleCase,validity,apply,applyStickers,stickers,decode,matches,inverse,rotations,counts,pieceMoves} from '../masked-cube.js';
import {library} from '../masked-library.js';
import {libraryCatalog,libraryRoutes} from '../masked-routes.js';
import {search} from '../masked-search.js';
const section=process.argv[2]||'all';
let seed=1108;const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
function shuffle(xs){for(let i=xs.length-1;i>0;i--){const j=random(i+1);[xs[i],xs[j]]=[xs[j],xs[i]];}return xs;}
// Enumerate every missing piece assignment AND every missing orientation. This
// oracle uses complete-state reachability only, with no masked parity shortcut.
function completions(p,o,mod){
 const missing=Array.from({length:p.length},(_,i)=>i).filter(x=>!p.includes(x)),slots=p.flatMap((x,i)=>x===null?[i]:[]),parities=new Set();
 if(new Set(p.filter(x=>x!==null)).size!==p.filter(x=>x!==null).length)return parities;
 function fill(i){
  if(i===slots.length){
   if(o.reduce((a,b)=>a+b,0)%mod)return;
   let inversions=0;for(let a=0;a<p.length;a++)for(let b=a+1;b<p.length;b++)if(p[a]>p[b])inversions++;
   parities.add(inversions%2);return;
  }
  const at=slots[i];
  for(const id of missing){if(p.includes(id))continue;p[at]=id;for(let twist=0;twist<mod;twist++){o[at]=twist;fill(i+1);}p[at]=null;}
 }
 fill(0);return parities;
}
function brute(s){const c=completions([...s.cp],[...s.co],3),e=completions([...s.ep],[...s.eo],2);return [...c].some(p=>e.has(p));}
if(['all','validity'].includes(section)){
 assert(validity(blank()).valid);assert(validity(cycleCase()).valid);
 const twist=solved();twist.co[0]=1;assert.match(validity(twist).reason,/twisted corner.*alone/);assert(!validity(twist).valid);
 twist.cp[7]=null;assert(validity(twist).valid,'free corner can absorb twist');
 const flip=solved();flip.eo[0]=1;assert.match(validity(flip).reason,/flipped edge.*alone/);
 flip.ep[11]=null;assert(validity(flip).valid);
 const swap=solved();[swap.cp[0],swap.cp[1]]=[swap.cp[1],swap.cp[0]];assert(!validity(swap).valid);assert.match(validity(swap).reason,/matching swap parity/);
 swap.ep[0]=null;assert(!validity(swap).valid,'one free edge cannot change parity');swap.ep[1]=null;assert(validity(swap).valid);
 const duplicate=solved();duplicate.cp[1]=0;assert.match(validity(duplicate).reason,/two places/);
 let valid=0,invalid=0;
 for(let sample=0;sample<200;sample++){
  const s=solved();shuffle(s.cp);shuffle(s.ep);s.co=s.co.map(()=>random(3));s.eo=s.eo.map(()=>random(2));
  // Independent masks, including fully specified, one free, and 2/3 free.
  const corners=shuffle([...s.cp]),edges=shuffle([...s.ep]);
  for(const i of corners.slice(0,Math.floor(sample/4)%4))s.cp[i]=null;
  for(const i of edges.slice(0,sample%4))s.ep[i]=null;
  const expected=brute(s);assert.equal(validity(s).valid,expected,JSON.stringify(s));expected?valid++:invalid++;
 }
 assert(valid>0&&invalid>0);console.log(`PASS validity: 200 exhaustive random completions (${valid} valid, ${invalid} invalid), twist, flip, swaps, duplicates`);
}
if(['all','library'].includes(section)){
 const source=JSON.parse(await readFile(new URL('../../internal/cube/algorithms_data.json',import.meta.url),'utf8')).filter(a=>a.Dimension===3).map(a=>({name:a.Name,caseID:a.CaseID,notation:a.Moves}));
 assert.deepEqual(library,source);assert.equal(rotations.length,24);const catalog=libraryCatalog();assert.equal(catalog.length,library.length*24*4*4);
 const a=libraryRoutes(cycleCase());assert(a.some(r=>r.caseID==='PLL-Ab'));const reverse=cycleCase();[reverse.cp[0],reverse.cp[1],reverse.cp[2]]=[2,0,1];assert(libraryRoutes(reverse).some(r=>r.caseID==='PLL-Aa'));
 const free=blank();assert.equal(libraryRoutes(free).length,catalog.length);
 for(const r of catalog){assert(validity(r.state).valid,r.setup);assert(matches(r.state,free));assert.deepEqual(counts(r.solution),{htm:r.htm,stm:r.stm});}
 const masks=[cycleCase(),reverse,free];
 for(let i=0;i<3;i++){
  const s=apply(solved(),['R U F',"L2 D B'","R U R' U'"][i]);s.cp=s.cp.map((v,j)=>j%2===i%2?v:null);s.ep=s.ep.map((v,j)=>j%3===i?v:null);masks.push(s);
 }
 const routeKey=r=>[r.name,r.rotation,r.pre,r.post].join('|');
 for(const mask of masks){
  const wanted=stickers(mask),expected=catalog.filter(r=>{const out=stickers(r.state);return wanted.every((v,i)=>v===null||v===out[i]);}).map(routeKey).sort();
  assert.deepEqual(libraryRoutes(mask).map(routeKey).sort(),expected,'Every matching grip/AUF route and no mismatches');
 }
 // Native Go sticker engine checks every source algorithm (wide/slice/grips),
 // then nontrivial AUF and rotated matches independently of the JS cubie code.
 const examples=[...library.map(a=>a.notation),...rotations.map((r,i)=>`${r} U ${library[i].notation} U2 ${inverse(r)}`),...a.flatMap(r=>[r.setup,r.setup+' '+r.solution])];
 for(const notation of examples){
  const cfen=execFileSync('./dist/cube',['twist',notation,'--cfen'],{encoding:'utf8'}).trim();
  const body=cfen.split('|')[1].replace(/([YRBWOG])(\d*)/g,(_,color,n)=>color.repeat(Number(n||1))).replaceAll('/','');
  assert.deepEqual(applyStickers(stickers(solved()),notation),[...body].map(c=>'YRBWOG'.indexOf(c)),notation);
 }
 console.log(`PASS library: ${library.length} algorithms × 24 grips × 16 AUFs = ${catalog.length}; Aa/Ab, inverse playback, ${examples.length} native Go sticker comparisons`);
}
if(['all','search'].includes(section)){
 // Opposite faces commute, but both orders must stream before completion.
 // Cover every quarter/half-turn pairing, plus the restricted U/D move set.
 let oppositeCases=0;
 for(const [faces,pairs] of [['URFDLB',['RL','UD','FB']],['RUD',['UD']]]){
  for(const [a,b] of pairs)for(const ta of ['',"'",'2'])for(const tb of ['',"'",'2']){
   const scramble=`${a}${ta} ${b}${tb}`,state=apply(solved(),scramble),events=[];
   const result=search(state,{faces,maxDepth:2,timeMs:5000},event=>events.push(event));
   const found=events.filter(event=>event.type==='solution').map(event=>event.notation);
   const expected=[inverse(scramble),`${inverse(a+ta)} ${inverse(b+tb)}`];
   assert.equal(result.depth,2,scramble);assert(!result.timedOut,scramble);
   assert.equal(result.solutions,2,scramble);assert.equal(events.at(-1),result);
   assert.deepEqual(found.sort(),expected.sort(),scramble);
   for(const route of found)assert.deepEqual(apply(state,route),solved());
   oppositeCases++;
  }
 }
 console.log(`PASS search: both commuting orders in ${oppositeCases} opposite-face cases, shortest depth, completion event, replay`);
 const solutions=[],result=search(cycleCase(),{maxDepth:9,timeMs:10000},r=>{if(r.type==='solution')solutions.push(r.notation);});
 assert.equal(result.depth,9);assert(!result.timedOut);assert.equal(result.solutions,2);
 for(const notation of solutions)assert.deepEqual(apply(cycleCase(),notation),solved());
 assert.equal(search(cycleCase(),{maxDepth:8,timeMs:10000}).solutions,0);
 const relaxed=cycleCase();relaxed.cp=relaxed.cp.map((v,i)=>i<3?v:null);relaxed.ep.fill(null);
 const shorter=[];const shortResult=search(relaxed,{timeMs:1000},r=>{if(r.type==='solution')shorter.push(r.notation);});assert(shortResult.depth<9);
 for(const notation of shorter){const out=applyStickers(stickers(relaxed),notation),home=stickers(solved());out.forEach((v,i)=>{if(v!==null)assert.equal(v,home[i]);});}
 for(const faces of ['URFDLB','RU','RUF','RUD']){
  const s=apply(solved(),'R U'),seq=[];const r=search(s,{faces,maxDepth:2,timeMs:1000},x=>{if(x.type==='solution')seq.push(x.notation);});assert.equal(r.depth,2);
  for(const notation of seq){assert([...notation.replace(/[2' ]/g,'')].every(f=>faces.includes(f)));assert.deepEqual(apply(s,notation),solved());}
 }
 assert(search(apply(solved(),'R U F L D B'),{maxDepth:12,timeMs:1}).timedOut);
 assert.throws(()=>search(solved(),{faces:'XYZ'}));
 console.log(`PASS search: all ${result.solutions} shortest 9-move routes, none at 8, grey pieces free (${shortResult.depth} moves), four move sets, time limit, replay`);
}
