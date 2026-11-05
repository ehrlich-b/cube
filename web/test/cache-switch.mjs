import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve('web');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
const context = await browser.newContext();
let denyAssets = false, downloads = 0;
await context.route('http://cube.local/**', async route => {
  const name = new URL(route.request().url()).pathname.slice(1) || 'index.html';
  if (name.includes('/') || name.includes('..')) return route.fulfill({ status: 404 });
  if (name.endsWith('.bin.gz')) { downloads++; if (denyAssets) return route.abort(); }
  const type = { html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm' }[name.split('.').at(-1)] || 'application/octet-stream';
  try { await route.fulfill({ body: await readFile(path.join(root, name)), contentType: type }); }
  catch { await route.fulfill({ status: 404 }); }
});
const page = await context.newPage();
const idle = () => page.waitForFunction(() => !document.querySelector('#reset').disabled, null, { timeout: 120000 });
const solve = async expected => {
  await page.locator('#solve').click();
  await page.waitForFunction(() => document.querySelector('#cancel-task').hidden, null, { timeout: 120000 });
  assert.match(await page.locator('#notice').textContent(), expected);
};
try {
  await page.goto('http://cube.local/explorer.html'); await idle();
  await page.locator('#size').selectOption('4'); await idle();
  await solve(/already solved/); // Initializes the retained worker without downloading tables.
  await page.locator('#algorithm').fill('R'); await page.locator('#run-algorithm').click(); await idle();
  await solve(/Solution ready/);
  assert.ok(downloads >= 2, 'mixed 4x4 downloaded both tables');
  await page.locator('#size').selectOption('3'); await idle();
  await page.locator('#size').selectOption('4'); await idle();
  await page.locator('#algorithm').fill('R'); await page.locator('#run-algorithm').click(); await idle();
  denyAssets = true;
  const before = downloads;
  await solve(/Solution ready/);
  assert.equal(downloads, before, 'new worker uses verified cached tables after size switch');
  console.log('PASS retained worker caches downloaded tables across size switches');
} finally { await browser.close(); }
