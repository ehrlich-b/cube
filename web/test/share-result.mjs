import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {access, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {exportPages, readRuntimeAssets, runtimeAssets} from '../build-pages.mjs';
import {validateReceipt, validateRecordedReceipt, portableReceipt, countMoves} from '../solve-receipt.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const evidence = path.resolve(root, '../evidence');
await mkdir(evidence, {recursive:true});
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8'}).trim();
const parent = '9d6d2f79ddb5421ac99fee9afe41fa8c6681c148';
const mode = process.argv[2] || '--browser';
const report = {head:git('rev-parse', 'HEAD'), parent, hostname:os.hostname(), workers:1, cases:[]};
if (['--host', '--ancestry', '--policy', '--identity', '--headless'].includes(mode)) {
  assert.equal(process.env.GOMAXPROCS, '2');
  assert.equal(git('merge-base', parent, 'HEAD'), parent);
  assert.equal(git('branch', '--show-current'), 'codex/cube-share-result-1105-20261108');
  report.identities = git('log', `${parent}..HEAD`, '--format=%an <%ae>|%cn <%ce>').split('\n').filter(Boolean);
  assert.ok(report.identities.length, 'committed candidate');
  for (const identity of report.identities) assert.equal(identity, 'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
  for (const name of ['showcase.js', 'showcase-compare.js', 'showcase-inspector.js', 'showcase-demo.js', 'worker.js']) {
    assert.equal(git('rev-parse', `${parent}:web/${name}`), git('rev-parse', `HEAD:web/${name}`), `preserve ${name}`);
  }
  report.isForge = os.hostname() === 'forge';
  report.dependencies = {};
  const lock = JSON.parse(await readFile(path.join(root, 'web/package-lock.json'))).packages;
  for (const name of ['playwright', 'playwright-core', 'esbuild', 'binaryen', 'three']) {
    const {version} = JSON.parse(await readFile(path.join(root, `web/node_modules/${name}/package.json`)));
    assert.equal(version, lock[`node_modules/${name}`].version); report.dependencies[name] = version;
  }
  await access(chromium.executablePath());
  assert.ok(runtimeAssets.includes('session.js') && runtimeAssets.includes('solve-receipt.js'));
  const source = await readFile(fileURLToPath(import.meta.url), 'utf8');
  assert.ok(source.includes('headless:true') && source.includes("errors.push('Unexpected dialog')"));
  report.decisions = 'Headless without questions. The screen answers which solution is replaying and where its timing was recorded. Existing share/session controls, inline details, 12-move preview. Fixed receipt fields use long values and 0/1/8/12/13 move cases; no item collection. Local URLs/files only. No privileged operations, installs, remote writes or broad performance claims.';
  await writeFile(path.join(evidence, `share${mode}.json`), JSON.stringify(report, null, 2) + '\n');
  console.log(`PASS ${mode}: exact host, dependency ancestry, identities, cached tools and headless policy`);
  process.exit(0);
}
if (mode === '--contract') {
  const replay = {solved:true, cfen:'solved'};
  const receipt = {version:1, sourceAssetID:'cube.recorded.wasm', revision:2, size:3, method:'kociemba',
    initialCFEN:'start', moves:["R'"], resultingCFEN:'solved', computeMs:12.5, setupMs:null,
    counts:countMoves(["R'"], 3), replayStatus:'solved'};
  const sequence = {base:'start', moves:["R'"], kind:'SOLUTION', frames:[{}, replay]};
  const recorded = validateRecordedReceipt(receipt, {size:3, sequence});
  assert.equal(recorded.recorded, true); assert.equal(recorded.sourceMatches, false);
  assert.deepEqual(portableReceipt(recorded), receipt);
  const expected = {initialCFEN:'start', size:3, method:'kociemba', revision:2, moves:["R'"], replay};
  assert.throws(() => validateReceipt(receipt, expected), 'local validation still requires this source');
  for (const edit of [{version:99}, {computeMs:Infinity}, {computeMs:NaN}, {computeMs:-1}, {setupMs:Infinity},
    {moves:['R']}, {recorded:false}, {revision:Infinity}, {sourceAssetID:'x'.repeat(257)}, {counts:{faceTurns:9, gripRotations:0}}]) {
    assert.throws(() => validateRecordedReceipt({...receipt, ...edit}, {size:3, sequence}));
  }
  for (const bad of [null, {...sequence, kind:'ALGORITHM'}, {...sequence, frames:[{}, {...replay, solved:false}]}]) {
    assert.throws(() => validateRecordedReceipt(receipt, {size:3, sequence:bad}));
  }
  await writeFile(path.join(evidence, 'share-contract.json'), JSON.stringify({head:report.head, invalidCases:14, localSourceCheck:true, provenanceDerived:true}, null, 2) + '\n');
  console.log('PASS portable receipt contract, finite times, derived provenance and strict local source checks');
  process.exit(0);
}
assert.equal(mode, '--browser');
const filesAt = async dir => {
  const files = new Map();
  async function walk(relative = '') {
    for (const entry of await readdir(path.join(dir, relative), {withFileTypes:true})) {
      const name = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) files.set(name, await readFile(path.join(dir, name)));
    }
  }
  await walk();
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b)));
};
const hashes = files => Object.fromEntries([...files].map(([name, bytes]) => [name, createHash('sha256').update(bytes).digest('hex')]));
const files = await filesAt(path.join(root, 'dist/web'));
const expected = path.join(root, '../scratch/share-export');
await exportPages(await readRuntimeAssets(path.join(root, 'web')), expected);
assert.deepEqual(hashes(files), hashes(await filesAt(expected)), 'test exact source-bound dist/web');
const version = JSON.parse(files.get('version.json')).version; report.version = version;
for (const [name, bytes] of files) if (/\.(html|css|js)$/.test(name)) {
  for (const match of bytes.toString().matchAll(/((?:\.\.\/|\.\/)[\w.-]+\.(?:html|css|js|svg|wasm|gz|txt))\b/g)) assert.ok(files.has(path.posix.join(path.posix.dirname(name),match[1])), `${name}: ${match[1]}`);
}
await writeFile(path.join(evidence, 'share-graph.json'), JSON.stringify({head:report.head, version, hashes:hashes(files)}, null, 2) + '\n');
const server = http.createServer((req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
  if (!files.has(name)) {res.writeHead(404); res.end(); return;}
  res.setHeader('Content-Type', ({'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.wasm':'application/wasm'})[path.extname(name)] || 'application/octet-stream');
  res.end(files.get(name));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const explorer = `${origin}/explorer.${version}.html`;
const idle = page => page.waitForFunction(() => !document.querySelector('#solve')?.disabled && window.cubeExplorer?.snapshot().state);
const snap = page => page.evaluate(() => cubeExplorer.snapshot());
const noOverflow = async page => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
async function openFile(page, data) {
  await page.locator('#session-file').setInputFiles({name:'cube-session.json', mimeType:'application/json', buffer:Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))});
  await idle(page);
}
async function verify(page, data) {
  const actual = await snap(page);
  assert.equal(actual.receipt.initialCFEN, data.receipt.initialCFEN);
  assert.deepEqual(actual.receipt.moves, data.receipt.moves);
  assert.equal(actual.session.sequence.index, data.sequence.index);
  assert.equal(actual.session.cursor, data.cursor);
  assert.equal(actual.state.cfen, data.history[data.cursor].cfen);
  assert.deepEqual(actual.session.receipt, data.receipt);
  assert.equal(actual.receipt.recorded, true);
  const replay = await page.evaluate(({base, moves}) => JSON.parse(cubeAPI(JSON.stringify({op:'twist', cfen:base, moves:moves.join(' ')}))).data.state, data.sequence);
  assert.equal(replay.solved, true); assert.equal(replay.cfen, data.receipt.resultingCFEN);
  assert.match(await page.locator('#result-receipt').textContent(), /Recorded on another run.*Verified replay/s);
  assert.equal(await page.locator('#sequence-kind').textContent(), 'VERIFIED REPLAY');
  assert.equal(await page.locator('#cube').getAttribute('data-solve-ms'), null);
  assert.equal(await page.locator('#cube').getAttribute('data-solve-wall-ms'), null);
  return {initialCFEN:actual.receipt.initialCFEN, moves:actual.receipt.moves, cursor:actual.session.cursor, position:actual.session.sequence.index, replayCFEN:replay.cfen, solved:replay.solved};
}
let browser;
try {
  browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader']});
  report.browser = browser.version();
  for (const width of [390, 1440]) {
    const context = await browser.newContext({viewport:{width, height:900}, reducedMotion:'reduce', serviceWorkers:'block'});
    let realSolves = 0;
    await context.exposeBinding('noteShareSolve', () => {realSolves++;});
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addInitScript(() => {
      // Exercise the existing manual-copy fallback, without assuming clipboard permissions.
      Object.defineProperty(navigator, 'clipboard', {value:{writeText:async () => {throw new Error('Clipboard unavailable fixture');}}});
      const NativeWorker = Worker;
      window.shareSolves = 0;
      window.Worker = class extends NativeWorker {
        postMessage(message, ...rest) {if (message.request?.op === 'solve') {shareSolves++; void noteShareSolve();} super.postMessage(message, ...rest);}
      };
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', async dialog => {errors.push('Unexpected dialog'); await dialog.dismiss();});
    await page.goto(`${explorer}#size=3&scramble=R+U`); await idle(page);
    assert.equal((await snap(page)).receipt, null);
    await page.screenshot({path:path.join(evidence, `share-empty-${width}.png`)});
    await page.locator('#solve').click();
    await page.waitForFunction(() => !!cubeExplorer.snapshot().receipt); await idle(page);
    let local = await snap(page);
    assert.equal(local.receipt.recorded, undefined);
    assert.match(await page.locator('#result-receipt').textContent(), /This run · Solution checked · At the start/);
    assert.notEqual(await page.locator('#cube').getAttribute('data-solve-ms'), null);
    await openFile(page, local.session); await verify(page, local.session);
    // Share the chosen answer from the dependency's paired-method demonstration.
    await page.locator('[data-compare-start]').click();
    await page.waitForFunction(() => cubeExplorer.snapshot().comparison.rows.length === 2 && cubeExplorer.snapshot().comparison.rows.every(row => row.status === 'solved'));
    await page.locator('[data-compare-use="beginner"]').click(); await idle(page);
    local = await snap(page);
    assert.equal(local.receipt.method, 'beginner'); assert.equal(local.receipt.recorded, undefined);
    assert.equal(local.receipt.initialCFEN, local.comparison.initialCFEN);
    const position = Math.min(1, local.receipt.moves.length);
    await page.locator('#scrubber').fill(String(position)); await idle(page);
    const data = (await snap(page)).session;
    assert.equal(data.receipt.initialCFEN, local.receipt.initialCFEN);
    await page.locator('#share').click();
    const url = await page.getByRole('textbox', {name:'Text to copy'}).inputValue();
    assert.ok(Buffer.byteLength(url) <= 8192);
    assert.deepEqual(JSON.parse(new URLSearchParams(new URL(url).hash.slice(1)).get('session')), data);
    await page.goto(url); await idle(page); // Stable homepage routes the same envelope to the current explorer.
    const roundTrip = await verify(page, data);
    await page.locator('#result-receipt summary').click(); await noOverflow(page);
    assert.match(await page.locator('#result-receipt dl').textContent(), /Recorded compute/);
    await page.locator('#result-receipt').screenshot({path:path.join(evidence, `share-result-${width}.png`)});
    // Reopening a session in this tab must also discard its previous local timing attributes.
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#save-session').click();
    const download = await downloadPromise;
    const stream = await download.createReadStream(), chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const saved = JSON.parse(Buffer.concat(chunks).toString());
    assert.deepEqual(saved.receipt, data.receipt);
    await page.locator('#reset').click(); await openFile(page, saved);
    await verify(page, data);
    const mismatch = structuredClone(data); mismatch.receipt.sourceAssetID = 'cube.an-older-source-version.wasm';
    await openFile(page, mismatch); await verify(page, mismatch);
    assert.match(await page.locator('#result-receipt').textContent(), /Different source version/);
    assert.equal((await snap(page)).receipt.sourceMatches, false);
    // All candidate parsing/replay happens before installing any imported cube, history or receipt.
    const before = await snap(page), invalid = [];
    for (const [name, edit] of [
      ['modified receipt move', d => d.receipt.moves[0] = 'F'],
      ['modified solution move', d => {d.receipt.moves[0] = 'F'; d.sequence.moves[0] = 'F';}],
      ['unknown receipt version', d => d.receipt.version = 99],
      ['nonfinite time', d => d.receipt.computeMs = 'NONFINITE'],
      ['unknown receipt field', d => d.receipt.recorded = false],
    ]) {
      const bad = structuredClone(data); edit(bad);
      const source = JSON.stringify(bad).replace('"NONFINITE"', '1e999');
      await openFile(page, source); await page.locator('#notice.error').waitFor();
      assert.deepEqual(await snap(page), before, `${name} is atomic`); invalid.push(name);
    }
    const badLink = structuredClone(data); badLink.receipt.version = 99;
    await page.evaluate(source => {location.hash = '#' + new URLSearchParams({session:source});}, JSON.stringify(badLink));
    await page.locator('#notice.error').waitFor(); assert.deepEqual(await snap(page), before);
    const legacy = `#size=3&scramble=R+U&alg=U%27+R%27&index=1`;
    await page.goto(explorer + legacy); await idle(page);
    const legacySnapshot = await snap(page);
    assert.deepEqual(legacySnapshot.session.sequence.moves, ["U'", "R'"]);
    assert.equal(legacySnapshot.session.sequence.index, 1); assert.equal(legacySnapshot.receipt, null);
    const parentEnvelope = structuredClone(data); delete parentEnvelope.receipt;
    await openFile(page, parentEnvelope); assert.equal((await snap(page)).receipt, null);
    // A long, legal identity prefix exceeds the link budget because the recorded answer is retained.
    const oversized = structuredClone(data);
    oversized.sequence.moves = [...Array(512).fill('R'), ...data.sequence.moves];
    oversized.sequence.index = 0; oversized.sequence.stages = []; oversized.sequence.selectedStage = null;
    oversized.receipt.moves = [...oversized.sequence.moves]; oversized.receipt.counts = countMoves(oversized.receipt.moves, 3);
    oversized.history = [{cfen:data.receipt.initialCFEN, move:null, position:0}]; oversized.cursor = 0;
    oversized.explorer.labels = ['Original cube'];
    const oversizedUrl = `${origin}/#${new URLSearchParams({session:JSON.stringify(oversized)})}`;
    assert.ok(Buffer.byteLength(oversizedUrl) > 8192);
    await openFile(page, oversized); await verify(page, oversized);
    const filePromise = page.waitForEvent('download'); await page.locator('#share').click();
    const file = await filePromise; assert.equal(file.suggestedFilename(), 'cube-session.json');
    const fileStream = await file.createReadStream(), fileChunks = [];
    for await (const chunk of fileStream) fileChunks.push(chunk);
    const exported = JSON.parse(Buffer.concat(fileChunks).toString());
    assert.deepEqual(exported.receipt, oversized.receipt);
    assert.match(await page.locator('#notice').textContent(), /Too large for a link/);
    await page.locator('#reset').click(); await openFile(page, exported); await verify(page, oversized);
    // Fixed receipt rows and bounded move previews: long labels at 0/1/8/12/13 tokens.
    for (const count of [0, 1, 8, 12, 13]) {
      const volume = await page.evaluate(({data, count}) => {
        const call = request => JSON.parse(cubeAPI(JSON.stringify(request))).data.state;
        const moves = Array(count).fill('R');
        const start = call({op:'twist', moves:count % 4 ? "R'" : ''});
        const end = call({op:'twist', cfen:start.cfen, moves:moves.join(' ')});
        const d = structuredClone(data);
        d.sequence = {...d.sequence, base:start.cfen, moves, index:0, stages:[], selectedStage:null};
        d.history = [{cfen:start.cfen, move:null, position:0}]; d.cursor = 0; d.explorer.labels = ['Original cube'];
        d.receipt = {...d.receipt, initialCFEN:start.cfen, moves, resultingCFEN:end.cfen,
          counts:{faceTurns:count, gripRotations:0}, method:'Recorded method with a long descriptive name for this experiment',
          sourceAssetID:'cube.source-bound-engine-with-a-long-fingerprint-from-another-version.wasm'};
        return d;
      }, {data, count});
      await openFile(page, volume); await verify(page, volume);
      await page.locator('#result-receipt summary').click();
      assert.ok(await page.locator('#result-receipt dt').count() >= 11);
      const more = page.locator('#result-receipt dl button');
      assert.equal(await more.count(), count > 12 ? 1 : 0);
      if (count > 12) assert.equal(await more.textContent(), '+1 more');
      await noOverflow(page);
      await page.locator('#result-receipt').screenshot({path:path.join(evidence, `share-preview-${count}-${width}.png`)});
      if (count > 12) {await more.focus(); await page.keyboard.press('Enter'); assert.equal(await more.count(), 0);}
      await page.locator('#result-receipt summary').focus(); await page.keyboard.press('Escape');
      assert.equal(await page.locator('#result-receipt details').getAttribute('open'), null);
    }
    assert.equal(realSolves, 3, 'one shallow solve and a pair per width; imports never solve');
    assert.deepEqual(errors, []);
    report.cases.push({width, roundTrip, invalid, chosenMethod:'beginner', legacy:true, parentEnvelope:true, fileRoundTrip:true,
      oversizedBytes:Buffer.byteLength(oversizedUrl), sourceMismatchReplay:true, previews:[0, 1, 8, 12, 13], noHorizontalOverflow:true, realSolves});
    await context.close();
    console.log(`PASS ${width}: URL/file replay, original CFEN/moves/cursor, legacy formats, invalid imports, source mismatch and bounded details`);
  }
  await writeFile(path.join(evidence, 'share-browser.json'), JSON.stringify(report, null, 2) + '\n');
} finally {await browser?.close(); await new Promise(resolve => server.close(resolve));}
