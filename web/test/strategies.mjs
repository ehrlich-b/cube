import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { chromium } from 'playwright';
import { methods, notation, engineMoves } from '../strategies-data.js';
const check = process.argv[2] || 'all';
const evidence = new URL('../../../evidence/',import.meta.url).pathname;
await mkdir(evidence,{recursive:true});
const server = spawn('python3',['-u','-m','http.server','0','--bind','127.0.0.1','--directory','dist/web'],{stdio:['ignore','pipe','pipe']});
const port = await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{server.kill();reject(new Error('Local browser server did not start'));},10000);
  server.stdout.on('data',data=>{const match=/port (\d+)/.exec(String(data));if(match){clearTimeout(timer);resolve(Number(match[1]));}});
  server.once('exit',code=>{clearTimeout(timer);reject(new Error(`Local browser server exited: ${code}`));});
});
const executablePath = process.env.CHROMIUM_PATH || '/work/cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const browser = await chromium.launch({executablePath,args:['--no-sandbox']});
const receipts=[];
const activeRecordings=[];
async function recordViewport(context,page,file) {
  // Capture real Chromium JPEG frames. The cached ffmpeg supports VP9 rather
  // than this Playwright version's VP8 recording path, so encode explicitly.
  const cdp=await context.newCDPSession(page);
  const ffmpeg=spawn(process.env.FFMPEG_PATH || '/work/cache/ms-playwright/ffmpeg-1013/ffmpeg-linux',
    ['-y','-loglevel','error','-f','image2pipe','-vcodec','mjpeg','-r','12','-i','pipe:0','-an','-c:v','libvpx-vp9','-b:v','400k','-deadline','realtime','-cpu-used','8','-threads','1',file],{stdio:['pipe','ignore','pipe']});
  let latest, stderr='', stopped=false;
  ffmpeg.stderr.on('data',data=>{stderr+=data;});
  ffmpeg.stdin.on('error',()=>{});
  const completed=new Promise(resolve=>ffmpeg.on('close',code=>resolve(code)));
  cdp.on('Page.screencastFrame',({data,sessionId})=>{latest=Buffer.from(data,'base64');void cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>{});});
  await cdp.send('Page.startScreencast',{format:'jpeg',quality:60,maxWidth:390,maxHeight:844,everyNthFrame:1});
  const timer=setInterval(()=>{if(latest&&!ffmpeg.stdin.destroyed)ffmpeg.stdin.write(latest);},1000/12);
  const stop=async()=>{
    if(stopped)return;stopped=true;clearInterval(timer);
    await cdp.send('Page.stopScreencast').catch(()=>{});ffmpeg.stdin.end();
    assert.equal(await completed,0,stderr);assert.ok((await stat(file)).size>1000,'recorded browser frames');
    const probe=spawnSync(process.env.FFMPEG_PATH || '/work/cache/ms-playwright/ffmpeg-1013/ffmpeg-linux',['-i',file],{encoding:'utf8'});
    const duration=/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(probe.stderr);
    assert.ok(duration,'recording duration is readable');
    const seconds=Number(duration[1])*3600+Number(duration[2])*60+Number(duration[3]);
    assert.ok(seconds>5&&seconds<=45,'short recording covers the walkthrough');
    await writeFile(`${evidence}/recording-info.txt`,probe.stderr);
    console.log(`PASS browser recording: ${seconds} seconds, VP9, 390 × 844`);
  };
  activeRecordings.push(stop);return stop;
}
const idle = async page => {
  try { await page.waitForFunction(() => { const s=globalThis.cubeStrategies?.snapshot(); return s?.state && !s.busy && !s.running; },null,{timeout:60000}); }
  catch(error) {
    console.log(await page.evaluate(()=>({snapshot:cubeStrategies.snapshot(),animations:document.getAnimations().map(a=>({state:a.playState,time:a.currentTime})),hidden:document.hidden,speed:document.querySelector('#lesson-speed').value})));
    throw error;
  }
};
const snap = page => page.evaluate(()=>cubeStrategies.snapshot());
async function actualStickers(page) {
  const s=await snap(page);
  const visible=await page.locator('#lesson-cube .sticker').evaluateAll(els=>{
    const faces={}; for(const e of els){faces[e.dataset.face]??=[];faces[e.dataset.face][Number(e.dataset.index)]=e.dataset.color;} return faces;
  });
  assert.deepEqual(visible,s.state.faces,'visible stickers equal committed engine state');
}
async function run(page) {
  const before=await snap(page);
  await page.locator('#lesson-play').click();
  await idle(page);
  const after=await snap(page);
  assert.equal(after.position,after.moves.length,'every move played');
  await actualStickers(page);
  assert.notEqual(before.state.cfen,after.state.cfen,'algorithm changed cube');
  return after;
}
async function shot(page,name) {await page.screenshot({path:`${evidence}/${name}.png`});}
try {
  for(const width of [390,1440]) {
    const context=await browser.newContext({viewport:{width,height:width===390?844:1000}});
    const page=await context.newPage(); const errors=[];
    const stopRecording=check==='A4'&&width===390 ? await recordViewport(context,page,`${evidence}/strategies-390-walkthrough.webm`) : null;
    page.on('pageerror',e=>errors.push(e.message)); page.on('dialog',d=>{errors.push(`dialog: ${d.message()}`);void d.dismiss();});
    await page.goto(`http://127.0.0.1:${port}/solver.html`); await idle(page);
    await page.locator('#lesson-speed').selectOption('60');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no horizontal page overflow');
    if(check==='A1'||check==='all') {
      for(const id of Object.keys(methods)) {
        const card=page.locator(`[data-method="${id}"]`);
        const box=await card.boundingBox(); assert.ok(box.y+box.height<= (width===390?844:1000),'method is in first viewport');
        await card.click(); await idle(page);
        assert.equal((await snap(page)).method,id);
        assert.equal(await page.locator('#strategy-stages button').count(),methods[id].stages.length);
        assert.equal(await page.locator('#strategy-stages [aria-current="step"]').count(),1);
        await actualStickers(page);
      }
      await page.locator('[data-method="beginner"]').click();await idle(page);await page.evaluate(()=>scrollTo(0,0));
      await shot(page,`strategies-${width}-home`);
      const cube=await page.locator('#stage').boundingBox();assert.ok(cube.y+cube.height<= (width===390?844:1000),'live cube in first viewport');
      receipts.push({width,check,methods:Object.keys(methods),firstScreen:true});
    }
    if(check==='A2'||check==='all') {
      await page.locator('#notation-toggle').click(); await idle(page);
      assert.equal(await page.locator('#notation-primer').isVisible(),true);
      assert.equal(await page.locator('.notation-symbol').count(),20);
      for(const token of notation.flatMap(([,symbols])=>symbols.map(([token])=>token))) {
        const button=page.getByRole('button',{name:new RegExp(`^${token.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}:`)});
        await button.click();
        try { await page.waitForFunction(token=>[...document.querySelectorAll('.notation-symbol')].some(e=>e.dataset.played===token),token,{timeout:5000}); }
        catch(error) { throw new Error(`Notation ${token}: ${await page.locator('#lesson-notice').textContent()}`,{cause:error}); }
        assert.equal(await button.locator('.sticker').count(),54);
      }
      await page.locator('#notation-primer').scrollIntoViewIfNeeded();await shot(page,`strategies-${width}-notation`);
      await page.locator('#notation-close').click();assert.equal(await page.locator('#notation-primer').isVisible(),false);
      receipts.push({width,check,symbols:20,animations:true});
    }
    if(check==='A3'||check==='all') {
      for(const [id,method] of Object.entries(methods)) {
        await page.locator(`[data-method="${id}"]`).click(); await idle(page);
        for(const [index,stage] of method.stages.entries()) {
          await page.locator('#strategy-stages button').nth(index).click();await idle(page);
          assert.equal(await page.locator('#stage-title').textContent(),stage.name);
          for(const field of ['goal','look','tip'])assert.ok((await page.locator(`#stage-${field}`).textContent()).length>20);
          if(stage.algorithms.length>3){
            assert.match(await page.locator('#more-cases').textContent(),/^\+\d+ more/);
            if(id==='cfop'&&stage.name==='OLL') {
              assert.equal(await page.locator('.strategy-case:visible').count(),3);
              await page.locator('#strategy-cases').scrollIntoViewIfNeeded();
              await shot(page,`strategies-${width}-three-case-limit`);
            }
            await page.locator('#more-cases').click();await idle(page);
          }
          assert.equal(await page.locator('.strategy-case:visible').count(),stage.algorithms.length);
          for(const [caseIndex,algorithm] of stage.algorithms.entries()) {
            await page.locator('.strategy-case').nth(caseIndex).click();await idle(page);
            const before=await snap(page);assert.deepEqual(before.moves,algorithm.moves.split(/\s+/));
            const f=before.base.faces;
            const cross=()=>[1,3,5,7].every(i=>f.D[i]===f.D[4])&&['F','R','B','L'].every(face=>f[face][7]===f[face][4]);
            const layer=()=>f.D.every(c=>c===f.D[4])&&['F','R','B','L'].every(face=>[6,7,8].every(i=>f[face][i]===f[face][4]));
            const twoLayers=()=>layer()&&['F','R','B','L'].every(face=>[3,4,5].every(i=>f[face][i]===f[face][4]));
            if(id==='beginner'&&index===1)assert.ok(cross(),'corner case preserves cross');
            if(id==='beginner'&&index===2)assert.ok(layer(),'middle case preserves first layer');
            if((id==='beginner'&&index>=3)||(id==='cfop'&&index>=2))assert.ok(twoLayers(),`${id}/${algorithm.name} preserves lower layers`);
            if(id==='cfop'&&stage.name==='PLL')assert.ok(f.U.every(c=>c===f.U[4]),'PLL preserves oriented top');

            // Independently ask the same real engine to replay every published
            // practice algorithm; UI playback is exercised separately below.
            const end=await page.evaluate(async ({cfen,moves})=>{
              const {version} = await (await fetch('./version.json')).json();
              window.strategyOracle ??= (await import(new URL(`./engine.${version}.js`,location.href).href)).loadEngine();
              return (await window.strategyOracle)({op:'state',cfen,moves}).state;
            },{cfen:before.base.cfen,moves:engineMoves(before.moves.join(' '))});
            assert.equal(end.solved,true,`${id}/${stage.name}/${algorithm.name} solves prepared case`);
            await actualStickers(page);
          }
          if(id==='cfop'&&stage.name==='F2L'){await page.locator('#walkthrough').scrollIntoViewIfNeeded();await shot(page,`strategies-${width}-f2l`);}
          if(id==='cfop'&&stage.name==='OLL'){await page.locator('#walkthrough').scrollIntoViewIfNeeded();await shot(page,`strategies-${width}-nine-cases`);}
        }
      }
      await page.locator('[data-method="roux"]').click();await idle(page);
      await page.locator('#strategy-stages button').nth(3).click();await idle(page);
      await page.evaluate(()=>{let seed=1;Math.random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};});
      await page.locator('#practice-lse').click();await idle(page);
      const complete=(await snap(page)).completeCases;
      assert.equal(complete.length,3,'full LSE has three checkpoints');
      assert.ok(complete.every(c=>c.moves.length),'fixture exercises every LSE phase');
      const lseCheckpoints=[];
      for(let i=0;i<3;i++) {
        await page.locator('.strategy-case').nth(i).click();await idle(page);
        const before=await snap(page);assert.equal(before.state.cfen,complete[i].start);
        if(before.moves.length)await run(page);
        const after=await snap(page);
        if(i<2)assert.equal(after.state.cfen,complete[i+1].start,'LSE checkpoints form one continuous solve');
        else assert.equal(after.state.solved,true,'full LSE solves all faces and centers');
        lseCheckpoints.push({name:complete[i].name,start:before.state.cfen,end:after.state.cfen,moves:after.moves});
      }
      await page.locator('#walkthrough').scrollIntoViewIfNeeded();await shot(page,`strategies-${width}-six-edges`);
      receipts.push({width,fullLSE:lseCheckpoints});

      await page.locator('#engine-showcase').scrollIntoViewIfNeeded();await page.locator('#status').filter({hasText:'Solved'}).waitFor({timeout:60000});await shot(page,`strategies-${width}-engine`);
      assert.ok(await page.locator('#engine-showcase #scramble').isVisible());
      await page.locator('#library').scrollIntoViewIfNeeded();assert.match(await page.locator('#library h2').textContent(),/Use this cube in code/);await shot(page,`strategies-${width}-code`);
      receipts.push({width,check,stages:Object.values(methods).reduce((n,m)=>n+m.stages.length,0),cases:Object.values(methods).flatMap(m=>m.stages.flatMap(s=>s.algorithms)).length,preserved:['engine','code']});
    }
    if(check==='A4'||check==='all') {
      // Reproducible practice scramble while exercising the actual public button.
      await page.locator('[data-method="beginner"]').click();await idle(page);
      await page.evaluate(()=>{Date.now=()=>1794146400000;});
      await page.locator('#start-guided').click();await idle(page);
      let current=await snap(page);assert.equal(current.guided,true);assert.equal(current.state.solved,false);
      assert.equal(await page.locator('.strategy-case:visible').count(),0);
      const start=current.state.cfen, checkpoints=[];
      await page.locator('.strategy-workspace').evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'})); await shot(page,`strategies-${width}-beginner-scramble`);
      for(let i=0;i<current.checkpoints.length;i++) {
        current=await snap(page);assert.equal(current.stage,i);
        const before=current.base.cfen;
        if(current.moves.length)await run(page);
        current=await snap(page);
        assert.equal(current.state.cfen,current.checkpoints[i].after,'checkpoint matches planned state');
        checkpoints.push({title:current.checkpoints[i].title,before,after:current.state.cfen,moves:current.moves});
        console.log(`${width}px beginner checkpoint ${i+1}/${current.checkpoints.length}: ${current.moves.length} moves`);
        await page.locator('#next-stage').click();await idle(page);
      }
      current=await snap(page);assert.equal(current.state.solved,true);
      for(const face of Object.values(current.state.faces))assert.ok(face.every(color=>color===face[4]),'all six visible faces uniform');
      await page.locator('.strategy-workspace').evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));await shot(page,`strategies-${width}-beginner-solved`);
      // Back and step use the inverse move and return to the same solved frame.
      const solved=current.state.cfen;await page.locator('#lesson-back').click();await idle(page);assert.notEqual((await snap(page)).state.cfen,solved);
      await page.locator('#lesson-step').click();await idle(page);assert.equal((await snap(page)).state.cfen,solved);
      await page.locator('[data-method="cfop"]').click();await idle(page);await page.locator('#strategy-stages button').nth(3).click();await idle(page);
      const plls=[];
      for(let i=0;i<3;i++) {
        await page.locator('.strategy-case').nth(i).click();await idle(page);
        const before=await snap(page);const after=await run(page);assert.equal(after.state.solved,true);
        plls.push({name:methods.cfop.stages[3].algorithms[i].name,before:before.state.cfen,after:after.state.cfen,moves:after.moves});
      }
      await page.locator('.strategy-workspace').evaluate(e=>e.scrollIntoView({block:'start',behavior:'instant'}));await shot(page,`strategies-${width}-pll`);
      receipts.push({width,check,start,scramble:current.scramble,checkpoints,solved,plls});
    }
    assert.deepEqual(errors,[]);
    if(stopRecording)await stopRecording();
    await context.close();
    console.log(`PASS ${check} at ${width}px`);
  }
  await writeFile(`${evidence}/${check}-browser.json`,JSON.stringify(receipts,null,2)+'\n');
}finally{for(const stop of activeRecordings)await stop();await browser.close();server.kill();}
