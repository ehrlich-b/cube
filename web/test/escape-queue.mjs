import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {randomInt} from 'node:crypto';
import {mkdir, readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('../../',import.meta.url));
const port=randomInt(20000,45000), server=spawn('python3',['-m','http.server','--bind','127.0.0.1',String(port)],{cwd:root,stdio:'ignore'});
const palette={W:'rgb(255, 252, 239)',Y:'rgb(243, 212, 93)',R:'rgb(223, 99, 82)',O:'rgb(239, 162, 84)',B:'rgb(107, 157, 204)',G:'rgb(119, 172, 120)'};
const expected=moves=>JSON.parse(execFileSync('python3',['test/explorer_painted_oracle.py'],{cwd:root,input:JSON.stringify({size:20,moves})}));
const snap=page=>page.evaluate(()=>{const s=cubeExplorer.snapshot();return {state:s.state,revision:s.revision,historyLength:s.historyLength,historyIndex:s.historyIndex,log:s.log};});
async function idle(page){await page.waitForFunction(()=>!document.querySelector('#reset').disabled&&(!document.querySelector('#turn-queue')||document.querySelector('#turn-queue').textContent==='No turns queued'),null,{timeout:120000});}
async function check(page,moves){
 const want=expected(moves), s=await snap(page); assert.deepEqual(s.state.faces,want);
 const actual=await page.locator('#cube svg .sticker').evaluateAll(nodes=>{const faces={};for(const n of nodes)(faces[n.dataset.face]??=[])[+n.dataset.index]=getComputedStyle(n).fill;return faces;});
 assert.equal(Object.values(actual).flat().length,2400); for(const f of 'FBLRUD') assert.deepEqual(actual[f],want[f].map(c=>palette[c]));
 return s;
}
async function drag(page){
 await page.locator('#stage').scrollIntoViewIfNeeded(); const box=await page.locator('#cube .sticker[data-face="F"][data-index="210"]').boundingBox(); assert.ok(box);
 const p={x:box.x+box.width/2,y:box.y+box.height/2}; assert.deepEqual(await page.evaluate(p=>{const e=document.elementFromPoint(p.x,p.y)?.closest('.sticker');return e&&[e.dataset.face,+e.dataset.index];},p),['F',210]);
 await page.mouse.move(p.x,p.y); await page.mouse.down(); await page.mouse.move(p.x,p.y-60,{steps:5}); assert.equal(await page.locator('#stage').getAttribute('data-dragging'),'turn');
}
async function queued(page){for(let i=0;i<34;i++) await page.keyboard.press(['u','f','l'][i%3]); assert.match(await page.locator('#turn-queue').textContent(),/Queue full \(32 pending\)/);}
let browser;
try {
 await delay(300); browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 for(const [width,height] of [[390,844],[1440,900]]) for(const motion of ['no-preference','reduce']) {
  const context=await browser.newContext({viewport:{width,height},reducedMotion:motion}); const page=await context.newPage();
  await page.goto(`http://127.0.0.1:${port}/web/explorer.html`); await idle(page); await page.locator('#size').selectOption('20'); await idle(page);
  await page.locator('#mix-seed').fill('escape-queue-independent'); await page.locator('#scramble').click(); await idle(page);
  let mix=(await page.locator('#scramble-text').textContent()).trim(); await page.locator('#turn-layer').selectOption('10');
  await page.locator('#stage').focus(); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); let before=await check(page,mix);
  if(motion==='no-preference'){
   await page.locator('#speed').selectOption('460',{force:true});
   await page.locator('#stage').focus(); await page.keyboard.press('r');
   for(let i=0;i<4;i++) await page.keyboard.press('f');
   await page.keyboard.press('Escape'); await idle(page);
   const active=await snap(page); assert.equal(active.historyLength,before.historyLength+1,'Escape discards pending turns behind an active animation');
   mix += ' 10R'; await check(page,mix);
  }
  before=await check(page,mix);
  await drag(page); assert.deepEqual(await snap(page),before); await queued(page); await page.keyboard.press('Escape'); await page.mouse.up(); await idle(page);
  const after=await snap(page);
  assert.deepEqual(after,before); await check(page,mix); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); assert.deepEqual(await snap(page),before);
  await page.locator('#stage').focus(); await page.keyboard.press('r'); await idle(page); let committed=await check(page,`${mix} 10R`); assert.equal(committed.historyLength,before.historyLength+1);
  await page.locator('#undo').click(); await check(page,mix); await page.locator('#redo').click(); await check(page,`${mix} 10R`);
  // Exercise a committed active animation plus pending cancellation in ordinary motion.
  if(motion==='no-preference'){
   await page.locator('#speed').selectOption('460',{force:true}); await page.locator('#stage').focus(); await page.keyboard.press('u');
   for(let i=0;i<4;i++) await page.keyboard.press('f'); assert.match(await page.locator('#turn-queue').textContent(),/queued/); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await idle(page);
   committed=await check(page,`${mix} 10R 10U`); assert.equal(committed.historyLength,before.historyLength+2); await page.keyboard.press('l'); await idle(page); await check(page,`${mix} 10R 10U 10L`);
  }
  if(process.env.CUBE_EVIDENCE_DIR){await mkdir(process.env.CUBE_EVIDENCE_DIR,{recursive:true}); await page.locator('#stage').screenshot({path:`${process.env.CUBE_EVIDENCE_DIR}/escape-${width}-${motion}.png`});}
  console.log(`PASS ${width}x${height} ${motion}: idle and repeated Escape, bounded queue, real drag cancellation, state/history/paint, subsequent turn and undo/redo${motion==='no-preference'?', active animation settlement':''}`);
  await context.close();
 }
} finally {await browser?.close(); server.kill();}
