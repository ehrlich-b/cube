// Live 3D GPU input and raster readback; expected colors come from the unchanged Python oracle.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {gzipSync} from 'node:zlib';
const root=path.resolve(new URL('../../',import.meta.url).pathname),out=path.resolve(process.env.GPU_EVIDENCE||'../e/g');
assert.ok(!out.startsWith(root+'/'));await mkdir(out,{recursive:true});
const tmp=process.env.TMPDIR ?? path.resolve(root,'../tmp');await mkdir(tmp,{recursive:true});process.env.TMPDIR=process.env.TMP=process.env.TEMP=tmp;
const source=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),results=[],errors=[];
const server=createServer(async(req,res)=>{
 const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
 if(name.includes('/')||name.includes('..'))return res.writeHead(404).end();
 try{const b=await readFile(path.join(root,'dist/web',name));res.setHeader('Content-Type',({js:'text/javascript',css:'text/css',html:'text/html',wasm:'application/wasm',svg:'image/svg+xml',json:'application/json'})[name.split('.').at(-1)]||'application/octet-stream');res.end(b);}catch{res.writeHead(404).end();}
});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const idle=p=>p.waitForFunction(()=>!document.getElementById('reset').disabled);
const snapshot=p=>p.evaluate(()=>cubeExplorer.snapshot());
const oracle=moves=>JSON.parse(execFileSync('python3',['-c',"import sys,json;sys.path.insert(0,'test');from nxn_oracle import Geometry;g=Geometry(3);s=g.replay(g.home,sys.argv[1]);print(json.dumps({f:s[i*9:(i+1)*9] for i,f in enumerate('FBLRUD')}))",moves],{cwd:root,encoding:'utf8'}));
async function expect(page,moves){await idle(page);const s=await snapshot(page),want=oracle(moves);assert.deepEqual(s.state.faces,want);assert.deepEqual(s.rendered,want);results.push({width:page.viewportSize().width,moves,historyIndex:s.historyIndex,revision:s.revision});}
async function point(page){await page.locator('#stage').scrollIntoViewIfNeeded();const b=await page.locator('#stage').boundingBox();return{x:b.x+b.width/2,y:b.y+b.height/2};}
const explorer=(await readdir(path.join(root,'dist/web'))).find(name=>/^explorer\.[a-f0-9]{16}\.html$/.test(name));
const fixtures=JSON.parse(execFileSync('python3',['test/explorer_gpu_fixtures.py'],{cwd:root,encoding:'utf8'}));
async function probe(page) {
 await page.evaluate(async()=>{
  const entry=document.querySelector('script[type="module"]').src;
  const {ExplorerView}=await import(entry.replace(/app\./,'explorer-view.'));
  globalThis.gpuThree=await import(entry.replace(/app\./,'three.module.'));
  const draw=ExplorerView.prototype.drawGL;
  ExplorerView.prototype.drawGL=function(...args){globalThis.gpuView=this;return draw.apply(this,args);};
 });
 await page.locator('#home-view').click();
}
async function nxn(page) {
 await probe(page);
 if(!process.env.GPU_WRONG_LAYER) for (let n=2;n<=20;n++) {
  await page.locator('#size').selectOption(String(n)); await idle(page);
  assert.deepEqual(await page.evaluate(()=>({size:gpuView.size,instances:gpuView.stickerMesh.count,css:document.querySelectorAll('#cube .cubie,#cube svg').length})),{size:n,instances:6*n*n,css:0});
 }
 for (const f of fixtures.drags) {
  await page.locator('#size').selectOption(String(f.size)); await idle(page);
  await page.locator('#reset').click(); await page.locator('#turn-layer').selectOption(String(f.depth));
  await page.locator('#stage').scrollIntoViewIfNeeded();
  const p=await page.evaluate(f=>{
   const v=gpuView,T=gpuThree;
   [v.pitch,v.yaw]=({F:[0,0],R:[0,-90],U:[-90,0]})[f.face];v.orient();v.scene.updateMatrixWorld(true);
   const project=point=>{const q=v.model.localToWorld(new T.Vector3(...point)).project(v.glCamera),b=v.stage.getBoundingClientRect();return{x:b.x+(q.x+1)*b.width/2,y:b.y+(1-q.y)*b.height/2};};
   const p=project(f.point),end=project(f.point.map((x,i)=>x+f.tangent[i]*.001)),d={x:end.x-p.x,y:end.y-p.y},len=Math.hypot(d.x,d.y);
   return {...p,dx:d.x/len*90,dy:d.y/len*90};
  },f);
  if(process.env.GPU_WRONG_LAYER) await page.evaluate(n=>{
   const original=gpuView.selectMove;
   gpuView.selectMove=token=>{const chosen=original(token),depth=Number(/^([0-9]+)/.exec(chosen)?.[1]||1);return String(depth===n?1:depth+1)+chosen.replace(/^[0-9]+/,'');};
  },f.size);
  const before=await page.locator('#cfen').inputValue();
  await page.mouse.move(p.x,p.y);await page.mouse.down();
  assert.equal(await page.locator('#stage').getAttribute('data-dragging'),'turn');
  assert.deepEqual(await page.evaluate(()=>{const hit=gpuView.hitSticker({clientX:gpuView.drag.x,clientY:gpuView.drag.y,target:gpuView.stage});return hit?.dataset;}),{face:f.face,index:String(f.index)});
  await page.mouse.move(p.x+p.dx,p.y+p.dy,{steps:5});
  assert.equal(await page.locator('#cfen').inputValue(),before,'preview leaves engine untouched');
  const preview=await page.evaluate(()=>({axis:gpuView.preview.axis,selected:gpuView.preview.matrices.filter(([m])=>m===gpuView.stickerMesh).map(([,i])=>{const t=gpuView.glStickers[i];return `${t.face}:${t.index}`;})}));
  assert.equal(preview.axis,f.axis);
  assert.deepEqual(preview.selected,f.selected,'preview selects exactly the oracle layer');
  const changed=await page.evaluate(()=>gpuView.committedFaces());
  assert.notDeepEqual(changed,(await snapshot(page)).state.faces,'preview changes rendered geometry');
  await page.mouse.up();await idle(page);
  assert.equal(await page.locator('#notice').textContent(),`Turned ${f.token}.`);
  const s=await snapshot(page);assert.deepEqual(s.state.faces,f.expected);assert.deepEqual(s.rendered,f.expected);
  results.push({size:f.size,face:f.face,index:f.index,axis:f.axis,layer:f.depth,token:f.token,selected:preview.selected.length});
 }
 await page.locator('#size').selectOption('20');await idle(page);await page.locator('#reset').click();
 await page.locator('#algorithm').fill(fixtures.mix);await page.locator('#run-algorithm').click();await idle(page);
 await page.waitForFunction(()=>document.getElementById('progress').textContent==='200 / 200');
 const mixed=await snapshot(page);assert.deepEqual(mixed.state.faces,fixtures.mixed);assert.deepEqual(mixed.rendered,fixtures.mixed);
 // Mutate only the GPU instance buffer with a wrong-layer permutation. The
 // same readback assertion must reject it while the engine remains intact.
 const mutation=await page.evaluate(wrong=>{
  const palette={W:'#fffcef',Y:'#f3d45d',R:'#df6352',O:'#efa254',B:'#6b9dcc',G:'#77ac78'};
  gpuView.glStickers.forEach((t,i)=>gpuView.stickerMesh.setColorAt(i,new gpuThree.Color(palette[wrong[t.face][t.index]])));
  gpuView.stickerMesh.instanceColor.needsUpdate=true;
  return gpuView.committedFaces();
 },fixtures.wrong);
 assert.throws(()=>assert.deepEqual(mutation,fixtures.mixed));
 assert.deepEqual(mutation,fixtures.wrong);
 await page.evaluate(state=>gpuView.render(state),mixed.state);
 const counts=await page.evaluate(()=>{gpuView.drawGL();return{size:gpuView.size,stickers:gpuView.stickerMesh.count,...gpuView.renderer.info.render};});
 assert.ok(counts.calls<=12);assert.ok(counts.triangles<=31000);
 await writeFile(path.join(out,'render-counts.json'),JSON.stringify({source,...counts},null,2)+'\n');
 results.push({size:20,mixTurns:200,readbackStickers:2400,wrongLayerMutationRejected:true,wrongMove:fixtures.wrongMove});
 console.log('PASS instanced 2–20; 36 oracle pointer drags; 2400 ID-pass stickers after 200 turns; wrong-layer mutation rejected');
}
async function perf() {
 const measurements=[];
 for(const width of [390,1440]) {
  const height=width===390?844:900,context=await browser.newContext({viewport:{width,height}}),page=await context.newPage(),requests=[];
  page.on('response',r=>{const url=new URL(r.url());if(r.status()===200 && url.protocol==='http:' && url.host===`127.0.0.1:${server.address().port}`)requests.push(url.pathname.slice(1)||'index.html');});
  await page.goto(`http://127.0.0.1:${server.address().port}/${explorer}`);await idle(page);await probe(page);
  const initial=[...new Set(requests)],initialGzipBytes=(await Promise.all(initial.map(async name=>gzipSync(await readFile(path.join(root,'dist/web',name)),{level:9}).length))).reduce((a,b)=>a+b,0);
  assert.ok(initialGzipBytes<2200000,'web/release.mjs initial gzip budget');
  await page.locator('#size').selectOption('20');await idle(page);await page.locator('#stage').scrollIntoViewIfNeeded();
  const measurement=await page.evaluate(async()=>{
   const view=gpuView,{turnGeometry}=await import(document.querySelector('script[type="module"]').src.replace(/app\./,'cube-view.'));
   let state=JSON.parse(cubeAPI(JSON.stringify({op:'state',size:20}))).data.state;
   view.render(state);
   const intervals=[],started=performance.now();let last,cycle=-1,token;
   await new Promise((resolve,reject)=>{
    const tick=now=>{try {
     // A queued frame timestamp can precede this task's performance.now().
     const elapsed=Math.max(0,now-started),current=Math.floor(elapsed/2000);
     if(last!==undefined)intervals.push(now-last);last=now;
     if(current!==cycle){
      if(token){state=JSON.parse(cubeAPI(JSON.stringify({op:'twist',cfen:state.cfen,moves:token}))).data.state;view.render(state);}
      cycle=current;token=['10R','7U','13F','20L','3Dw'][cycle%5];const g=turnGeometry(token,20);view.makeLayer(g.selected,g.axis);
     }
     view.yaw=-33+elapsed*.012;view.pitch=-25+20*Math.sin(elapsed/5000);
     view.setLayerAngle(Math.min(1,(elapsed%2000)/900)*turnGeometry(token,20).angle);
     if(elapsed<60000)requestAnimationFrame(tick);else resolve();
    } catch(error) { reject(error); }};requestAnimationFrame(tick);
   });
   intervals.sort((a,b)=>a-b);const pct=p=>intervals[Math.min(intervals.length-1,Math.floor(intervals.length*p))];
   const gl=view.renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');
   return{elapsedMs:performance.now()-started,frames:intervals.length,p50Ms:pct(.5),p95Ms:pct(.95),p99Ms:pct(.99),renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)};
  });
  measurements.push({width,height,size:20,initialGzipBytes,initialRequests:initial,...measurement});
  await page.screenshot({path:path.join(out,`20x20-perf-${width}.png`),fullPage:true});await context.close();
  console.log(`Recorded 60-second 20x20 software-GL camera/turn path at ${width}x${height}`);
 }
 await writeFile(path.join(out,'perf.json'),JSON.stringify({source,browser:browser.version(),machine:{cores:os.cpus().length,memoryBytes:os.totalmem()},qualification:'Headless software GL; physical-device timing not measured; percentiles are diagnostic, not gated.',path:{durationMs:60000,turnPeriodMs:2000,tokens:['10R','7U','13F','20L','3Dw'],yawDegreesPerMs:.012},measurements},null,2)+'\n');
}
try{
 if(process.argv.includes('--perf')) await perf();
 else if(process.argv.includes('--mutation')) {
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'}),page=await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/${explorer}`);await idle(page);await nxn(page);await context.close();
 }
 else {
 for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:width===390?844:900},hasTouch:true,reducedMotion:'reduce'}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/${(await readdir(path.join(root,'dist/web'))).find(name=>/^explorer\.[a-f0-9]{16}\.html$/.test(name))}`);await idle(page);if(width===1440)await nxn(page);await page.locator('#size').selectOption('3');await idle(page);await page.locator('#reset').click();await page.locator('#home-view').click();assert.ok(await page.locator('.explorer-canvas').isVisible());await expect(page,'');
  await page.locator('[data-move="R"]').click();await page.locator('#stage').focus();await page.keyboard.press('u');await expect(page,'R U');
  await page.locator('#undo').click();await expect(page,'R');await page.locator('#redo').click();await expect(page,'R U');
  for(const touch of [false,true]){
   await page.locator('#reset').click();await page.locator('#home-view').click();const p=await point(page),before=await snapshot(page);
   if(touch){const session=await context.newCDPSession(page);await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,...p}]});assert.equal(await page.locator('#stage').getAttribute('data-dragging'),'turn');await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:1,x:p.x+95,y:p.y+12}]});assert.equal((await snapshot(page)).historyIndex,before.historyIndex);await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();}
   else{await page.mouse.move(p.x,p.y);await page.mouse.down();assert.equal(await page.locator('#stage').getAttribute('data-dragging'),'turn');await page.mouse.move(p.x+95,p.y+12,{steps:8});assert.equal((await snapshot(page)).historyIndex,before.historyIndex);await page.mouse.up();}
   await idle(page);const move=/Turned (.+)\./.exec(await page.locator('#notice').textContent())?.[1];assert.ok(move,'GPU raycast drag commits an explicit move');await expect(page,move);assert.equal((await snapshot(page)).historyLength,2);
  }
  await page.locator('#reset').click();const p=await point(page),before=await snapshot(page);await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x+45,p.y+5,{steps:4});await page.keyboard.press('Escape');await page.mouse.up();await expect(page,'');assert.equal((await snapshot(page)).historyLength,before.historyLength);
  const intact=await snapshot(page),h4=await page.evaluate(()=>JSON.parse(cubeAPI(JSON.stringify({op:'state',dimension:4,size:3}))).data.state.cfen);
  const badSession={version:1,size:3,history:[{cfen:h4,move:null,position:-1}],cursor:0,draft:'',scramble:'',base:'',sequence:null};
  await page.locator('#session-file').setInputFiles({name:'invalid-legacy-hypercube.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(badSession))});
  await page.waitForFunction(()=>document.getElementById('notice').classList.contains('error'));
  assert.deepEqual((await snapshot(page)).state,intact.state);assert.equal((await snapshot(page)).historyLength,intact.historyLength);
  await page.evaluate(cfen=>{location.hash=new URLSearchParams({size:'3',state:cfen});},h4);
  await page.waitForFunction(()=>document.getElementById('notice').textContent==='Open a hypercube session link instead.');
  assert.deepEqual((await snapshot(page)).state,intact.state);
  await page.locator('#cfen').fill(h4);await page.locator('#import').click();
  assert.equal(await page.locator('#notice').textContent(),'Open a hypercube session file or link instead.');assert.deepEqual((await snapshot(page)).state,intact.state);assert.equal((await snapshot(page)).historyLength,intact.historyLength);
  results.push({width,legacyCrossDimensionRejections:3,statePreserved:true});
  await context.close();console.log(`PASS live 3D GPU ${width}: raster colors, key/button input, mouse/touch raycast, preview, cancellation and history`);
 }
 }
 assert.deepEqual(errors,[]);await writeFile(path.join(out,process.argv.includes('--perf')?'perf-receipt.json':'receipt.json'),JSON.stringify({source,browser:browser.version(),results,errors,qualification:'Headless GPU regression, not a physical-device performance result.'},null,2)+'\n');
}finally{await browser.close();await new Promise(r=>server.close(r));}
