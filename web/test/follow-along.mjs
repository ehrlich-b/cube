import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(new URL('../../', import.meta.url).pathname);
const evidence = process.env.FOLLOW_EVIDENCE;
assert.ok(evidence && path.isAbsolute(evidence) && !path.resolve(evidence).startsWith(root + path.sep), 'Supply external FOLLOW_EVIDENCE');
await mkdir(evidence, {recursive:true});
const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox']});
const results = [], errors = [];
const faces = 'URFDLB';
const normals = {U:[0,1,0],R:[1,0,0],F:[0,0,1],D:[0,-1,0],L:[-1,0,0],B:[0,0,-1]};
const names = {U:'top',R:'right',F:'front',D:'bottom',L:'left',B:'back'};
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot = (a,b) => a.reduce((n,v,i)=>n+v*b[i],0);
const inv = m => m.endsWith('2') ? m : m.endsWith("'") ? m.slice(0,-1) : m+"'";
const inverse = moves => moves.toReversed().map(inv);
const allTurns = [...faces].flatMap(f=>[f,f+"'",f+'2']);
const twenty = "R U F2 L' D B R2 U' F D2 L B' U2 R' F2 D L2 B U R2".split(' ');
// Independent sticker-coordinate oracle: rotate a physical sticker and its normal
// around the outward face normal, then look up its new face-grid address.
const address = (f,r,c) => ({U:[c-1,1,r-1],R:[1,1-r,1-c],F:[c-1,1-r,1],D:[c-1,-1,1-r],L:[-1,1-r,c-1],B:[1-c,1-r,-1]})[f];
function physicalTurn(before, move) {
  const n=normals[move[0]], angle=(move.endsWith("'")?1:-1)*(move.endsWith('2')?Math.PI:Math.PI/2);
  const rotate = p => {
    const tangent=cross(n,p), along=dot(n,p);
    return p.map((v,i)=>Math.round(v*Math.cos(angle)+tangent[i]*Math.sin(angle)+n[i]*along*(1-Math.cos(angle))));
  };
  const slots=[...faces].flatMap(f=>Array.from({length:9},(_,i)=>({f,i,p:address(f,Math.floor(i/3),i%3),n:normals[f]})));
  const after=Object.fromEntries([...faces].map(f=>[f,Array(9)]));
  for (const slot of slots) {
    const selected=dot(slot.p,n)===1, p=selected?rotate(slot.p):slot.p, normal=selected?rotate(slot.n):slot.n;
    const dest=slots.find(s=>s.p.every((v,i)=>v===p[i])&&s.n.every((v,i)=>v===normal[i]));
    after[dest.f][dest.i]=before[slot.f][slot.i];
  }
  return after;
}
try {
 for (const width of [390,1440]) {
  const context=await browser.newContext({viewport:{width,height:width===390?844:900}});
  await context.route('http://cube.local/**',async route=>{
    const name=new URL(route.request().url()).pathname.slice(1)||'index.html';
    if(name.includes('/')||name.includes('..'))return route.fulfill({status:404});
    try {await route.fulfill({body:await readFile(path.join(root,'web',name)),contentType:({html:'text/html',js:'text/javascript',css:'text/css',wasm:'application/wasm',svg:'image/svg+xml'})[name.split('.').at(-1)]||'application/octet-stream'});}
    catch {await route.fulfill({status:404});}
  });
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',()=>{throw Error('Unexpected dialog');});
  const idle=()=>page.waitForFunction(()=>!document.getElementById('reset').disabled);
  const api=request=>page.evaluate(request=>{const r=JSON.parse(cubeAPI(JSON.stringify(request)));if(!r.ok)throw Error(r.error);return r.data;},request);
  const current=async()=> (await api({op:'state',cfen:await page.locator('#cfen').inputValue()})).state;
  const screenshot=name=>page.screenshot({path:path.join(evidence,`${name}-${width}.png`),fullPage:true});
  async function load(moves,kind='SOLUTION',size=3,stages=[]) {
    const params=new URLSearchParams({scramble:inverse(moves).join(' '),alg:moves.join(' '),kind,index:'0',size:String(size),stages:JSON.stringify(stages),title:'A full solution, one physical turn at a time'});
    await page.goto('http://cube.local/explorer.html#'+params);
    await idle();
    await page.locator('#follow-start').click();
    await page.locator('#follow-next').waitFor();
  }
  async function nextConfirm() {
    await page.locator('#follow-next').click();
    await page.waitForFunction(()=>!document.getElementById('follow-confirm').disabled);
    assert.equal(await page.locator('#follow-next').isDisabled(),true,'confirmation required');
    await page.locator('#follow-confirm').click();
  }
  const recovered = () => page.waitForFunction(() => document.getElementById('follow-recovery').hidden && !document.getElementById('follow-exit').disabled);
  async function finishFollow() {
    let count=0;
    while (!(await page.locator('#follow-next').isDisabled())) { assert.ok(count++<200); await nextConfirm(); }
    assert.equal((await current()).solved,true);
    return count;
  }
  async function openFaces() {
    const summary=page.locator('#follow-recovery summary');
    if (!(await summary.evaluate(node=>node.parentElement.open))) await summary.click();
  }
  async function enterFaces(frame) {
    for(const f of faces)await page.locator(`#follow-faces input[data-face="${f}"]`).fill(frame.faces[f].join(''));
  }
  // Starting a physical walkthrough from either receipt endpoint resumes playback first.
  await page.goto('http://cube.local/explorer.html');
  await idle();
  await page.locator('#stage').focus();
  await page.keyboard.press('r');
  await idle();
  await page.locator('#solve').click();
  await idle();
  await page.locator('[data-inspect-after]').click();
  assert.equal((await page.evaluate(() => cubeExplorer.snapshot())).inspection.inspecting, 'solved');
  await page.locator('#follow-start').click();
  assert.equal((await page.evaluate(() => cubeExplorer.snapshot())).inspection.inspecting, null);
  await nextConfirm();
  assert.equal((await page.evaluate(() => cubeExplorer.snapshot())).session.sequence.index, 1);
  await page.locator('#follow-exit').click();
  // Large cubes have playback but no general solver. Recovery must use the
  // supplied verified path, including while a preview awaits confirmation.
  await page.emulateMedia({reducedMotion:'reduce'});
  let workers=0;
  page.on('worker',()=>workers++);
  for (const size of [8,20]) {
    const moves=['R','U','F2'];
    await load(moves,'SOLUTION',size);
    const beforeWorkers=workers;
    await page.locator('#follow-next').click();
    await page.waitForFunction(()=>!document.getElementById('follow-confirm').disabled);
    const pending=await current();
    await page.locator('#follow-mismatch').click();
    await page.locator('#follow-correction').selectOption('L');
    const corrected=await api({op:'twist',cfen:pending.cfen,moves:'L'});
    await page.locator('#follow-correct').click();
    await recovered();
    assert.equal((await current()).cfen,corrected.state.cfen);
    assert.equal(await page.locator('#follow-words').textContent(),'Turn the left face counterclockwise.');
    await screenshot(`large-${size}-correction`);
    assert.equal(await finishFollow(),3,'undo extra turn then follow the two remaining turns');

    // A mismatch can also happen after the final confirmation.
    await page.locator('#follow-mismatch').click();
    await page.locator('#follow-correction').selectOption('R2');
    await page.locator('#follow-correct').click();
    await recovered();
    assert.equal(await finishFollow(),1);

    await load(moves,'SOLUTION',size);
    await nextConfirm();
    const known=await current();
    await page.locator('#follow-mismatch').click();
    const entered=await api({op:'twist',cfen:known.cfen,moves:'B2'});
    await openFaces();
    await enterFaces(entered.state);
    await page.locator('#follow-reenter').click();
    await recovered();
    assert.equal((await current()).cfen,entered.state.cfen);
    assert.equal(await finishFollow(),3,'re-entered extra turn rejoins the verified suffix');

    await load(moves,'SOLUTION',size);
    const skipped=await api({op:'twist',cfen:(await current()).cfen,moves:'R U'});
    await page.locator('#follow-mismatch').click();
    await openFaces();
    await enterFaces(skipped.state);
    await page.locator('#follow-reenter').click();
    await recovered();
    assert.equal(await finishFollow(),1,'re-entry can rejoin a later verified step');

    // Re-entry must recover inner layers and multiple extra turns, before or
    // during an unconfirmed preview, without a general large-cube solver.
    for (const drift of ['2R','L B']) {
      for (const pending of [false,true]) {
        await load(moves,'SOLUTION',size);
        if (pending) {
          await page.locator('#follow-next').click();
          await page.waitForFunction(()=>!document.getElementById('follow-confirm').disabled);
        }
        const retained=await current();
        const physical=(await api({op:'twist',cfen:retained.cfen,moves:drift})).state;
        await page.locator('#follow-mismatch').click();
        await openFaces();
        await enterFaces(physical);
        await page.locator('#follow-reenter').click();
        await recovered();
        assert.equal((await current()).cfen,physical.cfen,'adopt the entered physical state');
        assert.equal(await page.locator('#follow-error').textContent(),'');
        await finishFollow();
        results.push({width,size,case:'layer and multiple-turn re-entry',drift,pending,solved:true});
        console.log(`PASS ${width}px ${size}x${size}: re-entry ${drift}, pending=${pending}`);
      }
    }
    // Any number of known extra turns can be recorded without notation.
    await load(moves,'SOLUTION',size);
    const drift=['2R',`${size-1}U'`,'3Rw2','L','B',"x'"];
    const physical=(await api({op:'twist',cfen:(await current()).cfen,moves:drift.join(' ')})).state;
    await page.locator('#follow-mismatch').click();
    for (const [i,move] of drift.entries()) {
      await page.locator('#follow-correction').selectOption(move);
      if (i<drift.length-1) await page.locator('#follow-add-correction').click();
    }
    assert.equal(await page.locator('#follow-correction-description').textContent(),'Turn the whole cube toward the right face counterclockwise.');
    const choice=await page.locator('#follow-correction').boundingBox(), card=await page.locator('.cube-card').boundingBox();
    assert.ok(choice.x>=card.x && choice.x+choice.width<=card.x+card.width,'the correction choice fits inside the card');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'recovery has no horizontal overflow');
    await screenshot(`large-${size}-multiple-corrections`);
    await page.locator('#follow-correct').click();
    await recovered();
    assert.equal((await current()).cfen,physical.cfen);
    assert.equal(await finishFollow(),drift.length+moves.length);
    assert.equal(workers,beforeWorkers,'large recovery never invokes a solver worker');
    results.push({width,case:'large-cube correction, re-entry, skipped step and recorded drift',size,solved:true,reducedMotion:true,solverWorkers:0});
    console.log(`PASS ${width}px ${size}x${size}: recorded drift and verified suffix`);
  }
  if (process.env.FOLLOW_RECOVERY_ONLY) { await context.close(); continue; }
  await page.emulateMedia({reducedMotion:'reduce'});
  const stages=Array.from({length:9},(_,i)=>({name:`Checkpoint ${i+1}: align the long edge row while keeping the front color in view`,turns:2,cases:['Match the two adjacent corners before continuing'],moves:allTurns.slice(i*2,i*2+2)}));
  await load(allTurns,'SOLUTION',3,stages);
  for(const move of allTurns) {
    const direction=move.endsWith('2')?'halfway around':move.endsWith("'")?'counterclockwise':'clockwise';
    assert.equal(await page.locator('#follow-words').textContent(),`Turn the ${names[move[0]]} face ${direction}.`);
    assert.equal(await page.locator('.follow-overlay text[data-label="top"]').isVisible(),true);
    assert.equal(await page.locator('.follow-overlay text[data-label="front"]').isVisible(),true);
    const rendered=await page.locator('.follow-overlay path').evaluate(node=>({world:JSON.parse(node.dataset.world),d:node.getAttribute('d'),move:node.dataset.move}));
    assert.equal(rendered.move,move);
    const n=normals[move[0]], center=n.map(v=>v*1.65), radial=rendered.world[0].map((v,i)=>v-center[i]);
    const expectedTangent=cross(n,radial).map(v=>v*(move.endsWith("'")?1:-1));
    const actualTangent=rendered.world[1].map((v,i)=>v-rendered.world[0][i]);
    assert.ok(dot(expectedTangent,actualTangent)>0,'arrow follows independent outward-normal rotation');
    assert.ok(rendered.world.every(p=>Math.abs(dot(p,n)-1.65)<1e-10),'arrow lies over the named face');
    if(move.endsWith('2'))assert.ok(Math.hypot(...rendered.world.at(-1).map((v,i)=>v-center[i]+radial[i]))<1e-10,'half-turn arrow spans 180 degrees');
    // Project world points independently through the default view. Check the
    // actual SVG path so a mirrored or disconnected overlay cannot pass.
    const screen=rendered.d.match(/-?[\d.]+(?:e[-+]?\d+)?/g).map(Number);
    const box=await page.locator('#stage').boundingBox();
    const pitch=25*Math.PI/180,yaw=-33*Math.PI/180,focal=1/Math.tan(18*Math.PI/180);
    rendered.world.forEach(([x,y,z],i)=>{
      const a=x*Math.cos(yaw)+z*Math.sin(yaw), b=-x*Math.sin(yaw)+z*Math.cos(yaw);
      const yy=y*Math.cos(pitch)-b*Math.sin(pitch), zz=y*Math.sin(pitch)+b*Math.cos(pitch);
      const px=box.width/2+a*focal*box.height/(2*(8-zz)), py=box.height/2-yy*focal*box.height/(2*(8-zz));
      assert.ok(Math.abs(screen[i*2]-px)<.02 && Math.abs(screen[i*2+1]-py)<.02,'visible arrow matches independent camera projection');
    });
    const before=await current(), expected=physicalTurn(before.faces,move);
    await nextConfirm();
    assert.deepEqual((await current()).faces,expected,'physical geometry agrees with committed turn');
  }
  assert.equal((await current()).solved,true);
  results.push({width,case:'18 face turns',count:18,reducedMotion:true,independentGeometry:true});
  await screenshot('all-turns-complete');
  await page.locator('#follow-exit').click();
  await screenshot('nine-long-checkpoints');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await load(twenty);
  await screenshot('follow-20-start');
  for(let i=0;i<20;i++) await nextConfirm();
  assert.equal((await current()).solved,true);
  await screenshot('follow-20-solved');
  results.push({width,case:'20-move verified solution',solved:true});
  await load(twenty);
  await nextConfirm();
  const afterFirst=(await current()).cfen;
  await page.locator('#follow-back').click();
  await page.locator('#follow-confirm').click();
  assert.equal(await page.locator('#follow-words').textContent(),'Turn the right face clockwise.');
  await nextConfirm();
  assert.equal((await current()).cfen,afterFirst,'back then forward restores exact position');
  await page.locator('#follow-mismatch').click();
  await screenshot('mismatch-options');
  await page.locator('#follow-correction').selectOption('U');
  const corrected=await api({op:'twist',cfen:afterFirst,moves:'U'});
  await page.locator('#follow-correct').click();
  await page.waitForFunction(()=>document.getElementById('follow-recovery').hidden && !document.getElementById('follow-next').disabled,{},{timeout:60000});
  assert.equal((await current()).cfen,corrected.state.cfen);
  await page.emulateMedia({reducedMotion:'reduce'});
  let count=0;
  while(!(await page.locator('#follow-next').isDisabled())) { assert.ok(count++<200); await nextConfirm(); }
  assert.equal((await current()).solved,true);
  results.push({width,case:'forced extra-turn mismatch replans',solved:true,moves:count});
  await screenshot('mismatch-solved');
  // Re-entry away from the known path still uses the available small-cube
  // solver, instead of limiting existing recovery to one reported turn.
  await load(['R','U','F2']);
  const offPath=await api({op:'twist',cfen:(await current()).cfen,moves:"L B2 D R' F"});
  const beforeSolve=workers;
  await page.locator('#follow-mismatch').click();
  await openFaces();
  await enterFaces(offPath.state);
  await page.locator('#follow-reenter').click();
  await recovered();
  assert.equal((await current()).cfen,offPath.state.cfen);
  assert.ok(workers>beforeSolve,'arbitrary small-cube re-entry retains solver recovery');
  await finishFollow();
  results.push({width,case:'arbitrary small-cube re-entry replans',solved:true});
  // Re-entry validates all inputs and retains the pending step after bad input.
  await load(['R']);
  await screenshot('one-move');
  await page.locator('#follow-mismatch').click();
  await openFaces();
  await page.locator('[aria-label="Top sticker colors"]').fill('X');
  await page.locator('#follow-reenter').click();
  assert.match(await page.locator('#follow-error').textContent(),/Enter 9 colors/);
  const solved=await api({op:'state',size:3});
  for(const f of faces)await page.locator(`#follow-faces input[data-face="${f}"]`).fill(solved.state.faces[f].join(''));
  await page.locator('#follow-reenter').click();
  await page.waitForFunction(()=>document.getElementById('follow-recovery').hidden);
  assert.equal((await current()).solved,true);
  assert.equal(await page.locator('#follow-words').textContent(),'All six faces solved.');
  await screenshot('reentry-zero-moves');
  results.push({width,case:'re-entry and invalid-input recovery',solved:true});
  // A bounded view of the supported plan limit; no long playback is run.
  const home=solved.state;
  const limitSession={version:1,size:3,history:[{cfen:home.cfen,move:null,position:0}],cursor:0,draft:'',scramble:'',base:'',
    sequence:{base:home.cfen,moves:Array(4096).fill('R'),index:0,kind:'SOLUTION',title:'Every turn stays readable at the full plan limit',selectedStage:null,stages:[]}};
  await page.locator('#follow-exit').click();
  await page.locator('#session-file').setInputFiles({name:'full-plan.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(limitSession))});
  await idle();
  await page.locator('#follow-start').click();
  assert.equal(await page.locator('#follow-count').textContent(),'Step 1 of 4096');
  await screenshot('plan-limit');
  results.push({width,case:'4096-move plan limit view',moves:4096});
  // Small boundary fixtures exercise a long solution without thousands of
  // clicks. Fill real chronological history, then cross its capacity in both
  // directions and round-trip the persisted session.
  const home2=(await api({op:'state',size:2})).state;
  const cycle=[home2];
  for (let i=1;i<4;i++) cycle.push((await api({op:'twist',cfen:cycle.at(-1).cfen,moves:'R'})).state);
  for (const index of [2047,4094]) {
    const start=index-2047;
    const full={version:1,size:2,history:Array.from({length:2048},(_,i)=>({cfen:cycle[(start+i)%4].cfen,move:i?'R':null,position:start+i})),
      cursor:2047,draft:'',scramble:'',base:'',sequence:{...limitSession.sequence,base:home2.cfen,index}};
    await page.locator('#follow-exit').click();
    await page.locator('#session-file').setInputFiles({name:'history-boundary.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(full))});
    await page.waitForFunction(index=>document.getElementById('progress').textContent===`${index} / 4096`,index);
    await idle();
    await page.locator('#follow-start').click();
    const before=(await current()).cfen;
    await nextConfirm();
    assert.equal((await current()).cfen,cycle[(index+1)%4].cfen);
    await page.locator('#follow-back').click();
    assert.equal((await current()).cfen,before,'Back changes the preview before enabling Confirm');
    assert.equal(await page.locator('#follow-confirm').isEnabled(),true);
    assert.equal(await page.locator('#progress').textContent(),`${index} / 4096`);
    await page.locator('#follow-confirm').click();
    await nextConfirm();
    await nextConfirm();
    assert.equal(await page.locator('#progress').textContent(),`${index+2} / 4096`);
    assert.equal((await current()).cfen,cycle[(index+2)%4].cfen);
    const saved=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('cube-session-v1')));
    assert.equal(saved.history.length,2048);
    assert.equal(saved.history[0].move,null,'trimmed history has a valid new origin');
    assert.equal(saved.sequence.index,index+2);
    await screenshot(`history-boundary-${index}`);
    await page.locator('#follow-exit').click();
    await page.locator('#session-file').setInputFiles({name:'saved-boundary.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
    await idle();
    assert.equal((await current()).cfen,cycle[(index+2)%4].cfen,'bounded history restores correctly');
    await page.locator('#undo').click();
    assert.equal((await current()).cfen,cycle[(index+1)%4].cfen);
    await page.locator('#redo').click();
    assert.equal((await current()).cfen,cycle[(index+2)%4].cfen);
    await page.locator('#follow-start').click();
    if (index===4094) assert.equal((await current()).solved,true,'the full-length solution can finish');
    results.push({width,case:'full-history follow controls and session round-trip',index,history:2048,position:index+2});
  }
  // The same guide handles verified small and larger cubes, including slices,
  // wide turns and changes of grip, using their existing renderers.
  for(const [size,moves] of [[2,['R','F2']], [4,['Rw',"2U'",'x']], [5,['M',"E'",'S2','3Rw','y']]]) {
    await load(moves,'SOLUTION',size);
    for(let i=0;i<moves.length;i++)await nextConfirm();
    assert.equal((await current()).solved,true,`${size} by ${size} complete`);
    results.push({width,case:'other verified moves',size,moves});
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no horizontal overflow');
  console.log(`PASS ${width}px: geometry, completion, recovery, plan limit and other sizes`);
  await context.close();
 }
 assert.deepEqual(errors,[]);
 await writeFile(path.join(evidence,'results.json'),JSON.stringify({results,errors},null,2)+'\n');
 console.log(JSON.stringify(results,null,2));
} finally {await browser.close();}
