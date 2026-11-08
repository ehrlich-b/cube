import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = path.resolve(process.env.CUBE_CFOP_EVIDENCE || path.join(root, '../evidence/cfop'));
await mkdir(output, { recursive: true });
const types = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.wasm':'application/wasm', '.svg':'image/svg+xml' };
const server = createServer(async (req, res) => {
  try {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + name);
    if (!file.startsWith(root)) throw new Error('invalid path');
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--disable-webgl', '--disable-3d-apis'] });
const errors = [];
const context = await browser.newContext();
const page = await context.newPage();
page.on('pageerror', error => errors.push(error.message));
page.on('dialog', dialog => { errors.push(`Unexpected dialog: ${dialog.message()}`); dialog.dismiss(); });
const url = `http://127.0.0.1:${server.address().port}/web/explorer.html`;
const idle = () => page.waitForFunction(() => !document.getElementById('reset').disabled, null, { timeout: 120000 });
const call = request => page.evaluate(request => {
  const response = JSON.parse(globalThis.cubeAPI(JSON.stringify(request)));
  if (!response.ok) throw new Error(response.error);
  return response.data;
}, request);
async function run(moves) {
  await page.locator('#algorithm').fill(moves);
  await page.locator('#run-algorithm').click();
  await page.waitForFunction(() => document.getElementById('play').textContent === 'Play');
  await idle();
}
async function pictures(name) {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} ${width}: no horizontal overflow`);
    await page.locator('#playback').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, `${name}-${width}.png`) });
  }
}
try {
  await page.goto(url);
  console.log('Loaded explorer');
  await idle();
  console.log('Engine ready');
  await page.locator('#speed').selectOption('70', { force: true });
  const solved = await page.locator('#cfen').inputValue();
  await page.locator('#solve-method').selectOption('cfop');
  await page.locator('#solve').click();
  await idle();
  await page.waitForFunction(() => document.getElementById('sequence-title').textContent.includes('Kociemba'));
  assert.match(await page.locator('#sequence-title').textContent(), /CFOP 0 turns · Kociemba 0 turns/);
  assert.equal(await page.locator('.sequence-stage').count(), 7);
  assert.equal(await page.locator('#sequence-moves button:not([data-more])').count(), 0);
  await pictures('zero');
  console.log('PASS empty CFOP');
  await page.locator('#reset').click();
  await run('R');
  assert.equal(await page.locator('#sequence-moves button:not([data-more])').count(), 1);
  await pictures('one');
  console.log('PASS one move');
  await page.locator('#reset').click();
  await run(Array(64).fill('R').join(' '));
  assert.equal(await page.locator('#sequence-moves button:not([data-more]):visible').count(), 64);
  assert.equal(await page.locator('[data-more]').count(), 0);
  await pictures('limit-64');
  console.log('PASS 64 moves');
  await page.locator('#reset').click();
  await run(Array(65).fill('R').join(' '));
  assert.equal(await page.locator('#sequence-moves button:not([data-more]):visible').count(), 64);
  assert.equal(await page.locator('[data-more]').textContent(), '+1 more');
  await page.locator('[data-more]').click();
  assert.equal(await page.locator('#sequence-moves button:not([data-more]):visible').count(), 65);

  await page.locator('#reset').click();
  const scramble = "R2 U F' D B2 L' U2 F R' D2 L B' U R2 F2 D' L2 U' B R";
  await run(scramble);
  const start = await page.locator('#cfen').inputValue();
  const expected = await call({ op: 'solve', cfen: start, method: 'cfop' });
  await page.locator('#solve').click();
  await idle();
  await page.waitForFunction(() => document.getElementById('sequence-title').textContent.includes('Kociemba'));
  const title = await page.locator('#sequence-title').textContent();
  const turns = expected.moves.filter(move => !/^[xyz]/.test(move)).length;
  assert.match(title, new RegExp(`CFOP ${turns} turns · Kociemba \\d+ turns`));
  // The comparison is an independent solve of the same input, never CFOP's
  // intermediate cube. Load the same checked asset into the main test runtime.
  const compact = await page.evaluate(async cfen => {
    const { solverAssets } = await import('./solver-assets.js');
    const asset = solverAssets.coordinates;
    const bytes = new Uint8Array(await (await fetch(asset.url)).arrayBuffer());
    const error = globalThis.cubeLoadSolverAsset('coordinates', bytes, asset.digest);
    if (error) throw new Error(error);
    return JSON.parse(globalThis.cubeAPI(JSON.stringify({ op: 'solve', method: 'kociemba', cfen }))).data;
  }, start);
  assert.equal(title, `CFOP ${turns} turns · Kociemba ${compact.moves.length} turns`);
  assert.equal(await page.locator('.sequence-stage').count(), 7);
  assert.equal(await page.locator('.stage-why').count(), 7);
  assert.ok(await page.locator('.case-action').count() >= 8, 'real scramble has 8+ setup/case items');
  assert.deepEqual(await page.locator('.action-name').allTextContents(), expected.stages.flatMap(stage => stage.actions.map(action => action.name)));
  assert.equal(await page.locator('.recognition-net i').count(), (await page.locator('.case-action').count()) * 54);
  await pictures('cfop');
  console.log('PASS populated CFOP and comparison');
  await page.locator('#step').click();
  await idle();
  assert.equal(await page.locator('#progress').textContent(), `1 / ${expected.moves.length}`);
  await page.locator('#back-step').click();
  assert.equal(await page.locator('#cfen').inputValue(), start);
  for (const stage of expected.stages) {
    await page.locator(`#checkpoints [data-stage="${stage.name}"]`).click();
    assert.equal(await page.locator('#cfen').inputValue(), stage.after.cfen, stage.name);
    await page.locator('#back-step').click();
    const offset = stage.end - 1;
    if (offset >= 0) {
      const frame = await call({ op: 'twist', cfen: start, moves: expected.moves.slice(0, offset).join(' ') });
      assert.equal(await page.locator('#cfen').inputValue(), frame.state.cfen, `back from ${stage.name}`);
      await page.locator('#step').click(); await idle();
      assert.equal(await page.locator('#cfen').inputValue(), stage.after.cfen);
    }
  }
  assert.equal(await page.locator('#cfen').inputValue(), solved);
  await page.locator('#scrubber').fill('0');
  await page.locator('.sequence-stage').last().scrollIntoViewIfNeeded();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.locator('.sequence-stage').last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, `last-layer-${width}.png`) });
  }
  await page.reload(); await idle();
  assert.equal(await page.locator('#sequence-title').textContent(), title);
  assert.equal(await page.locator('.stage-why').count(), 7);
  assert.equal(await page.locator('.recognition-net').count(), expected.stages.flatMap(stage => stage.actions).length);
  await page.locator('#play').click();
  await page.waitForFunction(() => document.getElementById('cube').dataset.solved === 'true', null, { timeout: 120000 });
  await idle();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'PASS', scramble, cfopTurns: turns, kociembaTurns: compact.moves.length,
    stages: expected.stages.map(stage => ({ name: stage.name, cases: stage.cases, explanation: stage.explanation })),
    checked: ['0/1/64 moves and inline +1', '8+ real case/setup rows', '390/1440 layout', 'recognition nets', 'every stage forward/back', 'same-input comparison', 'reload and full-speed-controlled playback'], screenshots: output }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ errors, notice: await page.locator('#notice').textContent(), title: await page.locator('#sequence-title').textContent() }));
  await page.screenshot({ path: path.join(output, 'failure.png') });
  throw error;
} finally {
  await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve));
}
