// Bounded 3^5 browser journey with exact native state comparisons.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const out=path.resolve(process.env.HYPER_EVIDENCE||'../evidence/hypercube5d');
assert.ok(out!==path.resolve(root)&&!out.startsWith(path.resolve(root)+path.sep));
await mkdir(out,{recursive:true});
const temporary=path.resolve(process.env.TMPDIR||'../tmp');
await mkdir(temporary,{recursive:true});
process.env.TMPDIR=process.env.TMP=process.env.TEMP=temporary;
const source=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const probe=path.join(temporary,'hyper5-probe');
execFileSync('go',['build','-p','2','-o',probe,'./test/hyperprobe'],{cwd:root});
const native=q=>JSON.parse(execFileSync(probe,[],{input:JSON.stringify(q)+'\n',encoding:'utf8',maxBuffer:16*1024*1024}));
const fixture=JSON.parse(await readFile(path.join(root,'test/fixtures/hypercube5d.json'),'utf8'));
const errors=[],checks=[];
const server=http.createServer(async(req,res)=>{
 const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
 if(name.includes('/')||name.includes('..')){res.writeHead(404);res.end();return;}
 try{
  const data=await readFile(path.join(root,'web',name));
  res.setHeader('Content-Type',({html:'text/html',js:'text/javascript',css:'text/css',wasm:'application/wasm',svg:'image/svg+xml'})[name.split('.').at(-1)]||'application/octet-stream');res.end(data);
 }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
const snap=page=>page.evaluate(()=>cubeExplorer.snapshot());
const identity=s=>({state:s.state,revision:s.revision,index:s.historyIndex,length:s.historyLength,log:s.log});
const sameView=(a,b)=>assert.deepEqual(identity(b),identity(a),'view changes preserve exact state and history');
const idle=page=>page.waitForFunction(()=>!document.getElementById('reset').disabled);
async function capture(page,name){await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(out,name)});}
async function fileSession(page,name){
 const downloading=page.waitForEvent('download');await page.locator('#save-session').click();
 const download=await downloading;const file=path.join(out,name);await download.saveAs(file);
 return {file,data:JSON.parse(await readFile(file,'utf8'))};
}
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const base=`http://127.0.0.1:${server.address().port}/`;
 for(const width of (process.env.HYPER_HIGH_ONLY?[]:[390,1440])){
  const context=await browser.newContext({viewport:{width,height:width===390?844:900},hasTouch:width===390,reducedMotion:'reduce'});
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push('Unexpected dialog');d.dismiss();});
  await page.goto(base + "explorer.html");await idle(page);
  await page.locator('#size').selectOption('h5-3');
  await page.waitForFunction(()=>cubeExplorer.snapshot().state?.dimension===5);await idle(page);
  const home=await snap(page);assert.deepEqual(home.state,native({dimension:5,size:3}));
  const rejected=await page.evaluate(cfen=>[
   {op:'state',dimension:8,size:3},{op:'state',dimension:4,cfen},{op:'state',dimension:3,cfen},{op:'solve',cfen}
  ].map(q=>JSON.parse(cubeAPI(JSON.stringify(q))).ok),home.state.cfen);
  assert.deepEqual(rejected,[false,false,false,false]);
  assert.equal(home.state.ids.length,810);assert.equal(home.state.pieces,242);
  assert.equal(await page.locator('#cell-atlas button').count(),10);
  assert.equal(await page.locator('.atlas-colors i').count(),810);
  assert.equal(home.capabilities.knownStateSolve,false);
  const metrics=await page.evaluate(()=>hyperExplorer.metrics());
  assert.ok(metrics&&metrics.finite&&metrics.inFrame);assert.equal(metrics.stickers,810);
  assert.equal(metrics.triangles,38880);assert.equal(metrics.calls,1);
  const projection=await page.evaluate(async()=>{
   const {project5,rotate5}=await import('./hyper-view.js'),zero=Array(10).fill(0);
   return {origin:project5([1,2,3,0,0],zero),singular:project5([1,1,1,6,6],zero),behind:project5([1,1,1,7,7],zero),rotation:rotate5([1,2,3,4,5],Array(10).fill(.31))};
  });
  assert.deepEqual(projection.origin,[1,2,3]);assert.ok([...projection.singular,...projection.behind].every(Number.isFinite));
  assert.ok(Math.abs(projection.rotation.reduce((sum,v)=>sum+v*v,0)-55)<1e-10);
  await capture(page,`five-${width}-zero.png`);

  // Every facet exposes each of its six tangent pairs to both input methods.
  const matrix=[];
  for(const input of ['pointer','keyboard'])for(let cell=0;cell<10;cell++){
   const beforeFocus=await snap(page),button=page.locator(`[data-cell="${cell}"]`);
   if(input==='pointer'){if(width===390)await button.tap();else await button.click();}else{await button.focus();await page.keyboard.press('Enter');}
   const focused=await snap(page);sameView(beforeFocus,focused);assert.equal(focused.hyperView.cell,cell);
   assert.equal(await button.getAttribute('aria-pressed'),'true');
   const tokens=await page.locator('#hyper-twists .plane-row button:first-of-type').evaluateAll(bs=>bs.map(b=>b.dataset.hyperMove));
   const tangent=[...'XYZWV'].filter((_,i)=>i!==Math.floor(cell/2));
   assert.deepEqual(tokens.map(t=>t.slice(3)),tangent.flatMap((a,i)=>tangent.slice(i+1).map(b=>a+b)));
   assert.equal(tokens.length,6);
   for(const token of tokens){
    const before=await snap(page),choice=page.locator(`[data-hyper-move="${token}"]`);
    if(input==='pointer'){if(width===390)await choice.tap();else await choice.click();}else{await choice.focus();await page.keyboard.press('Enter');}
    await idle(page);const after=await snap(page);
    assert.equal(after.historyLength,before.historyLength+1);assert.equal(after.historyIndex,before.historyIndex+1);
    assert.deepEqual(after.state,native({cfen:before.state.cfen,moves:token}));
    matrix.push({input,cell,token,hash:after.state.hash});
   }
   console.log(`${width}: ${input} facet ${cell} passed`);
  }
  await page.locator('#reset').click();await idle(page);
  // Each of the ten independent view rotations is state neutral, with native
  // keyboard range controls as well as direct pointer positions on the track.
  await page.locator('summary').filter({hasText:'Rotate the view'}).click();
  const rotations=await page.locator('[data-view-plane]').all();assert.equal(rotations.length,10);
  const viewChecks=[];
  for(const slider of rotations){
   const before=await snap(page);await slider.scrollIntoViewIfNeeded();
   const box=await slider.boundingBox();await page.mouse.click(box.x+box.width*.62,box.y+box.height/2);
   await slider.focus();await page.keyboard.press('ArrowRight');const after=await snap(page);
   sameView(before,after);assert.notDeepEqual(after.hyperView.angles,before.hyperView.angles);
   const rotatedMetrics=await page.evaluate(()=>hyperExplorer.metrics());assert.ok(rotatedMetrics.finite&&rotatedMetrics.inFrame);
   viewChecks.push({pair:await slider.getAttribute('data-view-plane'),hash:after.state.hash});
  }
  await page.locator('summary').filter({hasText:'Rotate the view'}).click();
  await page.locator('[data-cell="9"]').click();
  await page.locator('[data-hyper-move="V+:XY"]').click();await idle(page);
  const one=await snap(page);assert.equal(one.historyLength,2);
  await capture(page,`five-${width}-one.png`);
  // Picking a real rasterized sticker also changes only selection and focus.
  await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
  const point=await page.evaluate(()=>{
   const s=cubeExplorer.snapshot(),b=document.getElementById('hyper-stage').getBoundingClientRect();
   for(let slot=0;slot<s.state.slots.length;slot++){
    if(s.state.slots[slot].cell!==s.hyperView.cell)continue;
    const [x,y]=hyperExplorer.screenPoint(slot);if(x<b.left||x>=b.right||y<b.top||y>=b.bottom)continue;
    const id=hyperExplorer.pick(x,y);if(id!==null&&hyperExplorer.visiblePixelMatches(x,y,id)&&hyperExplorer.referencePick(x,y)===id)return{x,y,id};
   }
  });assert.ok(point,'a visible sticker agrees with raster and geometric picking');
  const beforePick=await snap(page);await page.mouse.click(point.x,point.y);const picked=await snap(page);sameView(beforePick,picked);
  assert.equal(picked.hyperView.piece,picked.state.ids[point.id]);
  await page.locator('#reset').click();await idle(page);
  await page.locator('#mix-seed').fill(fixture.seed);await page.locator('#scramble').click();await idle(page);
  const mixed=await snap(page);assert.equal(mixed.historyLength,31);assert.equal(mixed.historyIndex,30);
  assert.deepEqual(mixed.log.labels.slice(1),fixture.moves);
  assert.deepEqual(mixed.state,native({dimension:5,size:3,moves:fixture.moves.join(' ')}));
  assert.deepEqual(await page.evaluate(()=>hyperExplorer.metrics()),metrics);
  const view=structuredClone(mixed.hyperView);
  for(let i=29;i>=0;i--){
   await page.locator('#undo').click();const current=await snap(page);
   assert.equal(current.state.cfen,mixed.log.states[i]);assert.deepEqual(current.hyperView,view);
  }
  assert.deepEqual((await snap(page)).state,home.state);
  for(let i=1;i<=30;i++){
   await page.locator('#redo').click();const current=await snap(page);
   assert.equal(current.state.cfen,mixed.log.states[i]);assert.deepEqual(current.hyperView,view);
  }
  assert.deepEqual((await snap(page)).state,mixed.state);
  const saved=await fileSession(page,`session-${width}.json`);
  assert.equal(saved.data.dimension,5);assert.deepEqual(saved.data.view,view);assert.deepEqual(saved.data.moves,fixture.moves);
  // Open in a fresh context so no local storage can supply the state.
  const reopened=await browser.newContext({viewport:{width,height:width===390?844:900}}),other=await reopened.newPage();
  other.on('pageerror',e=>errors.push(e.message));other.on('dialog',d=>{errors.push('Unexpected dialog');d.dismiss();});
  await other.goto(base + "explorer.html");await idle(other);await other.locator('#session-file').setInputFiles(saved.file);
  await other.waitForFunction(hash=>cubeExplorer.snapshot().state?.hash===hash,mixed.state.hash);await idle(other);
  const opened=await snap(other);assert.deepEqual(opened.state,mixed.state);assert.deepEqual(opened.hyperView,view);
  assert.deepEqual(opened.log,mixed.log);assert.equal(opened.historyIndex,30);assert.equal(opened.historyLength,31);
  await other.reload();await idle(other);assert.deepEqual((await snap(other)).state,mixed.state);assert.deepEqual((await snap(other)).hyperView,view);
  await capture(other,`five-${width}-mix.png`);
  assert.equal(await other.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await reopened.close();
  // A file saved partway through history preserves the redo tail and view too.
  for(let i=0;i<13;i++)await page.locator('#undo').click();
  const partial=await snap(page),partialFile=await fileSession(page,`partial-${width}.json`);
  await page.locator('#reset').click();await page.locator('#session-file').setInputFiles(partialFile.file);
  await page.waitForFunction(()=>cubeExplorer.snapshot().historyIndex===17);await idle(page);
  assert.deepEqual((await snap(page)).state,partial.state);assert.deepEqual((await snap(page)).hyperView,view);assert.equal((await snap(page)).historyLength,31);
  for(let i=0;i<13;i++)await page.locator('#redo').click();assert.deepEqual((await snap(page)).state,mixed.state);
  // Validation rejects malformed 5D views without mutating the current puzzle.
  const validation=await page.evaluate(async data=>{
   const {parseSession}=await import('./session.js'),engine=q=>{const r=JSON.parse(cubeAPI(JSON.stringify(q)));if(!r.ok)throw Error(r.error);return r.data;};
   const bad=[d=>d.view.angles.pop(),d=>d.view.cell=10,d=>d.view.piece=810,d=>d.view.angles[0]=Infinity,d=>d.moves[0]='V+:XV',d=>d.dimension=4];
   return bad.map(mutate=>{const d=structuredClone(data);mutate(d);try{parseSession(JSON.stringify(d),engine);return false;}catch{return true;}});
  },saved.data);assert.deepEqual(validation,Array(6).fill(true));
  assert.deepEqual((await snap(page)).state,mixed.state);
  // Existing 4D controls and portable sessions still work after a 5D switch.
  for(const n of [2,3]){
   await page.locator('#size').selectOption(`h${n}`);await idle(page);const before=await snap(page);
   assert.equal(before.state.dimension,4);assert.equal(await page.locator('#cell-atlas button').count(),8);
   await page.locator('[data-cell="1"]').click();await page.locator('[data-hyper-move="X+:YZ"]').click();await idle(page);
   const legacy=await snap(page);assert.deepEqual(legacy.state,native({cfen:before.state.cfen,moves:'X+:YZ'}));
   await page.reload();await idle(page);assert.deepEqual((await snap(page)).state,legacy.state);assert.deepEqual((await snap(page)).hyperView,legacy.hyperView);
  }
  checks.push({width,metrics,matrix,viewChecks,mixHash:mixed.state.hash,moves:fixture.moves,projection,session:'file, fresh context, reload, partial history with redo tail',screenshots:[`five-${width}-zero.png`,`five-${width}-one.png`,`five-${width}-mix.png`]});
  await context.close();console.log(`PASS 3^5 at ${width}: 120 exact turns, ten rotations, 30-move undo/redo and session reopen`);
 }
 const perf=[];
 for(const dimension of [6,7])for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:width===390?844:900},reducedMotion:'reduce'});
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{errors.push('Unexpected dialog');d.dismiss();});
  page.setDefaultTimeout(120000);
  await page.goto(base + "explorer.html");await idle(page);await page.locator('#size').selectOption(`h${dimension}-3`);
  await page.waitForFunction(d=>cubeExplorer.snapshot().state?.dimension===d,dimension,{timeout:120000});await idle(page);
  const home=await snap(page);assert.deepEqual(home.state,native({dimension,size:3}));
  assert.equal(await page.locator('#cell-atlas button').count(),2*dimension);
  assert.match(await page.locator('#hyper-selection').textContent(),/simplified overview/);
  const metrics=await page.evaluate(()=>hyperExplorer.metrics());assert.ok(metrics&&metrics.finite&&metrics.inFrame);
  const k=dimension-1;assert.equal(metrics.triangles,2*(k*(k-1)/2)*2**(k-2)*3**k+2*81*(2*dimension-1));
  const projection=await page.evaluate(async d=>{const {projectND,rotateND}=await import('./hyper-view.js');const p=Array.from({length:d},(_,i)=>i+1);return {rotated:rotateND(p,Array(d*(d-1)/2).fill(.31)),singular:projectND(Array(d).fill(6))};},dimension);
  assert.ok(projection.singular.every(Number.isFinite));assert.ok(Math.abs(projection.rotated.reduce((a,v)=>a+v*v,0)-Array.from({length:dimension},(_,i)=>(i+1)**2).reduce((a,v)=>a+v,0))<1e-9);
  await capture(page,`d${dimension}-${width}-zero.png`);
  await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
  const point=await page.evaluate(()=>{
   const s=cubeExplorer.snapshot(),b=document.getElementById('hyper-stage').getBoundingClientRect();
   for(let slot=0;slot<s.state.slots.length;slot++){
    if(s.state.slots[slot].cell!==s.hyperView.cell)continue;
    const p=hyperExplorer.screenPoint(slot);if(!p)continue;const [x,y]=p;
    if(x<b.left||x>=b.right||y<b.top||y>=b.bottom)continue;
    const id=hyperExplorer.pick(x,y);
    if(id!==null&&s.state.slots[id].cell===s.hyperView.cell&&hyperExplorer.visiblePixelMatches(x,y,id)&&hyperExplorer.referencePick(x,y)===id)return {x,y,id};
   }
  });
  assert.ok(point,'a focused sticker agrees with raster and geometric picking');
  const beforePick=await snap(page);await page.mouse.click(point.x,point.y);const picked=await snap(page);sameView(beforePick,picked);assert.equal(picked.hyperView.piece,picked.state.ids[point.id]);
  await page.locator('summary').filter({hasText:'Rotate the view'}).click();
  const sliders=await page.locator('[data-view-plane]').all();assert.equal(sliders.length,dimension*(dimension-1)/2);
  const viewChecks=[];
  for(const slider of sliders){
   const before=await snap(page);await slider.evaluate(el=>{el.value=String(Number(el.value)+.01);el.dispatchEvent(new Event('input',{bubbles:true}));});
   const after=await snap(page);sameView(before,after);assert.notDeepEqual(before.hyperView.angles,after.hyperView.angles);
   viewChecks.push({pair:await slider.getAttribute('data-view-plane'),hash:after.state.hash});
  }
  await page.locator('summary').filter({hasText:'Rotate the view'}).click();
  const turns=[];
  for(let cell=0;cell<2*dimension;cell++){
   await page.locator(`[data-cell="${cell}"]`).click();
   const token=await page.locator('#hyper-twists button').first().getAttribute('data-hyper-move');
   const before=await snap(page);await page.locator('#hyper-twists button').first().click();await idle(page);
   const after=await snap(page);assert.equal(after.historyLength,before.historyLength+1);assert.equal(after.historyIndex,before.historyIndex+1);
   assert.deepEqual(after.state,native({cfen:before.state.cfen,moves:token}));turns.push({cell,token,hash:after.state.hash});
   if(cell===0)await capture(page,`d${dimension}-${width}-one.png`);
  }
  const mixed=await snap(page);await capture(page,`d${dimension}-${width}-mix.png`);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.equal(await page.locator('#session-file-note').isVisible(),true);
  const saved=await fileSession(page,`d${dimension}-${width}-session.json`);
  const reopened=await browser.newContext({viewport:{width,height:width===390?844:900}}),other=await reopened.newPage();other.setDefaultTimeout(120000);
  other.on('pageerror',e=>errors.push(e.message));other.on('dialog',d=>{errors.push('Unexpected dialog');d.dismiss();});
  await other.goto(base + "explorer.html");await idle(other);await other.locator('#session-file').setInputFiles(saved.file);
  await other.waitForFunction(hash=>cubeExplorer.snapshot().state?.hash===hash,mixed.state.hash,{timeout:120000});await idle(other);
  const opened=await snap(other);assert.deepEqual(opened.state,mixed.state);assert.deepEqual(opened.hyperView,mixed.hyperView);assert.deepEqual(opened.log,mixed.log);
  await reopened.close();await page.bringToFront();await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const renderer=await page.evaluate(()=>{const gl=document.querySelector('#hyper-stage canvas').getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');return ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);});
  assert.match(renderer,/swiftshader/i);
  await page.locator('summary').filter({hasText:'Rotate the view'}).click();
  await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
  const beforeTiming=await snap(page);
  const frameMs=await page.evaluate(()=>{
   const slider=document.querySelector('[data-view-plane]'),canvas=document.querySelector('#hyper-stage canvas');
   const gl=canvas.getContext('webgl2'),pixel=new Uint8Array(4),samples=[];
   const box=canvas.getBoundingClientRect();
   if(box.bottom<=0||box.top>=innerHeight||box.right<=0||box.left>=innerWidth)throw Error('Canvas is outside the viewport');
   // Complete any earlier work before timing the input handler, including its
   // geometry rebuild and draw, through synchronous framebuffer readback.
   gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
   for(let i=0;i<5;i++){
    const start=performance.now();
    slider.value=String(Number(slider.value)+(i%2===0?.01:-.01));
    slider.dispatchEvent(new Event('input',{bubbles:true}));
    gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    samples.push(performance.now()-start);
   }
   if(gl.getError()!==gl.NO_ERROR)throw Error('Framebuffer readback failed');
   return samples;
  });
  sameView(beforeTiming,await snap(page));
  perf.push({dimension,width,renderer,measurement:'view slider input through synchronous framebuffer readback',frameMs,metrics});
  checks.push({dimension,width,viewChecks,turns,session:'file fallback, fresh context',screenshots:[`d${dimension}-${width}-zero.png`,`d${dimension}-${width}-one.png`,`d${dimension}-${width}-mix.png`]});
  await context.close();console.log(`PASS 3^${dimension} at ${width}: ${turns.length} exact turns, ${viewChecks.length} rotations and file session`);
 }
 await writeFile(path.resolve(out,'../perf.json'),JSON.stringify({renderer:'headless Chromium software GL',machine:{cores:os.cpus().length,memoryBytes:os.totalmem()},samples:perf},null,2)+'\n');
 assert.deepEqual(errors,[]);
 await writeFile(path.join(out,'browser.json'),JSON.stringify({source,browser:browser.version(),machine:{cores:os.cpus().length,memoryBytes:os.totalmem()},checks,errors},null,2)+'\n');
}catch(error){
 await writeFile(path.join(out,'failure.json'),JSON.stringify({source,error:String(error),errors,checks},null,2)+'\n');
 if(browser)for(const c of browser.contexts())for(const p of c.pages()){
  console.error(await p.locator('#notice').textContent());await p.screenshot({path:path.join(out,`failure-${p.viewportSize().width}.png`),fullPage:true});
 }
 throw error;
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
