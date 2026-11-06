import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { chromium } from 'playwright';
const [port, evidence, archive] = process.argv.slice(2);
await mkdir(evidence, {recursive:true});
const base = `http://127.0.0.1:${port}/`;
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined, headless:true, args:['--no-sandbox']});
const results = [], errors = [];
const setup = async width => {
  const context = await browser.newContext({viewport:{width,height:width===390?844:900}, permissions:['clipboard-read','clipboard-write']});
  context.on('page', page => {
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async dialog => { errors.push('Unexpected dialog'); await dialog.dismiss(); });
    page.on('request', r => { if (new URL(r.url()).origin !== new URL(base).origin) errors.push('External request'); });
  });
  return context;
};
const idle = page => page.waitForFunction(() => globalThis.cubeExplorer?.snapshot().state && !document.querySelector('#reset').disabled, null, {timeout:120000});
const snapshot = page => page.evaluate(() => cubeExplorer.snapshot());
const turn = (page,cfen,moves) => page.evaluate(({cfen,moves}) => {
  const result=JSON.parse(cubeAPI(JSON.stringify({op:'twist',cfen,moves})));
  assertResult(result); function assertResult(r) {if(!r.ok) throw Error(r.error);}
  return result.data.state;
}, {cfen,moves});
try {
  for (const width of [390,1440]) {
    const context = await setup(width), page = await context.newPage();
    const started=performance.now();
    await page.goto(base, {waitUntil:'load'});
    const release=await page.evaluate(async()=>await (await fetch('./release.json')).json());
    await page.screenshot({path:`${evidence}/page-${width}.png`,fullPage:true});
    await page.locator('a.explore').click(); await idle(page);
    const loadedMs=Math.round(performance.now()-started);
    const home=(await snapshot(page)).state.cfen;
    const shot = name => page.screenshot({path:`${evidence}/${name}-${width}.png`,fullPage:true});
    await shot('empty');
    const journeys=[];
    const check = async (name, run) => { const t=performance.now(); const detail=await run(); journeys.push({name,status:'passed',ms:Math.round(performance.now()-t),...detail}); console.log(`PASS ${width} ${name}`); };
    await check('deliberate turn and undo', async()=>{
      await page.locator('#stage').focus(); await page.keyboard.press('r'); await idle(page);
      assert.equal((await snapshot(page)).state.cfen,(await turn(page,home,'R')).cfen);
      assert.equal((await snapshot(page)).historyIndex,1);
      await shot('single');
      await page.locator('#undo').click(); await idle(page);
      assert.equal((await snapshot(page)).state.cfen,home);
      assert.equal((await snapshot(page)).historyIndex,0);
      return {token:'R',exactUndo:true};
    });
    await check('supported solve',async()=>{
      await page.locator('#stage').focus(); await page.keyboard.type('rufl'); await idle(page);
      await page.waitForFunction(()=>cubeExplorer.snapshot().historyIndex===4);
      assert.equal((await snapshot(page)).state.cfen,(await turn(page,home,'R U F L')).cfen);
      await page.locator('#solve-method').selectOption('cfop');
      await page.locator('#solve').click(); await idle(page);
      await page.waitForFunction(()=>!document.querySelector('#playback').hidden);
      const count=Number(await page.locator('#scrubber').getAttribute('max')); assert(count>0);
      await page.locator('#speed').selectOption('70'); await page.locator('#play').click();
      await page.waitForFunction(()=>cubeExplorer.snapshot().state.solved&&!document.querySelector('#reset').disabled,null,{timeout:120000});
      assert.equal((await snapshot(page)).state.cfen,home);
      assert.equal(await page.locator('#scrubber').inputValue(),String(count));
      return {size:3,method:'cfop',moves:count,exactSolvedState:true};
    });
    let sharedState, sharedPosition, sharedTitle;
    await check('checkpoint navigation',async()=>{
      const buttons=page.locator('#checkpoints button'), count=await buttons.count(); assert(count>=2);
      const samples=[];
      for(const index of [0,count-1,0]) {
        const button=buttons.nth(index), end=await button.getAttribute('data-index');
        await button.click(); await idle(page);
        assert.equal(await page.locator('#scrubber').inputValue(),end);
        assert.equal(await button.getAttribute('aria-current'),'step');
        const state=(await snapshot(page)).state;
        if(index===count-1) assert.equal(state.cfen,home);
        samples.push({name:await button.textContent(),position:Number(end),cfen:state.cfen});
      }
      sharedState=(await snapshot(page)).state.cfen; sharedPosition=await page.locator('#scrubber').inputValue(); sharedTitle=await page.locator('#sequence-title').textContent();
      await shot('checkpoints');
      return {count,samples};
    });
    await check('share and reopen',async()=>{
      await page.locator('#share').click();
      const link=await page.evaluate(()=>navigator.clipboard.readText()); assert(link.startsWith(base+'#'));
      const fresh=await setup(width), reopened=await fresh.newPage();
      await reopened.goto(link); await idle(reopened);
      assert.equal((await snapshot(reopened)).state.cfen,sharedState);
      assert.equal(await reopened.locator('#scrubber').inputValue(),sharedPosition);
      assert.equal(await reopened.locator('#sequence-title').textContent(),sharedTitle);
      await fresh.close();
      return {freshStorage:true,exactState:true,playbackPosition:Number(sharedPosition)};
    });
    await check('one 3^4 twist',async()=>{
      await page.locator('#size').selectOption('h3'); await idle(page);
      const before=await snapshot(page); assert.equal(before.state.dimension,4); assert.equal(before.state.size,3);
      const button=page.locator('#hyper-twists button').nth(4), token=await button.getAttribute('data-hyper-move');
      const expected=await turn(page,before.state.cfen,token);
      await button.click(); await idle(page);
      const after=await snapshot(page);
      assert.notEqual(after.state.hash,before.state.hash); assert.equal(after.state.cfen,expected.cfen);
      assert.equal(after.historyIndex,1); assert.equal(after.historyLength,2);
      await shot('hyper');
      return {token,exactState:true,beforeHash:before.state.hash,afterHash:after.state.hash};
    });
    results.push({viewport:{width,height:width===390?844:900},releaseSource:release.source,loadedMs,journeys});
    await context.close();
  }
  assert.deepEqual(errors,[]);
  const bytes=await readFile(archive);
  const showcase={version:1,archive:{name:archive.split('/').at(-1),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')},machine:{cores:os.cpus().length,memoryBytes:os.totalmem()},browser:browser.version(),results,errors,qualification:'Local headless Chromium; physical-device qualification remains open.'};
  await writeFile(`${evidence}/SHOWCASE.json`,JSON.stringify(showcase,null,2)+'\n');
} finally {await browser.close();}
