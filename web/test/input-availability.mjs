import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const root=path.resolve(new URL('../../',import.meta.url).pathname);
const idle=page=>page.waitForFunction(()=>!document.getElementById('reset').disabled);
const snapshot=page=>page.evaluate(()=>cubeExplorer.snapshot());

export async function manualDuringCompute(page) {
 await page.locator('#size').selectOption('3');
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.locator('#reset').click();
 await page.locator('[data-move="R"]').click();await idle(page);
 const records=[];
 for(const input of ['button','keyboard']){
  let release,requested;
  const held=new Promise(resolve=>{release=resolve;});
  const request=new Promise(resolve=>{requested=resolve;});
  const handler=async route=>{requested();await held;try{await route.continue();}catch{}};
  await page.route('**/worker.js',handler);
  try{
   const before=await snapshot(page);
   const expected=await page.evaluate(cfen=>JSON.parse(cubeAPI(JSON.stringify({op:'twist',cfen,moves:'F'}))).data.state,before.state.cfen);
   await page.locator('#solve').click();await request;
   assert.equal(await page.locator('#cancel-task').isVisible(),true,'real worker computation is active');
   assert.equal(await page.locator('[data-move="F"]').isEnabled(),true);
   if(input==='button')await page.locator('[data-move="F"]').click();
   else{await page.locator('#stage').focus();await page.keyboard.press('f');}
   const computing=await page.locator('#cancel-task').isVisible();
   assert.equal(computing,false,`${input} turn cancels pending computation`);
   await idle(page);
   const after=await snapshot(page);
   assert.deepEqual(after.state,expected,`${input} turn commits the requested move`);
   assert.equal(after.historyLength,before.historyLength+1);
   assert.equal(after.historyIndex,before.historyIndex+1);
   assert.deepEqual(after.log.states.slice(0,-1),before.log.states);
   records.push({input,before,after,computing});
  }finally{
   await page.evaluate(()=>cubeExplorer.cancel());release();
   await page.unroute('**/worker.js',handler);
  }
 }
 return records;
}

export async function historyDuringCompute(page, directions=['undo','redo']) {
 await page.locator('#size').selectOption('3');
 await page.emulateMedia({reducedMotion:'reduce'});
 const records=[];
 for(const direction of directions){
  await page.locator('#reset').click();
  for(const move of ['R','F']){await page.locator(`[data-move="${move}"]`).click();await idle(page);}
  if(direction==='redo')await page.locator('#undo').click();
  const before=await snapshot(page),target=before.historyIndex+(direction==='undo'?-1:1);
  let release,requested;
  const held=new Promise(resolve=>{release=resolve;});
  const request=new Promise(resolve=>{requested=resolve;});
  const handler=async route=>{requested();await held;try{await route.continue();}catch{}};
  await page.route('**/worker.js',handler);
  try{
   await page.locator('#solve').click();await request;
   assert.equal(await page.locator('#cancel-task').isVisible(),true,'real worker computation is active');
   assert.equal(await page.locator(`#${direction}`).isEnabled(),true);
   await page.locator(`#${direction}`).click();
   assert.equal(await page.locator('#cancel-task').isVisible(),false,`${direction} cancels pending computation`);
   await idle(page);
   const after=await snapshot(page);
   assert.equal(after.historyIndex,target,`${direction} restores the requested history entry`);
   assert.equal(after.state.cfen,before.log.states[target]);
   assert.equal(after.revision,before.revision+1,'history navigation commits exactly one state change');
   assert.equal(after.historyLength,before.historyLength,'navigation preserves all committed history');
   assert.deepEqual(after.log.states,before.log.states);
   assert.deepEqual(after.log.labels,before.log.labels);
   records.push({direction,before,after});
  }finally{
   await page.evaluate(()=>cubeExplorer.cancel());release();
   await page.unroute('**/worker.js',handler);
  }
 }
 return records;
}

export async function queuedPlayback(page) {
 await page.locator('#size').selectOption('20');
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.locator('#reset').click();
 await page.locator('#algorithm').fill('R U F L');await page.locator('#run-algorithm').click();
 await page.waitForFunction(()=>document.getElementById('progress').textContent==='4 / 4'&&!document.getElementById('reset').disabled);
 const before=await snapshot(page);
 // A canceled drag keeps the sequence, exposing the boundary before the
 // first queued manual turn starts.
 await page.locator('#scrubber').fill('0');await idle(page);
 const start=await snapshot(page);
 await page.locator('#focus-grid').scrollIntoViewIfNeeded();
 const box=await page.locator('#focus-grid').boundingBox(),point={x:box.x+box.width/2,y:box.y+box.height/2};
 await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x,point.y-65,{steps:5});
 await page.evaluate(()=>{
  window.playbackAttempts=[];
  window.playbackObserver=new MutationObserver(()=>{
   const queue=document.getElementById('turn-queue').textContent;
   if(!/\d+ turns? queued/.test(queue)||document.getElementById('stage').dataset.dragging)return;
   const button=document.getElementById('play');
   playbackAttempts.push({queue,disabled:button.disabled,progress:document.getElementById('progress').textContent});
   button.click();
  });
  playbackObserver.observe(document.getElementById('move-log'),{childList:true});
 });
 for(const key of ['f','l','b'])await page.keyboard.press(key);
 assert.match(await page.locator('#turn-queue').textContent(),/3 turns queued/);
 await page.mouse.move(point.x,point.y);await page.mouse.up();
 await page.waitForFunction(()=>playbackAttempts.length>0);
 const attempts=await page.evaluate(()=>{playbackObserver.disconnect();return playbackAttempts;});
 assert.ok(attempts.every(a=>a.disabled),'Play remains disabled between pending manual turns');
 await idle(page);
 const after=await snapshot(page);
 const expected=await page.evaluate(cfen=>JSON.parse(cubeAPI(JSON.stringify({op:'twist',cfen,moves:'F L B'}))).data.state,start.state.cfen);
 assert.deepEqual(after.state,expected,'every queued manual turn drains after the canceled drag');
 assert.equal(after.historyLength,start.historyIndex+4);
 assert.equal(await page.locator('#turn-queue').textContent(),'No turns queued');
 // Fresh playback, including Pause, remains available once manual work ends.
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.locator('#speed').selectOption('460',{force:true});
 // Long enough that a slow machine can't finish it before Pause is pressed.
 await page.locator('#algorithm').fill('U R F L B D '.repeat(8).trim());await page.locator('#run-algorithm').click();
 await page.waitForFunction(()=>document.getElementById('play').textContent==='Pause');
 assert.equal(await page.locator('#play').isEnabled(),true);
 await page.locator('#play').click();await idle(page);
 assert.equal(await page.locator('#play').textContent(),'Play');
 await page.locator('#speed').selectOption('70',{force:true});
 await page.locator('#play').click();
 await page.waitForFunction(()=>document.getElementById('progress').textContent==='48 / 48'&&!document.getElementById('reset').disabled);
 return {before,start,after,attempts};
}

if(process.argv[1]===new URL(import.meta.url).pathname){
 const server=createServer(async(req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname.slice(1)||'explorer.html';
  if(name.includes('/')||name.includes('..'))return res.writeHead(404).end();
  try{res.setHeader('Content-Type',({js:'text/javascript',html:'text/html',wasm:'application/wasm',css:'text/css'})[name.split('.').at(-1)]||'application/octet-stream');res.end(await readFile(path.join(root,'web',name)));}catch{res.writeHead(404).end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 try{for(const [width,height] of [[390,844],[1440,900]]){
  const page=await browser.newPage({viewport:{width,height}});
  await page.goto(`http://127.0.0.1:${server.address().port}/explorer.html`);await idle(page);
  if(!process.env.INPUT_ONLY||process.env.INPUT_ONLY==='compute'){await manualDuringCompute(page);console.log(`PASS ${width}x${height} button and keyboard cancel real pending worker and commit`);}
  if(!process.env.INPUT_ONLY||process.env.INPUT_ONLY.startsWith('history')){
   const directions=process.env.INPUT_ONLY?.startsWith('history-')?[process.env.INPUT_ONLY.slice(8)]:['undo','redo'];
   await historyDuringCompute(page,directions);console.log(`PASS ${width}x${height} ${directions.join('/')} cancel real pending worker and preserve history`);
  }
  if(!process.env.INPUT_ONLY||process.env.INPUT_ONLY==='playback'){await queuedPlayback(page);console.log(`PASS ${width}x${height} pending turns exclude Play; queue drains and fresh Play/Pause works`);}
  await page.close();
 }}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
}
