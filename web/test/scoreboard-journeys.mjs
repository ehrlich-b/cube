import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { exportedFiles } from '../build-pages.mjs';

const directory = path.resolve('dist/web');
const files = new Set(await exportedFiles(directory));
const origin = 'http://127.0.0.1:8765';
const explorer = [...files].find(name => /^explorer\.[a-f0-9]{16}\.html$/.test(name));
assert.ok(explorer, 'the exported explorer is present');
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.gz': 'application/octet-stream', '.json': 'application/json', '.svg': 'image/svg+xml',
};

function ready(page, size, dimension = 3) {
  return page.waitForFunction(({ size, dimension }) => {
    const picker = document.getElementById('size');
    if (!picker || picker.disabled || !document.getElementById('cfen')?.value) return false;
    const state = globalThis.cubeExplorer?.snapshot().state;
    return state?.size === size && (state.dimension ?? 3) === dimension;
  }, { size, dimension });
}

async function current(page) {
  return page.evaluate(() => {
    const { state, historyIndex, historyLength, hyperView } = cubeExplorer.snapshot();
    return { cfen: state.cfen, solved: state.solved, historyIndex, historyLength, hyperView };
  });
}

async function homepage(page) {
  await page.goto(origin + '/solver.html');
  const solved = () => page.waitForFunction(() =>
    document.getElementById('status').textContent === 'Solved' && document.getElementById('cube').dataset.solved === 'true');
  await solved();
  assert.equal(await page.locator('.face-f span').count(), 9);
  await page.locator('#scramble').click();
  await page.waitForFunction(() =>
    document.getElementById('status').textContent === 'Ready to solve' && document.getElementById('cube').dataset.solved === 'false');
  await page.locator('#solve').click();
  await solved();
  await page.locator('.explore').click();
  await page.waitForURL(url => url.pathname === '/' + explorer);
  await ready(page, 3);
  console.log('PASS homepage showcase: auto-solve, scramble, solve and open explorer');
}

async function sizes(page) {
  await page.goto(origin + '/' + explorer);
  await ready(page, 3);
  const picker = page.locator('#size');
  for (let size = 2; size <= 20; size++) {
    await picker.selectOption(String(size));
    await ready(page, size);
    assert.ok(await page.locator('.explorer-canvas').isVisible(), `WebGL canvas at size ${size}`);
    const home = await page.evaluate(() => {
      const { state, rendered } = cubeExplorer.snapshot();
      return { cfen: state.cfen, solved: state.solved, count: Object.values(rendered).flat().length,
        facesMatch: Object.keys(state.faces).every(face => state.faces[face].join('') === rendered[face].join('')) };
    });
    assert.ok(home.solved && home.facesMatch, `solved rendered state at size ${size}`);
    assert.equal(home.count, 6 * size * size);
    if ([2, 7, 20].includes(size)) {
      await page.locator('[data-move="R"]').click();
      await ready(page, size);
      const turned = await current(page);
      assert.equal(turned.historyIndex, 1);
      assert.notEqual(turned.cfen, home.cfen);
      await page.locator('#undo').click();
      await ready(page, size);
      assert.equal((await current(page)).cfen, home.cfen);
    }
  }
  console.log('PASS explorer: rendered sizes 2 through 20 and turned and undid at 2, 7 and 20');
}

async function hypercube(page) {
  await page.goto(origin + '/' + explorer);
  await ready(page, 3);
  for (const [dimension, option] of [[4, 'h3'], [5, 'h5-3'], [6, 'h6-3'], [7, 'h7-3']]) {
    await page.locator('#size').selectOption(option);
    const settled = () => ready(page, 3, dimension);
    await settled();
    const home = await current(page);
    assert.ok(home.solved && home.historyIndex === 0);
    assert.equal(await page.locator('#cell-atlas button').count(), 2 * dimension);
    await page.locator('[data-cell="1"]').click();
    const selected = await current(page);
    assert.equal(selected.cfen, home.cfen, 'selecting a facet preserves the puzzle');
    assert.equal(selected.hyperView.cell, 1);
    await page.locator('#hyper-twists button').first().click();
    await settled();
    const turned = await current(page);
    assert.equal(turned.historyIndex, 1);
    assert.equal(turned.historyLength, 2);
    assert.ok(!turned.solved && turned.cfen !== home.cfen);

    await page.locator('#undo').click();
    await settled();
    assert.equal((await current(page)).cfen, home.cfen);
    await page.locator('#redo').click();
    await settled();
    assert.deepEqual(await current(page), turned);

    const downloading = page.waitForEvent('download');
    await page.locator('#save-session').click();
    const saved = await (await downloading).path();
    await page.locator('#reset').click();
    await settled();
    assert.equal((await current(page)).cfen, home.cfen);
    await page.locator('#session-file').setInputFiles({
      name: 'session.json', mimeType: 'application/json', buffer: await readFile(saved),
    });
    await page.waitForFunction(cfen => globalThis.cubeExplorer?.snapshot().state?.cfen === cfen, turned.cfen);
    await settled();
    assert.deepEqual(await current(page), turned);
    console.log(`PASS ${dimension}D: select facet, turn, undo, redo, reset and restore saved session`);
  }
}

const checks = new Map([['homepage', homepage], ['explorer', sizes], ['hypercube', hypercube]]);
const check = checks.get(process.argv[2]);
assert.ok(check && process.argv.length === 3, 'choose homepage, explorer or hypercube');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const context = await browser.newContext({
    reducedMotion: check === homepage ? 'no-preference' : 'reduce', serviceWorkers: 'block',
  });
  const errors = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const asset = url.pathname.slice(1) || 'index.html';
    if (url.origin !== origin || !files.has(asset) || route.request().method() !== 'GET') {
      errors.push(`Unexpected request: ${url.href}`);
      await route.abort();
      return;
    }
    await route.fulfill({ path: path.join(directory, asset), contentType: mime[path.extname(asset)] });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('dialog', dialog => {
    errors.push(`Unexpected dialog: ${dialog.message()}`);
    dialog.dismiss();
  });
  try {
    await check(page);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(error);
    if (errors.length) console.error(errors.join('\n'));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
