import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {access, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {exportPages, readRuntimeAssets, runtimeAssets} from '../build-pages.mjs';
import {measureReleaseBytes, checkReleaseBytes} from './release-bytes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const evidence = path.resolve(process.env.CUBE_WEB_EVIDENCE || path.join(root, '../evidence'));
const scratch = path.resolve(path.join(root, '../scratch/inspector'));
assert.ok(!evidence.startsWith(root) && !scratch.startsWith(root));
await mkdir(evidence, {recursive:true}); await mkdir(scratch, {recursive:true});
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8'}).trim();
const parent = '7b413a4c1b7f4588a598921a400b074f2e378aad';
const source = git('rev-parse', 'HEAD');
const mode = process.argv[2] || '--all';
if (['--policy', '--identity', '--headless', '--ancestry'].includes(mode)) {
  assert.equal(git('merge-base', parent, 'HEAD'), parent);
  assert.equal(git('merge-base', '3827bc5a442d78ca2434efc106922490330ea858', 'HEAD'), '3827bc5a442d78ca2434efc106922490330ea858');
  assert.equal(git('branch', '--show-current'), 'codex/cube-origin-inspector-1105-r11061211-20261107');
  const identities = git('log', `${parent}..HEAD`, '--format=%an <%ae>|%cn <%ce>').split('\n').filter(Boolean);
  assert.ok(identities.length, 'candidate must be committed');
  for (const identity of identities) assert.equal(identity, 'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
  const previous = '3827bc5a442d78ca2434efc106922490330ea858';
  assert.equal(git('-C', '../sources/previous', 'rev-parse', 'HEAD'), previous);
  assert.equal(git('-C', '../sources/receipt', 'rev-parse', 'HEAD'), parent);
  const lock = JSON.parse(await readFile(path.join(root, 'web/package-lock.json'))).packages;
  const dependencies = {};
  if (mode === '--policy') {
    for (const name of ['playwright', 'playwright-core', 'esbuild', 'binaryen', 'three']) {
      dependencies[name] = JSON.parse(await readFile(path.join(root, 'web/node_modules', name, 'package.json'))).version;
      assert.equal(dependencies[name], lock[`node_modules/${name}`].version);
    }
    await access(process.env.CHROMIUM_PATH || chromium.executablePath());
  }
  assert.equal(process.env.GOMAXPROCS, '2');
  const test = await readFile(fileURLToPath(import.meta.url), 'utf8');
  assert.ok(test.includes('headless:true'));
  assert.ok(test.includes("errors.push('Unexpected dialog')"));
  const report = {source, parent, previous, identities, hostname:os.hostname(), isForge:os.hostname() === 'forge', dependencies, workers:1,
    decisions:'The screen answers what this solve changed. Reuse the current view, preserve playback, and use an inline fixed pair of actions. No item list or plan limit was introduced. Receipt layout covers 12 long-value fields and 0/1/12/13 move previews. Headless decisions require no question or dialog. The dependency uses resultingCFEN for the requested result CFEN.',
    qualifiers:'Cached Chromium only; physical devices and broad performance unmeasured. No installs, pushes, deployment, posting or privileged operations.'};
  await writeFile(path.join(evidence, `inspector${mode}.json`), JSON.stringify(report, null, 2) + '\n');
  console.log(`PASS ${mode}: reviewed and receipt ancestry, exact source checkouts, candidate identities, exact host check and headless decisions${mode === '--policy' ? ', locked cached prerequisites' : ''}`);
  process.exit(0);
}

const filesAt = async directory => new Map(await Promise.all((await readdir(directory)).map(async name => [name, await readFile(path.join(directory, name))])));
const files = await filesAt(path.join(root, 'dist/web'));
await exportPages(await readRuntimeAssets(path.join(root, 'web')), path.join(scratch, 'expected'));
const hashes = files => Object.fromEntries([...files].map(([name, bytes]) => [name, createHash('sha256').update(bytes).digest('hex')]));
assert.deepEqual(hashes(files), hashes(await filesAt(path.join(scratch, 'expected'))), 'exercise exact source-bound dist/web');
const version = JSON.parse(files.get('version.json')).version;
assert.ok(runtimeAssets.includes('showcase-inspector.js'));
assert.ok(files.has(`showcase-inspector.${version}.js`));
for (const [name, bytes] of files) {
  if (!/\.(html|css|js)$/.test(name)) continue;
  for (const match of bytes.toString().matchAll(/\.\/([\w.-]+\.(?:html|css|js|svg|wasm|gz|txt))\b/g)) assert.ok(files.has(match[1]), `${name}: ${match[1]}`);
}
const bytes = measureReleaseBytes(files); checkReleaseBytes(bytes.bytes);
await writeFile(path.join(evidence, 'inspector-graph.json'), JSON.stringify({source, version, hashes:hashes(files), bytes:bytes.bytes}, null, 2) + '\n');
console.log('PASS exported source-bound inspector graph and inherited byte budgets', JSON.stringify(bytes.bytes));
if (mode === '--graph') process.exit(0);

const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
  if (!files.has(name)) {res.writeHead(404); res.end(); return;}
  res.setHeader('Content-Type', ({'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.wasm':'application/wasm', '.svg':'image/svg+xml'})[path.extname(name)] || 'application/octet-stream');
  res.end(files.get(name));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const report = {source, version, workers:1, cases:[], qualifiers:'Shallow fixed states; at most three real solves per case. Local cached Chromium; no physical devices or broad performance measured.'};
let browser;
const snap = page => page.evaluate(() => cubeExplorer.snapshot());
const idle = page => page.waitForFunction(() => window.cubeExplorer?.snapshot().state && !document.querySelector('#solve').disabled);
async function activate(page, selector, keyboard) {
  const target = page.locator(selector);
  if (!keyboard) {await target.click(); return;}
  // Traverse the actual tab order; do not invoke handlers or focus with script.
  for (let i = 0; i < 180; i++) {
    if (await target.evaluate(node => node === document.activeElement)) {await page.keyboard.press('Enter'); return;}
    await page.keyboard.press('Tab');
  }
  assert.fail(`Keyboard could not reach ${selector}`);
}
function preserved(before, after) {
  assert.deepEqual(after.state, before.state, 'editable CFEN and state preserved');
  assert.equal(after.revision, before.revision, 'adapter revision preserved');
  assert.deepEqual(after.session, before.session, 'cursor, sequence, camera and full history preserved');
  assert.deepEqual(after.log, before.log);
  assert.deepEqual(after.receipt, before.receipt, 'receipt unchanged');
}
async function displayedCFEN(page, snapshot) {
  // Encode the six GPU-readback faces, then canonicalize their CFEN spelling.
  // No adapter state or renderer color metadata supplies the displayed stickers.
  const faces = snapshot.rendered;
  const raw = `${faces.U[4]}${faces.F[4]}|${[...'URFDLB'].map(face => faces[face].join('')).join('/')}`;
  return page.evaluate(cfen => JSON.parse(cubeAPI(JSON.stringify({op:'state', cfen}))).data.state.cfen, raw);
}
async function preservedView(page, before, after) {
  preserved(before, after);
  assert.deepEqual(after.inspection, before.inspection, 'selected endpoint and retained receipt');
  assert.deepEqual(after.rendered, before.rendered, 'actual displayed stickers');
  const endpoint = after.inspection.inspecting;
  const label = endpoint ? `Inspecting ${endpoint}` : 'Playback view';
  assert.equal(await page.locator('[data-inspect-status]').textContent(), label);
  assert.equal(await page.locator('#state-label').textContent(), endpoint ? label : after.state.solved ? '● Solved' : '● Mixed');
  assert.equal(await displayedCFEN(page, after), endpoint === 'start' ? after.receipt.initialCFEN : endpoint === 'solved' ? after.receipt.resultingCFEN : after.state.cfen);
}
async function attemptTurn(page, keyboard) {
  if (keyboard) {await page.keyboard.press('r'); return;}
  await page.locator('#home-view').click();
  await page.locator('#stage').scrollIntoViewIfNeeded();
  const box = await page.locator('#stage').boundingBox();
  const p = {x:box.x + box.width / 2, y:box.y + box.height / 2};
  await page.mouse.move(p.x, p.y); await page.mouse.down();
  assert.equal(await page.locator('#stage').getAttribute('data-dragging'), 'turn');
  await page.mouse.move(p.x + 95, p.y + 12, {steps:8}); await page.mouse.up();
}
async function committedTurn(page, keyboard, endpoint) {
  await activate(page, endpoint === 'start' ? '[data-inspect-before]' : '[data-inspect-after]', keyboard);
  const before = await snap(page);
  await attemptTurn(page, keyboard); await idle(page);
  const move = /Turned (.+)\./.exec(await page.locator('#notice').textContent())?.[1];
  assert.ok(move, 'deliberate edit commits an explicit turn');
  if (keyboard) assert.equal(move, 'R');
  const expected = await page.evaluate(({cfen, moves}) => JSON.parse(cubeAPI(JSON.stringify({op:'twist', cfen, moves}))).data.state.cfen, {cfen:before.state.cfen, moves:move});
  const after = await snap(page);
  assert.equal(after.state.cfen, expected, 'edit begins at playback, not the inspected endpoint');
  assert.equal(await displayedCFEN(page, after), expected);
  assert.equal(after.historyIndex, before.historyIndex + 1);
  assert.equal(after.historyLength, before.historyLength + 1);
  assert.deepEqual(after.log.states.slice(0, -1), before.log.states);
  assert.equal(after.receipt, null); assert.equal(after.inspection.inspecting, null);
  assert.equal(after.session.sequence, null);
  assert.equal(await page.locator('#solve-inspector').isVisible(), false);
  assert.equal(await page.locator('#state-label').textContent(), after.state.solved ? '● Solved' : '● Mixed');
  await page.waitForTimeout(200); assert.equal((await snap(page)).state.cfen, expected, 'old answer never replays');
}
async function session(width, reduced, pathname) {
  const context = await browser.newContext({viewport:{width, height:width === 390 ? 844 : 900}, reducedMotion:reduced ? 'reduce' : 'no-preference', serviceWorkers:'block'});
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.addInitScript(() => {
    const NativeWorker = Worker;
    window.inspectorProbe = {solves:0, originals:[], frozen:[]};
    window.addEventListener('pointerdown', event => {inspectorProbe.pointerID = event.pointerId;}, true);
    window.Worker = class extends NativeWorker {
      callback = null;
      constructor(...args) {
        super(...args);
        super.addEventListener('message', ({data}) => {
          if (!data.type && data.data?.receipt) {
            const receipt = data.data.receipt;
            inspectorProbe.originals.push(structuredClone(receipt));
            const freeze = value => {if (value && typeof value === 'object') {Object.values(value).forEach(freeze); Object.freeze(value);}};
            freeze(receipt); inspectorProbe.frozen.push(receipt);
          }
          this.callback?.({data});
        });
      }
      set onmessage(fn) {this.callback = fn;} get onmessage() {return this.callback;}
      postMessage(message, ...rest) {if (message.request?.op === 'solve') inspectorProbe.solves++; super.postMessage(message, ...rest);}
    };
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', async dialog => {errors.push('Unexpected dialog'); await dialog.dismiss();});
  await page.goto(origin + pathname);
  return {context, page, errors, width, reduced};
}
async function finish(s, label) {
  const probe = await s.page.evaluate(() => inspectorProbe);
  assert.ok(probe.solves <= 3);
  assert.deepEqual(probe.originals, probe.frozen, 'original worker receipts never mutated');
  assert.deepEqual(s.errors, []);
  report.cases.push({width:s.width, reduced:s.reduced, label, solves:probe.solves, receipts:probe.originals, rejections:s.rejections || []});
  await s.context.close(); console.log(`PASS ${s.width} ${s.reduced ? 'reduced' : 'normal'}: ${label}; ${probe.solves} real solves`);
}
try {
  browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader']});
  report.browser = browser.version();
  const keyboardModes = mode === '--pointer' ? [false] : mode === '--keyboard' ? [true] : [false, true];
  for (const keyboard of keyboardModes) for (const width of [390, 1440]) for (const reduced of [false, true]) {
    const s = await session(width, reduced, `/explorer.${version}.html#size=3&scramble=R+U+F2+L`), {page} = s;
    await idle(page);
    assert.equal(await page.locator('#solve-inspector').isVisible(), false);
    await activate(page, '#solve', keyboard); await idle(page);
    await page.waitForFunction(() => !!cubeExplorer.snapshot().receipt);
    const receipt = (await snap(page)).receipt;
    assert.ok(receipt.moves.length > 1);
    await activate(page, '#step', keyboard); await idle(page);
    const before = await snap(page);
    assert.equal(before.session.sequence.index, 1);
    assert.notEqual(before.state.cfen, receipt.initialCFEN);
    assert.notEqual(before.state.cfen, receipt.resultingCFEN);
    const hash = await page.evaluate(() => location.hash);
    const canvas = page.locator('#stage canvas');
    assert.equal(await canvas.count(), 1, 'one existing ExplorerView renderer');
    await canvas.evaluate(node => {window.originalCanvas = node;});
    for (const [selector, endpoint, label] of [['[data-inspect-before]', receipt.initialCFEN, 'Inspecting start'], ['[data-inspect-after]', receipt.resultingCFEN, 'Inspecting solved']]) {
      await activate(page, selector, keyboard);
      const during = await snap(page);
      preserved(before, during);
      assert.equal(await page.locator('[data-inspect-status]').textContent(), label);
      assert.equal(await page.locator('#state-label').textContent(), label);
      assert.equal(await page.locator(selector).getAttribute('aria-pressed'), 'true');
      const expected = await page.evaluate(cfen => JSON.parse(cubeAPI(JSON.stringify({op:'state', cfen}))).data.state.faces, endpoint);
      assert.deepEqual(during.rendered, expected, 'actual rendered sticker colors match receipt endpoint');
      assert.equal(await displayedCFEN(page, during), endpoint);
      assert.equal(await page.locator('#step').isDisabled(), true);
      assert.equal(await page.locator('#scrubber').isDisabled(), true);
      assert.equal(await page.evaluate(() => location.hash), hash, 'inspection never persists an endpoint');
      assert.equal(await page.evaluate(() => document.querySelector('#stage canvas') === originalCanvas), true);
      assert.equal(await page.locator('#stage canvas').count(), 1);
      if (keyboard && reduced) await page.locator('.cube-card').screenshot({path:path.join(evidence, `inspector-${label.endsWith('start') ? 'before' : 'after'}-${width}.png`)});
      if (keyboard) {
        await page.keyboard.press('Escape');
        const canceled = await snap(page);
        preserved(before, canceled);
        assert.equal(canceled.inspection.inspecting, null);
        assert.equal(await displayedCFEN(page, canceled), before.state.cfen);
        assert.equal(await page.locator('[data-inspect-status]').textContent(), 'Playback view');
        assert.equal(await page.locator('#state-label').textContent(), before.state.solved ? '● Solved' : '● Mixed');
        await activate(page, selector, true);
        await preservedView(page, during, await snap(page));
      }
    }
    await activate(page, '[data-inspect-return]', keyboard);
    const after = await snap(page); preserved(before, after);
    assert.deepEqual(after.rendered, before.rendered);
    assert.equal(after.inspection.inspecting, null);
    assert.equal(await page.locator('#step').isDisabled(), false);
    // Clicks and canceled sticker drags preserve the active receipt, endpoint,
    // playback cursor and history. Exercise the real raycast pointer handlers.
    if (!keyboard) for (const endpoint of [null, 'start', 'solved']) {
      if (endpoint) await activate(page, endpoint === 'start' ? '[data-inspect-before]' : '[data-inspect-after]', false);
      const saved = await snap(page);
      for (const cancellation of ['click', 'short drag', 'pointercancel', 'Escape', 'lost capture']) {
        await page.locator('#stage').scrollIntoViewIfNeeded();
        const box = await page.locator('#stage').boundingBox();
        const p = {x:box.x + box.width / 2, y:box.y + box.height / 2};
        await page.mouse.move(p.x, p.y); await page.mouse.down();
        assert.equal(await page.locator('#stage').getAttribute('data-dragging'), 'turn', 'gesture hits a sticker');
        assert.deepEqual((await snap(page)).inspection, saved.inspection, 'pointer-down retains inspection');
        if (cancellation !== 'click') await page.mouse.move(p.x + (cancellation === 'short drag' ? 12 : 55), p.y + 5, {steps:4});
        if (cancellation === 'pointercancel') await page.locator('#stage').dispatchEvent('pointercancel', {pointerId:await page.evaluate(() => inspectorProbe.pointerID), pointerType:'mouse'});
        if (cancellation === 'Escape') await page.keyboard.press('Escape');
        if (cancellation === 'lost capture') await page.locator('#stage').evaluate(node => node.releasePointerCapture(inspectorProbe.pointerID));
        await page.mouse.up(); await idle(page);
        const canceled = await snap(page);
        await preservedView(page, saved, canceled);
        assert.equal(await page.locator('#solve-inspector').isVisible(), true);
        assert.equal(await page.locator('[data-inspect-return]').isVisible(), !!endpoint);
        assert.equal(await page.locator('[data-inspect-status]').textContent(), endpoint ? `Inspecting ${endpoint}` : 'Playback view');
      }
    }
    // Orbit uses the existing camera while inspecting and survives returning.
    await activate(page, '[data-inspect-before]', keyboard);
    if (keyboard) await activate(page, '#stage', true);
    else await page.locator('#stage').click({position:{x:5, y:5}});
    await page.keyboard.press('ArrowRight');
    const orbited = await snap(page);
    assert.equal(orbited.camera.yaw, before.camera.yaw + 15);
    await activate(page, '[data-inspect-return]', keyboard);
    assert.deepEqual((await snap(page)).camera, orbited.camera);
    // Commit from each endpoint, within the inherited three-solves-per-case cap.
    await committedTurn(page, keyboard, 'start');
    await activate(page, '#solve', keyboard); await idle(page);
    await page.waitForFunction(() => !!cubeExplorer.snapshot().receipt);
    await committedTurn(page, keyboard, 'solved');
    // Use the supported file importer at its exact history bound. Solving must
    // succeed without requiring another history entry, and rejected turns must
    // preserve the receipt, selected endpoint, rendered CFEN and playhead together.
    const data = (await snap(page)).session;
    const entry = {cfen:data.history[data.cursor].cfen, move:null, position:-1};
    data.history = Array.from({length:2048}, () => ({...entry})); data.cursor = 2047;
    data.sequence = null;
    data.explorer.labels = Array.from({length:2048}, (_, index) => `Imported position ${index + 1} with a retained mixed cube`);
    await page.locator('#session-file').setInputFiles({name:'history-limit.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(data))});
    await idle(page);
    assert.equal((await snap(page)).historyLength, 2048);
    assert.equal((await snap(page)).historyIndex, 2047);
    const imported = await snap(page);
    await activate(page, '#solve', keyboard); await idle(page);
    await page.waitForFunction(() => !!cubeExplorer.snapshot().receipt);
    const full = await snap(page);
    assert.deepEqual(full.session.history, imported.session.history.map((entry, index) => ({...entry, position:index === 2047 ? 0 : -1})));
    assert.equal(full.historyLength, 2048); assert.equal(full.historyIndex, 2047);
    assert.equal(full.session.sequence.index, 0);
    assert.equal(full.state.cfen, imported.state.cfen);
    assert.notEqual(full.state.cfen, full.receipt.resultingCFEN, 'mixed playback differs from solved endpoint');
    for (const endpoint of ['start', 'solved']) {
      await activate(page, endpoint === 'start' ? '[data-inspect-before]' : '[data-inspect-after]', keyboard);
      // Set the camera before the saved comparison, as in the original pointer test.
      if (!keyboard) await page.locator('#home-view').click();
      const saved = await snap(page);
      await attemptTurn(page, keyboard); await idle(page);
      assert.match(await page.locator('#notice').textContent(), /History is full/);
      const rejected = await snap(page);
      await preservedView(page, saved, rejected);
      const inspectionLabel = await page.locator('[data-inspect-status]').textContent();
      assert.equal(await page.locator('#notice').evaluate(node => node.classList.contains('error')), true);
      if (reduced) await page.locator('.cube-card').screenshot({path:path.join(evidence, `inspector-rejected-${endpoint}-${keyboard ? 'keyboard' : 'pointer'}-${width}.png`)});
      await activate(page, '[data-inspect-return]', keyboard);
      const returned = await snap(page);
      preserved(saved, returned);
      assert.equal(returned.inspection.inspecting, null);
      assert.equal(await displayedCFEN(page, returned), full.state.cfen);
      assert.equal(await page.locator('[data-inspect-status]').textContent(), 'Playback view');
      assert.equal(await page.locator('#state-label').textContent(), '● Mixed');
      (s.rejections ||= []).push({endpoint, input:keyboard ? 'keyboard' : 'pointer',
        displayedCFEN:await displayedCFEN(page, rejected), inspection:rejected.inspection.inspecting,
        label:inspectionLabel,
        playbackCFEN:rejected.state.cfen, historyLength:rejected.historyLength, historyIndex:rejected.historyIndex,
        playhead:rejected.session.sequence.index, receiptRetained:JSON.stringify(rejected.receipt) === JSON.stringify(saved.receipt),
        returnedCFEN:await displayedCFEN(page, returned)});
    }
    await activate(page, '[data-inspect-before]', keyboard);
    if (keyboard) {
      for (let i=0; i<180 && !await page.locator('#size').evaluate(node => node === document.activeElement); i++) await page.keyboard.press('Tab');
      assert.equal(await page.locator('#size').evaluate(node => node === document.activeElement), true);
      await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter'); await page.keyboard.press('Tab');
    } else await page.locator('#size').selectOption('2');
    await idle(page);
    const resized = await snap(page);
    assert.equal(resized.state.size, 2); assert.equal(resized.receipt, null);
    assert.equal(resized.session.sequence, null); assert.equal(resized.inspection.inspecting, null);
    assert.equal(await page.locator('#solve-inspector').isVisible(), false);
    await page.waitForTimeout(200); assert.deepEqual((await snap(page)).session, resized.session);
    await finish(s, `${keyboard ? 'keyboard only' : 'pointer with clicks and canceled drags'} endpoints, lossless return, orbit, committed edits, imported history-limit rejections and size invalidation`);
  }
  // The homepage retains its receipt, demo ownership and original single cube.
  if (mode !== '--keyboard') for (const width of [390, 1440]) {
    const s = await session(width, true, '/'), {page} = s;
    await page.waitForFunction(() => window.cubeShowcase?.snapshot().state);
    assert.equal(await page.locator('#solve-inspector').isVisible(), false);
    await page.locator('.playground').screenshot({path:path.join(evidence, `inspector-empty-${width}.png`)});
    await page.locator('#demo-control').click();
    await page.waitForFunction(() => cubeShowcase.snapshot().ownership.completed);
    const before = await page.evaluate(() => cubeShowcase.snapshot());
    for (const [selector, field] of [['[data-inspect-before]', 'initialCFEN'], ['[data-inspect-after]', 'resultingCFEN']]) {
      await page.locator(selector).click();
      const during = await page.evaluate(() => cubeShowcase.snapshot());
      assert.match(await page.locator('#status').textContent(), /^Inspecting (start|solved)$/);
      assert.deepEqual(during.state, before.state); assert.deepEqual(during.history, before.history); assert.deepEqual(during.receipt, before.receipt);
      // The landing engine lives in the worker; compare the three visible faces
      // with the independent CFEN decoder used by the native replay oracle below.
      const faces = JSON.parse(execFileSync('python3', ['-c', "import json,sys;sys.dont_write_bytecode=True;sys.path.insert(0,'test');import first_layer_oracle as p;print(json.dumps(p.decode(sys.argv[1])))", before.receipt[field]], {cwd:root, encoding:'utf8'}));
      const front = faces[0].flat();
      const colors = await page.locator('[data-face="F"] span').evaluateAll(nodes => nodes.map(node => node.style.background));
      const palette = {W:'rgb(255, 252, 239)',Y:'rgb(243, 212, 93)',R:'rgb(231, 96, 76)',O:'rgb(243, 164, 77)',B:'rgb(106, 167, 219)',G:'rgb(129, 195, 136)'};
      assert.deepEqual(colors, front.map(color => palette[color]));
      assert.equal(await page.locator('.cube-stage .cube').count(), 1);
    }
    await page.locator('[data-inspect-return]').click();
    assert.deepEqual((await page.evaluate(() => cubeShowcase.snapshot())).history, before.history);
    await page.locator('[data-inspect-before]').click();
    await page.locator('summary').click();
    assert.ok(await page.locator('dl dt').count() >= 12);
    await page.locator('.playground').screenshot({path:path.join(evidence, `inspector-receipt-${width}.png`)});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    // Layout-only fixtures retain the inherited receipt's bounded move preview.
    // They do not trigger search or change the inspector's real solve receipt.
    const previewHashes = [];
    for (const count of [0, 1, 12, 13]) {
      await page.evaluate(async ({version, receipt, count}) => {
        const {createReceiptView, countMoves} = await import(`./solve-receipt.${version}.js`);
        const moves = Array.from({length:count}, (_, index) => ['R', "U'", 'F2'][index % 3]);
        createReceiptView(document.querySelector('#run-receipt'), {moves:document.querySelector('#moves'), time:document.querySelector('#time')})
          .show({...receipt, moves, counts:countMoves(moves, 3), sourceAssetID:'cube.source-bound-engine-with-a-long-fingerprint-for-layout.wasm'});
      }, {version, receipt:before.receipt, count});
      await page.locator('#run-receipt summary').click();
      assert.equal(await page.locator('#run-receipt details').evaluate(node => node.open), true);
      const moveRow = page.locator('#run-receipt dt').filter({hasText:/^Returned moves$/}).locator('+ dd');
      const preview = Array.from({length:Math.min(count, 12)}, (_, index) => ['R', "U'", 'F2'][index % 3]).join(' ') || 'None';
      assert.equal(await moveRow.innerText(), preview + (count > 12 ? ' +1 more' : ''));
      assert.equal(await moveRow.isVisible(), true, 'the captured preview is expanded');
      assert.equal(await page.locator('#run-receipt dl').isVisible(), true);
      assert.equal(await page.locator('dl button').count(), count > 12 ? 1 : 0);
      if (count > 12) assert.equal(await page.locator('dl button').textContent(), '+1 more');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const screenshot = await page.locator('#run-receipt').screenshot({path:path.join(evidence, `inspector-preview-${count}-${width}.png`)});
      previewHashes.push(createHash('sha256').update(screenshot).digest('hex'));
    }
    assert.equal(new Set(previewHashes).size, 4, 'all four expanded volume screenshots show distinct cases');
    await page.keyboard.press('r');
    await page.waitForFunction(() => !cubeShowcase.snapshot().manualActive && !cubeShowcase.snapshot().pending);
    assert.equal((await page.evaluate(() => cubeShowcase.snapshot())).receipt, null);
    assert.equal(await page.locator('#solve-inspector').isVisible(), false);
    await finish(s, 'homepage demo receipt endpoints and edit invalidation with 12 long-value receipt fields');
  }
  await writeFile(path.join(evidence, `inspector${mode}.json`), JSON.stringify(report, null, 2) + '\n');
} finally {await browser?.close(); await new Promise(resolve => server.close(resolve));}
