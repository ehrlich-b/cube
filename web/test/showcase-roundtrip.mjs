import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {access, mkdir, readFile, writeFile} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {exportPages, readRuntimeAssets, exportedFiles} from '../build-pages.mjs';
import {handoffHash, readHandoff, rememberShowcase, latestShowcase, parseSession} from '../session.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const evidence = path.resolve(root, '../evidence');
await mkdir(evidence, {recursive:true});
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8'}).trim();
const parent = '9d6d2f79ddb5421ac99fee9afe41fa8c6681c148';
const share = '6b01c89a2bf85c0ab4beb5ac10d66019cb95a90c';
const mode = process.argv[2] || '--browser';
const report = {head:git('rev-parse','HEAD'), parent, share, hostname:os.hostname(), uid:process.getuid(), workers:1, cases:[]};
if (mode === '--storage') {
  const old = {version:1,size:3,history:[{cfen:'old',move:null,position:-1}],cursor:0,draft:'',scramble:'',base:'',sequence:null,showcase:{version:1,id:'quota'}};
  const current = structuredClone(old); current.history[0].cfen = 'new';
  const engine = ({cfen}) => ({state:{cfen,solved:false}});
  let saved = JSON.stringify(old);
  const storage = {getItem:() => saved, setItem:(_key,value) => {saved=value;}};
  for (const surface of ['demo','explorer']) {
    const hash = handoffHash(current,surface,'http://localhost/',storage);
    assert.deepEqual(readHandoff(hash,engine,storage).data,current);
    const long = {...current,draft:'R '.repeat(4500)};
    const localHash = handoffHash(long,surface,'http://localhost/',storage);
    assert.match(localHash,surface === 'demo' ? /^#demo-local=/ : /^#handoff=/);
    assert.deepEqual(readHandoff(localHash,engine,storage).data,long);
    saved = JSON.stringify(old);
    const quota = {getItem:storage.getItem,setItem:() => {throw Error('quota');}};
    for (const draft of ['', 'R '.repeat(4500)]) {
      saved = JSON.stringify(old);
      assert.throws(() => handoffHash({...current,draft},surface,'http://localhost/',quota),/Save a session file.*return position could not be saved/);
      assert.deepEqual(JSON.parse(saved),old,'failed handoff cannot navigate to the stale readable snapshot');
      const newest = {...current,draft};
      newest.history = [{cfen:'deliberate edit',move:null,position:-1}];
      assert.equal(rememberShowcase(newest,quota),false);
      assert.deepEqual(latestShowcase(parseSession(JSON.stringify(old),engine),engine,quota).data,newest,'Back reads latest failed publication rather than obsolete origin');
      assert.deepEqual(readHandoff('#demo-local=quota',engine,quota).data,newest,'long local links read failed publication');
      quota.setItem = storage.setItem;
      assert.equal(rememberShowcase(current,quota),true);
      assert.deepEqual(latestShowcase(parseSession(JSON.stringify(old),engine),engine,quota).data,current,'successful recovery supersedes failed publication');
      quota.setItem = () => {throw Error('quota');};
    }
  }
  // Access to the storage property itself may be denied, before any method call.
  const denied = {configurable:true,get() {throw new DOMException('Storage denied','SecurityError');}};
  Object.defineProperty(globalThis,'sessionStorage',denied);
  assert.equal(rememberShowcase(current),false,'non-browser clients recover from a denied getter too');
  assert.deepEqual(latestShowcase(parseSession(JSON.stringify(old),engine),engine).data,current);
  globalThis.window = {name:'cube-showcase-fallback:other-app'};
  Object.defineProperty(window,'sessionStorage',denied);
  assert.equal(rememberShowcase(current),false);
  assert.deepEqual(latestShowcase(parseSession(JSON.stringify(old),engine),engine).data,current);
  assert.deepEqual(readHandoff('#demo-local=quota',engine).data,current);
  assert.throws(() => handoffHash(current,'demo','http://localhost/'),/Save a session file/);
  const restoredWindowName = window.name;
  delete globalThis.window; globalThis.window = {name:restoredWindowName};
  assert.deepEqual(readHandoff('#handoff=quota',engine).data,current,'denied getter fallback survives a fresh document');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:storage});
  assert.equal(rememberShowcase(current),true);
  assert.equal(window.name,'cube-showcase-fallback:other-app','recovery restores opaque prefixed window name');
  for (const name of ['cube-showcase-fallback:other-app','cube-showcase-fallback:null','cube-showcase-fallback:{"name":0,"snapshots":{}}']) {
    window.name=name;
    assert.equal(rememberShowcase(current),true,'unrelated malformed name cannot interrupt a successful save');
    assert.equal(window.name,name);
  }
  delete globalThis.window; delete globalThis.sessionStorage;
  await writeFile(path.join(evidence,'roundtrip-storage.json'),JSON.stringify({head:report.head,surfaces:['demo','explorer'],shortAndLong:true,staleSnapshotReadable:true,failedHandoffs:4,deniedStorageGetter:true,opaquePrefixedNames:true,freshDocumentRecovery:true},null,2)+'\n');
  console.log('PASS storage failure: denied getters, opaque window names, short and long handoffs, history fallback and recovery');
  process.exit(0);
}
if (['--host','--ancestry','--policy','--identity','--headless'].includes(mode)) {
  assert.equal(process.env.GOMAXPROCS, '2');
  report.isForge = os.hostname() === 'forge';
  assert.notEqual(process.getuid(), 0, 'ordinary unprivileged tests');
  for (const base of [parent,share]) assert.equal(git('merge-base',base,'HEAD'),base);
  assert.equal(git('branch','--show-current'),'codex/cube-explorer-roundtrip-1105-r11082142-20261109');
  assert.equal(git('merge-base','1ec25fd2730883db0c6091e12725f4c0335f1e06','HEAD'),'1ec25fd2730883db0c6091e12725f4c0335f1e06');
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:path.join(root,'../sources/previous'),encoding:'utf8'}).trim(),'1ec25fd2730883db0c6091e12725f4c0335f1e06');
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:path.join(root,'../sources/share'),encoding:'utf8'}).trim(),parent);
  for (const name of ['showcase-compare.js','showcase-inspector.js','showcase-demo.js','solve-receipt.js','worker.js','build-pages.mjs']) {
    assert.equal(git('rev-parse',`${share}:web/${name}`),git('rev-parse',`HEAD:web/${name}`),`preserve dependency ${name}`);
  }
  assert.equal(git('diff',share,'HEAD','--','cmd','internal','go.mod','go.sum'),'','cached runtime matches unchanged Go source');
  report.identities = git('log',`${parent}..HEAD`,'--format=%an <%ae>|%cn <%ce>').split('\n').filter(Boolean);
  assert.ok(report.identities.length);
  for (const identity of report.identities) assert.equal(identity,'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
  const lock = JSON.parse(await readFile(path.join(root,'web/package-lock.json'))).packages;
  report.dependencies = {};
  for (const name of ['playwright','playwright-core','esbuild','binaryen','three']) {
    const {version} = JSON.parse(await readFile(path.join(root,`web/node_modules/${name}/package.json`)));
    assert.equal(version,lock[`node_modules/${name}`].version); report.dependencies[name] = version;
  }
  await access(chromium.executablePath());
  report.decisions = JSON.parse(await readFile(path.join(evidence,'preflight.json')));
  const source = await readFile(fileURLToPath(import.meta.url),'utf8');
  assert.ok(source.includes('headless:true') && source.includes("errors.push('Unexpected dialog')"));
  await writeFile(path.join(evidence,`roundtrip${mode}.json`),JSON.stringify(report,null,2)+'\n');
  console.log(`PASS ${mode}: host, ancestry, cached locked tools, identities and headless decisions`);
  process.exit(0);
}
assert.equal(mode,'--browser');
const filesAt = async dir => new Map(await Promise.all((await exportedFiles(dir)).map(async name => [name,await readFile(path.join(dir,name))])));
const hashes = files => Object.fromEntries([...files].map(([name,bytes]) => [name,createHash('sha256').update(bytes).digest('hex')]));
const files = await filesAt(path.join(root,'dist/web'));
await exportPages(await readRuntimeAssets(path.join(root,'web')),path.join(root,'../scratch/roundtrip-export'));
assert.deepEqual(hashes(files),hashes(await filesAt(path.join(root,'../scratch/roundtrip-export'))),'exact source-bound dist/web');
const version = JSON.parse(files.get('version.json')).version; report.version = version;
for (const [name,bytes] of files) if (/\.(html|css|js)$/.test(name)) {
  for (const match of bytes.toString().matchAll(/\.\/([\w.-]+\.(?:html|css|js|svg|wasm|gz|txt))\b/g)) assert.ok(files.has(match[1]),`${name}: ${match[1]}`);
}
await writeFile(path.join(evidence,'roundtrip-graph.json'),JSON.stringify({head:report.head,version,hashes:hashes(files)},null,2)+'\n');
const server = http.createServer((req,res) => {
  const name = new URL(req.url,'http://localhost').pathname.slice(1) || 'index.html';
  if (!files.has(name)) {res.writeHead(404); res.end(); return;}
  res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm'})[path.extname(name)] || 'application/octet-stream');
  res.end(files.get(name));
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const explorer = `${origin}/explorer.${version}.html`;
const demoSnap = page => page.evaluate(() => cubeShowcase.snapshot());
const explorerSnap = page => page.evaluate(() => cubeExplorer.snapshot());
const idleDemo = page => page.waitForFunction(() => window.cubeShowcase?.snapshot().state && !cubeShowcase.snapshot().pending && !cubeShowcase.snapshot().manualActive);
const idleExplorer = page => page.waitForFunction(() => window.cubeExplorer?.snapshot().state && !document.querySelector('#reset').disabled);
const noOverflow = async page => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
async function openFile(page,data) {
  await page.locator('#session-file').setInputFiles({name:'cube-session.json',mimeType:'application/json',buffer:Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))});
  await idleExplorer(page);
}
function equalState(actual, expected, message) {
  assert.equal(actual.state.cfen,expected.history[expected.cursor].cfen,message);
  assert.deepEqual(actual.session,expected,`${message}: entire session, camera, receipt, cursor, no duplicated history`);
}
async function failSnapshotWrites(page, stale) {
  await page.evaluate(data => {
    sessionStorage.setItem(`cube-showcase-${data.showcase.id}`,JSON.stringify(data));
    window.roundtripSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {throw new DOMException('Fixture quota exceeded','QuotaExceededError');};
  },stale);
}
async function resumeSnapshotWrites(page) {
  await page.evaluate(() => {if (window.roundtripSetItem) Storage.prototype.setItem = roundtripSetItem;});
}
async function denySnapshotAccess(page) {
  await page.evaluate(() => {
    window.roundtripStorageDescriptor = Object.getOwnPropertyDescriptor(window,'sessionStorage');
    Object.defineProperty(window,'sessionStorage',{configurable:true,get() {throw new DOMException('Storage denied','SecurityError');}});
  });
}
async function resumeSnapshotAccess(page) {
  await page.evaluate(() => {
    if (window.roundtripStorageDescriptor) Object.defineProperty(window,'sessionStorage',roundtripStorageDescriptor);
  });
}
let browser;
try {
  browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader']});
  report.browser = browser.version();
  for (const viewport of [{width:390,height:844},{width:1440,height:900}]) {
    const context = await browser.newContext({viewport,reducedMotion:'reduce',serviceWorkers:'block'});
    let solves = 0, terminated = 0;
    await context.exposeBinding('roundtripSolve', () => {solves++;});
    await context.exposeBinding('roundtripTerminate', () => {terminated++;});
    await context.route('**/*',route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addInitScript(() => {
      const NativeWorker = Worker;
      window.roundtripProbe = {hold:false,release:null};
      window.Worker = class extends NativeWorker {
        callback = null;
        constructor(...args) {
          super(...args);
          super.addEventListener('message',({data}) => {
            if (!data.type && data.data?.receipt && roundtripProbe.hold) roundtripProbe.release = () => this.callback?.({data});
            else this.callback?.({data});
          });
        }
        set onmessage(fn) {this.callback = fn;} get onmessage() {return this.callback;}
        postMessage(message,...rest) {if (message.request?.op === 'solve') void roundtripSolve(); super.postMessage(message,...rest);}
        terminate() {void roundtripTerminate(); super.terminate();}
      };
    });
    const page = await context.newPage(), errors = []; page.setDefaultTimeout(20000);
    page.on('pageerror',error => {errors.push(error.message); console.log('PAGE ERROR',error.message);});
    page.on('dialog',async dialog => {errors.push('Unexpected dialog'); await dialog.dismiss();});
    await page.goto(origin+'/solver.html'); await idleDemo(page);
    await page.evaluate(() => {window.name = 'roundtrip-window';});
    assert.equal((await demoSnap(page)).session.sequence,null);
    await page.screenshot({path:path.join(evidence,`roundtrip-empty-${viewport.width}.png`)});
    for (const key of ['r','u']) {
      const before = (await demoSnap(page)).session.history.length;
      await page.keyboard.press(key); await page.waitForFunction(n => cubeShowcase.snapshot().session.history.length === n+1,before); await idleDemo(page);
    }
    await page.locator('#solve').click();
    await page.waitForFunction(() => !!cubeShowcase.snapshot().receipt); await idleDemo(page);
    await page.locator('#demo-cursor').fill('1'); await idleDemo(page);
    const before = await demoSnap(page), data = before.session;
    assert.equal(data.sequence.index,1); assert.equal(data.history[data.cursor].position,1);
    assert.equal(before.ownership.playing,false); assert.equal(data.receipt.moves.length,2);
    await noOverflow(page);
    await page.screenshot({path:path.join(evidence,`roundtrip-before-${viewport.width}.png`)});
    // A readable older snapshot must never override a failed outgoing save.
    const stale = structuredClone(data); stale.sequence=null; delete stale.receipt; stale.cursor=0;
    for (const entry of stale.history) entry.position=-1;
    assert.notEqual(stale.history[0].cfen,before.state.cfen);
    await failSnapshotWrites(page,stale);
    const demoURL = page.url();
    await page.locator('.explore').click();
    assert.equal(page.url(),demoURL,'failed save blocks Open explorer');
    equalState(await demoSnap(page),data,'failed Open explorer preserves active cube');
    assert.match(await page.locator('#handoff-note').textContent(),/Save a session file.*return position could not be saved/);
    assert.equal(await page.locator('#demo-save').isVisible(),true);
    const saveEvent = page.waitForEvent('download'); await page.locator('#demo-save').click();
    assert.deepEqual(JSON.parse(await readFile(await (await saveEvent).path(),'utf8')),data,'file fallback exports current cube');
    await page.screenshot({path:path.join(evidence,`roundtrip-save-failure-demo-${viewport.width}.png`)});
    await resumeSnapshotWrites(page);
    await page.locator('.explore').click(); await idleExplorer(page);
    assert.equal(await page.evaluate(() => window.name),'roundtrip-window','successful recovery preserves existing window name');
    equalState(await explorerSnap(page),data,'open explorer retains demo');
    // Give the camera a deliberate edit, then turn away from the chosen solution.
    await page.locator('#stage').focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowUp');
    const camera = (await explorerSnap(page)).session.explorer.camera;
    assert.notDeepEqual(camera,data.explorer.camera);
    await failSnapshotWrites(page,data);
    await page.keyboard.press('f');
    await page.waitForFunction(cfen => cubeExplorer.snapshot().state.cfen !== cfen,data.history[data.cursor].cfen); await idleExplorer(page);
    const edited = (await explorerSnap(page)).session;
    assert.equal(edited.history.length,data.history.length+1);
    assert.equal(edited.sequence,null); assert.equal(edited.receipt,undefined);
    assert.ok(edited.history.every(entry => entry.position === -1));
    assert.deepEqual(edited.explorer.camera,camera);
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem(`cube-showcase-${cubeExplorer.snapshot().session.showcase.id}`))).then(snapshot => snapshot.history[snapshot.cursor].cfen),data.history[data.cursor].cfen,'obsolete storage remains readable during failed edit');
    assert.match(await page.evaluate(() => window.name),/^cube-showcase-fallback:/,'failed edit has tab-scoped navigation fallback');
    const explorerURL = page.url();
    await page.getByText('Return to demo',{exact:true}).click();
    assert.equal(page.url(),explorerURL,'failed save blocks Return to demo');
    equalState(await explorerSnap(page),edited,'failed Return to demo preserves edit, camera and history');
    assert.match(await page.locator('#notice').textContent(),/Save a session file.*return position could not be saved/);
    const editedSaveEvent = page.waitForEvent('download'); await page.locator('#save-session').click();
    assert.deepEqual(JSON.parse(await readFile(await (await editedSaveEvent).path(),'utf8')),edited,'explorer file fallback exports latest edit');
    await page.locator('#notice').screenshot({path:path.join(evidence,`roundtrip-save-failure-explorer-${viewport.width}.png`)});
    await page.goBack(); await idleDemo(page);
    equalState(await demoSnap(page),edited,'browser Back bypasses failed Return but retains failed explorer edit');
    assert.equal((await demoSnap(page)).ownership.playing,false);
    await page.goForward(); await idleExplorer(page);
    equalState(await explorerSnap(page),edited,'Forward retains failed edit without duplicated undo');
    await resumeSnapshotWrites(page);
    await page.getByText('Return to demo',{exact:true}).click(); await idleDemo(page);
    equalState(await demoSnap(page),edited,'return keeps deliberate edit');
    assert.equal((await demoSnap(page)).ownership.playing,false);
    await noOverflow(page); await page.screenshot({path:path.join(evidence,`roundtrip-after-${viewport.width}.png`)});
    await page.goBack(); await idleExplorer(page); equalState(await explorerSnap(page),edited,'Back keeps newest cube');
    await page.locator('#undo').click();
    assert.equal((await explorerSnap(page)).state.cfen,data.history[data.cursor].cfen);
    assert.equal((await explorerSnap(page)).historyLength,edited.history.length);
    await page.locator('#redo').click(); equalState(await explorerSnap(page),edited,'one undo/redo retains history');
    // Browser traversal cancels a real pending solver; deliver its held reply only
    // after moving to the other surface, so it cannot replace the edited cube.
    await page.evaluate(() => {roundtripProbe.hold = true;});
    await page.locator('#solve').click(); await page.waitForFunction(() => !!roundtripProbe.release);
    await page.goForward(); await idleDemo(page); equalState(await demoSnap(page),edited,'Forward ignores stale solve');
    await page.goBack(); await idleExplorer(page);
    await page.evaluate(() => {roundtripProbe.release?.();});
    equalState(await explorerSnap(page),edited,'canceled response cannot commit');
    await page.goBack(); await idleDemo(page); equalState(await demoSnap(page),edited,'Back to original demo uses latest edit');
    await page.goForward(); await idleExplorer(page); equalState(await explorerSnap(page),edited,'Forward to original explorer keeps latest edit');
    // The existing file fallback carries a long session without truncation.
    let long = structuredClone(edited); long.draft = 'R '.repeat(4500);
    await openFile(page,long); equalState(await explorerSnap(page),long,'long file opened atomically');
    assert.ok(page.url().includes('#handoff='));
    const downloadEvent = page.waitForEvent('download'); await page.locator('#save-session').click();
    const download = await downloadEvent; const downloaded = JSON.parse(await readFile(await download.path(),'utf8'));
    assert.deepEqual(downloaded,long);
    await page.getByText('Return to demo',{exact:true}).click(); await idleDemo(page);
    assert.ok(page.url().includes('#demo-local=')); equalState(await demoSnap(page),long,'long return snapshot');
    await page.locator('.explore').click(); await idleExplorer(page); equalState(await explorerSnap(page),long,'long explorer snapshot');
    for (const bad of ['{', {...long,showcase:{version:99,id:'bad'}}, {...long,cursor:999}, {...long,explorer:{...long.explorer,camera:[Infinity,0]}}]) {
      await openFile(page,bad);
      assert.match(await page.locator('#notice').textContent(),/Invalid|JSON|Unexpected|Expected/);
      equalState(await explorerSnap(page),long,'malformed import retains active cube');
    }
    await denySnapshotAccess(page);
    await page.locator('#stage').focus(); await page.keyboard.press('f');
    await page.waitForFunction(cfen => cubeExplorer.snapshot().state.cfen !== cfen,long.history[long.cursor].cfen); await idleExplorer(page);
    long = (await explorerSnap(page)).session;
    assert.match(new URL(page.url()).hash,/^#handoff=/,'failed long publication retains recoverable identity');
    await page.reload(); await idleExplorer(page);
    equalState(await explorerSnap(page),long,'long denied-storage edit survives fresh document reload');
    // The showcase has the same publication failure risk as the explorer.
    await page.getByText('Return to demo',{exact:true}).click(); await idleDemo(page);
    await failSnapshotWrites(page,long);
    await page.keyboard.press('l');
    await page.waitForFunction(cfen => cubeShowcase.snapshot().state.cfen !== cfen,long.history[long.cursor].cfen); await idleDemo(page);
    const failedDemoEdit = (await demoSnap(page)).session;
    await page.goBack(); await idleExplorer(page);
    equalState(await explorerSnap(page),failedDemoEdit,'Back retains failed showcase publication');
    await page.goForward(); await idleDemo(page);
    equalState(await demoSnap(page),failedDemoEdit,'Forward retains failed showcase publication');
    assert.equal((await demoSnap(page)).ownership.playing,false);
    await resumeSnapshotWrites(page);
    await page.locator('.explore').click(); await idleExplorer(page);
    equalState(await explorerSnap(page),failedDemoEdit,'recovered save retains failed showcase edit');
    // A prefixed name from another app cannot interrupt either publisher.
    const opaqueName = 'cube-showcase-fallback:other-app';
    await page.evaluate(name => {window.name=name;},opaqueName);
    await page.locator('#stage').focus(); await page.keyboard.press('r');
    await page.waitForFunction(cfen => cubeExplorer.snapshot().state.cfen !== cfen,failedDemoEdit.history[failedDemoEdit.cursor].cfen); await idleExplorer(page);
    const namedEdit = (await explorerSnap(page)).session;
    assert.equal(await page.evaluate(() => window.name),opaqueName);
    await page.getByText('Return to demo',{exact:true}).click(); await idleDemo(page);
    equalState(await demoSnap(page),namedEdit,'opaque prefixed name allows successful publication');
    assert.equal(await page.evaluate(() => window.name),opaqueName);
    // Denying the getter exercises the real callers outside their own catches.
    await denySnapshotAccess(page);
    await page.keyboard.press('l');
    await page.waitForFunction(cfen => cubeShowcase.snapshot().state.cfen !== cfen,namedEdit.history[namedEdit.cursor].cfen); await idleDemo(page);
    const deniedDemoEdit = (await demoSnap(page)).session, deniedDemoURL = page.url();
    await page.locator('.explore').click();
    assert.equal(page.url(),deniedDemoURL,'denied getter blocks explicit handoff with file recovery');
    assert.match(await page.locator('#handoff-note').textContent(),/Save a session file/);
    await page.goBack(); await idleExplorer(page);
    equalState(await explorerSnap(page),deniedDemoEdit,'Back retains denied showcase publication');
    await denySnapshotAccess(page);
    await page.locator('#stage').focus(); await page.keyboard.press('f');
    await page.waitForFunction(cfen => cubeExplorer.snapshot().state.cfen !== cfen,deniedDemoEdit.history[deniedDemoEdit.cursor].cfen); await idleExplorer(page);
    const deniedExplorerEdit = (await explorerSnap(page)).session, deniedExplorerURL = page.url();
    await page.getByText('Return to demo',{exact:true}).click();
    assert.equal(page.url(),deniedExplorerURL);
    assert.match(await page.locator('#notice').textContent(),/Save a session file/);
    await page.goForward(); await idleDemo(page);
    equalState(await demoSnap(page),deniedExplorerEdit,'Forward retains denied explorer publication');
    await page.goBack(); await idleExplorer(page);
    equalState(await explorerSnap(page),deniedExplorerEdit,'Back keeps denied edits without duplicated history');
    await resumeSnapshotAccess(page);
    await page.getByText('Return to demo',{exact:true}).click(); await idleDemo(page);
    equalState(await demoSnap(page),deniedExplorerEdit,'recovered property access retains newest cube');
    assert.equal(await page.evaluate(() => window.name),opaqueName,'recovery restores opaque prefixed name');
    await page.locator('.explore').click(); await idleExplorer(page);
    // Realistic bounded log: long labels, 0/1 entries and the visible nine-entry limit.
    for (const count of [1,8,9,12]) {
      const fixture = structuredClone(edited);
      fixture.history = Array.from({length:count},() => ({cfen:edited.history[edited.cursor].cfen,move:null,position:-1})); fixture.cursor=count-1;
      fixture.explorer.labels = Array.from({length:count},(_,i) => `Step ${i}: carefully selected return position with a long demonstration label`);
      await openFile(page,fixture); await noOverflow(page);
      await page.locator('#move-log').screenshot({path:path.join(evidence,`roundtrip-log-${count}-${viewport.width}.png`)});
    }
    await openFile(page,long);
    // Unsupported demo capabilities use an Explore-only view, keeping the file.
    const unsupported = await page.evaluate(() => {
      const cfen=JSON.parse(cubeAPI(JSON.stringify({op:'state',size:8}))).data.state.cfen;
      const old=cubeExplorer.snapshot().session;
      return {version:1,size:8,history:[{cfen,move:null,position:-1}],cursor:0,draft:'',scramble:'',base:'',sequence:null,
        explorer:{seed:'long-return',labels:['Start'],camera:[-17,42]},showcase:old.showcase};
    });
    await openFile(page,unsupported);
    await page.getByText('Return to demo',{exact:true}).click(); await idleDemo(page);
    equalState(await demoSnap(page),unsupported,'unsupported snapshot retained');
    assert.equal((await demoSnap(page)).exploreOnly,true); assert.match(await page.locator('#handoff-note').textContent(),/Explore-only/);
    await page.screenshot({path:path.join(evidence,`roundtrip-explore-only-${viewport.width}.png`)});
    // A malformed demo fragment must not overwrite the active return snapshot.
    await page.evaluate(() => {location.hash = '#demo=%7B';});
    await page.waitForFunction(() => document.querySelector('#handoff-note').textContent.includes('kept'));
    equalState(await demoSnap(page),unsupported,'malformed demo retains snapshot');
    await page.locator('.explore').click(); await idleExplorer(page); equalState(await explorerSnap(page),unsupported,'explore-only roundtrip');
    // Four-dimensional files retain their original portable v2 envelope.
    await page.locator('#size').selectOption('h2');
    await page.waitForFunction(() => cubeExplorer.snapshot().dimension === 4);
    await idleExplorer(page);
    const hyper = (await explorerSnap(page)).session;
    await page.getByText('Return to demo',{exact:true}).click(); await idleDemo(page);
    assert.deepEqual((await demoSnap(page)).session,hyper);
    assert.equal((await demoSnap(page)).exploreOnly,true);
    await page.locator('.explore').click(); await idleExplorer(page);
    assert.deepEqual((await explorerSnap(page)).session,hyper);
    // A same-document history change must cancel an unfinished playback frame.
    await openFile(page,data);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.locator('#speed').selectOption('460');
    await page.locator('#step').click();
    const cancelTarget = structuredClone(edited); cancelTarget.showcase.id += '-cancel';
    await page.evaluate(source => {location.hash = '#session=' + encodeURIComponent(JSON.stringify(source));},cancelTarget);
    await page.waitForFunction(cfen => cubeExplorer.snapshot().state.cfen === cfen,edited.history[edited.cursor].cfen);
    await idleExplorer(page);
    // Wait for the browser's old animation, not for any additional solver work.
    await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'));
    equalState(await explorerSnap(page),cancelTarget,'stale playback frame cannot commit');
    // Switching puzzle capabilities while an endpoint is displayed must clear
    // that view against its old puzzle before adopting the new one.
    await page.emulateMedia({reducedMotion:'reduce'});
    await openFile(page,data);
    await page.getByText('Return to demo',{exact:true}).click(); await idleDemo(page);
    await page.locator('[data-inspect-before]').click();
    assert.equal((await demoSnap(page)).inspection.inspecting,'start');
    const inspectTarget = structuredClone(hyper); inspectTarget.showcase.id += '-inspect';
    await page.evaluate(source => {location.hash = '#demo=' + encodeURIComponent(JSON.stringify(source));},inspectTarget);
    await page.waitForFunction(id => cubeShowcase.snapshot().session.showcase.id === id,inspectTarget.showcase.id);
    assert.deepEqual((await demoSnap(page)).session,inspectTarget,'capability change retains portable 4D file');
    assert.equal((await demoSnap(page)).inspection.inspecting,null);
    assert.equal((await demoSnap(page)).inspection.receipt,null);
    assert.equal((await demoSnap(page)).exploreOnly,true);
    assert.equal(solves,2,'two real shallow solves per viewport'); assert.ok(terminated>0,'stale workers terminated'); assert.deepEqual(errors,[]);
    report.cases.push({viewport,before:data,after:edited,failedDemoEdit,deniedDemoEdit,deniedExplorerEdit,opaqueName,longFileBytes:Buffer.byteLength(JSON.stringify(downloaded)),unsupported,realSolves:solves,terminated,assertions:['CFEN','solution cursor and receipt','camera','entire session history equality on Back/Forward','no duplicated undo entries','canceled held worker response','long session/file fallback','atomic malformed input','Explore-only and 4D snapshots','canceled playback animation','readable stale snapshot with failed writes blocks both handoffs and preserves active cube','failed handoff exports latest session file','retry after storage recovery retains latest edit','browser Back/Forward retains failed publications from both surfaces','denied storage getters preserve both surfaces and long-session reload','malformed prefixed window names survive publication and recovery']});
    await context.close(); console.log(`PASS ${viewport.width}x${viewport.height}: lossless return, history, stale job, file fallback, malformed input and Explore-only`);
  }
  await writeFile(path.join(evidence,'roundtrip-browser.json'),JSON.stringify(report,null,2)+'\n');
} finally {await browser?.close(); await new Promise(resolve => server.close(resolve));}
