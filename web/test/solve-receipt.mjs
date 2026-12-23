import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {access,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {executeSolve,validateReceipt,countMoves,MOVE_PREVIEW_LIMIT} from '../solve-receipt.js';
import {exportPages,readRuntimeAssets,runtimeAssets} from '../build-pages.mjs';
import {measureReleaseBytes,checkReleaseBytes} from './release-bytes.mjs';

const root = fileURLToPath(new URL('../../',import.meta.url));
const evidence = path.resolve(process.env.CUBE_WEB_EVIDENCE || path.join(root,'../evidence'));
const scratch = path.resolve(path.join(root,'../scratch/receipt'));
assert.ok(!evidence.startsWith(root) && !scratch.startsWith(root));
await mkdir(evidence,{recursive:true}); await mkdir(scratch,{recursive:true});
const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const parent = '50d0eaf5a81c0bf0c4c81ed138782e2d0f8a3a0a';
const source = git('rev-parse','HEAD');
if (process.argv.includes('--policy')) {
  assert.equal(git('merge-base',parent,'HEAD'),parent);
  const identities=git('log',`${parent}..HEAD`,'--format=%an <%ae>|%cn <%ce>').split('\n').filter(Boolean);
  assert.ok(identities.length,'candidate is committed');
  for (const identity of identities) assert.equal(identity,'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
  const allowed=['web/solve-receipt.js','web/showcase.js','web/worker.js','web/index.html','web/style.css','web/build-pages.mjs','web/test/solve-receipt.mjs'];
  for (const name of git('diff','--name-only',parent,'HEAD').split('\n')) assert.ok(allowed.includes(name),name);
  assert.equal(git('diff',parent,'HEAD','--','web/app.js','web/showcase-data.js','web/showcase-demo.js'),'', 'explorer, scoreboard and ownership controller preserved');
  const dependencies={};
  const lock=JSON.parse(await readFile(path.join(root,'web/package-lock.json'))).packages;
  for(const name of ['playwright','playwright-core','esbuild','binaryen','three']) {
    dependencies[name]=JSON.parse(await readFile(path.join(root,'web/node_modules',name,'package.json'))).version;
    assert.equal(dependencies[name],lock[`node_modules/${name}`].version);
  }
  await access(process.env.CHROMIUM_PATH || chromium.executablePath());
  assert.ok(runtimeAssets.includes('solve-receipt.js'));
  assert.equal(process.env.GOMAXPROCS,'2');
  const policy={source,parent,identities,hostname:os.hostname(),isForge:os.hostname()==='forge',dependencies,workers:1,
    decisions:'Headless; native inline details, no dialogs. This screen explains one run. The fixed receipt has 12 long-value rows; list volume is inapplicable. Move previews cover 0, 1, 12 and 13 tokens. No physical devices or broad performance measured. No privileged operations or remote writes.',
    workarounds:['Copied locked node_modules from the named dependency lane. The initial make web-pages nevertheless ran npm ci because the copied marker was older than the checked-out package files: a no-install violation retained in build.log. Later exports explicitly use make -o web/node_modules/.cube-dependencies.', 'Locked Playwright expects absent chromium-1234; use existing /work/cache/ms-playwright/chromium-1248/chrome-linux64/chrome with PLAYWRIGHT_BROWSERS_PATH=/work/cache/ms-playwright.']};
  await writeFile(path.join(evidence,'receipt-policy.json'),JSON.stringify(policy,null,2)+'\n');
  console.log('PASS exact-host policy, qualified dependency ancestry, identities, scoped changes, cached dependency/browser presence, headless decisions; initial npm-ci deviation recorded');
  process.exit(0);
}

// Deterministic time boundaries exercise the same function used by the worker.
let now=300;
const start={size:3,cfen:'initial',solved:false}, end={size:3,cfen:'final',solved:true};
const call=req => {
  if(req.op==='state') return {state:req.cfen==='final'?structuredClone(end):req.moves==='R'?structuredClone({...start,cfen:'after R'}):structuredClone(start)};
  if(req.op==='solve') {now+=7; return {state:end,moves:["R'"],method:'kociemba'};}
  if(req.op==='sequence') {now+=80; return {frames:[end]};}
  throw new Error(req.op);
};
const preparationDownloadMs=1000, preparationSetupMs=300;
call.prepare=async () => {now+=preparationDownloadMs+preparationSetupMs;};
const timed=await executeSolve({call,request:{op:'solve',cfen:'initial'},revision:4,clock:()=>now});
assert.equal(timed.receipt.setupMs,null); assert.equal(timed.receipt.computeMs,7);
now+=1200; // Simulate animation after completion.
assert.equal(timed.receipt.computeMs,7); assert.equal(start.cfen,'initial');
assert.equal((await executeSolve({call,request:{op:'solve',cfen:'initial'},revision:4,clock:()=>now})).receipt.setupMs,null);
const moveBased=await executeSolve({call,request:{op:'solve',size:3,moves:'R'},revision:5,clock:()=>now});
assert.equal(moveBased.receipt.initialCFEN,'after R');
const expected={initialCFEN:'initial',size:3,method:'kociemba',revision:4,moves:["R'"],replay:end};
validateReceipt(timed.receipt,expected);
for(const changed of [{initialCFEN:'other'}, {sourceAssetID:'wrong'}, {revision:5}, {moves:['R']}, {replayStatus:'unsolved'}, {resultingCFEN:'other'}]) assert.throws(()=>validateReceipt({...timed.receipt,...changed},expected));
assert.throws(()=>validateReceipt(timed.receipt,{...expected,replay:{...end,solved:false}}));
assert.deepEqual(countMoves(['R','x',"y'",'U2','z2'],3),{faceTurns:2,gripRotations:3});
for(const size of [2,4,5,6,7]) assert.deepEqual(countMoves(['Rw','x','2R2'],size),{moves:3});
await writeFile(path.join(evidence,'receipt-clock.json'),JSON.stringify({preparationDownloadMs,preparationSetupMs,setupMs:timed.receipt.setupMs,computeMs:timed.receipt.computeMs,replayMs:80,animationMs:1200,unobservedSetup:null},null,2)+'\n');
console.log('PASS deterministic compute/setup/replay/animation boundaries, null setup, invalid receipt fixtures and method-specific counts');
if(process.argv.includes('--unit')) process.exit(0);

const filesAt = async dir => {
  const files = new Map();
  async function walk(relative = '') {
    for (const entry of await readdir(path.join(dir, relative), {withFileTypes:true})) {
      const name = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) files.set(name, await readFile(path.join(dir, name)));
    }
  }
  await walk();
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b)));
};
const files=await filesAt(path.join(root,'dist/web'));
await exportPages(await readRuntimeAssets(path.join(root,'web')),path.join(scratch,'expected'));
const hashes=files=>Object.fromEntries([...files].map(([name,data])=>[name,createHash('sha256').update(data).digest('hex')]));
assert.deepEqual(hashes(files),hashes(await filesAt(path.join(scratch,'expected'))),'test exact source-bound exported dist/web');
const version=JSON.parse(files.get('version.json')).version;
assert.ok(files.has(`solve-receipt.${version}.js`));
for(const [name,data] of files) {
  if(!/\.(html|css|js)$/.test(name)) continue;
  for(const m of data.toString().matchAll(/((?:\.\.\/|\.\/)[\w.-]+\.(?:js|html|css|svg|wasm|gz|txt))\b/g)) assert.ok(files.has(path.posix.join(path.posix.dirname(name),m[1])),`${name}: ${m[1]}`);
}
const bytes=measureReleaseBytes(files);checkReleaseBytes(bytes.bytes);
const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
  if(!files.has(name)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml'})[path.extname(name)]||'application/octet-stream');res.end(files.get(name));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
let browser;
const report={source,parent,version,workers:1,bytes:bytes.bytes,cases:[],qualifiers:'One example run per width; no benchmark, physical-device or broad performance claims.'};
async function session(width,mutation='none', reduced=false) {
  const context=await browser.newContext({viewport:{width,height:width===390?844:900},serviceWorkers:'block',reducedMotion:reduced?'reduce':'no-preference'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await context.addInitScript(({mutation})=>{
    const NativeWorker=Worker;
    window.receiptProbe={solves:0,completions:[],replays:[]};
    window.Worker=class extends NativeWorker {
      callback=null;requests=new Map();
      constructor(...args){super(...args);super.addEventListener('message',event=>{
        let data=event.data;const req=this.requests.get(data.id);
        if (!data.type && data.ok && req?.op==='state' && !req.cfen) this.changedStart=data.data.state.cfen;
        if (!data.type && data.ok && req?.op==='sequence' && this.solved) {
          receiptProbe.replays.push({initialCFEN:req.cfen,moves:req.moves.split(' '),resultingCFEN:data.data.frames.at(-1).cfen});
        }
        if(!data.type && req?.op==='solve') {
          this.solved=true;
          receiptProbe.completions.push(structuredClone(data));

          if(mutation==='long') {
            // Nine complete face rotations are an identity. Extend a real,
            // shallow solution past the engine's batch limit without more search.
            data.data.moves=[...Array(36).fill('R'),...data.data.moves];
            data.data.receipt.moves=[...data.data.moves];
            const grips=data.data.moves.filter(move=>/^[xyz](?:2|')?$/.test(move)).length;
            data.data.receipt.counts={faceTurns:data.data.moves.length-grips,gripRotations:grips};
          }
          if(mutation==='move') data.data.moves[0]='R'; // Legal, but wrong, move.
          if(mutation==='failed') data={...data,ok:false,error:'Worker failed fixture'};
          if(mutation==='asset') data.sourceAssetID='cube.wrong.wasm';
          if(mutation==='receipt-asset') data.data.receipt.sourceAssetID='cube.wrong.wasm';
          if(mutation==='revision') data.revision++;
          if(mutation==='receipt-revision') data.data.receipt.revision++;
        }
        this.callback?.({data});
      });}
      set onmessage(fn){this.callback=fn;} get onmessage(){return this.callback;}
      postMessage(message,...rest){
        // Keep the existing demo real and shallow, using its fixed initial state.
        if(message.request?.op==='solve') {
          receiptProbe.solves++;
          if(mutation==='start') message={...message,request:{...message.request,cfen:this.changedStart}};
        }
        this.requests.set(message.id,message.request);super.postMessage(message,...rest);
      }
    };
  },{mutation});
  const page=await context.newPage(), errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',async dialog=>{errors.push('Unexpected dialog');await dialog.dismiss();});
  await page.goto(origin+'/solver.html');
  return {context,page,errors,width,mutation};
}
async function done(s,label) {
  const probe=await s.page.evaluate(()=>receiptProbe);
  assert.ok(probe.solves<=3,'at most three shallow real solves per case');assert.deepEqual(s.errors,[]);
  report.cases.push({width:s.width,label,solves:probe.solves,snapshot:await s.page.evaluate(()=>cubeShowcase.snapshot())});
  await s.context.close();console.log(`PASS ${s.width}: ${label}, ${probe.solves} real solves`);
}
function independent(receipt) {
  const result=spawnSync('python3',['-c',`import json,sys\nsys.dont_write_bytecode=True\nsys.path.insert(0,'test')\nimport first_layer_oracle as p\nr=json.load(sys.stdin)\na=p.decode(r['initialCFEN'])\nb=p.physical_sequence(a,' '.join(r['moves']))\nassert b==p.decode(r['resultingCFEN']), 'all 54 resulting stickers match'\nassert all(c==face[1][1] for face in b for row in face for c in row), 'all six faces solved'\ncounts={'faceTurns':sum(m[0] not in 'xyz' for m in r['moves']),'gripRotations':sum(m[0] in 'xyz' for m in r['moves'])}\nassert counts==r['counts']\nprint(json.dumps({'stickers':54,'solved':True,'counts':counts,'start':p.cfen(a),'result':p.cfen(b)}))`],{cwd:root,input:JSON.stringify(receipt),encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
  assert.equal(result.status,0,result.stderr); return JSON.parse(result.stdout);
}
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});report.browser=browser.version();
  for(const width of [390,1440]) {
    const s=await session(width);const {page}=s;
    await page.waitForFunction(()=>window.cubeShowcase?.snapshot().ownership.completed);
    const snap=await page.evaluate(()=>cubeShowcase.snapshot()), receipt=snap.receipt;
    assert.ok(receipt);assert.equal(receipt.sourceAssetID,`cube.${version}.wasm`);
    assert.equal(receipt.resultingCFEN,snap.state.cfen);assert.equal(receipt.size,3);
    assert.equal(receipt.method,'kociemba');assert.equal(receipt.replayStatus,'solved');
    assert.equal(receipt.setupMs,null);
    const replay=independent(receipt);
    await writeFile(path.join(evidence,`receipt-example-${width}.json`),JSON.stringify({receipt,independentReplay:replay,qualifier:'One actual shallow worker run, not a browser benchmark.'},null,2)+'\n');
    assert.match(await page.locator('#moves').textContent(),new RegExp(`^${receipt.counts.faceTurns} turns · ${receipt.counts.gripRotations} grips$`));
    assert.equal(await page.locator('#time').textContent(),`${Math.round(receipt.computeMs)} ms`);
    // Real keyboard traversal to the inline details, then dismiss with Escape.
    await page.locator('#demo-control').focus();
    for(let n=0;n<12 && !await page.locator('#run-receipt summary').evaluate(node=>node===document.activeElement);n++) await page.keyboard.press('Tab');
    assert.equal(await page.locator('#run-receipt summary').evaluate(node=>node===document.activeElement),true);
    await page.keyboard.press('Enter');assert.equal(await page.locator('#run-receipt details').getAttribute('open'),'');
    assert.equal(await page.locator('#run-receipt dl dt').count(),11);
    assert.match(await page.locator('#run-receipt dl').textContent(),/Start CFEN.*Returned moves.*Result CFEN/s);
    assert.doesNotMatch(await page.locator('#run-receipt details').textContent(),/setup|unavailable|download/i);
    assert.match(await page.locator('.receipt-note').textContent(),/Compute time measures how long it took to find the solution/);
    await page.screenshot({path:path.join(evidence,`receipt-details-${width}.png`),fullPage:true});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.keyboard.press('Escape');assert.equal(await page.locator('#run-receipt details').getAttribute('open'),null);
    assert.equal(await page.locator('#run-receipt summary').evaluate(node=>node===document.activeElement),true);
    await page.screenshot({path:path.join(evidence,`receipt-${width}.png`)});
    // Native close button also works with keyboard. Long CFEN/source values and
    // the fixed fields exercise realistic density; move preview limit is 12.
    await page.keyboard.press('Enter');await page.locator('[data-receipt-close]').focus();await page.keyboard.press('Enter');
    assert.equal(await page.locator('#run-receipt details').getAttribute('open'),null);
    for(const n of [0,1,MOVE_PREVIEW_LIMIT,MOVE_PREVIEW_LIMIT+1]) {
      await page.evaluate(async ({version,receipt,n})=>{
        const {createReceiptView,countMoves}=await import(`./solve-receipt.${version}.js`);
        const view=createReceiptView(document.querySelector('#run-receipt'),{moves:document.querySelector('#moves'),time:document.querySelector('#time')});
        const moves=Array.from({length:n},()=>"R'");
        view.show({...receipt,moves,counts:countMoves(moves,3),sourceAssetID:'cube.source-bound-asset-with-a-long-fingerprint-for-layout.wasm',setupMs:n===1?2.5:null});
      },{version,receipt,n});
      await page.locator('#run-receipt summary').focus();await page.keyboard.press('Enter');
      if(n===1) assert.match(await page.locator('#run-receipt dl').textContent(),/Setup2\.50 ms/);
      else assert.doesNotMatch(await page.locator('#run-receipt dl').textContent(),/Setup|Unavailable/);
      const more=page.getByRole('button',{name:`+${n-MOVE_PREVIEW_LIMIT} more`,exact:true});
      if(n>MOVE_PREVIEW_LIMIT) {assert.equal(await more.count(),1);await more.focus();await page.keyboard.press('Enter');assert.equal(await more.count(),0);}
      else assert.equal(await page.locator('#run-receipt dl button').count(),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await page.screenshot({path:path.join(evidence,`receipt-preview-${n}-${width}.png`),fullPage:true});
      await page.locator('[data-receipt-close]').focus();await page.keyboard.press('Enter');
    }
    await page.evaluate(async ({version,receipt})=>{
      const {createReceiptView}=await import(`./solve-receipt.${version}.js`);
      createReceiptView(document.querySelector('#run-receipt'),{moves:document.querySelector('#moves'),time:document.querySelector('#time')}).show({...receipt,replayStatus:'unsolved'});
    },{version,receipt});
    assert.doesNotMatch(await page.locator('#run-receipt').textContent(),/Replayed to solved/);
    assert.equal(await page.locator('#run-receipt details').getAttribute('hidden'),'');
    // An actual visitor Solve uses the same receipt path; a later turn clears it.
    await page.keyboard.press('r');
    await page.waitForFunction(()=>!cubeShowcase.snapshot().manualActive && !cubeShowcase.snapshot().pending);
    assert.equal(await page.locator('#run-receipt details').getAttribute('hidden'),'');
    assert.equal((await page.evaluate(()=>cubeShowcase.snapshot())).receipt,null);
    await page.locator('#solve').click();
    await page.waitForFunction(()=>!!cubeShowcase.snapshot().receipt && !cubeShowcase.snapshot().manualActive);
    independent((await page.evaluate(()=>cubeShowcase.snapshot())).receipt);
    await done(s,'real demo and visitor receipts, independent 54-sticker replay/count, keyboard details and bounded move previews');
    const long=await session(width,'long');
    await long.page.waitForFunction(()=>window.cubeShowcase?.snapshot().ownership.completed);
    const longSnap=await long.page.evaluate(()=>cubeShowcase.snapshot());
    assert.ok(longSnap.receipt.moves.length>32);
    assert.equal(longSnap.receipt.resultingCFEN,longSnap.state.cfen);
    independent(longSnap.receipt);
    const batches=(await long.page.evaluate(()=>receiptProbe)).replays;
    assert.deepEqual(batches.map(batch=>batch.moves.length),[32,longSnap.receipt.moves.length-32]);
    assert.equal(batches[0].initialCFEN,longSnap.receipt.initialCFEN);
    assert.equal(batches[1].initialCFEN,batches[0].resultingCFEN);
    assert.equal(batches[1].resultingCFEN,longSnap.receipt.resultingCFEN);
    assert.deepEqual(batches.flatMap(batch=>batch.moves),longSnap.receipt.moves);
    assert.match(await long.page.locator('#run-receipt').textContent(),/Replayed to solved/);
    await done(long,'long solution replays in chained batches of at most 32 moves with independent sticker/count verification');
    for(const mutation of ['start','move','failed','asset','receipt-asset','revision','receipt-revision']) {
      const s=await session(width,mutation);
      await s.page.waitForFunction(()=>window.cubeShowcase?.snapshot().ownership.state==='failed');
      assert.equal((await s.page.evaluate(()=>cubeShowcase.snapshot())).receipt,null);
      assert.equal(await s.page.locator('#run-receipt details').getAttribute('hidden'),'');
      assert.equal(await s.page.locator('#moves').textContent(),'—');
      assert.doesNotMatch(await s.page.locator('#run-receipt').textContent(),/Replayed to solved/);
      await done(s,`${mutation} completion never displays success`);
    }
    const empty=await session(width,'none',true);
    await empty.page.waitForFunction(()=>window.cubeShowcase?.snapshot().state);
    assert.equal((await empty.page.evaluate(()=>cubeShowcase.snapshot())).receipt,null);
    await empty.page.screenshot({path:path.join(evidence,`receipt-empty-${width}.png`)});
    await done(empty,'no result before a solve with reduced motion');
  }
  await writeFile(path.join(evidence,'receipt-browser.json'),JSON.stringify(report,null,2)+'\n');
  console.log('PASS exported source-bound graph and inherited hosting byte budgets',JSON.stringify(bytes.bytes));
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
