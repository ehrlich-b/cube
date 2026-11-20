// Count uncompressed response bodies on a fresh landing-page load, before solves.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../web/node_modules/playwright/index.mjs';

const root = path.resolve('dist/web');
const site = 'https://scoreboard.invalid/';
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const responses = new Map();
  const failures = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== site.slice(0, -1) || route.request().method() !== 'GET') throw Error(`Unexpected request: ${url}`);
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    // The automated demo may start solving; solver data is beyond initialization.
    if (name.endsWith('.gz')) return route.abort();
    try {
      const body = await readFile(path.join(root, name));
      responses.set(name, body.length);
      await route.fulfill({ body, contentType: mime[path.extname(name)] || 'application/octet-stream' });
    } catch (error) { failures.push(`${name}: ${error.message}`); await route.abort(); }
  });
  await page.goto(site, { waitUntil: 'load' });
  await page.waitForFunction(() => globalThis.cubeStrategies?.snapshot().state && document.querySelector('#status').textContent !== 'Starting…', null, { timeout: 60000 });
  if (failures.length) throw Error(failures.join('\n'));
  if (![...responses.keys()].some(name => name.endsWith('.wasm'))) throw Error('Engine was not loaded');
  console.log([...responses.values()].reduce((sum, bytes) => sum + bytes, 0));
} finally { await browser.close(); }
