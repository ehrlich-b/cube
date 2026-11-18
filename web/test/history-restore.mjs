import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(new URL('../../',import.meta.url).pathname);
export async function historyAnimationRestore(page) {
 await page.evaluate(async()=>{
  const {ExplorerView}=await import('./explorer-view.js');
  if(!ExplorerView.prototype.observeHistoryState){
   ExplorerView.prototype.observeHistoryState=true;
   const drawGL=ExplorerView.prototype.drawGL;
   ExplorerView.prototype.drawGL=function(...args){window.historyInputView=this;return drawGL.apply(this,args);};
  }
 });
 await page.locator('#size').selectOption('3');
 await page.locator('#reset').click();
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.locator('#stage').focus();await page.keyboard.press('r');
 await page.waitForFunction(()=>!document.getElementById('reset').disabled);
 const snap=()=>page.evaluate(()=>{const s=cubeExplorer.snapshot();return {state:s.state,revision:s.revision,historyLength:s.historyLength,historyIndex:s.historyIndex,log:s.log};});
 const before=await snap();
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.waitForFunction(()=>historyInputView.reducedMotion===false);
 await page.locator('#speed').selectOption('460',{force:true});
 // Observe actual history rather than queue UI so this probe also reaches
 // the restore action in versions that have no visible queue counter.
 await page.evaluate(length=>{
  window.animationRestoreAttempts=[];
  window.animationRestoreObserver=new MutationObserver(()=>{
   const count=document.querySelectorAll('#move-log button').length;
   if(count<=length||count>=length+4)return;
   const button=document.querySelector('#move-log button[aria-label^="Restore move 0:"]');
   if(!button)return;
   const current=document.querySelector('#move-log button[aria-current="step"]');
   animationRestoreAttempts.push({disabled:button.disabled,current:current.textContent,length:count});
   if(!button.disabled)animationRestoreObserver.disconnect();
   button.click();
  });
  animationRestoreObserver.observe(document.getElementById('move-log'),{childList:true});
 },before.historyLength);
 await page.locator('#stage').focus();
 await page.evaluate(()=>{
  window.historyKeyTrace=[];
  window.recordHistoryKey=e=>historyKeyTrace.push({key:e.key,trusted:e.isTrusted,current:document.querySelector('#move-log button[aria-current="step"]').textContent});
  window.addEventListener('keydown',recordHistoryKey,true);
 });
 const cdp=await page.context().newCDPSession(page);
 try{
  await Promise.all(['f','l','b','u'].flatMap(key=>['keyDown','keyUp'].map(type=>cdp.send('Input.dispatchKeyEvent',{type,key,code:'Key'+key.toUpperCase(),windowsVirtualKeyCode:key.toUpperCase().charCodeAt(0)}))));
 }finally{await cdp.detach();}
 const keys=await page.evaluate(()=>{window.removeEventListener('keydown',recordHistoryKey,true);return historyKeyTrace;});
 assert.equal(keys.length,4);
 assert.ok(keys.every(e=>e.trusted&&e.current.startsWith(before.historyIndex+' ·')),'all trusted queued keys arrive during the first animation');
 // Four animations take at most 1840 ms; wait through the last pending turn
 // even on versions whose Reset button briefly enables between animations.
 await page.waitForTimeout(2200);
 await page.waitForFunction(()=>!document.getElementById('reset').disabled);
 const after=await snap(),attempts=await page.evaluate(()=>{animationRestoreObserver.disconnect();return animationRestoreAttempts;});
 console.log(JSON.stringify({probe:'restore during queued animations',beforeHistory:before.historyLength,afterHistory:after.historyLength,afterIndex:after.historyIndex,attempts}));
 assert.ok(attempts.length,'history restore attempted before queued animations finish');
 assert.ok(attempts.every(a=>a.disabled),'history restore stays disabled while turns remain pending');
 assert.equal(after.historyLength,before.historyLength+4,'queued animations preserve every committed history entry');
 assert.equal(after.historyIndex,after.historyLength-1);
 assert.deepEqual(after.log.states.slice(0,before.historyLength),before.log.states,'committed history prefix survives queued animation restore');
 return {before,after,attempts,keys};
}

export async function historyDragRestore(page) {
 await page.locator('#size').selectOption('20');
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.locator('#turn-layer').selectOption('10');
 await page.locator('#turn-width').selectOption('single');
 const snap=()=>page.evaluate(()=>{const s=cubeExplorer.snapshot();return {state:s.state,revision:s.revision,historyLength:s.historyLength,historyIndex:s.historyIndex,log:s.log};});
 await page.locator('#stage').focus();await page.keyboard.press('r');
 await page.waitForFunction(()=>!document.getElementById('reset').disabled);
 const before=await snap();
 // Try the same visible history action both during the animation and between
 // queued turns. A MutationObserver reaches the idle boundary before timers.
 await page.evaluate(()=>{
  window.restoreAttempts=[];
  window.restoreObserver=new MutationObserver(()=>{
   const queue=document.getElementById('turn-queue');
   if(!queue||!/(pending|queued)/.test(queue.textContent)||queue.textContent==='No turns queued')return;
   const button=document.querySelector('#move-log button[aria-label^="Restore move 0:"]');
   if(button){if(!button.disabled)restoreObserver.disconnect();restoreAttempts.push({queue:queue.textContent,disabled:button.disabled,index:cubeExplorer.snapshot().historyIndex});button.click();}
  });
  restoreObserver.observe(document.getElementById('move-log'),{childList:true});
 });
 await page.locator('#focus-grid').scrollIntoViewIfNeeded();
 const box=await page.locator('#focus-grid').boundingBox(),p={x:box.x+box.width/2,y:box.y+box.height/2};
 await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x,p.y-65,{steps:5});
 assert.equal(await page.locator('#stage').getAttribute('data-dragging'),'turn');
 for(let i=0;i<34;i++)await page.keyboard.press(['f','l','b'][i%3]);
 assert.equal(await page.locator('#turn-queue').count(),1,'bounded queue status exists');
 assert.match(await page.locator('#turn-queue').textContent(),/32 pending/,'bounded pending queue exists');
 await page.mouse.up();
 await page.waitForFunction(()=>!document.getElementById('reset').disabled&&document.getElementById('turn-queue').textContent==='No turns queued',null,{timeout:60000});
 const after=await snap(),attempts=await page.evaluate(()=>{restoreObserver.disconnect();return restoreAttempts;});
 assert.ok(attempts.length,'restore attempted while pending');
 assert.ok(attempts.every(a=>a.disabled),'restore remains disabled between turns');
 assert.equal(after.historyLength,before.historyLength+33,'all committed history survives pending restore attempts');
 assert.equal(after.historyIndex,after.historyLength-1);
 assert.deepEqual(after.log.states.slice(0,before.historyLength),before.log.states,'committed history prefix preserved');
 await page.locator('#move-log button').first().click();
 assert.equal((await snap()).historyLength,after.historyLength,'idle restore preserves redo states');
 return {before,after,attempts};
}

export async function historyRestore(page) {
 const animation=await historyAnimationRestore(page);
 const drag=await historyDragRestore(page);
 return {animation,drag};
}

if(process.argv[1]===new URL(import.meta.url).pathname){
 const browser=await chromium.launch({headless:true,args:['--no-sandbox'],executablePath:process.env.CHROMIUM_PATH});
 try{for(const [width,height] of [[390,844],[1440,900]]){
  const context=await browser.newContext({viewport:{width,height}}),page=await context.newPage();
  await context.route('http://cube.local/**',async route=>{
   const name=new URL(route.request().url()).pathname.slice(1);if(name.includes('/')||name.includes('..'))return route.fulfill({status:404});
   try{await route.fulfill({body:await readFile(path.join(root,'web',name)),contentType:({js:'text/javascript',wasm:'application/wasm',html:'text/html',css:'text/css'})[name.split('.').at(-1)]});}catch{await route.fulfill({status:404});}
  });
  await page.goto('http://cube.local/explorer.html');await page.waitForFunction(()=>!document.getElementById('reset').disabled);
  const record=process.env.HISTORY_ONLY==='animation'?await historyAnimationRestore(page):await historyRestore(page);
  if(process.env.EXPLORER_EVIDENCE){await mkdir(process.env.EXPLORER_EVIDENCE,{recursive:true});await writeFile(path.join(process.env.EXPLORER_EVIDENCE,`history-${width}.json`),JSON.stringify(record,null,2)+'\n');}
  console.log(`PASS ${width}x${height} pending history restore, full committed history and idle redo`);await context.close();
 }}finally{await browser.close();}
}
