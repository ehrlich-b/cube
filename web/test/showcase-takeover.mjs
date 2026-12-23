import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync, spawnSync} from 'node:child_process';
import {access, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {exportPages, readRuntimeAssets, runtimeAssets} from '../build-pages.mjs';
import {checkReleaseBytes, measureReleaseBytes} from './release-bytes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const parent = 'f9e02e3f6af4af13b5b2542ffebfbb792b3b6e34';
const previous = 'b0f54f425d590c89218d53dec0654c0a8b60c75d';
const evidence = path.resolve(process.env.CUBE_WEB_EVIDENCE || path.join(root,'../evidence'));
const scratch = path.resolve(process.env.CUBE_TAKEOVER_SCRATCH || path.join(root,'../scratch/takeover'));
assert.ok(!evidence.startsWith(root) && !scratch.startsWith(root),'outputs outside checkout');
await mkdir(evidence,{recursive:true}); await mkdir(scratch,{recursive:true});
const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
assert.equal(git('merge-base',parent,'HEAD'),parent,'build on qualified stage');
const source = git('rev-parse','HEAD');
if (process.argv.includes('--policy')) {
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:path.join(root,'../sources/previous'),encoding:'utf8'}).trim(),previous);
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:path.join(root,'../sources/stage'),encoding:'utf8'}).trim(),parent);
  assert.equal(git('merge-base',previous,'HEAD'),previous,'retain the previous ownership and loading fixes');
  const authors = git('log',`${parent}..HEAD`,'--format=%an <%ae>|%cn <%ce>').split('\n').filter(Boolean);
  assert.ok(authors.length,'candidate committed');
  for (const author of authors) assert.equal(author,'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
  const allowed = ['web/app.js','web/build-pages.mjs','web/index.html','web/showcase.js','web/showcase-demo.js','web/style.css','web/test/showcase-takeover.mjs','web/test/showcase-layout.mjs','internal/cube/optimizer.go','internal/cube/ds_optimizer_wide_equivalence_test.go','internal/cfen/conversion.go','internal/cfen/ds_cfen_direct_structure_test.go','internal/cube/algorithms.go','internal/cube/ds_lookup_slice_ownership_test.go'];
  for (const file of git('diff','--name-only',parent).split('\n').filter(Boolean)) assert.ok(allowed.includes(file),file);
  const app = await readFile(path.join(root,'web/app.js'),'utf8');
  const original = execFileSync('git',['show',`${parent}:web/app.js`],{cwd:root,encoding:'utf8'});
  assert.equal(app.slice(app.indexOf('const $ ='),app.lastIndexOf('\n}')).trim(),original.slice(original.indexOf('const $ =')).trim(),'explorer input/queue/revision contract unchanged');
  const lock = JSON.parse(await readFile(path.join(root,'web/package-lock.json'))).packages;
  const dependencies = {};
  for (const name of ['esbuild','binaryen','playwright','playwright-core','three']) {
    const version = JSON.parse(await readFile(path.join(root,'web/node_modules',name,'package.json'))).version;
    assert.equal(version,lock[`node_modules/${name}`].version); dependencies[name] = version;
  }
  await access(process.env.CHROMIUM_PATH || chromium.executablePath());
  assert.ok(runtimeAssets.includes('showcase-demo.js'));
  const policy = {source,parent,previous,authors,dependencies,hostname:os.hostname(),isForge:os.hostname()==='forge',workers:1,goMaxProcs:process.env.GOMAXPROCS,
    decisions:'Headless, no dialogs. Preserve the qualified stage, existing renderer and explorer input queue. Fixed four-turn demo uses the existing real solver. Cached dependencies only; no installation, remote writes or privileged/kernel operations. No item list was added, so list volume/plan limits do not apply.',
    unmeasured:'Physical devices and broad performance.'};
  await writeFile(path.join(evidence,'takeover-policy.json'),JSON.stringify(policy,null,2)+'\n');
  console.log('PASS qualified ancestry, cached dependencies, author/committer identity, exact hostname, unchanged explorer input, headless decisions');
  process.exit(0);
}
const filesAt = async dir => new Map(await Promise.all((await readdir(dir)).map(async name => [name,await readFile(path.join(dir,name))])));
const assets = await readRuntimeAssets(path.join(root,'web'));
const withoutGuard = () => {
  const disabled = new Map(assets);
  const original = assets.get('showcase-demo.js').toString();
  const mutated = original.replace("ticket === generation && state !== 'user' && state !== 'failed'",'true');
  assert.notEqual(mutated,original,'negative control disables the exact ownership guard');
  disabled.set('showcase-demo.js',Buffer.from(mutated));return disabled;
};
if (process.argv.includes('--negative-control')) {
  const destination=path.join(scratch,'negative');
  await exportPages(withoutGuard(),destination);
  const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--stale-only'],{cwd:root,encoding:'utf8',env:{...process.env,CUBE_TAKEOVER_SITE:destination,CUBE_OWNERSHIP_NEGATIVE:'1'}});
  await writeFile(path.join(evidence,'negative-control.log'),`exit=${result.status}\n${result.stdout}${result.stderr}`);
  assert.notEqual(result.status,0,'disabled guard must fail');
  assert.match(result.stderr,/no stale demo (CFEN|history) commit/,'failure must be the stale-update assertion');
  assert.equal((await readRuntimeAssets(path.join(root,'web'))).get('showcase-demo.js').toString(),assets.get('showcase-demo.js').toString(),'source guard restored/intact');
  console.log('PASS negative control: isolated exported guard disabled, stale-update assertion failed, source guard intact');
  process.exit(0);
}
const dist = process.env.CUBE_TAKEOVER_SITE || path.join(root,'dist/web');
const files = await filesAt(dist);
await exportPages(process.env.CUBE_OWNERSHIP_NEGATIVE ? withoutGuard() : assets,path.join(scratch,'expected'));
const hashes = files => Object.fromEntries([...files].map(([name,data]) => [name,createHash('sha256').update(data).digest('hex')]));
assert.deepEqual(hashes(files),hashes(await filesAt(path.join(scratch,'expected'))),'exercise the exact same-source dist/web');
const bytes = measureReleaseBytes(files); checkReleaseBytes(bytes.bytes);
const version = JSON.parse(files.get('version.json')).version;
assert.ok(files.has(`showcase-demo.${version}.js`),'ownership module in fingerprinted graph');
for (const [name,data] of files) {
  if (!/\.(js|html|css)$/.test(name)) continue;
  for (const match of data.toString().matchAll(/\.\/([\w.-]+\.(?:js|html|css|svg|wasm|gz|txt))\b/g)) assert.ok(files.has(match[1]),`${name} references exported ${match[1]}`);
}
const server = http.createServer(async (req,res) => {
  try {
    const url = new URL(req.url,'http://localhost');
    const name = url.pathname.slice(1) || 'index.html'; assert.ok(!name.includes('..'));
    const data = files.get(name); assert.ok(data);
    res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.svg':'image/svg+xml'})[path.extname(name)] || 'application/octet-stream');res.end(data);
  } catch {res.writeHead(404);res.end();}
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const report = {source,parent,version,workers:1,bytes:bytes.bytes,cases:[],qualifiers:'Local cached Chromium; shallow fixed states; at most three real solves per case. No physical-device or broad performance measurement.'};
let browser;
const snapshot = page => page.evaluate(() => cubeShowcase.snapshot());
const idle = page => page.waitForFunction(() => window.cubeShowcase && !cubeShowcase.snapshot().pending && !cubeShowcase.snapshot().manualActive && cubeShowcase.snapshot().state);
const settle = async (page,before,label,ms = 900) => {
  await page.waitForTimeout(ms);
  const after = await snapshot(page);
  assert.equal(after.state.cfen,before.state.cfen,`${label}: no stale demo CFEN commit`);
  assert.deepEqual(after.history,before.history,`${label}: no stale demo history commit`);
};
async function session(width, options = {}) {
  const context = await browser.newContext({viewport:{width,height:width === 390 ? 844 : 900},serviceWorkers:'block',reducedMotion:options.reduced ? 'reduce' : 'no-preference'});
  const errors = [];
  await context.route('**/*',route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  context.on('page',page => {page.on('pageerror',error => errors.push(error.message));page.on('dialog',async dialog => {errors.push('unexpected dialog');await dialog.dismiss();});});
  // Run a real worker, delaying only delivery across its public message boundary.
  await context.addInitScript(({delayInitial, fail}) => {
    const NativeWorker = Worker;
    window.workerProbe = {sent:[],received:[]};
    window.Worker = class extends NativeWorker {
      requests = new Map(); callback = null;
      constructor(...args) {
        super(...args);
        super.addEventListener('message',event => {
          const handler = this.callback, request = this.requests.get(event.data.id);
          if (!event.data.type) window.workerProbe.received.push({request,data:event.data});
          const wait = event.data.type ? 0 : request?.op === 'state' && !request.moves ? delayInitial : request?.op === 'solve' ? 300 : 0;
          setTimeout(() => handler?.call(this,event),wait);
        });
      }
      set onmessage(fn) {this.callback = fn;} get onmessage() {return this.callback;}
      postMessage(message,...rest) {
        if (message.request?.op === 'state' && message.request.moves) message = {...message,request:{...message.request,moves:'R U'}};
        this.requests.set(message.id,message.request);window.workerProbe.sent.push(message.request);
        if (fail && message.request?.op === 'solve') { const handler=this.callback;setTimeout(() => handler?.({data:{id:message.id,revision:message.revision,ok:false,error:'Solver unavailable'}}),20);return; }
        super.postMessage(message,...rest);
      }
    };
  },{delayInitial:options.delayInitial ?? 50,fail:!!options.fail});
  const page = await context.newPage(); await page.goto(origin+'/solver.html');
  return {page,context,errors,width};
}
async function closeSession(s,label) {
  const counts = await s.page.evaluate(() => ({solves:workerProbe.sent.filter(r => r?.op === 'solve').length,requests:workerProbe.sent.length}));
  assert.ok(counts.solves <= 3,`${label}: at most three real solves`);assert.deepEqual(s.errors,[]);
  report.cases.push({width:s.width,label,...counts,snapshot:await snapshot(s.page)});
  await s.context.close(); console.log(`PASS ${s.width}: ${label} (${counts.solves} real solve requests)`);
}
async function midTakeover(width, keyboard = false) {
  const s = await session(width);const {page} = s;
  await page.waitForFunction(() => window.cubeShowcase?.snapshot().history.length >= 2 && document.querySelector('#status').textContent === 'Mixing…');
  await page.evaluate(keyboard => document.addEventListener(keyboard ? 'keydown' : 'click',() => {window.beforeTakeover=cubeShowcase.snapshot();},{once:true,capture:true}),keyboard);
  if (keyboard) await page.keyboard.press('r'); else await page.getByRole('button',{name:'Take control',exact:true}).click();
  await idle(page);const owned = await snapshot(page);
  const committed = await page.evaluate(() => beforeTakeover);
  assert.equal(owned.ownership.state,'user');
  if (keyboard) {assert.equal(owned.history.length,committed.history.length+1);assert.equal(owned.history.at(-1).move,'R');}
  else assert.deepEqual(owned.history,committed.history,'committed demo turns survive takeover');
  await settle(page,owned,'mid-playback takeover');
  await closeSession(s,keyboard ? 'keyboard mid-playback takeover' : 'mid-playback takeover');
}
async function pauseDuringLoading(width, reason) {
  const s = await session(width,{delayInitial:600});const {page} = s;
  await page.waitForFunction(() => window.workerProbe?.received.some(r => r.request?.op === 'state'));
  const loading = await snapshot(page);
  assert.equal(loading.state,null,'pause before delayed initial-state delivery');
  assert.equal(loading.pending,true);
  if (reason === 'reduced motion') await page.emulateMedia({reducedMotion:'reduce'});
  else await page.evaluate(() => {Object.defineProperty(document,'hidden',{configurable:true,get:() => true});document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForFunction(() => !cubeShowcase.snapshot().ownership.playing);
  await page.waitForTimeout(800);
  const initial = await snapshot(page);
  assert.ok(initial.state,`${reason} during loading renders the real initial state`);
  const real = await page.evaluate(() => workerProbe.received.find(r => r.request?.op === 'state').data.data.state);
  assert.deepEqual(initial.state,real,'render the real worker state');
  assert.equal(initial.state.solved,true);assert.deepEqual(initial.history,[{cfen:real.cfen,move:null}]);
  assert.equal(initial.ownership.state,'demo');assert.equal(initial.ownership.playing,false);
  assert.equal(initial.pending,false);assert.equal(initial.ownership.generation,loading.ownership.generation);
  const faces = await page.locator('[data-face]').evaluateAll(nodes => nodes.map(node => ({face:node.dataset.face,stickers:node.children.length})));
  assert.ok(faces.length > 0);
  for (const {face,stickers} of faces) assert.equal(stickers,real.faces[face].length,`${face} initial stickers render`);
  assert.equal(await page.locator('#demo-control').textContent(),'Play demo');
  if (reason === 'reduced motion') await page.emulateMedia({reducedMotion:'no-preference'});
  else await page.evaluate(() => {Object.defineProperty(document,'hidden',{configurable:true,get:() => false});document.dispatchEvent(new Event('visibilitychange'));});
  await settle(page,initial,`${reason} loading pause restored`);
  assert.equal((await snapshot(page)).ownership.playing,false);
  assert.deepEqual(await page.evaluate(() => workerProbe.sent.map(r => r.op)),['state'],'no automatic scramble or solve');
  await page.screenshot({path:path.join(evidence,`loading-${reason === 'reduced motion' ? 'reduced' : 'hidden'}-${width}.png`)});
  await closeSession(s,`${reason} during loading paints initial state without restart`);
}
try {
  browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader']});
  report.browser = browser.version();
  if (process.argv.includes('--stale-only')) {
    await midTakeover(390);
  } else if (process.argv.includes('--loading-only')) {
    for (const width of [390,1440]) for (const reason of ['reduced motion','hidden']) await pauseDuringLoading(width,reason);
  } else {
    for (const width of [390,1440]) {
      for (const reason of ['reduced motion','hidden']) await pauseDuringLoading(width,reason);
      for (const keyboard of [false,true]) {
        const s = await session(width,{delayInitial:600});const {page} = s;
        await page.waitForFunction(() => window.workerProbe?.received.some(r => r.request?.op === 'state'));
        assert.equal((await snapshot(page)).state,null,'take over before delayed readiness');
        if (keyboard) await page.keyboard.press('f'); else await page.getByRole('button',{name:'Take control',exact:true}).click();
        await idle(page);const owned = await snapshot(page);assert.equal(owned.ownership.state,'user');
        assert.equal(owned.history.length,keyboard ? 2 : 1);
        await settle(page,owned,'before readiness');
        await closeSession(s,keyboard ? 'keyboard before readiness' : 'takeover before readiness');
      }
      await midTakeover(width); await midTakeover(width,true);
      for (const keyboard of [false,true]) {
        const s = await session(width);const {page} = s;
        await page.waitForFunction(() => window.cubeShowcase?.snapshot().ownership.completed);
        assert.equal((await snapshot(page)).state.solved,true);
        if (keyboard) await page.keyboard.press('u');else await page.locator('[data-face="U"]').click();
        await idle(page);const owned = await snapshot(page);
        assert.equal(owned.ownership.state,'user');assert.equal(owned.state.solved,false);
        await settle(page,owned,'after completion');
        if (keyboard) await page.screenshot({path:path.join(evidence,`takeover-${width}.png`)});
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
        for (const selector of ['.playground','#size','#scramble','#solve','#demo-control','.code-link','.explore']) {
          const box = await page.locator(selector).boundingBox();
          assert.ok(box && box.y >= 0 && box.y+box.height <= (width===390?844:900),`${selector} visible`);
          if (selector !== '.playground') assert.ok(box.width >= 44 && box.height >= 44,`${selector} target`);
        }
        // A visitor's Solve is permanent ownership too; only Replay hands it back.
        await page.locator('#solve').click();await idle(page);assert.equal((await snapshot(page)).ownership.state,'user');
        await page.getByRole('button',{name:'Replay demo',exact:true}).click();
        await page.waitForFunction(() => cubeShowcase.snapshot().ownership.completed);
        assert.equal((await snapshot(page)).state.solved,true);
        await closeSession(s,`${keyboard ? 'keyboard' : 'pointer'} after completion, user Solve, explicit Replay`);
      }
      {
        const s=await session(width);const {page}=s;
        await page.waitForFunction(() => workerProbe.received.some(r => r.request?.op === 'solve'));
        await page.keyboard.press('b');await idle(page);const owned=await snapshot(page);
        assert.equal(owned.ownership.state,'user');
        await settle(page,owned,'delayed solve result');await closeSession(s,'takeover with delayed real solve result');
      }
      for (const action of ['scramble','solve','face']) {
        const s = await session(width);const {page} = s;
        await page.waitForFunction(() => window.cubeShowcase?.snapshot().history.length >= 2);
        await page.evaluate(() => document.addEventListener('click',() => {window.beforeAction=cubeShowcase.snapshot();},{once:true,capture:true}));
        if (action === 'face') await page.locator('[data-face="F"]').click();else await page.locator(`#${action}`).click();
        await idle(page);const owned=await snapshot(page);assert.equal(owned.ownership.state,'user');
        const before=await page.evaluate(() => beforeAction);
        assert.deepEqual(owned.history.slice(0,before.history.length),before.history,`${action} preserves committed history`);
        await settle(page,owned,`${action} takeover`);await closeSession(s,`${action} owns cube and preserves history`);
      }
      {
        const s = await session(width,{reduced:true});const {page} = s;await idle(page);
        const initial=await snapshot(page);assert.equal(initial.state.solved,true);assert.equal(initial.history.length,1);
        assert.equal(initial.ownership.playing,false);assert.equal(await page.locator('#demo-control').textContent(),'Play demo');
        await settle(page,initial,'reduced motion initial');
        await page.screenshot({path:path.join(evidence,`reduced-${width}.png`)});
        assert.equal(await page.evaluate(() => workerProbe.sent.filter(r => r.op === 'solve').length),0);
        await page.locator('#demo-control').click();await page.waitForFunction(() => cubeShowcase.snapshot().ownership.completed);
        await closeSession(s,'reduced motion initial state and explicit Play');
      }
      {
        const s = await session(width);const {page} = s;
        await page.waitForFunction(() => window.cubeShowcase?.snapshot().history.length >= 2);
        const before=await snapshot(page);
        await page.evaluate(() => {Object.defineProperty(document,'hidden',{configurable:true,get:() => true});document.dispatchEvent(new Event('visibilitychange'));});
        await settle(page,before,'hidden');
        await page.evaluate(() => {Object.defineProperty(document,'hidden',{configurable:true,get:() => false});document.dispatchEvent(new Event('visibilitychange'));});
        await settle(page,before,'restored');assert.equal((await snapshot(page)).ownership.playing,false);
        assert.equal(await page.locator('#demo-control').textContent(),'Play demo');
        await closeSession(s,'hide/restore pauses without restart');
      }
      {
        const s = await session(width,{fail:true});const {page} = s;
        await page.waitForFunction(() => window.cubeShowcase?.snapshot().ownership.state === 'failed');
        assert.equal(await page.locator('#demo-control').textContent(),'Replay demo');
        await page.keyboard.press('l');await idle(page);assert.equal((await snapshot(page)).ownership.state,'user');
        await closeSession(s,'failed demo permits visitor turn');
      }
    }
    // Preserve the explorer's existing keyboard queue and revision/session behavior.
    const s = await session(390,{reduced:true});const {page} = s;await idle(page);
    await page.locator('.explore').click();
    await page.waitForFunction(() => window.cubeExplorer?.snapshot().state && !document.querySelector('#reset').disabled);
    const initial=await page.evaluate(() => cubeExplorer.snapshot());
    await page.keyboard.press('r');await page.waitForFunction(n => cubeExplorer.snapshot().historyLength === n+1,initial.historyLength);
    await page.waitForFunction(() => !document.querySelector('#undo').disabled);await page.locator('#undo').click();
    assert.equal((await page.evaluate(() => cubeExplorer.snapshot())).state.cfen,initial.state.cfen);
    assert.deepEqual(s.errors,[]);await s.context.close();console.log('PASS explorer keyboard, history and undo retained');
  }
  await writeFile(path.join(evidence,process.argv.includes('--stale-only')?'stale-positive.json':process.argv.includes('--loading-only')?'loading.json':'takeover.json'),JSON.stringify(report,null,2)+'\n');
  console.log('PASS exported fingerprint graph and release byte budgets',JSON.stringify(bytes.bytes));
} finally {await browser?.close();await new Promise(resolve => server.close(resolve));}
