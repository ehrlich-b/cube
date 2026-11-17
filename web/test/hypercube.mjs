import {hyperInterruptions} from './input-interruptions.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
const root=path.resolve(new URL('../../',import.meta.url).pathname);
const out=path.resolve(process.env.HYPER_EVIDENCE||'../evidence/cube-explorer-p1');
assert.ok(!out.startsWith(root+'/'));await mkdir(path.join(out,'screenshots'),{recursive:true});
const temporary=process.env.TMPDIR ?? path.resolve(root,'../tmp');await mkdir(temporary,{recursive:true});process.env.TMPDIR=process.env.TMP=process.env.TEMP=temporary;
const source=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const site=path.resolve(process.env.HYPER_SITE||path.join(root,'dist/web'));
const version=JSON.parse(await readFile(path.join(site,'version.json'),'utf8')).version;
const requests=[],errors=[],checks=[],screens=[],matrix=[],lifecycle=[];
// The native bridge is qualified against the independent complex-coordinate oracle.
const probe=path.join(temporary,'hyper-browser-probe');
execFileSync('go',['build','-p','2','-o',probe,'./test/hyperprobe'],{cwd:root});
const expectedTurn=(before,token)=>JSON.parse(execFileSync(probe,[],{input:JSON.stringify({size:before.state.size,cfen:before.state.cfen,moves:token})+'\n',encoding:'utf8'}));
const identity=s=>({hash:s.state.hash,cfen:s.state.cfen,revision:s.revision,historyIndex:s.historyIndex,historyLength:s.historyLength});
const viewOnly=(before,after)=>{assert.deepEqual(identity(after),identity(before),'view operation preserves state, revision and history');assert.deepEqual(after.state,before.state);assert.deepEqual(after.log,before.log);};
async function prompt(page,pending,{stage=false}={}){
 const actual=await page.evaluate(()=>({pending:document.getElementById('plane-chooser').classList.contains('needs-choice'),text:document.getElementById('plane-prompt').textContent,connected:document.activeElement?.isConnected,focus:document.activeElement?.id,move:document.activeElement?.dataset.hyperMove}));
 assert.equal(actual.pending,pending,'pending chooser closes after completion or cancellation');
 assert.equal(actual.text,pending?'Choose the intended plane and direction.':'Choose a plane. The whole slice turns.','pending prompt wording follows chooser lifecycle');
 assert.ok(actual.connected,'focus remains connected');
 if(stage)assert.equal(actual.focus,'hyper-stage','commit/cancel returns focus to puzzle stage');
 if(pending)assert.ok(actual.move,'open chooser focuses a connected turn button');
 return actual;
}
async function enterChooser(page){
 await prompt(page,false,{stage:true});
 const before=await snap(page);await page.keyboard.press('Enter');await idle(page);
 viewOnly(before,await snap(page));await prompt(page,false);
 assert.equal(await page.locator('#hyper-twists button').first().evaluate(b=>b===document.activeElement),true,'Enter on stage focuses chooser without committing');
}
async function lifecycleCheck(page,context,width,n,modes=['mouse','touch']){
 const cdp=await context.newCDPSession(page);
 // Supplement trusted gestures with a cancel from a different pointer.
 const unrelatedCancel=()=>page.locator('#hyper-stage').dispatchEvent('pointercancel',{pointerId:9999,isPrimary:false,pointerType:'touch'});
 try{for(const mode of modes){
  await page.evaluate(()=>{
   const types=['touchstart','touchmove','touchend','touchcancel','pointerdown','pointerup','pointercancel'];
   if(window.lifecycleRecorder)for(const type of types)document.removeEventListener(type,window.lifecycleRecorder,true);
   window.lifecycleTrace=[];window.lifecycleSynthetic=[];window.lifecycleRecorder=e=>(e.pointerId===9999?lifecycleSynthetic:lifecycleTrace).push({type:e.type,isTrusted:e.isTrusted,pointerType:e.pointerType});
   for(const type of types)document.addEventListener(type,window.lifecycleRecorder,true);
  });
  await page.locator('#reset').click();await idle(page);await prompt(page,false);
  const drag=async(cancel=false)=>{
   await page.locator('[data-cell="0"]').click();await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
   const before=await snap(page);
   const point=await page.evaluate(()=>{
    const b=document.getElementById('hyper-stage').getBoundingClientRect(),s=cubeExplorer.snapshot();
    for(let y=Math.max(20,b.y+20);y<Math.min(innerHeight-35,b.bottom-35);y+=7)for(let x=b.x+20;x<b.right-35;x+=7){const id=hyperExplorer.pick(x,y);if(id!==null&&s.state.slots[id].cell!==s.hyperView.cell)return{x,y,cell:s.state.slots[id].cell};}
   });assert.ok(point,'drag picks a facet different from focused cell');
   if(mode==='mouse'){
    await page.mouse.move(point.x,point.y);await page.mouse.down();await unrelatedCancel();await page.mouse.move(point.x+25,point.y+15);
    if(cancel)await page.keyboard.press('Escape');await page.mouse.up();
   }else{
    for(const [type,dx,dy] of [['touchStart',0,0],['touchMove',25,15],[cancel?'touchCancel':'touchEnd',0,0]]){
     await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:['touchEnd','touchCancel'].includes(type)?[]:[{id:0,force:1,x:point.x+dx,y:point.y+dy}]});await page.waitForTimeout(80);if(type==='touchStart')await unrelatedCancel();
    }
   }
   const after=await snap(page);viewOnly(before,after);
   await prompt(page,!cancel);
   if(!cancel)assert.equal(after.hyperView.cell,point.cell,'drag itself selects the facet');
   return {before,point};
  };
  // Baseline reaches the commit assertion without Escape masking its residue.
  const {before,point}=await drag();const choice=page.locator('#hyper-twists button').nth(7),token=await choice.getAttribute('data-hyper-move');
  const pendingFile=`pending-${mode}-${width}-${n}.png`;await page.screenshot({path:path.join(out,'screenshots',pendingFile)});
  if(mode==='touch')await choice.tap();else await choice.press('Enter');
  const {after}=await committed(page,before,token);await prompt(page,false,{stage:true});
  await enterChooser(page);
  const doneFile=`completed-${mode}-${width}-${n}.png`;await page.screenshot({path:path.join(out,'screenshots',doneFile)});
  const navigation=await undoRedo(page,before,after,width);
  console.log(`lifecycle ${width}/${n}/${mode}: commit and navigation passed`);
  // An unrelated cancel must preserve a pending choice; a fresh background drag closes it.
  await drag();const backgroundBefore=await snap(page),focusedBefore=await prompt(page,true);
  await unrelatedCancel();viewOnly(backgroundBefore,await snap(page));
  assert.deepEqual(await prompt(page,true),focusedBefore,'unrelated pointer cancellation preserves pending prompt and focus');
  const background=await page.evaluate(()=>{
   const b=document.getElementById('hyper-stage').getBoundingClientRect();
   for(let y=Math.max(20,b.y+10);y<Math.min(innerHeight-35,b.bottom-35);y+=15)for(let x=b.x+10;x<b.right-35;x+=15)if(hyperExplorer.pick(x,y)===null)return{x,y};
  });assert.ok(background,'empty stage background is available');
  if(mode==='mouse'){
   await page.mouse.move(background.x,background.y);await page.mouse.down();await page.mouse.move(background.x+25,background.y+15);await page.mouse.up();
  }else{
   for(const [type,dx,dy] of [['touchStart',0,0],['touchMove',25,15],['touchEnd',0,0]]){
    await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{id:0,force:1,x:background.x+dx,y:background.y+dy}]});await page.waitForTimeout(80);
   }
  }
  viewOnly(backgroundBefore,await snap(page));assert.deepEqual((await snap(page)).hyperView,backgroundBefore.hyperView);await prompt(page,false);
  // Escape bubbles from the auto-focused choice. Retry and view changes do not turn.
  await drag();const pending=await snap(page);await page.keyboard.press('Escape');viewOnly(pending,await snap(page));await prompt(page,false,{stage:true});
  await enterChooser(page);
  const deliberate=page.locator('#hyper-twists button').nth(4),deliberateToken=await deliberate.getAttribute('data-hyper-move');
  await deliberate.focus();await page.keyboard.press('Enter');await committed(page,pending,deliberateToken);await prompt(page,false,{stage:true});
  await drag(true);await drag();const viewBefore=await snap(page);
  const focusedToken=await page.locator('#hyper-twists button').first().getAttribute('data-hyper-move');
  await page.evaluate(()=>{const slider=document.querySelector('[data-view-plane="XY"]');slider.value='0.22';slider.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal((await prompt(page,true)).move,focusedToken,'view refresh retains the focused plane/token');viewOnly(viewBefore,await snap(page));
  await page.locator('summary').filter({hasText:'Rotate the view'}).click();await page.locator('[data-view-plane="XY"]').fill('0.31');await page.locator('summary').filter({hasText:'Rotate the view'}).click();viewOnly(viewBefore,await snap(page));
  await page.locator('#hyper-twists button').nth(4).focus();await prompt(page,true);
  await page.keyboard.press('Escape');viewOnly(viewBefore,await snap(page));await prompt(page,false,{stage:true});
  const retry=await drag(),retryChoice=page.locator('#hyper-twists button').nth(6),retryToken=await retryChoice.getAttribute('data-hyper-move');
  if(mode==='touch')await retryChoice.tap();else await retryChoice.click();await committed(page,retry.before,retryToken);await prompt(page,false,{stage:true});
  // Pending prompts must close even when replacement restores identical state.
  for(const action of ['undo','redo','reset','size','session']){
   if(action==='redo'&&(await snap(page)).historyIndex>0){await page.locator('#undo').click();await idle(page);}
   if(action==='undo'&&(await snap(page)).historyIndex===0){const b=await snap(page),t=await page.locator('#hyper-twists button').first().getAttribute('data-hyper-move');await page.locator('#hyper-twists button').first().click();await committed(page,b,t);}
   const session=new URL(page.url()).hash.slice(1),data=new URLSearchParams(session).get('session');
   const {before:original}=await drag();
   if(action==='size'){await page.locator('#size').selectOption('3');await idle(page);await prompt(page,false);await page.locator('#size').selectOption('h'+n);await idle(page);}
   else if(action==='session'){await page.locator('#session-file').setInputFiles({name:'same-session.json',mimeType:'application/json',buffer:Buffer.from(data)});await idle(page);const restored=await snap(page);assert.deepEqual(restored.state,original.state);assert.deepEqual(restored.log,original.log);}
   else{await page.locator('#'+action).click();await idle(page);const actual=await snap(page);if(action==='undo'||action==='redo'){assert.equal(actual.historyIndex,original.historyIndex+(action==='undo'?-1:1));assert.deepEqual(actual.log.states,original.log.states);assert.equal(actual.revision,original.revision+1);}else{assert.equal(actual.historyIndex,0);assert.equal(actual.historyLength,1);assert.ok(actual.state.solved);}}
   await prompt(page,false);console.log(`lifecycle ${width}/${n}/${mode}: ${action} passed`);
  }
  const hashes=[];for(const file of [pendingFile,doneFile])hashes.push({file:'screenshots/'+file,sha256:createHash('sha256').update(await readFile(path.join(out,'screenshots',file))).digest('hex')});
  const events=await page.evaluate(()=>lifecycleTrace);assert.ok(events.length&&events.every(e=>e.isTrusted));
  const syntheticEvents=await page.evaluate(()=>lifecycleSynthetic);assert.ok(syntheticEvents.length&&syntheticEvents.every(e=>!e.isTrusted));
  if(mode==='touch')for(const type of ['touchstart','touchmove','touchend','touchcancel','pointercancel'])assert.ok(events.some(e=>e.type===type&&e.isTrusted),`trusted lifecycle ${type}`);
  lifecycle.push({width,size:n,mode,events,syntheticEvents,touchCapable:await page.evaluate(()=>navigator.maxTouchPoints>0),point,token,before:identity(before),after:identity(after),navigation,checks:['commit','Enter after commit and cancel only focuses chooser','deliberate keyboard token','background drag clears prompt','unrelated pointer cancellation preserves chooser and active drag','Escape from chooser','cancel and retry','view only','undo','redo','reset','size to 3D and back','identical session replacement'],screenshots:hashes});
 }}finally{await cdp.detach();}
}
// Trusted browser keydowns repeat the same physical Enter until keyup.
const heldCases=[],heldFailures=[];
async function heldEnterCheck(page,context,width,n){
 const events=[];
 const binding='recordHeldKey'+n;
 await page.exposeFunction(binding,event=>events.push(event));
 await page.evaluate(binding=>{
  for(const type of ['keydown','keyup'])document.addEventListener(type,e=>{
   if(e.key==='Enter'||e.key==='Escape')queueMicrotask(()=>window[binding]({type,key:e.key,repeat:e.repeat,isTrusted:e.isTrusted,prevented:e.defaultPrevented,target:e.target.id||e.target.dataset.hyperMove,focus:document.activeElement.id||document.activeElement.dataset.hyperMove}));
  });
 },binding);
 const held=async()=>{for(let i=0;i<5;i++){await page.waitForTimeout(100);await page.keyboard.down('Enter');}await idle(page);};
 for(const start of ['selected','stage']){
  const record={width,size:n,start,events:[],screenshots:[]},eventStart=events.length;
  try{
   await page.locator('#reset').click();await idle(page);
   await page.locator('[data-cell="3"]').click();
   await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
   const p=await page.evaluate(()=>{
    const b=document.getElementById('hyper-stage').getBoundingClientRect(),s=cubeExplorer.snapshot();
    for(let y=Math.max(20,b.y+20);y<Math.min(innerHeight-35,b.bottom-35);y+=9)for(let x=b.x+20;x<b.right-35;x+=9){const id=hyperExplorer.pick(x,y);if(id!==null&&s.state.slots[id].cell===3)return{x,y};}
   });assert.ok(p,'Y+ facet is visible');
   await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x+25,p.y+15);await page.mouse.up();await prompt(page,true);
   const choice=page.locator('#hyper-twists button').nth(4),token=await choice.getAttribute('data-hyper-move');
   assert.equal(token,"Y+:XW'");record.token=token;record.before=await snap(page);record.expected=expectedTurn(record.before,token);
   if(start==='stage'){await page.keyboard.press('Escape');await prompt(page,false,{stage:true});}
   else await choice.focus();
   const screenshot=async(label)=>{
    const file=`held-${width}-${n}-${start}-${label}.png`;await page.screenshot({path:path.join(out,'screenshots',file)});
    record.screenshots.push({file:'screenshots/'+file,sha256:createHash('sha256').update(await readFile(path.join(out,'screenshots',file))).digest('hex')});
   };
   await screenshot('before');
   await page.keyboard.down('Enter');await held();
   if(start==='stage'){
    record.stageHeld=await snap(page);viewOnly(record.before,record.stageHeld);
    // Even a newly focused non-first choice cannot activate while Enter is held.
    await choice.focus();await held();viewOnly(record.before,await snap(page));
    await page.keyboard.up('Enter');await page.keyboard.down('Enter');await held();
   }
   record.after=await snap(page);await screenshot('after');
   await page.keyboard.up('Enter');
   await committed(page,record.before,token);await prompt(page,false,{stage:true});
   assert.deepEqual(record.after.state,record.expected,'held Enter applies only the selected native turn');
   // A fresh press focuses the chooser; a separate fresh press commits its selected token.
   await enterChooser(page);const beforeSecond=await snap(page);
   await choice.focus();await page.keyboard.down('Enter');await held();await page.keyboard.up('Enter');
   const second=await committed(page,beforeSecond,token);record.repress={before:beforeSecond,after:second.after,expected:second.expected};
   // Escape while held closes a pending chooser; repeats must not reopen it.
   await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x+25,p.y+15);await page.mouse.up();await prompt(page,true);
   const beforeEscape=await snap(page);await page.locator('#hyper-stage').focus();
   await page.keyboard.down('Enter');await page.keyboard.press('Escape');await held();
   viewOnly(beforeEscape,await snap(page));await page.keyboard.up('Enter');
   await prompt(page,false,{stage:true});await enterChooser(page);
   record.escape={before:beforeEscape,after:await snap(page)};
   // Replacement while Enter is down cannot begin another commit cycle.
   for(const action of ['reset','size','session']){
    await page.locator('#hyper-stage').focus();await page.keyboard.down('Enter');
    const session=await page.evaluate(()=>new URLSearchParams(location.hash.slice(1)).get('session'));
    if(action==='reset')await page.locator('#reset').click();
    if(action==='size'){await page.locator('#size').selectOption('3');await idle(page);await page.locator('#size').selectOption('h'+n);await page.waitForFunction(n=>cubeExplorer.snapshot().state?.dimension===4&&cubeExplorer.snapshot().state?.size===n,n);}
    if(action==='session')await page.locator('#session-file').setInputFiles({name:'held-session.json',mimeType:'application/json',buffer:Buffer.from(session)});
    await idle(page);await prompt(page,false);await page.locator('#hyper-stage').focus();const before=await snap(page);
    await held();const after=await snap(page);viewOnly(before,after);await page.keyboard.up('Enter');
    (record.replacements??=[]).push({action,before,after});
   }
   // Trusted touch still works after keyboard use, in a separate desktop touch context.
   const touchContext=width===1440?await browser.newContext({viewport:{width,height:900},hasTouch:true,reducedMotion:'reduce'}):context;
   const touchPage=width===1440?await touchContext.newPage():page;
   try{
    if(width===1440){await touchPage.goto(base);await idle(touchPage);await touchPage.locator('#size').selectOption('h'+n);await touchPage.waitForFunction(n=>cubeExplorer.snapshot().state?.dimension===4&&cubeExplorer.snapshot().state?.size===n,n);await idle(touchPage);}
    const before=await snap(touchPage),b=touchPage.locator('#hyper-twists button').nth(4),t=await b.getAttribute('data-hyper-move');
    await b.tap();record.touchRetry={before,...await committed(touchPage,before,t),token:t};
   }finally{if(width===1440)await touchContext.close();}
   record.status='passed';
  }catch(error){
   record.failureState=await snap(page);record.after??=record.failureState;record.status='failed';record.error=String(error);
   const file=`held-${width}-${n}-${start}-failure.png`;await page.screenshot({path:path.join(out,'screenshots',file),fullPage:true});
   record.screenshots.push({file:'screenshots/'+file,sha256:createHash('sha256').update(await readFile(path.join(out,'screenshots',file))).digest('hex')});
   heldFailures.push(`${width}/${n}/${start}: ${error}`);
  }finally{
   await page.keyboard.up('Enter');await page.waitForTimeout(30);record.events=events.slice(eventStart);
   assert.ok(record.events.some(e=>e.key==='Enter'&&e.repeat&&e.isTrusted),'real repeated Enter events recorded');
   if(record.status==='passed')assert.ok(record.events.filter(e=>e.key==='Enter'&&e.type==='keydown'&&e.repeat).every(e=>e.prevented),'all repeated Enter keydowns prevent default activation');
   heldCases.push(record);await writeFile(path.join(out,'held-enter.json'),JSON.stringify({source,cases:heldCases},null,2)+'\n');
  }
 }
}

async function activate(page,button,width){if(width===390)await button.tap();else await button.click();}
async function committed(page,before,token){
 await page.waitForFunction(index=>cubeExplorer.snapshot().historyIndex>index,before.historyIndex);
 await idle(page);const after=await snap(page),expected=expectedTurn(before,token);
 assert.deepEqual(after.state,expected,`native/oracle state for ${token}`);
 assert.notEqual(after.state.hash,before.state.hash);
 assert.equal(after.revision,before.revision+1,'one state revision per deliberate move');
 assert.equal(after.historyIndex,before.historyIndex+1,'one history index per deliberate move');
 assert.equal(after.historyLength,before.historyIndex+2,'one history entry per deliberate move');
 assert.deepEqual(after.log.states.slice(0,-1),before.log.states.slice(0,before.historyIndex+1));
 assert.equal(after.log.labels.at(-1),token);
 await prompt(page,false);
 return {after,expected};
}
async function undoRedo(page,before,after,width){
 await activate(page,page.locator('#undo'),width);await page.waitForFunction(index=>cubeExplorer.snapshot().historyIndex===index,before.historyIndex);await idle(page);let actual=await snap(page);
 assert.deepEqual(actual.state,before.state);assert.equal(actual.historyIndex,before.historyIndex);assert.equal(actual.historyLength,after.historyLength);assert.equal(actual.revision,after.revision+1);assert.deepEqual(actual.log.states,after.log.states);const undo=identity(actual);
 await activate(page,page.locator('#redo'),width);await page.waitForFunction(index=>cubeExplorer.snapshot().historyIndex===index,after.historyIndex);await idle(page);actual=await snap(page);
 assert.deepEqual(actual.state,after.state);assert.equal(actual.historyIndex,after.historyIndex);assert.equal(actual.historyLength,after.historyLength);assert.equal(actual.revision,after.revision+2);assert.deepEqual(actual.log,after.log);
 await prompt(page,false);
 return {undo,redo:identity(actual)};
}
async function record(page,data){
 const file=`case-${matrix.length}-${data.width}-${data.size}.png`,target=path.join(out,'screenshots',file);
 await page.screenshot({path:target});
 matrix.push({measurement:'browser emulation',...data,screenshot:{file:'screenshots/'+file,sha256:createHash('sha256').update(await readFile(target)).digest('hex')}});
}
async function savedSession(page){
 const pending=page.waitForEvent('download');await page.locator('#save-session').click();
 const stream=await (await pending).createReadStream(),chunks=[];
 for await(const chunk of stream)chunks.push(chunk);
 return Buffer.concat(chunks);
}
async function playbackState(page,reload=false){
 return page.evaluate(reload=>{
  const capture=()=>({state:cubeExplorer.snapshot().state,log:cubeExplorer.snapshot().log,
  historyIndex:cubeExplorer.snapshot().historyIndex,progress:document.querySelector('#progress').textContent,
  visible:!document.querySelector('#playback').hidden,index:document.querySelector('#scrubber').value,
  max:document.querySelector('#scrubber').max,checkpoints:document.querySelector('#checkpoints').innerHTML,
  checkpoint:document.querySelector('#checkpoint-state').hidden?null:document.querySelector('#checkpoint-state').textContent});
  const saved=capture();
  if(reload){
   // Navigation may allow one more frame; observe the final committed position.
   addEventListener('pagehide',()=>sessionStorage.setItem('playback-reload-expected',JSON.stringify(capture())),{once:true});
   location.reload();
  }
  return saved;
 },reload);
}
async function reloadDuringPlayback(page,{playing=false}={}){
 const start=playing?0:Number(await page.locator('#scrubber').inputValue());
 if(!playing)await page.locator('#play').click();
 await page.waitForFunction(start=>{
  const index=Number(document.querySelector('#scrubber').value),max=Number(document.querySelector('#scrubber').max);
  return index>start&&index<max&&document.querySelector('#play').textContent==='Pause';
 },start);
 // Reload without pausing: a pause handler could save and conceal the regression.
 await Promise.all([page.waitForEvent('load'),playbackState(page,true)]);
 await idle(page);
 const before=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('playback-reload-expected')));
 assert.ok(Number(before.index)>start&&Number(before.index)<Number(before.max),'reload interrupts active playback');
 assert.deepEqual(await playbackState(page),before,'reload during Play preserves committed state, history, cursor and checkpoints');
 assert.equal(await page.locator('#play').textContent(),'Play','restored playback waits for Play');
 return {from:start,restored:Number(before.index),total:Number(before.max),historyIndex:before.historyIndex};
}
async function roundTripPlayback(page,context,{share=false}={}){
 const before=await playbackState(page),bytes=await savedSession(page),data=JSON.parse(bytes);
 assert.ok(data.sequence,'prepared playback is saved');
 assert.equal(data.sequence.index,Number(before.index));
 assert.equal(data.positions[data.cursor],data.sequence.index);
 await page.reload();await idle(page);assert.deepEqual(await playbackState(page),before,'reload preserves playback and checkpoints');
 await page.locator('#reset').click();await idle(page);
 await page.locator('#session-file').setInputFiles({name:'prepared.json',mimeType:'application/json',buffer:bytes});await idle(page);
 assert.deepEqual(await playbackState(page),before,'file import preserves playback and checkpoints');
 if(share){
  await page.locator('#share').click();
  const link=await page.evaluate(()=>window.copied);assert.ok(link.includes('#session='));
  const shared=await context.newPage();
  try{await shared.goto(link);await idle(shared);assert.deepEqual(await playbackState(shared),before,'shared link preserves playback and checkpoints');}
  finally{await shared.close();}
 }
 return data;
}
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');requests.push(url.pathname);
 const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
 if(name.includes('..')||name.includes('/')){res.writeHead(404);res.end();return;}
 try{const bytes=await readFile(path.join(site,name));res.setHeader('Content-Type',({html:'text/html',js:'text/javascript',css:'text/css',wasm:'application/wasm',json:'application/json',svg:'image/svg+xml'})[name.split('.').at(-1)]||'application/octet-stream');res.end(bytes);}catch{res.writeHead(404);res.end();}
});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const explorer=(await readdir(site)).find(name=>/^explorer\.[a-f0-9]{16}\.html$/.test(name));
assert.ok(explorer);
const base=`http://127.0.0.1:${server.address().port}/${explorer}`;
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
const snap=p=>p.evaluate(()=>cubeExplorer.snapshot());
const idle=p=>p.waitForFunction(()=>document.getElementById('reset') && !document.getElementById('reset').disabled);
const check=async(name,fn)=>{if(process.env.HYPER_ONLY&&!name.includes(process.env.HYPER_ONLY))return;await fn();checks.push({name,status:'passed'});console.log('PASS '+name);};
try{
 for(const width of (process.env.HYPER_WIDTHS||'390,1440').split(',').map(Number)){
  const height=width===390?844:900,context=await browser.newContext({acceptDownloads:true,viewport:{width,height},hasTouch:width===390,reducedMotion:'reduce'}),page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',async dialog=>{errors.push(`Unexpected browser dialog: ${dialog.type()}`);await dialog.dismiss();});
  const requestStart=requests.length;
  await context.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async value=>{window.copied=value;}}}));
  await page.goto(base);await idle(page);
  assert.equal((await page.request.get(base)).status(),200);
  await page.evaluate(()=>{window.copied='';navigator.clipboard.writeText=async value=>{window.copied=value;};});
  assert.ok(!requests.slice(requestStart).some(p=>p.includes('hyper-view')),'4D renderer is lazy before selection');
  for(const n of (process.env.HYPER_SIZES||'2,3').split(',').map(Number)){
   await page.locator('#size').selectOption('h'+n);
   await page.waitForFunction(n=>cubeExplorer.snapshot().state?.dimension===4&&cubeExplorer.snapshot().state?.size===n,n);await idle(page);
   await check(`${width}/${n}: interrupted drag`,async()=>{await hyperInterruptions(page,context,out,`${width}-${n}`,committed);});
   if(process.env.HYPER_ONLY==='interrupted drag')continue;
   await check(`${width}/${n}: solver worker applies and validates input twists`,async()=>{
    const start=(await snap(page)).state;
    const workerCall=request=>page.evaluate(({request,workerURL})=>new Promise((resolve,reject)=>{
     const worker=new Worker(workerURL,{type:'module'}),frames=[];
     const timer=setTimeout(()=>{worker.terminate();reject(new Error('Worker timed out'));},30000);
     worker.onerror=error=>{clearTimeout(timer);worker.terminate();reject(new Error(error.message));};
     worker.onmessage=({data})=>{
      if(data.type==='frames')frames.push(...data.frames);
      if(typeof data.ok==='boolean'){clearTimeout(timer);worker.terminate();resolve({...data,frames});}
     };
     worker.postMessage({id:1,revision:1,request});
    }),{request,workerURL:new URL(`worker.${version}.js`,base).href});
    for(const input of [{cfen:start.cfen,moves:'W+:XY2'},{moves:"X-:YZ Y+:XW'"}]){
     const request={op:'solve',dimension:4,size:n,...input};
     const initial=input.cfen ? start : expectedTurn({state:{size:n,cfen:''}},'');
     const mixed=expectedTurn({state:initial},input.moves);assert.ok(!mixed.solved);
     for(const prepareFrames of [false,true]){
      const result=await workerCall({...request,prepareFrames});assert.equal(result.ok,true,result.error);
      assert.ok(result.data.moves.length,'twisted input requires a solution');
      const final=expectedTurn({state:mixed},result.data.moves.join(' '));
      assert.ok(final.solved,'native replay solves the requested input');assert.deepEqual(result.data.state,final);
      if(prepareFrames){assert.equal(result.frames.length,result.data.moves.length);assert.deepEqual(result.frames.at(-1),final);}
     }
    }
    for(const moves of ['W+:XY2 Z+:XZ',Array(4097).fill('W+:XY').join(' ')]){
     const result=await workerCall({op:'solve',dimension:4,size:n,cfen:start.cfen,moves,prepareFrames:true});
     assert.equal(result.ok,false,'invalid input is rejected');assert.equal(result.frames.length,0);
    }
    assert.deepEqual((await snap(page)).state,start,'worker requests preserve the open puzzle');
   });
   await check(`${width}/${n}: solver cancellation and complete playback`,async()=>{
    const shot=async label=>{
     await page.locator('#playback').scrollIntoViewIfNeeded();
     const file=`solver-${width}-${n}-${label}.png`;
     await page.screenshot({path:path.join(out,'screenshots',file)});
     screens.push({file,source,viewport:{width,height},size:n,state:label,sha256:createHash('sha256').update(await readFile(path.join(out,'screenshots',file))).digest('hex')});
    };
    const ready=async()=>{
     await page.waitForFunction(()=>!document.getElementById('solve').disabled&&!document.getElementById('playback').hidden,{},{timeout:120000});
     assert.ok(!(await page.locator('#notice').getAttribute('class')).includes('error'),await page.locator('#notice').textContent());
    };
    assert.ok(await page.locator('#solve').isVisible());assert.ok(await page.locator('#solve').isEnabled());
    await page.locator('#reset').click();await page.locator('#solve').click();await ready();
    assert.equal(Number(await page.locator('#scrubber').getAttribute('max')),0);await shot('zero');
    await roundTripPlayback(page,context);
    await page.locator('#hyper-twists button').first().click();await idle(page);
    await page.locator('#solve').click();await ready();
    assert.equal(Number(await page.locator('#scrubber').getAttribute('max')),1);await shot('one');
    const single=await roundTripPlayback(page,context,{share:true});
    const validation=await page.evaluate(async({data,sessionURL})=>{
     const {parseSession,HYPER_MOVE_LIMIT}=await import(sessionURL);
     const engine=request=>{const r=JSON.parse(cubeAPI(JSON.stringify(request)));if(!r.ok)throw new Error(r.error);return r.data;};
     const legacy=structuredClone(data);delete legacy.sequence;delete legacy.positions;
     if(parseSession(JSON.stringify(legacy),engine).sequence!==null)throw new Error('Legacy session gained playback');
     const mutations=[s=>s.sequence.moves=Array(HYPER_MOVE_LIMIT+1).fill('W+:XY'),s=>s.sequence.moves[0]='Z+:XZ',
      s=>s.sequence.index=2,s=>s.positions[s.cursor]=-1,s=>s.positions.push(0),s=>s.sequence.moves=[],
      s=>s.sequence.stages[0].after.cfen=data.sequence.base,s=>s.sequence.selectedStage=99];
     for(const mutate of mutations){const bad=structuredClone(data);mutate(bad);let rejected=false;
      try{parseSession(JSON.stringify(bad),engine);}catch{rejected=true;}if(!rejected)throw new Error('Invalid playback accepted');}
     return {legacy:true,rejected:mutations.length};
    },{data:single,sessionURL:new URL(`session.${version}.js`,base).href});
    assert.equal(validation.rejected,8);
    await page.locator('#play').click();await page.waitForFunction(()=>cubeExplorer.snapshot().state.solved, null, {timeout:15000}).catch(async e=>{console.log('playback diagnostic', await page.locator('#notice').innerText(), await page.evaluate(()=>cubeExplorer.snapshot().session));throw e;});await idle(page);
    await page.locator('#reset').click();await page.locator('#mix-seed').fill('solver playback 300 twist fixture');
    await page.locator('#scramble').click();await page.waitForFunction(()=>cubeExplorer.snapshot().historyIndex===50);await idle(page);
    const mixed=await snap(page);
    await page.locator('#solve').click();await page.locator('#cancel-task').click();await idle(page);
    viewOnly(mixed,await snap(page));assert.match(await page.locator('#notice').textContent(),/canceled/);
    await page.waitForTimeout(250);viewOnly(mixed,await snap(page));
    await page.locator('#solve').click();await ready();viewOnly(mixed,await snap(page));
    const total=Number(await page.locator('#scrubber').getAttribute('max'));console.log(`Prepared ${width}/${n}: ${total} twists; cancellation preserved state`);assert.ok(total>64,'realistic solution exceeds compact move limit');
    assert.equal(await page.locator('#sequence-moves button:not([hidden]):not([data-more])').count(),64);
    assert.equal(await page.locator('#sequence-moves [data-more]').textContent(),`+${total-64} more`);await shot('limit');
    await page.locator('#sequence-moves [data-more]').click();
    assert.equal(await page.locator('#sequence-moves button:not([hidden]):not([data-more])').count(),Math.min(total,128));await shot('volume');
    const unverified=await page.evaluate(cfen=>JSON.parse(cubeAPI(JSON.stringify({op:'solve',dimension:4,cfen,unverified:true}))),mixed.state.cfen);
    assert.equal(unverified.ok,false);assert.match(unverified.error,/unverified/);
    // Scrubbing must retain every actual twist in the portable 4D session.
    await page.locator('#scrubber').fill(String(Math.min(8,total)));await idle(page);
    const cursor=await snap(page);assert.equal(cursor.historyIndex,mixed.historyIndex+Math.min(8,total));
    await roundTripPlayback(page,context);
    await page.locator('#speed').selectOption('70');
    const reloaded=await reloadDuringPlayback(page);
    checks.push({name:`${width}/${n}: solver reload during Play`,status:'passed',...reloaded});
    await page.locator('#speed').selectOption('70');
    console.log(`Playing ${width}/${n} to completion`);await page.locator('#play').click();
    await page.waitForFunction(()=>cubeExplorer.snapshot().state.solved,{},{timeout:180000});await idle(page);
    assert.match(await page.locator('#state-label').textContent(),/Solved/);
    assert.equal(Number(await page.locator('#scrubber').inputValue()),total);
    console.log(`Solved ${width}/${n}`);const end=await snap(page);assert.equal(end.historyIndex,mixed.historyIndex+total);
    await page.locator('#undo').click();assert.ok(!(await snap(page)).state.solved);await page.locator('#redo').click();assert.ok((await snap(page)).state.solved);
    await shot('solved');
    await page.locator('#checkpoints button').last().click();await idle(page);
    const completed=await roundTripPlayback(page,context);
    assert.equal(completed.sequence.selectedStage,completed.sequence.stages.length-1);
    assert.equal(completed.moves.length,end.historyIndex);
    assert.deepEqual((await snap(page)).state,end.state);assert.equal((await snap(page)).historyIndex,end.historyIndex);
    checks.push({name:`${width}/${n}: solver result`,status:'passed',twists:total,nativeMs:Number(await page.locator('#cube').getAttribute('data-solve-ms')),cancelPreserved:identity(mixed),final:identity(end)});
   });
   if(process.env.HYPER_ONLY==='solver')continue;
   await check(`${width}/${n}: held Enter`,async()=>{await heldEnterCheck(page,context,width,n);});
   if(process.env.HYPER_ONLY==='held Enter')continue;
   await check(`${width}/${n}: prompt and focus lifecycle`,async()=>{
    await lifecycleCheck(page,context,width,n,width===390?['mouse','touch']:['mouse']);
    if(width===1440){
     const touchContext=await browser.newContext({viewport:{width,height},hasTouch:true,reducedMotion:'reduce'});
     try{
      const touchPage=await touchContext.newPage();touchPage.on('pageerror',e=>errors.push(e.message));
      await touchPage.goto(base);await idle(touchPage);await touchPage.locator('#size').selectOption('h'+n);
      await touchPage.waitForFunction(n=>cubeExplorer.snapshot().state?.dimension===4&&cubeExplorer.snapshot().state?.size===n,n);await idle(touchPage);
      await lifecycleCheck(touchPage,touchContext,width,n,['touch']);
     }finally{await touchContext.close();}
    }
   });
   await check(`${width}/${n}: exact pieces and coupled facet/plane twists`,async()=>{
    const start=await snap(page);assert.equal(start.state.ids.length,n===2?64:216);assert.equal(start.state.pieces,n===2?16:80);
    for(let cell=0;cell<8;cell++){
     const beforeFocus=await snap(page);await activate(page,page.locator(`[data-cell="${cell}"]`),width);viewOnly(beforeFocus,await snap(page));
     assert.equal(await page.locator('#hyper-twists button').count(),9);
     const tangent=[...'XYZW'].filter((_,axis)=>axis!==Math.floor(cell/2));
     const planes=[tangent[0]+tangent[1],tangent[0]+tangent[2],tangent[1]+tangent[2]];
     for(const plane of planes)for(const suffix of ['',"'",'2']){
      const token='XYZW'[Math.floor(cell/2)]+(cell%2?'+':'-')+':'+plane+suffix;
      const choice=page.locator('#hyper-twists button').nth(planes.indexOf(plane)*3+['',"'",'2'].indexOf(suffix));
      assert.equal(await choice.getAttribute('data-hyper-move'),token);
      const previous=await snap(page);await activate(page,choice,width);
      const {after,expected}=await committed(page,previous,token);
      const wasm=await page.evaluate(({cfen,token})=>JSON.parse(cubeAPI(JSON.stringify({op:'twist',cfen,moves:token}))).data.state.hash,{cfen:previous.state.cfen,token});assert.equal(after.state.hash,wasm);
      const navigation=await undoRedo(page,previous,after,width);
      await record(page,{width,size:n,cell,plane,turn:suffix||'quarter',inputKind:width===390?'touchscreen tap':'mouse click',token,before:identity(previous),after:identity(after),expected,navigation});
      await activate(page,page.locator('#undo'),width);await page.waitForFunction(index=>cubeExplorer.snapshot().historyIndex===index,previous.historyIndex);await idle(page);assert.deepEqual((await snap(page)).state,previous.state);
     }
    }
   });
   await check(`${width}/${n}: view planes, shrink, clipping and GPU visible-sticker picking`,async()=>{
    await page.locator('summary').filter({hasText:'Rotate the view'}).click();
    for(const plane of ['XY','XZ','XW','YZ','YW','ZW']){
     const before=await snap(page);await page.locator(`[data-view-plane="${plane}"]`).fill('0.43');viewOnly(before,await snap(page));assert.equal((await snap(page)).state.hash,before.state.hash);assert.equal((await snap(page)).revision,before.revision);
    }
    await page.locator('summary').filter({hasText:'Spacing & clipping'}).click();
    for(const config of [{face:.4,sticker:.55,clip:3},{face:.8,sticker:.9,clip:.2},{face:.66,sticker:.82,clip:3}]){
     const beforeConfig=await snap(page);await page.locator('#face-shrink').fill(String(config.face));await page.locator('#sticker-shrink').fill(String(config.sticker));await page.locator('#hyper-clip').fill(String(config.clip));viewOnly(beforeConfig,await snap(page));
     await page.locator('#hyper-stage').scrollIntoViewIfNeeded();const box=await page.locator('#hyper-stage').boundingBox();let hits=0;
     const samples=await page.evaluate(box=>{
      const result=[];for(let y=box.y+10;y<box.y+box.height-10;y+=19)for(let x=box.x+10;x<box.x+box.width-10;x+=19)result.push({x,y,gpu:hyperExplorer.pick(x,y),ray:hyperExplorer.referencePick(x,y)});return result;
     },box);
     let edgeSamples=0;
     for(const sample of samples){
      if(sample.gpu!==sample.ray){
       const edge=await page.evaluate(({x,y,gpu})=>({
        colorsAgree:hyperExplorer.visiblePixelMatches(x,y,gpu),
        neighbors:[[-.5,0],[.5,0],[0,-.5],[0,.5]].map(([dx,dy])=>hyperExplorer.referencePick(x+dx,y+dy))
       }),sample);
       assert.ok(edge.colorsAgree,'pick matches actual rasterized visible color');
       assert.ok(edge.neighbors.includes(sample.gpu),`pick differs away from a half-pixel raster edge: ${JSON.stringify(sample)}`);edgeSamples++;
      }
      if(sample.gpu!==null)hits++;
     }
     checks.push({name:`${width}/${n}: ${samples.length} GPU/ray samples including ${edgeSamples} raster edges`,status:'passed'});
     assert.ok(hits>3,`visible hits ${hits}`);
    }
    await page.locator('summary').filter({hasText:'Spacing & clipping'}).click();await page.locator('summary').filter({hasText:'Rotate the view'}).click();
    await page.locator('[data-cell="6"]').click();assert.equal((await snap(page)).hyperView.cell,6);await page.locator('[data-cell="7"]').click();assert.equal((await snap(page)).hyperView.cell,7);
   });
   await check(`${width}/${n}: 50-move practice, undo/redo, URL and selected view`,async()=>{
    await page.locator('#reset').click();await page.locator('#scramble').click();await page.waitForFunction(()=>!document.getElementById('reset').disabled&&cubeExplorer.snapshot().historyIndex===50);
    let before=await snap(page);assert.equal(before.historyLength,51);await page.locator('#undo').click();await page.locator('#redo').click();assert.equal((await snap(page)).state.hash,before.state.hash);
    await page.locator('[data-cell="1"]').click();await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
    const point=await page.evaluate(()=>{
     const box=document.getElementById('hyper-stage').getBoundingClientRect();
     for(let y=box.y+20;y<box.bottom-20;y+=13)for(let x=box.x+20;x<box.right-20;x+=13)if(hyperExplorer.pick(x,y)!==null)return{x,y};
    });assert.ok(point);
    if(width===390)await page.touchscreen.tap(point.x,point.y);else await page.mouse.click(point.x,point.y);
    before=await snap(page);assert.notEqual(before.hyperView.piece,null);const url=page.url();assert.ok(url.includes('#session='));assert.ok(Buffer.byteLength(url)<=8192);
    await page.reload();await idle(page);assert.deepEqual((await snap(page)).state,before.state);assert.deepEqual((await snap(page)).hyperView,before.hyperView);assert.equal((await snap(page)).historyIndex,50);
    assert.equal(await page.locator('#solve').isVisible(),true);
    await page.locator('#share').click();const shared=await page.evaluate(()=>window.copied); // Clipboard override is reset by reload; URL remains the portable source.
    assert.equal(shared,new URL("./",url).href+new URL(url).hash);const second=await context.newPage();await second.goto(url);await idle(second);assert.deepEqual((await snap(second)).hyperView,before.hyperView);assert.equal((await snap(second)).state.hash,before.state.hash);await second.close();
    assert.equal(await page.locator('#save-session').isVisible(),true);assert.equal(await page.locator('#open-session').isVisible(),true);
    const downloadPromise=page.waitForEvent('download');await page.locator('#save-session').click();const download=await downloadPromise;
    await download.saveAs(path.join(out,`session-${n}-${width}.json`));const stream=await download.createReadStream(),chunks=[];for await(const chunk of stream)chunks.push(chunk);const fileBytes=Buffer.concat(chunks);assert.equal(JSON.parse(fileBytes).version,2);
    await page.locator('#size').selectOption('3');await idle(page);
    await page.locator('#session-file').setInputFiles({name:'hypercube-session.json',mimeType:'application/json',buffer:fileBytes});await idle(page);
    assert.equal((await snap(page)).state.hash,before.state.hash);assert.deepEqual((await snap(page)).hyperView,before.hyperView);
    await page.locator('#rewind-hyper').click();assert.equal((await snap(page)).historyIndex,0);assert.ok((await snap(page)).state.solved);for(let i=0;i<50;i++)await page.locator('#redo').click();assert.equal((await snap(page)).state.hash,before.state.hash);
   });
   await check(`${width}/${n}: drag chooser and keyboard explicit twist`,async()=>{
    await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
    const point=await page.evaluate(()=>{const b=document.getElementById('hyper-stage').getBoundingClientRect();for(let y=b.y+20;y<b.bottom-20;y+=13)for(let x=b.x+20;x<b.right-20;x+=13)if(hyperExplorer.pick(x,y)!==null)return{x,y};});
    const before=await snap(page);await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+20,point.y+12);await page.mouse.up();assert.equal((await snap(page)).state.hash,before.state.hash);assert.ok(await page.locator('.needs-choice').count());
    const button=page.locator('#hyper-twists button').first();await button.focus();await page.keyboard.press('Enter');await idle(page);assert.equal((await snap(page)).historyIndex,before.historyIndex+1);await prompt(page,false,{stage:true});
   });
   if(width===390)await check(`${width}/${n}: native touch drag, W facets, cancel and fresh retry`,async()=>{
    const cdp=await context.newCDPSession(page);
    try{
     for(const cell of [6,7]){
      const beforeView=await snap(page);
      await prompt(page,false);
      await page.locator(`[data-cell="${cell}"]`).tap();
      await page.locator('summary').filter({hasText:'Rotate the view'}).click();
      await page.locator('[data-view-plane="XY"]').fill('0.23');await page.locator('[data-view-plane="XW"]').fill('0.17');
      await page.locator('summary').filter({hasText:'Rotate the view'}).click();
      await page.locator('summary').filter({hasText:'Spacing & clipping'}).click();await page.locator('#hyper-clip').fill('0.8');
      await page.locator('summary').filter({hasText:'Spacing & clipping'}).click();
      viewOnly(beforeView,await snap(page));await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
      const point=await page.evaluate(cell=>{
       const b=document.getElementById('hyper-stage').getBoundingClientRect(),s=cubeExplorer.snapshot().state;
       for(let y=Math.max(20,b.y+20);y<Math.min(innerHeight-35,b.bottom-35);y+=7)for(let x=b.x+20;x<b.right-35;x+=7){const id=hyperExplorer.pick(x,y);if(id!==null&&s.slots[id].cell===cell)return{x,y};}
      },cell);assert.ok(point,`visible W facet ${cell} in rotated/clipped view`);
      await page.evaluate(()=>{
       window.touchTrace=[];const types=['touchstart','touchmove','touchend','touchcancel','pointerdown','pointerup','pointercancel','click','mousedown'];
       if(window.touchRecorder)for(const type of types)document.removeEventListener(type,window.touchRecorder,true);
       window.touchRecorder=e=>touchTrace.push({type:e.type,time:performance.now(),isTrusted:e.isTrusted,pointerType:e.pointerType,move:e.target.closest('button')?.dataset.hyperMove});
       for(const type of types)document.addEventListener(type,window.touchRecorder,true);
      });
      const before=await snap(page),send=async(type,at=point)=>{
       await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:['touchEnd','touchCancel'].includes(type)?[]:[{id:0,force:1,...at}]});
       // Give each touch input phase time to reach Chromium's gesture recognizer.
       await page.waitForTimeout(80);
      };
      await send('touchStart');viewOnly(before,await snap(page));
      await send('touchMove',{x:point.x+22,y:point.y+14});viewOnly(before,await snap(page));
      await send('touchCancel');viewOnly(before,await snap(page));
      assert.equal(await page.locator('.needs-choice').count(),0,'canceled drag does not open chooser');
      const canceled=await snap(page);
      await send('touchStart');viewOnly(before,await snap(page));
      await send('touchMove',{x:point.x+26,y:point.y+17});viewOnly(before,await snap(page));
      await send('touchEnd');const chooser=await snap(page);viewOnly(before,chooser);
      assert.equal(chooser.hyperView.cell,cell);assert.equal(await page.locator('.needs-choice').count(),1);
      const choices=page.locator('#hyper-twists button');assert.equal(await choices.count(),9);
      for(const choice of await choices.all()){assert.ok(await choice.isVisible());assert.ok(await choice.isEnabled());}
      const alternatives=await choices.evaluateAll(buttons=>buttons.map(b=>b.dataset.hyperMove));assert.equal(new Set(alternatives.map(t=>t.slice(3,5))).size,3);
      const choice=choices.nth(cell===6?4:8),token=await choice.getAttribute('data-hyper-move');
      await activate(page,choice,width);const {after,expected}=await committed(page,before,token);
      const navigation=await undoRedo(page,before,after,width);
      const events=await page.evaluate(()=>touchTrace);
      for(const type of ['touchstart','touchmove','touchend','touchcancel','pointerdown','pointerup','pointercancel'])assert.ok(events.some(e=>e.type===type&&e.isTrusted),`trusted ${type}`);
      assert.ok(events.filter(e=>e.type.startsWith('pointer')).every(e=>e.pointerType==='touch'));
      assert.ok(events.some(e=>e.type==='touchend'&&e.move===token&&e.isTrusted),'chooser receives a trusted touchscreen tap');
      assert.ok(events.filter(e=>e.type==='touchstart').length>=5,'cancel, fresh drag, chooser, undo and redo use touch');
      await record(page,{width,size:n,cell,inputKind:'CDP touchStart/touchMove/touchCancel; fresh touchStart/touchMove/touchEnd; touchscreen chooser tap',token,point,events,navigation,view:chooser.hyperView,alternatives,before:identity(before),canceled:identity(canceled),chooser:identity(chooser),after:identity(after),expected,undoRedo:'exact full states and history restored'});
     }
    }finally{await cdp.detach();}
   });
   if(n===3){
    const raw=await page.evaluate(async()=>{
     const frameMs=[],inputMs=[];let previous=performance.now();const slider=document.querySelector('[data-view-plane="XY"]');
     for(let i=0;i<150;i++){
      const now=await new Promise(requestAnimationFrame);if(i>=30)frameMs.push(now-previous);previous=now;
      const start=performance.now();slider.value=String(.15+Math.sin(i/20)*.3);slider.dispatchEvent(new Event('input',{bubbles:true}));if(i>=30)inputMs.push(performance.now()-start);
     }
     return {frameMs,inputMs,colorCalls:hyperExplorer.drawCalls(),lazy4DResources:performance.getEntriesByType('resource').filter(r=>r.name.includes('hyper-view')).map(r=>({url:r.name,decodedBodySize:r.decodedBodySize,transferSize:r.transferSize})),userAgent:navigator.userAgent,jsHeapUsed:performance.memory?.usedJSHeapSize??null};
    });
    await writeFile(path.join(out,`raw-linux-chromium-${width}.json`),JSON.stringify({source,machine:{cores:os.cpus().length,memoryBytes:os.totalmem()},platform:os.platform(),osVersion:os.release(),browser:browser.version(),viewport:{width,height},dimension:4,size:3,measurement:'headless-browser-emulation',qualification:false,note:'Headless Linux software rendering; not named hardware; JS heap is not whole-tab memory.',...raw},null,2)+'\n');
   }
   await page.locator('[data-cell="1"]').click();await page.evaluate(()=>scrollTo(0,0));
   for(const button of await page.locator('#hyper-twists button, #cell-atlas button').all()){
    const b=await button.boundingBox();assert.ok(b&&b.y>=0&&b.y+b.height<=height,'All twist planes and eight atlas cells fit in the screenshot viewport');
   }
   const file=`hyper-${n}-${width}-selected.png`;await page.screenshot({path:path.join(out,'screenshots',file)});screens.push({file,sha256:createHash('sha256').update(await readFile(path.join(out,'screenshots',file))).digest('hex'),source,viewport:{width,height},size:n,selectedCell:1,selectedPiece:(await snap(page)).hyperView.piece});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }
  await check(`${width}: solver 3D reload during Play`,async()=>{
   await page.locator('#size').selectOption('3');await idle(page);
   await page.emulateMedia({reducedMotion:'no-preference'});
   await page.evaluate(()=>{document.querySelector('#speed').value='220';});
   await page.locator('#algorithm').fill('R U F L D B R U F L D B');
   await page.locator('#run-algorithm').click();
   const reloaded=await reloadDuringPlayback(page,{playing:true});
   assert.equal(reloaded.total,12);
   checks.push({name:`${width}: solver 3D reload result`,status:'passed',...reloaded});
   await page.emulateMedia({reducedMotion:'reduce'});
  });
  if(['held Enter','interrupted drag','solver'].includes(process.env.HYPER_ONLY)){await context.close();continue;}
  const beforeError=await snap(page);
  await page.evaluate(()=>{location.hash=new URLSearchParams({session:JSON.stringify({version:2})});});
  await page.waitForFunction(()=>document.getElementById('notice').classList.contains('error'));
  assert.equal((await snap(page)).state.hash,beforeError.state.hash);
  await page.locator('#notice').scrollIntoViewIfNeeded();const errorFile=`hyper-error-${width}.png`;
  await page.screenshot({path:path.join(out,'screenshots',errorFile)});screens.push({file:errorFile,sha256:createHash('sha256').update(await readFile(path.join(out,'screenshots',errorFile))).digest('hex'),source,viewport:{width,height},state:'invalid session preserves selected puzzle'});
  await context.close();
 }
 assert.deepEqual(heldFailures,[],'held Enter never commits extra turns');
 assert.deepEqual(errors,[]);
 await writeFile(path.join(out,'screenshots/metadata.json'),JSON.stringify({source,measurement:'browser emulation',browser:browser.version(),screens},null,2)+'\n');
 await writeFile(path.join(out,'touch-matrix.json'),JSON.stringify({source,measurement:'browser emulation',physicalQualification:false,browser:browser.version(),cases:matrix},null,2)+'\n');
 await writeFile(path.join(out,'prompt-lifecycle.json'),JSON.stringify({source,measurement:'browser emulation',physicalQualification:false,cases:lifecycle},null,2)+'\n');
 await writeFile(path.join(out,'browser.json'),JSON.stringify({source,measurement:'browser emulation',base,browser:browser.version(),checks,errors,requests},null,2)+'\n');
 console.log(`PASS ${checks.length} candidate HTTP/browser checks`);
}catch(error){await writeFile(path.join(out,'browser-failure.json'),JSON.stringify({source,checks,errors,error:String(error)},null,2));for(const c of browser.contexts())for(const p of c.pages()){console.error(await p.locator('#notice').textContent());console.error(await p.evaluate(()=>({events:window.touchTrace,active:document.activeElement?.outerHTML}))); console.error(await p.evaluate(()=>({body:document.body.dataset,api:cubeExplorer.snapshot()})));await p.screenshot({path:path.join(out,'failure.png'),fullPage:true});}throw error;}finally{await browser.close();await new Promise(r=>server.close(r));}
