import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {access,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {exportPages,readRuntimeAssets,runtimeAssets} from '../build-pages.mjs';
import {experimentPresets,experimentDoor} from '../showcase-experiments.js';
import {PuzzleAdapter} from '../puzzle-adapter.js';
import {parseSession,showcaseReturn,rememberShowcase} from '../session.js';
const root=fileURLToPath(new URL('../../',import.meta.url));
const evidence=path.resolve(root,'../evidence');
await mkdir(evidence,{recursive:true});
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const parent='8ff9d09e2f99468a767bb400e44fe61a7f527df3';
const mode=process.argv[2]||'--browser';
const report={head:git('rev-parse','HEAD'),parent,hostname:os.hostname(),uid:process.getuid(),workers:1,cases:[]};
assert.equal(process.env.GOMAXPROCS,'2');
if(mode==='--portable') {
 const engine=({cfen})=>({state:{cfen,solved:false}});
 const original={version:1,size:3,history:[{cfen:'original',move:null,position:-1}],cursor:0,draft:'',scramble:'',base:'',sequence:null,showcase:{version:1,id:'original-demo'}};
 const experiment={...original,history:[{cfen:'experiment',move:null,position:-1}],showcase:{version:1,id:'experiment',returnID:'original-demo',returnSession:original}};
 const empty={getItem:()=>null};
 assert.deepEqual(parseSession(JSON.stringify(experiment),engine).data,experiment);
 assert.deepEqual(showcaseReturn(experiment,engine,empty),original,'fresh storage uses the portable original');
 assert.deepEqual(showcaseReturn(experiment,engine,{getItem:()=>{throw Error('denied');}}),original);
 const latest={...original,draft:'latest edit'};
 assert.deepEqual(showcaseReturn(experiment,engine,{getItem:()=>JSON.stringify(latest)}),latest,'same-tab edits take precedence');
 const quota={getItem:()=>JSON.stringify(original),setItem:()=>{throw Error('quota');}};
 rememberShowcase(latest,quota);
 assert.deepEqual(showcaseReturn(experiment,engine,quota),latest,'failed publications take precedence');
 const legacy=structuredClone(experiment);delete legacy.showcase.returnSession;
 assert.deepEqual(showcaseReturn(legacy,engine,empty),legacy,'older files can return their own puzzle without missing storage');
 for(const mutate of [
  d=>{d.showcase.returnSession.showcase.id='wrong';},
  d=>{d.showcase.returnSession.showcase.returnSession=original;},
  d=>{d.showcase.returnSession.history=[];},
  d=>{delete d.showcase.returnID;},
 ]) {
  const invalid=structuredClone(experiment);mutate(invalid);
  assert.throws(()=>parseSession(JSON.stringify(invalid),engine),/Invalid session file/);
 }
 await writeFile(path.join(evidence,'experiments-portable.json'),JSON.stringify({head:report.head,emptyStorage:true,deniedStorage:true,latestSnapshot:true,failedPublication:true,legacy:true,invalidSnapshotsRejected:4},null,2)+'\n');
 console.log('PASS portable return: empty/denied storage, latest and failed publications, legacy files, bounded validated snapshots');
 process.exit(0);
}
if(mode!=='--browser') {
 assert.ok(['--host','--ancestry','--policy','--identity','--headless'].includes(mode));
 assert.notEqual(report.uid,0); report.isForge=os.hostname()==='forge';
 assert.equal(git('merge-base',parent,'HEAD'),parent);
 assert.equal(git('branch','--show-current'),'codex/cube-experiment-doors-1105-20261109');
 assert.equal(git('diff',parent,'HEAD','--','cmd','internal','go.mod','go.sum'),'');
 for(const name of ['showcase-compare.js','showcase-inspector.js','showcase-demo.js','solve-receipt.js','worker.js','engine.js'])
  assert.equal(git('rev-parse',`${parent}:web/${name}`),git('rev-parse',`HEAD:web/${name}`));
 report.identities=git('log',`${parent}..HEAD`,'--format=%an <%ae>|%cn <%ce>').split('\n').filter(Boolean);
 assert.ok(report.identities.length);
 for(const value of report.identities)assert.equal(value,'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
 const lock=JSON.parse(await readFile(path.join(root,'web/package-lock.json'))).packages;
 for(const name of ['playwright','playwright-core','esbuild','binaryen','three'])
  assert.equal(JSON.parse(await readFile(path.join(root,`web/node_modules/${name}/package.json`))).version,lock[`node_modules/${name}`].version);
 await access(chromium.executablePath());
 assert.ok(runtimeAssets.includes('showcase-experiments.js'));
 report.preflight=JSON.parse(await readFile(path.join(evidence,'preflight.json')));
 for(const [name,hash] of Object.entries(report.preflight.runtimeHashes))
  assert.equal(createHash('sha256').update(await readFile(path.join(root,'web',name))).digest('hex'),hash);
 const source=await readFile(fileURLToPath(import.meta.url),'utf8');
 assert.ok(source.includes('headless:true')&&source.includes("errors.push('Unexpected dialog')"));
 await writeFile(path.join(evidence,`experiments${mode}.json`),JSON.stringify(report,null,2)+'\n');
 console.log(`PASS ${mode}: unprivileged host, dependency, locked cached tools, preserved engine, identity and headless policy`);
 process.exit(0);
}
const adapter=new PuzzleAdapter();
assert.deepEqual(experimentPresets.map(p=>experimentDoor(p,adapter.capabilitiesFor(p)).label),['Solve a 3x3','Turn a 20x20','Step into 4D (3^4)']);
for(const p of experimentPresets) {
 const caps=adapter.capabilitiesFor(p);
 assert.equal(experimentDoor(p,{...caps,state:false}).available,false);
 if(p.dimension===4)assert.equal(experimentDoor(p,{...caps,explorer:false}).available,false);
 const noSolve=experimentDoor(p,{...caps,solve:false});
 assert.equal(noSolve.available,p.action!=='solve');
 assert.ok(!noSolve.label.startsWith('Solve'));
}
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
await exportPages(await readRuntimeAssets(path.join(root,'web')),path.join(root,'../scratch/experiments-export'));
const hashes=fs=>Object.fromEntries([...fs].map(([n,b])=>[n,createHash('sha256').update(b).digest('hex')]));
assert.deepEqual(hashes(files),hashes(await filesAt(path.join(root,'../scratch/experiments-export'))));
const version=JSON.parse(files.get('version.json')).version; report.version=version;
for(const [n,b] of files)if(/\.(html|css|js)$/.test(n))for(const m of b.toString().matchAll(/((?:\.\.\/|\.\/)[\w.-]+\.(?:html|css|js|svg|wasm|gz|txt))\b/g))assert.ok(files.has(path.posix.join(path.posix.dirname(n),m[1])),`${n}: ${m[1]}`);
await writeFile(path.join(evidence,'experiments-graph.json'),JSON.stringify({head:report.head,version,hashes:hashes(files)},null,2)+'\n');
const probe=path.join(root,'../scratch/hyper-probe');
execFileSync('nice',['-n','10','go','build','-p','2','-o',probe,'./test/hyperprobe'],{cwd:root});
function oracle(p,moves) {
 if(p.dimension===4)return JSON.parse(execFileSync(probe,[],{input:JSON.stringify({size:p.size,moves})+'\n',encoding:'utf8'})).cfen;
 const expanded = execFileSync('python3',['-c',"import sys;sys.path.insert(0,'test');from explorer_coordinates import Coordinates;q=Coordinates(int(sys.argv[1]));print(q.cfen(q.replay(q.home,sys.argv[2])))",String(p.size),moves],{cwd:root,encoding:'utf8'}).trim();
 return expanded.replace(/[A-Z]+/g, word => word.replace(/(.)\1*/g, run => run[0]+(run.length>1?run.length:'')));
}
const server=http.createServer((req,res)=>{
 const n=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
 if(!files.has(n)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm'})[path.extname(n)]||'application/octet-stream');res.end(files.get(n));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const demoSnap=p=>p.evaluate(()=>cubeShowcase.snapshot());
const snap=p=>p.evaluate(()=>cubeExplorer.snapshot());
const idleDemo=p=>p.waitForFunction(()=>window.cubeShowcase?.snapshot().state&&!cubeShowcase.snapshot().pending&&!cubeShowcase.snapshot().manualActive);
const idle=p=>p.waitForFunction(()=>window.cubeExplorer?.snapshot().state&&!document.querySelector('#reset').disabled);
async function keyboard(page,selector) {
 for(let i=0;i<180;i++) {
  if(await page.locator(selector).evaluate(n=>n===document.activeElement)){await page.keyboard.press('Enter');return;}
  await page.keyboard.press('Tab');
 }
 assert.fail(`Keyboard could not reach ${selector}`);
}
let browser;
try {
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader']});
 report.browser=browser.version();
 for(const width of [390,1440]) {
  const context=await browser.newContext({viewport:{width,height:width===390?844:900},reducedMotion:'reduce',serviceWorkers:'block'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page=await context.newPage(),requests=[],errors=[];
  page.on('request',r=>requests.push(new URL(r.url()).pathname));page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',async d=>{errors.push('Unexpected dialog');await d.dismiss();});
  await page.goto(origin+'/solver.html');await idleDemo(page);
  const beforeRequests=[...requests];
  assert.equal(beforeRequests.filter(n=>n.endsWith('.gz')).length,0,'no tables before interaction');
  assert.equal(beforeRequests.filter(n=>/cube\.[a-f0-9]+\.wasm$/.test(n)).length,2,'demo and lesson engines');
  assert.equal(await page.locator('canvas').count(),0,'no shelf canvas');
  assert.equal(await page.locator('#experiments button').count(),3);
  // Edit the original so returning to a fresh solved cube cannot pass.
  await page.locator('#cube [data-face="R"]').press('Enter');await idleDemo(page);
  const original=(await demoSnap(page)).session;
  await page.locator('#experiments').screenshot({path:path.join(evidence,`experiments-${width}.png`)});
  const cases=[];
  for(const p of experimentPresets) {
   await page.locator('body').click({position:{x:2,y:2}});
   await keyboard(page,`[data-experiment="${p.id}"] button`);await idle(page);
   const opened=await snap(page),expected=oracle(p,p.moves);
   assert.equal(opened.state.cfen,expected,'preset validated by existing oracle');
   assert.equal(opened.state.size,p.size);assert.equal(opened.dimension,p.dimension);
   assert.notEqual(opened.session.showcase.id,original.showcase.id);
   assert.equal(opened.session.showcase.returnID,original.showcase.id);
   assert.deepEqual(opened.session.showcase.returnSession,original);
   const parsed=await page.evaluate(async v=>{
    const {parseSession}=await import(`./session.${v}.js`);
    return parseSession(JSON.stringify(cubeExplorer.snapshot().session),q=>JSON.parse(cubeAPI(JSON.stringify(q))).data).history.at(-1).cfen;
   },version);
   assert.equal(parsed,expected);
   const turn=p.dimension===4?'X-:YZ':'F';
   if(p.dimension===4)await page.locator(`[data-hyper-move="${turn}"]`).press('Enter');
   else {await page.locator('#stage').focus();await page.keyboard.press('f');}
   await page.waitForFunction(c=>cubeExplorer.snapshot().state.cfen!==c,expected);await idle(page);
   const turned=await snap(page);assert.equal(turned.state.cfen,oracle(p,p.moves+' '+turn));
   await page.locator('#undo').press('Enter');await idle(page);
   assert.equal((await snap(page)).state.cfen,expected);
   const downloadPromise=page.waitForEvent('download');
   await page.locator('#save-session').press('Enter');
   const saved=await readFile(await (await downloadPromise).path());
   assert.deepEqual(JSON.parse(saved).showcase.returnSession,original,'saved experiment carries the original');
   const portableCases=[];
   for(const transport of ['link','file',...(p.id==='solve-3'?['long-file']:[])]) {
    const fresh=await browser.newContext({viewport:{width,height:width===390?844:900},reducedMotion:'reduce',serviceWorkers:'block'});
    try {
     await fresh.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
     const visitor=await fresh.newPage();
     visitor.on('pageerror',e=>errors.push(e.message));
     visitor.on('dialog',async d=>{errors.push('Unexpected dialog');await d.dismiss();});
     let expectedOriginal=original;
     await visitor.goto(transport==='link'?page.url():`${origin}/explorer.${version}.html`);await idle(visitor);
     assert.equal(await visitor.evaluate(id=>sessionStorage.getItem(`cube-showcase-${id}`),original.showcase.id),null,'original is absent from fresh browser storage');
     if(transport!=='link') {
      const file=JSON.parse(saved);
      if(transport==='long-file') {
       expectedOriginal=structuredClone(original);expectedOriginal.draft='R '.repeat(4500);
       file.showcase.returnSession=expectedOriginal;
      }
      await visitor.locator('#session-file').setInputFiles({name:'cube-session.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(file))});
      await idle(visitor);
     }
     assert.equal((await snap(visitor)).state.cfen,expected);
     await keyboard(visitor,'header a[href*="demo-local"]');await idleDemo(visitor);
     assert.deepEqual((await demoSnap(visitor)).session,expectedOriginal,`${transport} returns the entire original without its tab storage`);
     portableCases.push({transport,originalAbsent:true,returnSessionEqual:true});
    } finally {await fresh.close();}
   }
   await keyboard(page,'header a[href*="demo-local"]');await idleDemo(page);
   assert.deepEqual((await demoSnap(page)).session,original,'return preserves original entire demo');
   await page.goBack();await idle(page);assert.equal((await snap(page)).state.cfen,expected);
   await page.goForward();await idleDemo(page);assert.deepEqual((await demoSnap(page)).session,original);
   cases.push({id:p.id,presetCFEN:expected,turn,turnedCFEN:turned.state.cfen,undo:true,keyboard:true,returnSessionEqual:true,history:true,portableCases});
  }
  // Exercise the same exported component with capability stubs and bounded long labels.
  const components=await page.evaluate(async v=>{
   const {createExperimentShelf,experimentPresets}=await import(`./showcase-experiments.${v}.js`);
   const {PuzzleAdapter}=await import(`./puzzle-adapter.${v}.js`);
   const a=new PuzzleAdapter(),root=document.querySelector('#experiments');let calls=0;
   createExperimentShelf(root,{capabilities:p=>({...a.capabilitiesFor(p),...(p.dimension===4?{state:false,twist:false}:{}),solve:false}),open:()=>{calls++;}});
   return {buttons:[...root.querySelectorAll('button')].map(n=>n.textContent),text:root.textContent,calls};
  },version);
  assert.equal(components.buttons.length,1);assert.match(components.buttons[0],/Turn a 20x20/);assert.match(components.text,/Unavailable in this build/);
  await page.locator('#experiments').screenshot({path:path.join(evidence,`experiments-unavailable-${width}.png`)});
  for(const count of [0,1,3,8]) {
   await page.evaluate(async ({v,count})=>{
    const {createExperimentShelf,experimentPresets}=await import(`./showcase-experiments.${v}.js`);
    createExperimentShelf(document.querySelector('#experiments'),{presets:Array.from({length:count},(_,i)=>({...experimentPresets[1],id:`long-${i}`,name:`a carefully chosen cube with a very long experiment name ${i}`})),capabilities:()=>({state:true,twist:true,explorer:true,solve:false}),open:()=>{}});
   },{v:version,count});
   assert.equal(await page.locator('#experiments li').count(),Math.min(count,3));
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(count>3)assert.match(await page.locator('#experiments').textContent(),/\+5 more/);
   await page.locator('#experiments').screenshot({path:path.join(evidence,`experiments-volume-${count}-${width}.png`)});
  }
  assert.equal(requests.filter(n=>n.endsWith('.gz')).length,0,'doors and turns never fetch solver tables');
  assert.deepEqual(errors,[]);
  report.cases.push({width,beforeInteraction:{count:beforeRequests.length,requests:beforeRequests,tables:0,canvases:0},totalRequests:requests.length,tables:0,realSolves:0,cases,components});
  await context.close();console.log(`PASS ${width}: three keyboard doors, oracle presets, turn/undo, exact original demo and Back/Forward, capability stubs, no tables`);
 }
 await writeFile(path.join(evidence,'experiments-browser.json'),JSON.stringify(report,null,2)+'\n');
} finally {await browser?.close();await new Promise(r=>server.close(r));}
