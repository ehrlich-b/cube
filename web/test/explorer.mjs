import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {chromium} from 'playwright';
import {practiceMix,PuzzleAdapter,sessionFits} from '../puzzle-adapter.js';
const root=process.cwd(),out=path.resolve(process.env.CUBE_EVIDENCE_DIR || path.join(root,'.scratch/explorer'));await mkdir(out,{recursive:true});
const source=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const types={'.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.html':'text/html','.json':'application/json','.svg':'image/svg+xml','.gz':'application/gzip'};
const server=createServer(async(req,res)=>{
 try{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(pathname.includes('..'))throw new Error('path');
  const file=path.join(root,'dist/web',pathname==='/'?'index.html':pathname);
  const bytes=await readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes);
 }catch{res.writeHead(404,{'Content-Type':'text/plain'});res.end('Not found');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined,headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const requests=[],errors=[],consoleLog=[],checks=[],initialMetrics=[],serverChecks=[];
const oracle=moves=>JSON.parse(execFileSync('python3',['-c',`import sys,json;sys.path.insert(0,'test');from nxn_oracle import Geometry;g=Geometry(3);s=g.replay(g.home,sys.argv[1]);print(json.dumps({f:s[i*9:(i+1)*9] for i,f in enumerate('FBLRUD')}))`,moves],{encoding:'utf8'}));
const idle=async page=>{await page.waitForFunction(()=>window.cubeExplorer?.snapshot().state && !document.getElementById('reset').disabled,null,{timeout:120000});};
const snapshot=page=>page.evaluate(()=>cubeExplorer.snapshot());
const expectState=async(page,moves)=>{
 await idle(page);const s=await snapshot(page),expected=oracle(moves);assert.deepEqual(s.state.faces,expected);assert.deepEqual(s.rendered,expected);checks.push({moves,revision:s.revision,historyIndex:s.historyIndex,faces:expected});return s;
};
const reopen=async(page,link)=>{
 await page.evaluate(()=>{window.reopenMarker=true;});
 await page.goto('about:blank');await page.goto(link);await idle(page);
 assert.equal(await page.evaluate(()=>window.reopenMarker),undefined,'new document restores saved session');
};
const reset=async page=>{await page.locator('#reset').click();await expectState(page,'');};
try {
 const files=await readdir(path.join(root,'dist/web'));
 const explorerFiles=files.filter(f=>/^explorer\.[a-f0-9]{16}\.html$/.test(f));
 assert.equal(explorerFiles.length,1,'export has one fingerprinted explorer page');
 const explorerPath='/'+explorerFiles[0];
 for(const p of ['/','/index.html']){const response=await fetch(origin+p);assert.equal(response.status,200);serverChecks.push({path:p,status:response.status,mime:response.headers.get('content-type')});}
 {const response=await fetch(origin+explorerPath);assert.equal(response.status,200);serverChecks.push({path:explorerPath,status:response.status,mime:response.headers.get('content-type')});}
 for(const extension of ['js','wasm']){
  const response=await fetch(origin+'/'+files.find(f=>f.endsWith('.'+extension)));assert.equal(response.headers.get('content-type'),types['.'+extension]);serverChecks.push({path:response.url,status:response.status,mime:response.headers.get('content-type')});
 }
 assert.equal((await fetch(origin+'/missing-asset.wasm')).status,404);serverChecks.push({path:'/missing-asset.wasm',status:404});
 const contract=new PuzzleAdapter();contract.commit({size:3,cfen:'a'});const rev=contract.revision;contract.commit({size:3,cfen:'a'});assert(contract.accepts(rev));contract.commit({size:3,cfen:'b'});assert(!contract.accepts(rev));contract.commit({size:4,cfen:'b'});assert.equal(contract.capabilities.explorer,false);
 assert(sessionFits('x'.repeat(8192)));assert(!sessionFits('x'.repeat(8193)));assert(!sessionFits('😀'.repeat(2049)));
 for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
  const context=await browser.newContext({viewport,hasTouch:true,acceptDownloads:true,reducedMotion:viewport.width===390?'reduce':'no-preference'});
  await context.route('**/*',route=>{
   if(new URL(route.request().url()).origin!==origin){errors.push('external '+route.request().url());return route.abort();}return route.continue();
  });
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>consoleLog.push({type:m.type(),text:m.text()}));
  page.on('response',r=>requests.push({url:new URL(r.url()).pathname,status:r.status()}));
  const firstRequest=requests.length,loadStarted=Date.now();
  await page.goto(origin+explorerPath);await expectState(page,'');
  assert.equal(await page.locator('.explorer-canvas').isVisible(),true);
  assert.equal(await page.locator('#net [role=img][aria-label]').count(),54);
  assert.equal(requests.slice(firstRequest).some(r=>r.url.endsWith('.gz')),false,'initial visit has no solver data');
  initialMetrics.push({viewport,interactiveMs:Date.now()-loadStarted,requests:requests.slice(firstRequest)});
  assert(initialMetrics.at(-1).interactiveMs<10000,'local preview interactive within ten seconds');
  await page.screenshot({path:path.join(out,`default-${viewport.width}.png`),fullPage:true});
  // Actual mouse orbit, then key and button input; state is compared to geometry.
  const box=await page.locator('#stage').boundingBox();const before=await snapshot(page);
  await page.mouse.move(box.x+12,box.y+12);await page.mouse.down();await page.mouse.move(box.x+50,box.y+30,{steps:5});await page.mouse.up();
  const afterOrbit=await expectState(page,'');assert.equal(afterOrbit.revision,before.revision);
  await page.locator('#stage').focus();await page.keyboard.press('r');await expectState(page,'R');await page.screenshot({path:path.join(out,`one-move-${viewport.width}.png`),fullPage:true});
  await page.locator('[data-move=U]').click();await expectState(page,'R U');
  await page.locator('#undo').click();await expectState(page,'R');await page.locator('#redo').click();await expectState(page,'R U');
  await page.locator('#move-log button').first().click();await expectState(page,'');
  // Editor shortcuts must never twist the cube.
  await page.locator('#algorithm').fill('');await page.locator('#algorithm').press('r');await expectState(page,'');
  // Prepared replay and a legacy link preserve the exact playhead and draft.
  await page.locator('#algorithm').fill('R U F');await page.locator('#run-algorithm').click();
  await page.waitForFunction(()=>document.getElementById('progress').textContent==='3 / 3');await expectState(page,'R U F');
  await page.locator('#back-step').click();await expectState(page,'R U');
  const experiment=await snapshot(page),link=page.url();await reopen(page,link);await expectState(page,'R U');assert.equal(await page.locator('#scrubber').inputValue(),'2');assert.deepEqual((await snapshot(page)).log,experiment.log);assert.deepEqual((await snapshot(page)).camera,experiment.camera);assert.equal((await snapshot(page)).seed,experiment.seed);
  // Legacy-format links omit the new explorer field and still restore playback.
  const legacy=new URL(page.url());const params=new URLSearchParams(legacy.hash.slice(1));params.delete('explorer');legacy.hash=params.toString();
  await reopen(page,legacy.href);await expectState(page,'R U');assert.equal(await page.locator('#scrubber').inputValue(),'2');assert.equal(await page.locator('#algorithm').inputValue(),'R U F');
  await page.locator('#step').click();await expectState(page,'R U F');
  await page.locator('[data-move=L]').click();await expectState(page,'R U F L');
  const afterPlayback=await snapshot(page);await reopen(page,page.url());await expectState(page,'R U F L');assert.deepEqual((await snapshot(page)).log,afterPlayback.log);
  await reset(page);
  // Use physical pointer input on visible front-face stickers. Record the chosen
  // notation, then independently replay it rather than trusting the app's state.
  await page.locator('#home-view').click();
  const stage=await page.locator('#stage').boundingBox();const x=stage.x+stage.width/2,y=stage.y+stage.height/2;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+95,y+12,{steps:8});
  assert.equal((await snapshot(page)).historyIndex,0,'preview is uncommitted');
  await page.mouse.up();await idle(page);
  const notice=await page.locator('#notice').textContent();assert.match(notice,/Turned /,'mouse commits a raycast sticker turn');
  const mouseMove=/Turned (.+)\./.exec(notice)[1];await expectState(page,mouseMove);await reset(page);
  // Touch commit uses Chromium's native touch input path.
  const cdp=await context.newCDPSession(page);
  const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([id,px,py])=>({id,x:px,y:py,radiusX:2,radiusY:2}))});
  await touch('touchStart',[[1,x,y]]);await touch('touchMove',[[1,x+95,y+12]]);await touch('touchEnd',[]);await idle(page);
  const touchNotice=await page.locator('#notice').textContent();assert.match(touchNotice,/Turned /);await expectState(page,/Turned (.+)\./.exec(touchNotice)[1]);await reset(page);
  for(const kind of ['second-touch','pointercancel','focus-loss']){
   await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+45,y+5,{steps:4});
   const preview=await snapshot(page);assert.equal(preview.historyLength,1);
   await page.evaluate(kind=>{
    const stage=document.getElementById('stage');
    if(kind==='focus-loss')document.getElementById('algorithm').focus();
    else stage.dispatchEvent(new PointerEvent(kind==='pointercancel'?'pointercancel':'pointerdown',{pointerId:kind==='pointercancel'?1:2,isPrimary:kind==='pointercancel',button:0,bubbles:true}));
   },kind);
   await page.mouse.up();await idle(page);const cancelled=await expectState(page,'');assert.equal(cancelled.historyLength,1);assert.equal(cancelled.revision,preview.revision);
  }
  // Native pinch introduces a second touch while a sticker twist is pending.
  await touch('touchStart',[[1,x,y]]);await touch('touchMove',[[1,x+35,y]]);await touch('touchStart',[[1,x+35,y],[2,x-30,y+20]]);await touch('touchMove',[[1,x+55,y],[2,x-55,y+20]]);await touch('touchEnd',[]);await expectState(page,'');assert.equal((await snapshot(page)).historyLength,1);
  await page.locator('#mix-seed').fill('eight long experiments / repeatable');
  await page.locator('#scramble').click();await idle(page);const mix=practiceMix('eight long experiments / repeatable').join(' ');await expectState(page,mix);
  assert((await page.locator('#move-log').textContent()).includes('+'));assert((await page.locator('#move-log button').count())<=9);
  await page.screenshot({path:path.join(out,`log-${viewport.width}.png`),fullPage:true});
  const mixedExperiment=await snapshot(page),mixedLink=page.url();await reopen(page,mixedLink);await expectState(page,mix);assert.deepEqual((await snapshot(page)).log,mixedExperiment.log);
  await reset(page);await page.locator('#scramble').click();await expectState(page,mix);
  // Long and non-ASCII drafts cross the ENCODED cap and round-trip losslessly.
  const draft='Long experiment 😀 R U / '.repeat(600);
  await page.locator('#algorithm').fill(draft);assert(new TextEncoder().encode(page.url()).length<=8192);assert(await page.locator('#session-file-note').isVisible());assert.equal(new URL(page.url()).hash,'#local','oversize session cannot advertise stale state');
  await page.locator('[data-move=F]').click();await expectState(page,mix+' F');assert.equal(new URL(page.url()).hash,'#local');
  const downloadEvent=page.waitForEvent('download');await page.locator('#share').click();const download=await downloadEvent;
  const sessionPath=path.join(out,`session-${viewport.width}.json`);await download.saveAs(sessionPath);
  const stale=await context.newPage();await stale.goto(page.url());await idle(stale);assert.match(await stale.locator('#notice').textContent(),/saved session file/);assert.equal(new URL(stale.url()).hash,'#local');await stale.close();
  await reset(page);await page.locator('#algorithm').fill('');await page.locator('#session-file').setInputFiles(sessionPath);await page.waitForFunction(draft=>document.getElementById('algorithm').value===draft,draft);await expectState(page,mix+' F');assert.equal(await page.locator('#algorithm').inputValue(),draft);
  // Invalid batches and imports retain the current state, history and recovery.
  const saved=await snapshot(page);
  for(const invalid of ['R 4U','R 4Rw','R nope','R 2M','R 9U']) {
   await page.locator('#algorithm').fill(invalid);await page.locator('#run-algorithm').click();assert(await page.locator('#notice.error').isVisible());
   const rejected=await snapshot(page);assert.deepEqual(rejected.state,saved.state);assert.deepEqual(rejected.log,saved.log);assert.equal(rejected.revision,saved.revision);
  }
  await page.locator('#cfen').fill('not a cube');await page.locator('#import').click();assert(await page.locator('#notice.error').isVisible());assert.deepEqual((await snapshot(page)).state,saved.state);
  await page.screenshot({path:path.join(out,`error-${viewport.width}.png`),fullPage:true});
  // Check every visible action's actual box at both widths.
  for(const target of await page.locator('button:visible,select:visible,a:visible,summary:visible,input:visible:not([type=range]),textarea:visible').all()){
   const b=await target.boundingBox();assert(b.height>=44 && b.width>=44,`${await target.getAttribute('id')} touch target ${JSON.stringify(b)}`);
  }
  // Real quick solves, lazily loaded local data, independent final replay.
  await reset(page);await page.locator('#algorithm').fill('R U');await page.locator('#run-algorithm').click();await page.waitForFunction(()=>document.getElementById('progress').textContent==='2 / 2');
  await page.locator('#solve').click();await idle(page);assert.equal(await page.locator('#notice.error').count(),0);
  const solution=await page.locator('#sequence-moves button').allTextContents();assert(solution.length<=20);assert.deepEqual(oracle('R U '+solution.join(' ')),oracle(''));
  await page.locator('#play').click();await page.waitForFunction(()=>document.getElementById('play').textContent==='Play');await expectState(page,'');
  for(const size of [2,4,5,6,7]){
   await page.locator('#size').selectOption(String(size));await idle(page);assert.equal(await page.locator('.explorer-canvas').isVisible(),false);
   await page.locator('[data-move=R]').click();await idle(page);const input=await page.locator('#cfen').inputValue();
   await page.locator('#solve').click();await idle(page);assert.equal(await page.locator('#notice.error').count(),0,`size ${size} solve`);
   assert.equal(await page.locator('#cfen').inputValue(),input);await page.locator('#play').click();await page.waitForFunction(()=>document.getElementById('play').textContent==='Play');
   assert.equal(await page.locator('#cube').getAttribute('data-solved'),'true');
  }
  await page.locator('#size').selectOption('3');await reset(page);
  // Cancel and deadline recovery use the actual worker with an intentionally
  // expensive search; clock advances only the page's watchdog, never Wasm time.
  await page.locator('#algorithm').fill("R2 U F' D B2 L' U2 F R' D2 L B' U R2 F2 D' L2 U' B R");await page.locator('#run-algorithm').click();await page.waitForFunction(()=>document.getElementById('play').textContent==='Play');
  await page.locator('#tab-search').click();await page.locator('#target').fill('YB|Y9/R9/B9/W9/O9/G9');await page.locator('#depth').fill('10');
  const hard=(await snapshot(page)).state;
  await page.locator('#find').click();await page.locator('#cancel-search').click();await idle(page);assert.match(await page.locator('#notice').textContent(),/canceled/);assert.deepEqual((await snapshot(page)).state,hard);
  await page.clock.install();await page.locator('#find').click();await page.clock.fastForward(31000);await idle(page);assert.match(await page.locator('#notice').textContent(),/30 seconds/);assert.deepEqual((await snapshot(page)).state,hard);await page.clock.resume();
  await reset(page);await page.locator('#tab-practice').click();await page.locator('[data-move=R]').click();await expectState(page,'R');
  await context.close();console.log(`PASS actual HTTP dist: ${viewport.width}x${viewport.height}, oracle input/replay, mouse/touch preview/cancel, session, solves 2–7 and deadlines`);
 }
 // A browser with WebGL disabled must retain the complete CSS solve surface.
 const fallbackBrowser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined,headless:true,args:['--no-sandbox','--disable-webgl','--disable-3d-apis']});
 const fallbackErrors=[];
 try {
  const context=await fallbackBrowser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await context.newPage();page.on('pageerror',e=>fallbackErrors.push(e.message));page.on('console',m=>{if(m.type()==='error')fallbackErrors.push(m.text());});
  await page.goto(origin+explorerPath);await expectState(page,'');assert(await page.locator('#renderer-note').isVisible());assert.equal(await page.locator('.explorer-canvas').count(),0);
  await page.locator('[data-move=R]').click();await expectState(page,'R');await page.locator('#undo').click();await expectState(page,'');await page.locator('#redo').click();await expectState(page,'R');
  for(const size of [2,3,4,5,6,7]) {
   await page.locator('#size').selectOption(String(size));await idle(page);await page.locator('#reset').click();await idle(page);
   assert.equal(await page.locator('#renderer-note').isVisible(),size===3);
   await page.locator('[data-move=R]').click();await idle(page);await page.locator('#solve').click();await idle(page);assert.equal(await page.locator('#notice.error').count(),0);
   await page.locator('#play').click();await page.waitForFunction(()=>document.getElementById('play').textContent==='Play');assert.equal(await page.locator('#cube').getAttribute('data-solved'),'true');
  }
  await page.locator('#size').selectOption('3');await idle(page);await page.screenshot({path:path.join(out,'fallback-390.png'),fullPage:true});
  assert.deepEqual(fallbackErrors,[]);console.log('PASS WebGL disabled: exported explorer, CSS turns, undo/redo and known-state solve/playback 2–7');
 } finally {await fallbackBrowser.close();}
 assert.deepEqual(errors,[]);
 const screenshots={source,files:{}};
 for(const name of (await readdir(out)).filter(n=>/^(default|one-move|log|error|fallback)-\d+\.png$/.test(n)).sort())screenshots.files[name]=createHash('sha256').update(await readFile(path.join(out,name))).digest('hex');
 await writeFile(path.join(out,'screenshots.json'),JSON.stringify(screenshots,null,2)+'\n');
 const badConsole=consoleLog.filter(m=>m.type==='error'&&!m.text.includes('404'));assert.deepEqual(badConsole,[]);
 const report={source,initialMetrics,serverChecks,browser:browser.version(),requests:[...new Map(requests.map(r=>[r.url+':'+r.status,r])).values()],console:consoleLog,errors,checks};
 await writeFile(path.join(out,'browser.json'),JSON.stringify(report,null,2)+'\n');
 await writeFile(path.join(root,'dist/web/runtime-requests.json'),JSON.stringify({source,requests:report.requests},null,2)+'\n');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
