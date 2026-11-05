// Short browser compatibility journey for the exact model and legacy sessions.
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = path.resolve(process.env.HYPER_EVIDENCE || '../evidence/hypercube-browser');
const site = path.resolve(process.env.HYPER_SITE || 'web');
assert.ok(out !== root && !out.startsWith(root + path.sep));
await mkdir(out, { recursive: true });
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const errors = [], checks = [];
const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
  if (name.includes('/') || name.includes('..')) { res.writeHead(404); res.end(); return; }
  try {
    const bytes = await readFile(path.join(site, name));
    res.setHeader('Content-Type', ({ html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', svg: 'image/svg+xml', json: 'application/json' })[name.split('.').at(-1)] || 'application/octet-stream');
    res.end(bytes);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  const base = `http://127.0.0.1:${server.address().port}/`;
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => { errors.push('Unexpected browser dialog'); dialog.dismiss(); });
    await page.goto(base);
    const idle = () => page.waitForFunction(() => !document.getElementById('reset').disabled);
    await idle();
    for (const n of [2, 3]) {
      await page.locator('#size').selectOption('h' + n);
      await page.waitForFunction(n => cubeExplorer.snapshot().state?.dimension === 4 && cubeExplorer.snapshot().state?.size === n, n);
      await idle();
      const before = await page.evaluate(() => cubeExplorer.snapshot());
      const token = 'X+:YZ';
      const expected = JSON.parse(execFileSync(process.env.HYPER_PROBE, [], { input: JSON.stringify({ size: n, cfen: before.state.cfen, moves: token }) + '\n', encoding: 'utf8' }));
      await page.locator('[data-cell="1"]').click();
      const button = page.locator(`[data-hyper-move="${token}"]`);
      if (width === 390) await button.tap(); else await button.click();
      await page.waitForFunction(hash => cubeExplorer.snapshot().state.hash === hash, expected.hash);
      await idle();
      assert.deepEqual((await page.evaluate(() => cubeExplorer.snapshot())).state, expected);
      await page.locator('#undo').click();
      await page.waitForFunction(hash => cubeExplorer.snapshot().state.hash === hash, before.state.hash);
      await page.locator('#redo').click();
      await page.waitForFunction(hash => cubeExplorer.snapshot().state.hash === hash, expected.hash);
      await idle();
      await page.waitForFunction(() => new URLSearchParams(location.hash.slice(1)).has('session'));
      const payload = await page.evaluate(() => JSON.parse(new URLSearchParams(location.hash.slice(1)).get('session')));
      assert.equal(payload.version, 2); assert.equal(payload.dimension, 4); assert.equal(payload.size, n);
      assert.deepEqual(payload.moves, [token]); assert.equal(payload.cursor, 1); assert.equal(payload.base, before.state.cfen);
      const url = page.url();
      await page.goto(url);
      await page.waitForFunction(hash => cubeExplorer.snapshot().state?.hash === hash, expected.hash);
      await idle();
      const after = await page.evaluate(() => cubeExplorer.snapshot());
      assert.deepEqual(after.state, expected); assert.equal(after.historyIndex, 1);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.locator('#hyper-stage').scrollIntoViewIfNeeded();
      const file = `model-${width}-${n}.png`;
      await page.screenshot({ path: path.join(out, file) });
      await writeFile(path.join(out, `session-${width}-${n}.json`), JSON.stringify(payload, null, 2) + '\n');
      checks.push({ width, size: n, hash: expected.hash, sessionVersion: 2, undoRedo: true, reloaded: true, screenshot: file });
      await page.goto(base); await idle();
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
  await writeFile(path.join(out, 'journeys.json'), JSON.stringify({ source: head, checks, errors }, null, 2) + '\n');
  console.log('PASS: legacy twists, undo/redo and session reload at 390 and 1440 pixels');
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
