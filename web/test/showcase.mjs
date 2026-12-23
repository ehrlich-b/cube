import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, copyFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { assertHomepageViewport, homeViewports } from './homepage-viewport.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const evidence = process.env.CUBE_WEB_EVIDENCE || '../evidence';
await mkdir(evidence, {recursive:true});
const videoDir = process.env.CUBE_VIDEO_SCRATCH || '../video-scratch';
const recordVideo = process.env.CUBE_SHOWCASE_VIDEO === '1';
if (recordVideo) await mkdir(videoDir, {recursive:true});
const server = spawn('python3', ['-m','http.server','18765','--bind','127.0.0.1','--directory',process.env.SITE_DIR || 'dist/web'], {stdio:'ignore'});
const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH || undefined, args:['--no-sandbox','--enable-unsafe-swiftshader']});
try {
  for (const viewport of homeViewports) {
    const { width, height } = viewport;
    const context = await browser.newContext({viewport, ...(width === 390 && recordVideo ? {recordVideo:{dir:videoDir,size:viewport}} : {})});
    const page = await context.newPage();
    const errors = [], requests = [];
    context.on('request', request => requests.push({url:request.url(), at:Date.now()}));
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', dialog => { errors.push(`Unexpected dialog: ${dialog.message()}`); dialog.dismiss(); });
    page.on('console', msg => { if (msg.type()==='error') errors.push(msg.text()); });
    await page.addInitScript(() => { new PerformanceObserver(list => { for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') window.firstPaintTime = e.startTime; }).observe({type:'paint',buffered:true}); });
    await page.goto('http://127.0.0.1:18765/solver.html', {waitUntil:'domcontentloaded'});
    await assertHomepageViewport(page);
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Solved', null, {timeout:120000});
    assert.equal(await page.locator('#cube').getAttribute('data-solved'), 'true');
    assert.equal(await page.locator('.face-f span').count(), 9);
    assert.ok(await page.locator('.face-f span').first().evaluate(e => !!e.style.background));
    assert.match(await page.locator('#time').textContent(), /^\d+ ms$/);
    const network = await page.evaluate(() => ({paint:window.firstPaintTime, resources:[...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')].map(e=>({name:e.name,start:e.startTime,end:e.responseEnd,bytes:e.transferSize}))}));
    assert.ok(network.paint > 0);
    const before = network.resources.filter(e=>e.end <= network.paint).reduce((sum,e)=>sum+e.bytes,0);
    const paintAt = await page.evaluate(() => performance.timeOrigin + window.firstPaintTime);
    const tables = requests.filter(e=>/\.bin(?:\.[a-f0-9]+)?\.gz/.test(e.url));
    assert.ok(tables.length && tables.every(e=>e.at >= paintAt), JSON.stringify({paintAt, requests}));
    console.log(`${width}: first paint ${network.paint} ms; completed response bytes before paint ${before} bytes; table after paint ${Math.round(tables[0].at-paintAt)} ms`);
    await assertHomepageViewport(page);
    await page.screenshot({path:path.join(evidence,`showcase-${width}-solved.png`)});
    await page.locator('#size').selectOption('2');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Ready to solve');
    assert.equal(await page.locator('.face-f span').count(), 4);
    await page.locator('#size').selectOption('3');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Ready to solve');
    await page.locator('#scramble').click();
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Ready to solve');
    assert.equal(await page.locator('#cube').getAttribute('data-solved'), 'false');
    await page.screenshot({path:path.join(evidence,`showcase-${width}-scrambled.png`)});
    await page.locator('#solve').click();
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Solved', null, {timeout:120000});
    await page.screenshot({path:path.join(evidence,`showcase-${width}-resolved.png`)});
    await page.locator('.explore').click();
    await page.waitForSelector('#stage');
    await page.screenshot({path:path.join(evidence,`showcase-${width}-explorer.png`)});
    await page.goBack();
    await page.locator('#library').scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(evidence,`showcase-${width}-library.png`)});
    let followed = false;
    await page.route('https://gitlab.com/ehrlich-b/cube', route => { followed = true; return route.fulfill({status:200,contentType:'text/html',body:'Repository'}); });
    await page.getByRole('link',{name:'View repository ↗'}).click();
    assert.ok(followed);
    assert.deepEqual(errors, []);
    const video = page.video();
    await context.close();
    if (video) { const videoPath = await video.path(); await copyFile(videoPath,path.join(evidence,'site-clip.webm')); assert.ok((await stat(path.join(evidence,'site-clip.webm'))).size < 4_000_000); const probe = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-i',path.join(evidence,'site-clip.webm')], {encoding:'utf8'}); const duration = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(probe.stderr || ''); assert.ok(duration, 'video duration available'); assert.ok(Number(duration[1])*3600 + Number(duration[2])*60 + Number(duration[3]) <= 45, 'clip at most 45 seconds'); }
    console.log(`PASS ${width}x${height}: self solve, scramble, solve, explorer, repository, 0 pageerrors`);
  }
  // Exercise every supported solver size on the actual exported homepage.
  for (const viewport of homeViewports) {
    const { width } = viewport;
    const context = await browser.newContext({viewport});
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:18765/solver.html');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Solved', null, {timeout:120000});
    for (const size of [2, 4, 5, 6, 7]) {
      await page.locator('#size').selectOption(String(size));
      await page.waitForFunction(() => document.querySelector('#status').textContent === 'Ready to solve');
      assert.equal(await page.locator('#cube').getAttribute('data-solved'), 'false');
      await page.locator('#solve').click();
      await page.waitForFunction(() => document.querySelector('#status').textContent === 'Solved', null, {timeout:120000});
      assert.equal(await page.locator('#cube').getAttribute('data-solved'), 'true');
      console.log(`PASS ${width}: ${size}×${size} scramble and solve`);
    }
    // Legacy links must preserve both playback and the mixed cube in explorer.
    await page.goto('http://127.0.0.1:18765/#size=4&scramble=R+U&alg=F2');
    await page.waitForURL(url => /^\/explorer\.[a-f0-9]{16}\.html$/.test(url.pathname));
    await page.waitForFunction(() => document.querySelector('#reset')?.disabled === false && document.querySelector('#cfen')?.value);
    assert.match(new URL(page.url()).pathname, /explorer\.[a-f0-9]{16}\.html$/);
    const restored = await page.evaluate(() => JSON.parse(new URLSearchParams(location.hash.slice(1)).get('session')));
    assert.equal(restored.scramble, 'R U');
    assert.deepEqual(restored.sequence.moves, ['F2']);
    assert.equal(await page.locator('#size').inputValue(), '4');
    assert.equal(await page.locator('#algorithm').inputValue(), 'F2');
    assert.equal(await page.locator('#scrubber').inputValue(), '0');
    const expected = await page.evaluate(() => JSON.parse(cubeAPI(JSON.stringify({op:'state', size:4, moves:'R U'}))).data.state.cfen);
    assert.equal(await page.locator('#cfen').inputValue(), expected);
    await context.close();
    console.log(`PASS ${width}: legacy session opens in explorer`);
  }
  // Worker Wasm downloads can fail during startup and recover without a reload.
  {
    const context = await browser.newContext(); const page = await context.newPage();
    let failed = 0;
    let available = false;
    await context.route('**/*.wasm', route => {
      const referrer = route.request().headers().referer || '';
      if (!available && /\/worker(?:\.[a-f0-9]{16})?\.js$/.test(referrer)) {
        failed++;
        return route.fulfill({ status: 503, body: 'unavailable' });
      }
      return route.continue();
    });
    await page.goto('http://127.0.0.1:18765/solver.html');
    await page.waitForFunction(() => document.body.dataset.demoState === 'failed');
    assert.ok(failed > 0);
    assert.notEqual(await page.locator('#status').textContent(), 'Solved');
    available = true;
    await page.locator('#scramble').click();
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Ready to solve', null, {timeout:120000});
    await page.locator('#solve').click();
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Solved', null, {timeout:120000});
    await context.close();
    console.log('PASS transient Wasm failure recovers without reload');
  }
  const context = await browser.newContext(); const page = await context.newPage();
  await page.route('**/worker*.js', route => route.abort());
  await page.goto('http://127.0.0.1:18765/solver.html');
  let passed = true;
  try { await page.waitForFunction(() => document.querySelector('#status').textContent === 'Solved', null, {timeout:5000}); } catch { passed = false; }
  assert.equal(passed, false, 'journey must fail without worker');
  await context.close();
  console.log('PASS negative control: self-solve did not finish without worker');
} finally { await browser.close(); server.kill(); }
