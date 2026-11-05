import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';

// Each interruption begins with trusted input and active native pointer capture.
export async function hyperInterruptions(page, context, out, tag, committed) {
 const snap=()=>page.evaluate(()=>cubeExplorer.snapshot());
 await page.evaluate(async()=>{
  const url=performance.getEntriesByType('resource').find(r=>/hyper-view(?:\.[a-f0-9]+)?\.js$/.test(new URL(r.name).pathname)).name;
  const {HyperView}=await import(url);
  if(!HyperView.prototype.recordInputInstance){
   HyperView.prototype.recordInputInstance=true;
   const clear=HyperView.prototype.clearChoice;
   HyperView.prototype.clearChoice=function(...args){window.inputHyper=this;return clear.apply(this,args);};
  }
 });
 const cdp=await context.newCDPSession(page);
 await cdp.send('Emulation.setFocusEmulationEnabled',{enabled:false});
 await page.bringToFront();
 const records=[];
 try {for(const kind of ['cancel','capture','focus']) {
  await page.locator('[data-cell="0"]').click();
  await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
  const point=await page.evaluate(()=>{
   const b=document.getElementById('hyper-stage').getBoundingClientRect();
   for(let y=Math.max(20,b.y+20);y<Math.min(innerHeight-40,b.bottom-40);y+=13)
    for(let x=b.x+20;x<b.right-40;x+=13)if(hyperExplorer.pick(x,y)!==null)return{x,y};
  });assert.ok(point,'visible sticker to drag');
  await page.evaluate(()=>{
   window.interruptionTrace=[];
   if(!window.recordInterruption){
    window.recordInterruption=e=>interruptionTrace.push({type:e.type,trusted:e.isTrusted,id:e.pointerId,focus:document.hasFocus(),active:document.activeElement?.id});
    for(const type of ['pointerdown','pointerup','pointercancel','gotpointercapture','lostpointercapture','blur','focus','visibilitychange'])window.addEventListener(type,recordInterruption,true);
   }
  });
  const before=await snap();
  if(kind==='cancel'){
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:0,force:1,...point}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:0,force:1,x:point.x+25,y:point.y+15}]});
  }else{
   await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+25,point.y+15);
  }
  const capture=await page.evaluate(()=>{
   const id=interruptionTrace.find(e=>e.type==='pointerdown').id;
   return {id,held:document.getElementById('hyper-stage').hasPointerCapture(id),focused:document.hasFocus()};
  });assert.equal(capture.held,true,'drag owns real pointer capture');
  if(kind==='cancel')await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
  if(kind==='capture'){
   await page.locator('#hyper-stage').evaluate((node,id)=>node.releasePointerCapture(id),capture.id);
   await page.mouse.move(point.x+26,point.y+16);
  }
  if(kind==='focus'){
   assert.ok(capture.focused,'original document starts focused');
   const other=await context.newPage();
   const otherCDP=await context.newCDPSession(other);
   await otherCDP.send('Emulation.setFocusEmulationEnabled',{enabled:false});
   await other.goto('about:blank');await other.setContent('<button autofocus>Focus target</button>');
   await other.bringToFront();await other.locator('button').click();
   await page.waitForFunction(()=>!document.hasFocus());
   await page.bringToFront();await other.close();
  }
  if(kind!=='cancel')await page.mouse.up();
  const after=await snap(),events=await page.evaluate(()=>interruptionTrace);
  records.push({kind,capture,before,after,events});
  await writeFile(path.join(out,`interruptions-${tag}.json`),JSON.stringify(records,null,2)+'\n');
  assert.equal(await page.evaluate(()=>!!inputHyper.drag),false,'interruption ends active drag');
  assert.deepEqual(after,before,'interruption and stale release preserve state, view, revision and full history');
  assert.equal(await page.locator('.needs-choice').count(),0,'interruption cannot open chooser');
  const event=kind==='cancel'?'pointercancel':kind==='capture'?'lostpointercapture':'blur';
  assert.ok(events.some(e=>e.type===event&&e.trusted&&(kind!=='focus'||!e.focus)),`native ${event} observed`);
  // A new gesture must still select a facet and commit one explicit turn.
  await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+25,point.y+15);await page.mouse.up();
  assert.equal(await page.locator('.needs-choice').count(),1,'fresh drag opens chooser');
  const choice=page.locator('#hyper-twists button').nth(4),token=await choice.getAttribute('data-hyper-move');
  await choice.click();await committed(page,before,token);
  assert.equal(await page.locator('.needs-choice').count(),0,'fresh twist clears chooser');
  console.log(`PASS ${tag} real ${event}: no twist; fresh drag commits once`);
 }}finally{await cdp.detach();}
}
