import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {access, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {exportPages, readRuntimeAssets} from '../build-pages.mjs';
import {checkReleaseBytes, measureReleaseBytes} from './release-bytes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const parent = 'fbd23e558fb34501643c3e72c6ad1ad8b002e7ed';
const evidence = path.resolve(process.env.CUBE_WEB_EVIDENCE || path.join(root, '../evidence'));
const scratch = path.resolve(process.env.CUBE_LAYOUT_SCRATCH || path.join(root, '../scratch/layout'));
assert.ok(!evidence.startsWith(root) && !scratch.startsWith(root), 'outputs outside checkout');
await mkdir(evidence, {recursive:true});
await mkdir(scratch, {recursive:true});
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8'}).trim();
assert.equal(git('merge-base', parent, 'HEAD'), parent, 'build on the passed showcase');
// Composition and demo ownership may evolve, along with the restored wide-turn
// optimizer, CFEN shape and lookup ownership contracts; rendering materials
// and the solver stay intact.
const allowed = ['web/index.html', 'web/style.css', 'web/test/showcase-layout.mjs', 'web/test/release-bytes.mjs', 'web/test/release.mjs', 'web/app.js', 'web/build-pages.mjs', 'web/showcase.js', 'web/showcase-demo.js', 'web/test/showcase-takeover.mjs', 'internal/cube/optimizer.go', 'internal/cube/ds_optimizer_wide_equivalence_test.go', 'internal/cfen/conversion.go', 'internal/cfen/ds_cfen_direct_structure_test.go', 'internal/cube/algorithms.go', 'internal/cube/ds_lookup_slice_ownership_test.go'];
for (const name of git('diff', '--name-only', parent).split('\n').filter(Boolean)) assert.ok(allowed.includes(name), `scope: ${name}`);
if (process.argv.includes('--policy')) {
  const authors = git('log', `${parent}..HEAD`, '--format=%an <%ae>|%cn <%ce>').split('\n').filter(Boolean);
  assert.ok(authors.length, 'candidate is committed');
  for (const author of authors) assert.equal(author, 'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
  const packages = JSON.parse(await readFile(path.join(root,'web/package-lock.json'))).packages;
  const dependencies = {};
  for (const name of ['esbuild','binaryen','playwright','playwright-core','three']) {
    const actual = JSON.parse(await readFile(path.join(root,'web/node_modules',name,'package.json'))).version;
    assert.equal(actual,packages[`node_modules/${name}`].version);
    dependencies[name] = actual;
  }
  const executable = process.env.CHROMIUM_PATH || chromium.executablePath();
  await access(executable);
  const policy = {source:git('rev-parse','HEAD'),parent,ancestor:git('merge-base',parent,'HEAD'),authors,hostname:os.hostname(),isForge:os.hostname()==='forge',dependencies,executable,
    scope:git('diff','--name-only',parent),qualification:'Composition and ordinary product tests only; no OS kernel checks, privileged actions, installation commands or remote writes are required. Browser checks fail on dialogs. Headless choices use the explicit brief dimensions and passed parent.'};
  await writeFile(path.join(evidence,'policy.json'),JSON.stringify(policy,null,2)+'\n');
  console.log('PASS passed-parent ancestry, commit identities, composition scope, cached dependencies and exact hostname policy');
  process.exit(0);
}
const assets = await readRuntimeAssets(path.join(root, 'web'));
const baselineAssets = new Map(assets);
for (const name of ['index.html', 'style.css', 'app.js', 'showcase.js']) baselineAssets.set(name, execFileSync('git', ['show', `${parent}:web/${name}`], {cwd:root}));
await exportPages(baselineAssets, path.join(scratch, 'parent'));
const candidate = path.join(root, 'dist/web');
const readExport = async directory => new Map(await Promise.all((await readdir(directory)).filter(name => (!['release.json','SHA256SUMS'].includes(name) && !name.endsWith('.gz')) || /\.bin\.[a-f0-9]{16}\.gz$/.test(name)).map(async name => [name, await readFile(path.join(directory,name))])));
const currentFiles = await readExport(candidate);
const expected = path.join(scratch, 'expected');
await exportPages(assets, expected);
assert.deepEqual(currentFiles, await readExport(expected), 'test the exact same-source exported dist/web');
const parentFiles = await readExport(path.join(scratch, 'parent'));
for (const name of parentFiles.keys()) if (/^showcase-demo\./.test(name)) parentFiles.delete(name);
const parentBytes = measureReleaseBytes(parentFiles);
const currentBytes = measureReleaseBytes(currentFiles);
checkReleaseBytes(currentBytes.bytes);
const changedAssets = [];
for (const name of ['index.html', 'style.css', 'app.js', 'showcase.js', 'showcase-demo.js']) {
  const exportedName = name === 'index.html' ? name : [...currentFiles.keys()].find(n => n.startsWith(name.slice(0,name.lastIndexOf('.')) + '.') && n.endsWith(path.extname(name)));
  const oldName = name === 'index.html' ? name : Object.keys(parentBytes.assets).find(n => n.startsWith(name.slice(0,name.lastIndexOf('.')) + '.') && n.endsWith(path.extname(name)));
  changedAssets.push({name, parent:parentBytes.assets[oldName] || {bytes:0,gzipBytes:0,lazy:false}, candidate:currentBytes.assets[exportedName]});
}
const newLandingStylesheet = changedAssets.find(asset => asset.name === 'style.css').candidate;
const report = {source:git('rev-parse','HEAD'), parent, fixture:'R U', workers:1, viewports:[], bytes:{parent:parentBytes.bytes, candidate:currentBytes.bytes, added:Object.fromEntries(Object.keys(currentBytes.bytes).map(k => [k,currentBytes.bytes[k]-parentBytes.bytes[k]])), changedAssets,newLandingStylesheet}, qualifiers:'Local Chromium only; no load-speed, physical-device or broad performance claim.'};
const server = http.createServer(async (req,res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const [kind, ...parts] = url.pathname.slice(1).split('/');
    assert.ok(['parent','candidate'].includes(kind));
    const name = parts.join('/') || 'index.html';
    assert.ok(!name.includes('..'));
    const data = await readFile(path.join(kind === 'parent' ? path.join(scratch,'parent') : candidate, name));
    res.setHeader('Content-Type', ({'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.svg':'image/svg+xml'})[path.extname(name)] || 'application/octet-stream');
    res.end(data);
  } catch {res.writeHead(404);res.end();}
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const styleSnapshot = async (page, selectors, properties) => page.evaluate(({selectors,properties}) => Object.fromEntries(selectors.map(selector => {
  const s = getComputedStyle(document.querySelector(selector));
  return [selector,Object.fromEntries(properties.map(p => [p,s[p]]))];
})), {selectors,properties});
const idle = page => page.waitForFunction(() => document.querySelector('#status')?.textContent === 'Solved', null, {timeout:120000});
const stageSelectors = ['.cube','.face-f','.face-r','.face-u'];
const stageProperties = ['width','height','transform','backgroundColor','borderWidth','borderRadius','padding','gap','backfaceVisibility'];
const explorerSelectors = ['#size','#scramble','#solve','#view-3d','.face','.sticker'];
const explorerProperties = ['fontSize','fontFamily','color','backgroundColor','borderColor','borderRadius','padding','minHeight','gap','boxShadow'];
async function layout(page, width, height, enlarged = false) {
  const selectors = ['.playground','#size','#scramble','#solve','.code-link','.explore'];
  const boxes = {};
  const overflow = await page.evaluate(() => ({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll('body *')].map(e => ({tag:e.tagName,class:e.className,x:e.getBoundingClientRect().x,right:e.getBoundingClientRect().right})).filter(b => b.x < -1 || b.right > innerWidth+1).slice(0,12)}));
  assert.ok(overflow.scrollWidth <= width, `no page overflow: ${JSON.stringify(overflow)}`);
  for (const selector of selectors) {
    const b = await page.locator(selector).boundingBox();
    assert.ok(b && b.width > 0 && b.height > 0 && b.x >= 0 && b.x+b.width <= width+.5, `${selector} fits width`);
    if (!enlarged) assert.ok(b.y >= 0 && b.y+b.height <= height, `${selector} visible without scrolling`);
    if (selector !== '.playground') assert.ok(b.height >= 44 && b.width >= 44, `${selector} 44 px target`);
    boxes[selector] = b;
  }
  const clipped = await page.evaluate(() => {
    const selectors = ['.hero h1','.hero-copy>p:not(.eyebrow)', '.hero-actions a','.play-top span','.results span','.results strong','.controls label','.controls button','.controls select'];
    const failures = [];
    for (const e of document.querySelectorAll(selectors.join(','))) {
      const b = e.getBoundingClientRect();
      if (e instanceof HTMLSelectElement) {
        const s = getComputedStyle(e), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
        ctx.font = s.font;
        const required = ctx.measureText(e.selectedOptions[0].textContent).width + parseFloat(s.paddingLeft) + parseFloat(s.paddingRight) + 24;
        if (required > b.width) failures.push(`Selected label needs ${required}px in ${b.width}px`);
      }
      if (e.matches('.controls :is(label,button,select),.hero-actions a') && (e.scrollWidth > e.clientWidth+1 || e.scrollHeight > e.clientHeight+1)) failures.push(e.outerHTML);
      const range = document.createRange();
      for (const child of e.childNodes) if (child.nodeType === Node.TEXT_NODE && child.textContent.trim()) {
        range.selectNodeContents(child);
        for (const r of range.getClientRects()) {
          // Glyph bounds can extend beyond a tight heading line box; only an
          // ancestor that clips overflow can actually hide those glyphs.
          for (let a = e; a; a = a.parentElement) {
            const s = getComputedStyle(a), ab = a.getBoundingClientRect();
            if ((/hidden|clip|auto|scroll/.test(s.overflowX) && (r.left < ab.left-1 || r.right > ab.right+1)) || (/hidden|clip|auto|scroll/.test(s.overflowY) && (r.top < ab.top-1 || r.bottom > ab.bottom+1))) failures.push(e.outerHTML);
          }
          if (e.matches('button,.hero-actions a') && (r.left < b.left-1 || r.right > b.right+1 || r.top < b.top-1 || r.bottom > b.bottom+1)) failures.push(e.outerHTML);
        }
      }
    }
    return failures;
  });
  assert.deepEqual(clipped, [], 'no clipped labels or controls');
  return boxes;
}
try {
  browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox','--disable-dev-shm-usage','--enable-unsafe-swiftshader']});
  report.browser = browser.version();
  for (const [width,height] of [[390,844],[1440,900]]) {
    const context = await browser.newContext({viewport:{width,height}, serviceWorkers:'block'});
    const errors = [];
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    context.on('page', p => {p.on('pageerror', e => errors.push(e.message));p.on('dialog', async d => {errors.push('unexpected dialog');await d.dismiss();});});
    // Keep the real worker and solver, with one shallow deterministic input at its public request boundary.
    await context.addInitScript(() => {
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(message,...rest) {
        if (message.request?.op === 'state' && message.request.moves) message = {...message,request:{...message.request,moves:'R U'}};
        return send.call(this,message,...rest);
      };
    });
    const page = await context.newPage();
    await page.goto(`${origin}/parent/`);await idle(page);
    const parentMaterials = await styleSnapshot(page,stageSelectors,stageProperties);
    const parentExplorer = await page.locator('.explore').getAttribute('href');
    await page.goto(new URL(parentExplorer,`${origin}/parent/`).href);
    await page.waitForFunction(() => document.querySelector('#reset') && !document.querySelector('#reset').disabled);
    const explorerBefore = await styleSnapshot(page,explorerSelectors,explorerProperties);
    await page.goto(`${origin}/candidate/`);await idle(page);
    assert.equal(await page.locator('h1').textContent(), 'Make a mess.Watch the engine work.');
    assert.equal(await page.locator('.hero-copy>p:not(.eyebrow)').textContent(), 'A cube solver you can play with. A Go engine you can build with.');
    assert.equal(await page.locator('select').count(), 1);
    assert.equal(await page.locator('.face-f span').count(), 9);
    assert.equal(await page.locator('#cube').getAttribute('data-solved'),'true');
    assert.deepEqual(await styleSnapshot(page,stageSelectors,stageProperties),parentMaterials,'unchanged cube geometry and materials');
    const normal = await layout(page,width,height);
    assert.equal(normal['.playground'].width, width === 390 ? 358 : 760);
    if (width === 390) assert.equal(normal['.playground'].height,288,JSON.stringify(await page.locator('.playground').evaluate(e => ({height:e.clientHeight,rows:getComputedStyle(e).gridTemplateRows,children:[...e.children].map(c => ({class:c.className,height:c.getBoundingClientRect().height,min:getComputedStyle(c).minHeight}))}))));
    const copy = await page.locator('.hero-copy').boundingBox();
    assert.equal(copy.x,width === 390 ? 16 : 64);
    if (width === 1440) {assert.equal(copy.width,440);assert.equal(normal['.playground'].x-copy.x-copy.width,112);}
    const colors = await styleSnapshot(page,['body','.playground','#solve','.live','.results span'],['backgroundColor','color']);
    assert.equal(colors.body.backgroundColor,'rgb(245, 244, 239)');
    assert.equal(colors['.playground'].backgroundColor,'rgb(21, 27, 34)');
    assert.equal(colors['#solve'].backgroundColor,'rgb(40, 85, 217)');
    assert.equal(colors['.live'].color,'rgb(255, 255, 255)');
    assert.equal(colors['.results span'].color,'rgb(255, 255, 255)');
    await page.screenshot({path:path.join(evidence,`stage-${width}.png`)});
    await page.locator('#size').selectOption('2');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Ready to solve');
    assert.equal(await page.locator('.face-f span').count(),4);
    await page.locator('#scramble').click();
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Ready to solve');
    assert.equal(await page.locator('#cube').getAttribute('data-solved'),'false');
    await page.locator('#solve').click();await idle(page);
    assert.equal(await page.locator('#cube').getAttribute('data-solved'),'true');
    // Text-only enlargement, including px labels: collect first so descendants double exactly once.
    await page.evaluate(() => {
      const sizes = [...document.querySelectorAll('body,body *')].map(e => [e,parseFloat(getComputedStyle(e).fontSize)]);
      for (const [e,size] of sizes) e.style.fontSize = `${size*2}px`;
    });
    const enlarged = await layout(page,width,height,true);
    assert.ok(enlarged['.playground'].height > normal['.playground'].height,'text can grow stage vertically');
    await page.locator('.code-link').click();
    assert.equal(new URL(page.url()).hash,'#library');
    assert.ok(await page.locator('#library').isVisible());
    await page.locator('.explore').click();
    await page.waitForFunction(() => document.querySelector('#reset') && !document.querySelector('#reset').disabled);
    assert.match(new URL(page.url()).pathname,/explorer\.[a-f0-9]{16}\.html$/);
    const explorerAfter = await styleSnapshot(page,explorerSelectors,explorerProperties);
    assert.deepEqual(explorerAfter,explorerBefore,'explorer controls and cube materials retain parent styles');
    await page.screenshot({path:path.join(evidence,`explorer-${width}.png`),fullPage:true});
    assert.deepEqual(errors,[]);
    report.viewports.push({width,height,normal,enlarged,colors,explorerBefore,explorerAfter,realSolves:3});
    await context.close();
    console.log(`PASS ${width}x${height}: stage, 44px controls, first-screen actions, 200% text, real solve and unchanged explorer`);
  }
  await writeFile(path.join(evidence,'layout.json'),JSON.stringify(report,null,2)+'\n');
  console.log(`PASS exported asset budgets; added bytes ${JSON.stringify(report.bytes.added)} (no load-speed claim)`);
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
