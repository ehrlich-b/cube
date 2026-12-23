import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,readFile,readdir,writeFile,access} from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {exportPages,readRuntimeAssets,runtimeAssets} from '../build-pages.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const evidence=path.resolve(root,'../evidence');
await mkdir(evidence,{recursive:true});
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const parent='4a749bf8fd77df6b2e408a1678d0d8d37db84cf3';
const mode=process.argv[2]||'--browser';
const report={head:git('rev-parse','HEAD'),parent,hostname:os.hostname(),workers:1,cases:[],
  decisions:'The screen answers how two existing methods solve this receipt’s starting cube. A fixed pair needs 0/1/2 results, with move previews bounded at 12 and +N more. No modal or item collection. Cached locked dependencies are copied locally after a borrowed checkout changed; make -o skips its install recipe. Headless defaults require no question. No aggregate claims; physical devices and broad performance remain unmeasured.'};
if (mode!=='--browser') {
  assert.ok(['--host','--ancestry','--policy','--identity','--headless'].includes(mode));
  assert.equal(process.env.GOMAXPROCS,'2');
  assert.equal(git('merge-base',parent,'HEAD'),parent);
  assert.equal(git('rev-parse',`${parent}:web/showcase-inspector.js`),git('rev-parse','HEAD:web/showcase-inspector.js'),'preserve the passed inspector');
  assert.equal(git('branch','--show-current'),'codex/cube-method-pair-1105-20261108');
  report.identities=git('log',`${parent}..HEAD`,'--format=%an <%ae>|%cn <%ce>').split('\n').filter(Boolean);
  assert.ok(report.identities.length);
  for(const identity of report.identities)assert.equal(identity,'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
  report.isForge=os.hostname()==='forge';
  const lock=JSON.parse(await readFile(path.join(root,'web/package-lock.json'))).packages;
  report.dependencies={};
  for(const name of ['playwright','playwright-core','esbuild','binaryen','three']) {
    let directory=path.dirname(createRequire(import.meta.url).resolve(name));
    let manifest;
    while (!manifest) {
      try {const candidate=JSON.parse(await readFile(path.join(directory,'package.json')));if(candidate.name===name)manifest=candidate;} catch {}
      if (!manifest) {const parent=path.dirname(directory);assert.notEqual(parent,directory,`Missing cached package ${name}`);directory=parent;}
    }
    const version=manifest.version;
    assert.equal(version,lock[`node_modules/${name}`].version);report.dependencies[name]=version;
  }
  await access(chromium.executablePath());
  const source=await readFile(fileURLToPath(import.meta.url),'utf8');
  assert.ok(source.includes('headless:true'));assert.ok(source.includes("errors.push('Unexpected dialog')"));
  assert.ok(runtimeAssets.includes('showcase-compare.js'));
  await writeFile(path.join(evidence,`compare${mode}.json`),JSON.stringify(report,null,2)+'\n');
  console.log(`PASS ${mode}: host, dependency ancestry, cached locked tools, commit identities and headless decisions`);
  process.exit(0);
}
const filesAt=async dir=>new Map(await Promise.all((await readdir(dir)).map(async name=>[name,await readFile(path.join(dir,name))])));
const files=await filesAt(path.join(root,'dist/web'));
const scratch=path.join(root,'../scratch/compare-export');
await exportPages(await readRuntimeAssets(path.join(root,'web')),scratch);
const hashes=files=>Object.fromEntries([...files].map(([name,bytes])=>[name,createHash('sha256').update(bytes).digest('hex')]));
assert.deepEqual(hashes(files),hashes(await filesAt(scratch)),'exercise exact source-bound dist/web');
const version=JSON.parse(files.get('version.json')).version;report.version=version;
assert.ok(files.has(`showcase-compare.${version}.js`));
for(const [name,bytes]of files)if(/\.(html|css|js)$/.test(name))for(const match of bytes.toString().matchAll(/\.\/([\w.-]+\.(?:html|css|js|svg|wasm|gz|txt))\b/g))assert.ok(files.has(match[1]),`${name}: ${match[1]}`);
await writeFile(path.join(evidence,'compare-graph.json'),JSON.stringify({head:report.head,version,hashes:hashes(files)},null,2)+'\n');
const server=http.createServer((req,res)=>{
 const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
 if(!files.has(name)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm'})[path.extname(name)]||'application/octet-stream');res.end(files.get(name));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
let browser;
const snap=page=>page.evaluate(()=>cubeExplorer.snapshot());
async function keyboard(page,selector){
 for(let i=0;i<220;i++){
  if(await page.locator(selector).evaluate(node=>node===document.activeElement)){await page.keyboard.press('Enter');return;}
  await page.keyboard.press('Tab');
 }
 assert.fail(`Cannot reach ${selector} by keyboard`);
}
const idle=page=>page.waitForFunction(()=>window.cubeExplorer?.snapshot().state&&!document.querySelector('#solve').disabled);
const noOverflow=async page=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
try{
 browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader']});
 report.browser=browser.version();
 for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await context.addInitScript(()=>{
   const NativeWorker=Worker;
   window.compareProbe={solves:[],hold:false,release:null};
   window.Worker=class extends NativeWorker{
    callback=null;method=null;
    constructor(...args){super(...args);super.addEventListener('message',({data})=>{
     if(!data.type&&data.data?.receipt&&this.method==='beginner'&&compareProbe.hold){
      compareProbe.release=()=>{this.callback?.({data});compareProbe.release=null;};
     }else this.callback?.({data});
    });}
    set onmessage(fn){this.callback=fn;}get onmessage(){return this.callback;}
    postMessage(message,...rest){if(message.request?.op==='solve'){this.method=message.request.method;compareProbe.solves.push(structuredClone(message.request));}super.postMessage(message,...rest);}
   };
  });
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',async dialog=>{errors.push('Unexpected dialog');await dialog.dismiss();});
  await page.goto(`${origin}/explorer.${version}.html#size=3&scramble=R+U`);await idle(page);
  assert.deepEqual(await page.evaluate(()=>compareProbe.solves),[],'no comparison or solve on load');
  assert.equal(await page.locator('[data-compare-start]').isDisabled(),true);
  await page.locator('#method-compare').screenshot({path:path.join(evidence,`compare-empty-${width}.png`)});
  await keyboard(page,'#solve');await idle(page);
  const original=(await snap(page)).receipt;assert.ok(original);
  await page.locator('#step').click();await idle(page);
  const before=await snap(page);assert.notEqual(before.state.cfen,original.initialCFEN);
  await page.evaluate(()=>compareProbe.hold=true);
  await keyboard(page,'[data-compare-start]');
  await page.waitForFunction(()=>!!compareProbe.release);
  const partial=await snap(page);
  assert.deepEqual(partial.session,before.session,'first completed result never edits playback');
  assert.equal(partial.comparison.rows[0].receipt.initialCFEN,original.initialCFEN);
  assert.equal(partial.comparison.rows[1].receipt,undefined);
  await page.locator('#method-compare').screenshot({path:path.join(evidence,`compare-partial-${width}.png`)});
  await page.keyboard.press('r');await idle(page);
  const edited=await snap(page);assert.notEqual(edited.state.cfen,before.state.cfen);
  await page.evaluate(()=>compareProbe.release());
  await page.waitForFunction(()=>!cubeExplorer.snapshot().comparison.active);
  const complete=await snap(page);
  assert.deepEqual(complete.session,edited.session,'delayed completion cannot replace edited live cube');
  assert.deepEqual(complete.rendered,edited.rendered);
  const pair=complete.comparison.rows;assert.equal(pair.length,2);
  const requests=await page.evaluate(()=>compareProbe.solves);
  assert.equal(requests.length,3,'one initial plus exactly two real comparison solves');
  assert.deepEqual(requests.slice(1).map(r=>r.method),['kociemba','beginner']);
  assert.ok(requests.slice(1).every(r=>r.cfen===original.initialCFEN));
  assert.ok(requests.every(r=>!r.optimal));
  for(const row of pair){
   assert.equal(row.status,'solved');assert.equal(row.receipt.initialCFEN,original.initialCFEN);
   const replay=await page.evaluate(({cfen,moves})=>{
    let state=JSON.parse(cubeAPI(JSON.stringify({op:'state',cfen}))).data.state;
    for(const move of moves)state=JSON.parse(cubeAPI(JSON.stringify({op:'twist',cfen:state.cfen,moves:move}))).data.state;
    return state;
   },{cfen:original.initialCFEN,moves:row.receipt.moves});
   assert.equal(replay.solved,true);assert.equal(replay.cfen,row.receipt.resultingCFEN);
   const text=await page.locator(`[data-compare-method="${row.method}"]`).innerText();
   assert.ok(text.includes(`${row.receipt.computeMs.toFixed(2)} ms compute`));
   assert.ok(text.includes(row.receipt.moves.slice(0,12).join(' ')));
  }
  await noOverflow(page);await page.locator('#method-compare').screenshot({path:path.join(evidence,`compare-results-${width}.png`)});
  for(const row of pair){
   await keyboard(page,`[data-compare-use="${row.method}"]`);await idle(page);
   const selected=await snap(page);assert.deepEqual(selected.receipt,row.receipt);assert.equal(selected.session.sequence.index,0);
   assert.equal(selected.state.cfen,original.initialCFEN);
   assert.equal(await page.locator('[data-inspect-before]').evaluate(node=>node===document.activeElement),true);
   await page.keyboard.press('Enter');
   await keyboard(page,'[data-inspect-after]');
   assert.equal((await snap(page)).inspection.inspecting,'solved');
   await keyboard(page,'[data-inspect-return]');
   assert.equal(await page.locator('[data-inspect-before]').evaluate(node=>node===document.activeElement),true);
   assert.equal((await snap(page)).state.cfen,original.initialCFEN);
   await page.locator('#scrubber').fill(String(row.receipt.moves.length));await idle(page);
   assert.equal((await snap(page)).state.solved,true);
  }
  assert.deepEqual((await snap(page)).comparison.rows,pair,'selection and inspection never mutate stored receipts');
  // Inject only transport failure/late delivery. Completed fixtures come from the
  // real verified run above; no extra solver search is performed.
  const failures=await page.evaluate(async({version,pair})=>{
   const {createShowcaseCompare}=await import(`./showcase-compare.${version}.js`);
   const assetID=pair[0].receipt.sourceAssetID;
   const outcomes=[];
   for(const failure of ['timeout','cancel']){
    const root=document.createElement('section');document.body.append(root);let late,terminated=false;
    const transport={terminate(){terminated=true;},postMessage(message){
     const request=message.request;
     const send=data=>queueMicrotask(()=>this.onmessage?.({data:{id:message.id,revision:message.revision,sourceAssetID:assetID,ok:true,data}}));
     if(request.op==='solve'){
      const row=pair.find(row=>row.method===request.method);
      const data={moves:row.receipt.moves,receipt:{...row.receipt,revision:message.revision}};
      if(request.method==='beginner')late=()=>send(data);else send(data);
     }else send(JSON.parse(cubeAPI(JSON.stringify(request))).data);
    }};
    const comparison=createShowcaseCompare(root,{currentReceipt:()=>pair[0].receipt,available:()=>true,canSelect:()=>true,select:()=>{throw Error('unexpected selection');},workerFactory:()=>transport,timeoutMs:150});
    root.querySelector('[data-compare-start]').click();
    while(!late)await new Promise(resolve=>setTimeout(resolve,5));
    if(failure==='cancel')root.querySelector('[data-compare-cancel]').click();
    while(comparison.snapshot().active)await new Promise(resolve=>setTimeout(resolve,5));
    late();await new Promise(resolve=>setTimeout(resolve,10));
    outcomes.push({failure,snapshot:comparison.snapshot(),text:root.textContent,terminated,focus:root.querySelector('[data-compare-start]')===document.activeElement});root.remove();
   }
   return outcomes;
  },{version,pair});
  for(const f of failures){assert.equal(f.snapshot.rows[0].status,'solved');assert.ok(f.snapshot.rows[0].receipt);assert.equal(f.snapshot.rows[1].status,f.failure==='cancel'?'canceled':'timeout');assert.equal(f.snapshot.rows[1].receipt,undefined);assert.equal(f.terminated,true);if(f.failure==='cancel')assert.equal(f.focus,true);}
  // Layout-only move volumes: the fixed pair has at most two answers. Long move
  // lists cover 0, 1, 8, 12 and 13 items without adding search or fictitious methods.
  for(const count of [0,1,8,12,13]){
   await page.evaluate(async({version,count,receipt})=>{
    const {createReceiptView,countMoves}=await import(`./solve-receipt.${version}.js`);
    const root=document.createElement('div');root.id='compare-volume';root.className='run-receipt';root.innerHTML='<p data-receipt-status></p><details><summary>Move preview</summary><dl></dl><button data-receipt-close>Close</button></details>';document.querySelector('#method-compare').append(root);
    const moves=Array.from({length:count},()=>"R'");const text=document.createElement('span');
    createReceiptView(root,{moves:text,time:text}).show({...receipt,moves,counts:countMoves(moves,3),sourceAssetID:'cube.source-bound-engine-with-a-long-fingerprint-for-layout.wasm'});root.querySelector('details').open=true;
   },{version,count,receipt:pair[0].receipt});
   await noOverflow(page);await page.locator('#compare-volume').screenshot({path:path.join(evidence,`compare-preview-${count}-${width}.png`)});
   await page.locator('#compare-volume').evaluate(node=>node.remove());
  }
  assert.deepEqual(errors,[]);
  report.cases.push({width,requests,receipts:pair.map(row=>row.receipt),failures,liveCFEN:edited.state.cfen,delayedCompletionPreserved:true,keyboardSelection:true,focusReturn:true,noHorizontalOverflow:true});
  console.log(`PASS ${width}: identical CFEN, independent replay, delayed-edit isolation, both selections/playback, focus, cancel/timeout and bounded layout; 3 real solves`);
  await context.close();
 }
 // Homepage uses the same panel and inspector, with its original demo ownership.
 for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',async dialog=>{errors.push('Unexpected dialog');await dialog.dismiss();});
  await page.goto(origin+'/solver.html');await page.waitForFunction(()=>window.cubeShowcase?.snapshot().state);
  assert.equal((await page.evaluate(()=>cubeShowcase.snapshot())).comparison.active,false);
  await page.locator('#demo-control').click();await page.waitForFunction(()=>cubeShowcase.snapshot().ownership.completed);
  const before=await page.evaluate(()=>cubeShowcase.snapshot());
  await page.locator('[data-compare-start]').click();await page.waitForFunction(()=>cubeShowcase.snapshot().comparison.rows.every(row=>row.status==='solved')&&!cubeShowcase.snapshot().comparison.active);
  const after=await page.evaluate(()=>cubeShowcase.snapshot());assert.deepEqual(after.history,before.history);assert.deepEqual(after.state,before.state);
  await page.locator('[data-compare-use="beginner"]').click();
  await page.locator('[data-inspect-after]').click();assert.equal((await page.evaluate(()=>cubeShowcase.snapshot())).inspection.inspecting,'solved');
  await page.locator('[data-inspect-return]').click();
  await noOverflow(page);await page.locator('.playground').screenshot({path:path.join(evidence,`compare-home-${width}.png`)});
  assert.deepEqual(errors,[]);report.cases.push({width,homepage:true,realSolves:3,receipt:after.comparison.rows.map(row=>row.receipt)});await context.close();
  console.log(`PASS homepage ${width}: same-state pair, explicit selection and inspector; 3 real solves`);
 }
 await writeFile(path.join(evidence,'compare-browser.json'),JSON.stringify(report,null,2)+'\n');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
