import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {execFileSync,spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {cases} from '../library-data.js';
import {exportPages,readRuntimeAssets} from '../build-pages.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const evidence=path.resolve(process.env.CUBE_LIBRARY_EVIDENCE||path.join(root,'../evidence'));
assert.ok(!evidence.startsWith(root),'evidence outside checkout');
await mkdir(evidence,{recursive:true});
const destination=path.join(root,'dist/web');
// Always test an export of the current sources, including stable /library.
await exportPages(await readRuntimeAssets(path.join(root,'web')),destination);
// Exercise the documented server, without supplying MIME types or route rules.
async function serve(directory){
 const child=spawn('python3',['-u','-m','http.server','0','--bind','127.0.0.1','--directory',directory],{stdio:['ignore','pipe','pipe']});
 child.stderr.resume();
 const close=async()=>{if(child.exitCode!==null||!child.pid)return;const done=new Promise(resolve=>child.once('exit',resolve));child.kill();await done;};
 try{
  const port=await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(Error('Static server startup timed out')),10000);
   child.once('error',error=>{clearTimeout(timeout);reject(error);});
   child.once('exit',code=>{clearTimeout(timeout);reject(Error(`Static server exited ${code}`));});
   let output='';child.stdout.on('data',data=>{output+=data;const match=output.match(/port (\d+)/);if(match){clearTimeout(timeout);resolve(Number(match[1]));}});
  });
  return {origin:`http://127.0.0.1:${port}/`,close};
 }catch(error){await close();throw error;}
}
const servers=[];
const report={head:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),cases:cases.length,viewports:[],qualifiers:'Local cached Chromium; engine state playback, no physical-device or animation performance claim.'};
let browser;
try{
 servers.push(await serve(destination));
 servers.push(await serve(path.dirname(destination)));
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
 for(const width of [390,1440]){
  const origin=width===390?servers[0].origin:`${servers[1].origin}web/`;
  const redirect=await fetch(`${origin}library`,{redirect:'manual'});
  assert.equal(redirect.status,301,'extensionless library redirects to its directory');
  assert.equal(redirect.headers.get('location'),'/'+(width===390?'':'web/')+'library/');
  for(const route of ['library','library/','library/index.html']){
   const response=await fetch(`${origin}${route}`);
   assert.equal(response.status,200);
   assert.match(response.headers.get('content-type'),/^text\/html\b/);
   assert.equal(await response.text(),await readFile(path.join(destination,'library/index.html'),'utf8'));
  }
  const page=await browser.newPage({viewport:{width,height:1000}});
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',async dialog=>{errors.push(`Unexpected dialog: ${dialog.message()}`);await dialog.dismiss();});
  await page.goto(origin);
  await page.locator('header a[href="./library"]').click();
  assert.equal(page.url(),`${origin}library/`,'landing link opens the library document');
  await page.waitForFunction(()=>document.querySelector('#player').getAttribute('aria-busy')==='false');
  const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${width}: no sideways scrolling`);
  assert.equal(await page.locator('.case').count(),12);
  assert.equal(await page.locator('#count').textContent(),'78 cases');
  assert.match(await page.locator('#more').textContent(),/\+66 more/);
  await fits();await page.screenshot({path:path.join(evidence,`library-${width}-limit.png`),fullPage:true});
  await page.locator('#kind').selectOption('OLL');
  assert.equal(await page.locator('#count').textContent(),'57 cases');
  await fits();await page.screenshot({path:path.join(evidence,`library-${width}-oll.png`),fullPage:true});
  await page.locator('#pattern').selectOption('Dot');
  assert.equal(await page.locator('#count').textContent(),'8 cases');
  for(const row of await page.locator('.case .pattern').allTextContents())assert.equal(row,'Dot');
  await page.locator('#search').fill('sune');assert.equal(await page.locator('.case').count(),0);
  await page.locator('#pattern').selectOption('');
  assert.ok(await page.locator('.case').count()>=2,'name filter');
  await page.locator('#search').fill('OLL-27');assert.equal(await page.locator('.case').count(),1);
  await page.locator('.case').click();assert.equal(await page.locator('#selected-id').textContent(),'OLL-27');
  await page.locator('#play').click(); // one tap already started playback; pause
  assert.equal(await page.locator('#play').textContent(),'Play');
  await page.locator('#restart').click();
  await fits();await page.screenshot({path:path.join(evidence,`library-${width}-one.png`),fullPage:true});
  const initial=await page.locator('#cube').getAttribute('data-cfen');
  await page.locator('#step').click();const stepped=await page.locator('#cube').getAttribute('data-cfen');assert.notEqual(initial,stepped);
  await page.locator('#back').click();assert.equal(await page.locator('#cube').getAttribute('data-cfen'),initial);
  await page.locator('#speed').selectOption('80');await page.locator('.case').click();
  await page.waitForFunction(()=>document.querySelector('#cube').dataset.solved==='true');
  assert.equal(await page.locator('#play').textContent(),'Replay');
  await page.locator('#restart').click();assert.equal(await page.locator('#cube').getAttribute('data-cfen'),initial);
  await page.locator('#search').fill('no such case');assert.equal(await page.locator('.case').count(),0);assert.equal(await page.locator('#empty').isVisible(),true);
  await fits();await page.screenshot({path:path.join(evidence,`library-${width}-zero.png`),fullPage:true});
  await page.locator('#search').fill('');await page.locator('#kind').selectOption('');
  while(await page.locator('#more').isVisible())await page.locator('#more').click();
  assert.equal(await page.locator('.case').count(),78);
  assert.equal(await page.locator('.case svg').count(),78);
  // The exact browser API replays every exported picture and algorithm.
  const wasm=await page.evaluate(cases=>{
   const api=req=>{const r=JSON.parse(globalThis.cubeAPI(JSON.stringify(req)));if(!r.ok)throw Error(r.error);return r.data;};
   return cases.map(c=>{
    const start=api({op:'state',cfen:c.cfen}).state;
    const tokens=api({op:'twist',moves:c.moves}).moves;
    const inverse=tokens.toReversed().map(m=>m.endsWith('2')?m:m.endsWith("'")?m.slice(0,-1):`${m}'`).join(' ');
    if(api({op:'state',moves:inverse}).state.cfen!==start.cfen)throw Error(`inverse ${c.id}`);
    const frames=api({op:'sequence',cfen:c.cfen,moves:c.moves}).frames;
    if(!frames.at(-1).solved)throw Error(`solve ${c.id}`);
    return {id:c.id,moves:tokens.length,inverse:true,solved:true};
   });
  },cases);
  for(const c of cases){
   await page.locator(`.case[data-id="${c.id}"]`).click();
   assert.equal(await page.locator('#selected-id').textContent(),c.id);
   assert.equal(await page.locator('#play').textContent(),'Pause',`${c.id}: one tap starts`);
   await page.locator('#restart').click();
   assert.equal(await page.locator('#cube').getAttribute('data-cfen'),c.cfen,`${c.id}: shown grip`);
  }
  // A mid-play selection cancels all stale frames, including a quick reset.
  await page.locator('.case[data-id="PLL-T"]').click();
  await page.locator('.case[data-id="OLL-27"]').click();await page.locator('#restart').click();
  await page.waitForTimeout(120);
  assert.equal(await page.locator('#position').textContent(),'0 / 7');
  assert.equal(await page.locator('#cube').getAttribute('data-cfen'),cases.find(c=>c.id==='OLL-27').cfen);
  await fits();
  await page.goto(`${origin}library#OLL-57`);await page.waitForFunction(()=>document.querySelector('#player').getAttribute('aria-busy')==='false');
  assert.equal(await page.locator('#selected-id').textContent(),'OLL-57');
  await page.locator('.brand').click();assert.equal(page.url(),origin,'library home link');
  assert.deepEqual(errors,[]);
  report.viewports.push({width,staticServer:'python3 -m http.server',mount:width===390?'/':'/web/',libraryMime:'text/html',landingNavigation:true,caseCount:78,wasm,filterStates:['all','OLL','Dot','name','1','0','limit'],playback:['one tap for all 78','step','back','speed','reset','selection cancellation','deep link'],overflow:false,dialogs:0});
  await page.close();console.log(`PASS ${width}px: 78 engine inverses, all case buttons, filters, playback, no overflow or dialogs`);
 }
 await writeFile(path.join(evidence,'library-browser.json'),JSON.stringify(report,null,2)+'\n');
}finally{await browser?.close();for(const server of servers)await server.close();}
