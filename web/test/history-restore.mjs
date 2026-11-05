import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(new URL('../../',import.meta.url).pathname);
export async function historyRestore(page) {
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

if(process.argv[1]===new URL(import.meta.url).pathname){
 const browser=await chromium.launch({headless:true,args:['--no-sandbox'],executablePath:process.env.CHROMIUM_PATH});
 try{for(const [width,height] of [[390,844],[1440,900]]){
  const context=await browser.newContext({viewport:{width,height}}),page=await context.newPage();
  await context.route('http://cube.local/**',async route=>{
   const name=new URL(route.request().url()).pathname.slice(1);if(name.includes('/')||name.includes('..'))return route.fulfill({status:404});
   try{await route.fulfill({body:await readFile(path.join(root,'web',name)),contentType:({js:'text/javascript',wasm:'application/wasm',html:'text/html',css:'text/css'})[name.split('.').at(-1)]});}catch{await route.fulfill({status:404});}
  });
  await page.goto('http://cube.local/explorer.html');await page.waitForFunction(()=>!document.getElementById('reset').disabled);
  const record=await historyRestore(page);
  if(process.env.EXPLORER_EVIDENCE){await mkdir(process.env.EXPLORER_EVIDENCE,{recursive:true});await writeFile(path.join(process.env.EXPLORER_EVIDENCE,`history-${width}.json`),JSON.stringify(record,null,2)+'\n');}
  console.log(`PASS ${width}x${height} pending history restore, full committed history and idle redo`);await context.close();
 }}finally{await browser.close();}
}
