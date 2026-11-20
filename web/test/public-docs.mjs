// Bounded visitor journeys for the documentation landing page, using the real export.
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertHomepageViewport, homeViewports } from './homepage-viewport.mjs';

const root = path.resolve(new URL('../../', import.meta.url).pathname);
const evidence = path.resolve(process.env.CUBE_EVIDENCE_DIR || path.join(root, '../evidence'), 'landing');
assert.ok(!evidence.startsWith(root + path.sep), 'keep receipts outside the checkout');
await mkdir(evidence, { recursive: true });
const origin = 'https://cube.local';
const exportRoot = path.join(root, 'dist/web');
const errors = [], external = [], reports = [];
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
try {
  for (const viewport of homeViewports) {
    const { width, height } = viewport;
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { external.push(url.href); return route.abort(); }
      let name = decodeURIComponent(url.pathname).slice(1) || 'index.html';
      if (name === 'library' || name === 'library/') name = 'library/index.html';
      assert.ok(!name.split('/').includes('..'));
      const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', svg: 'image/svg+xml', json: 'application/json' };
      try { await route.fulfill({ body: await readFile(path.join(exportRoot, name)), contentType: mime[name.split('.').at(-1)] || 'application/octet-stream' }); }
      catch { await route.fulfill({ status: 404 }); }
    });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', async d => { errors.push(`Unexpected dialog: ${d.message()}`); await d.dismiss(); });
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: no horizontal overflow`);
    await page.goto(origin);
    await page.waitForFunction(() => !document.querySelector('#lesson-reset').disabled && !!globalThis.cubeShowcase?.snapshot().state);
    assert.deepEqual(await page.locator('main > section').evaluateAll(nodes => nodes.map(n => n.id || n.getAttribute('aria-labelledby'))),
      ['engine-showcase', 'mechanics-title', 'strategies-title', 'library'], 'showcase, mechanics, practice, then CLI and Go usage');
    assert.deepEqual(await page.locator('#size option').evaluateAll(nodes => nodes.map(n => Number(n.value))), [2,3,4,5,6,7]);
    assert.equal(await page.locator('#timings tr').count(), 6, 'retain historical data rows');
    assert.equal(await page.locator('#examples').textContent(), (await import('../showcase-data.js')).examples.map(c => `$ ${c}`).join('\n'));
    await assertHomepageViewport(page);
    await page.screenshot({ path: path.join(evidence, `landing-${width}.png`) });
    for (const [size, dimension, puzzleSize] of [['20', 3, 20], ['h2', 4, 2]]) {
      await page.locator(`a[href$="?size=${size}"]`).click();
      await page.waitForURL(url => /^\/explorer\.[a-f0-9]{16}\.html$/.test(url.pathname) && url.searchParams.get('size') === size);
      await page.waitForFunction(({ dimension, puzzleSize }) => {
        if (document.querySelector('#reset')?.disabled !== false) return false;
        const snapshot = globalThis.cubeExplorer?.snapshot();
        return snapshot?.dimension === dimension && snapshot.state?.size === puzzleSize;
      }, { dimension, puzzleSize });
      assert.equal(await page.locator('#size').inputValue(), size);
      await page.goBack();
    }
    await page.waitForFunction(() => !document.querySelector('#lesson-reset').disabled);
    await page.locator('#notation-toggle').click();
    assert.equal(await page.locator('#notation-primer').isVisible(), true);
    await page.waitForFunction(() => document.querySelectorAll('#notation-groups .notation-symbol').length > 8);
    assert.ok(await page.locator('#notation-groups .notation-symbol').count() > 8);
    await page.locator('#notation-close').click();
    await page.locator('#lesson-speed').selectOption('60');
    const initialLesson = await page.locator('#lesson-progress').textContent();
    await page.locator('#lesson-step').click();
    await page.waitForFunction(before => document.querySelector('#lesson-progress').textContent !== before, initialLesson);
    await page.locator('#lesson-back').click();
    await page.waitForFunction(before => document.querySelector('#lesson-progress').textContent === before, initialLesson);
    await page.locator('#start-guided').click();
    await page.waitForFunction(() => document.querySelectorAll('#guided-actions p').length > 0 && !document.querySelector('#lesson-reset').disabled);
    assert.equal(await page.locator('#strategy-cases').isVisible(), false, 'Beginner offers the continuous guided journey');
    for (const method of ['cfop', 'roux']) {
      await page.locator(`[data-method="${method}"]`).click();
      await page.waitForFunction(() => !document.querySelector('#lesson-reset').disabled);
      assert.equal(await page.locator('#start-guided').isVisible(), false, `${method} is practice`);
      assert.ok(await page.locator('#strategy-cases button:visible').count() >= 1);
    }
    await page.locator('#size').selectOption('2');
    await page.waitForFunction(() => !document.querySelector('#solve').disabled && document.querySelector('#cube').dataset.solved === 'false');
    await page.locator('#solve').click();
    await page.waitForFunction(() => !document.querySelector('#solve').disabled && document.querySelector('#cube').dataset.solved === 'true');
    const solved = await page.evaluate(() => cubeShowcase.snapshot().state);
    assert.ok(Object.values(solved.faces).every(face => face.length === 4 && face.every(color => color === face[0])), '2x2 result has six uniform faces');
    await page.locator('#scramble').click();
    await page.waitForFunction(() => !document.querySelector('#solve').disabled && document.querySelector('#cube').dataset.solved === 'false');
    await page.locator('#solve').click();
    await page.waitForFunction(() => !document.querySelector('#solve').disabled && document.querySelector('#cube').dataset.solved === 'true');
    const receipt = page.locator('#run-receipt');
    await receipt.getByText('Run details', { exact: true }).click();
    assert.ok(await receipt.locator('details').evaluate(node => node.open));
    assert.match(await receipt.locator('dl').textContent(), /Compute\d+\.\d{2} ms.*Replayed to solved/s);
    assert.doesNotMatch(await receipt.textContent(), /setup|unavailable|download/i);
    await fits();
    await receipt.locator('details').screenshot({ path: path.join(evidence, `run-details-${width}.png`) });
    await receipt.getByRole('button', { name: 'Close details' }).click();
    await page.locator('.code-link').click();
    assert.equal(new URL(page.url()).hash, '#library');
    await page.locator('.explore').click();
    assert.match(new URL(page.url()).pathname, /^\/explorer\.[a-f0-9]{16}\.html$/);
    await page.waitForFunction(() => document.querySelector('#reset')?.disabled === false && !!globalThis.cubeExplorer?.snapshot().state);
    assert.ok(await page.locator('#size option[value="20"]').count());
    assert.ok(await page.locator('#size option[value="h2"]').count());
    assert.ok(await page.locator('#size option[value="h3"]').count());
    await page.goto(origin);
    await page.locator('header a[href="./library"]').click();
    await page.waitForFunction(() => document.querySelector('#player').getAttribute('aria-busy') === 'false');
    assert.equal(await page.locator('.case').count(), 12, 'real catalog at its initial row limit');
    const names = await page.locator('.case').allTextContents();
    assert.ok(names.length >= 8 && names.some(name => name.length > 30));
    await fits();
    await page.screenshot({ path: path.join(evidence, `catalog-${width}-limit.png`), fullPage: true });
    await page.locator('#search').fill('OLL-27');
    assert.equal(await page.locator('.case').count(), 1);
    await fits(); await page.screenshot({ path: path.join(evidence, `catalog-${width}-one.png`), fullPage: true });
    await page.locator('#search').fill('no matching algorithm xyz');
    assert.equal(await page.locator('.case').count(), 0);
    await fits(); await page.screenshot({ path: path.join(evidence, `catalog-${width}-empty.png`), fullPage: true });
    reports.push({ width, height, catalogNames: names, states: ['limit:12', 'one', 'empty'], journeys: ['20x20 and 4D links', 'notation', 'practice step/back', 'Beginner guided start', 'CFOP/Roux cases', '2x2 scramble/solve', 'run details show compute and replay without setup caveats', 'CLI anchor', 'fingerprinted explorer', 'library navigation'] });
    await context.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, [], 'no external runtime calls');
  await writeFile(path.join(evidence, 'journeys.json'), JSON.stringify({ source: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), reports, errors, external,
    qualifier: 'Provisioned desktop Chromium and local routed export; physical-device timing and full explorer acceptance remain open.' }, null, 2) + '\n');
  console.log('PASS public documentation at 390x844 and 1440x900: direct explorer links, run details, catalog 0/1/12 states, 0 pageerrors, 0 external runtime requests');
} finally { await browser.close(); }
