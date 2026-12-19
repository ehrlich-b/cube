// The algorithm pages, built and served the way they ship.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { cases } from '../library-data.js';
import { apply, finish, invert, isOriented, parse, solved, TOP, yellows } from '../library-cube.js';
import { exportPages, readRuntimeAssets } from '../build-pages.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const evidence = path.resolve(process.env.CUBE_LIBRARY_EVIDENCE || path.join(root, '../evidence'));
assert.ok(!evidence.startsWith(root), 'evidence outside checkout');
await mkdir(evidence, { recursive: true });

// Every listed way solves its case on a cube that had no part in finding it.
let ways = 0;
for (const { id, kind, moves } of cases) {
  const start = apply(solved(), invert(parse(moves))), list = JSON.parse(await readFile(path.join(root, `web/ways/${id}.json`), 'utf8'));
  assert.ok(list.length >= 20, `${id} offers a choice`);
  for (const [text, before] of list) {
    const end = apply(apply(start, TOP[before]), parse(text)); ways++;
    assert.ok(kind === 'PLL' ? finish(end) : isOriented(end), `${id}: ${text}`);
  }
}
console.log(`PASS ${ways} ways solve their ${cases.length} cases`);

const destination = path.join(root, 'dist/web');
await exportPages(await readRuntimeAssets(path.join(root, 'web')), destination);
async function serve(directory) {
  const child = spawn('python3', ['-u', '-m', 'http.server', '0', '--bind', '127.0.0.1', '--directory', directory], { stdio: ['ignore', 'pipe', 'ignore'] });
  const port = await new Promise((resolve, reject) => {
    let output = ''; child.once('error', reject); child.once('exit', code => reject(Error(`Static server exited ${code}`)));
    child.stdout.on('data', data => { output += data; const match = output.match(/port (\d+)/); if (match) resolve(Number(match[1])); });
  });
  return { origin: `http://127.0.0.1:${port}/`, close: () => child.kill() };
}
const servers = [], report = { head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), cases: cases.length, ways, viewports: [] };
let browser;
try {
  servers.push(await serve(destination), await serve(path.dirname(destination)));
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  for (const width of [390, 1440]) {
    // Once at the top of a host, and once under a folder.
    const origin = width === 390 ? servers[0].origin : `${servers[1].origin}web/`;
    for (const route of ['library', 'library/', 'library/index.html']) {
      const response = await fetch(`${origin}${route}`); assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /^text\/html\b/);
    }
    const page = await browser.newPage({ viewport: { width, height: 900 } }), errors = [];
    page.on('pageerror', error => errors.push(String(error))); page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
    const fits = async name => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} ${name}: no sideways scrolling`); await page.screenshot({ path: path.join(evidence, `library-${width}-${name}.png`) }); };
    const cards = page.locator('#groups .cards a'), count = () => cards.count();
    await page.goto(origin); await page.locator('header a[href="./library"]').click();
    assert.equal(page.url(), `${origin}library/`, 'the landing link opens the algorithms'); await cards.first().waitFor();
    assert.equal(await count(), 78); assert.equal(await page.locator('#groups svg').count(), 78); await fits('all');
    for (const [name, total] of [['first', 16], ['PLL', 21], ['OLL', 57]]) { await page.locator(`.tabs [data-set=${name}]`).click(); assert.equal(await count(), total, name); }

    // Looking a case up by name, number and moves.
    for (const [query, title] of [['t perm', 'T perm'], ['T-Perm', 'T perm'], ['27', 'OLL 27'], ['oll 57', 'OLL 57'], ['bowtie', 'OLL 25'], ["R U R' U R U2 R'", 'OLL 27']]) {
      await page.locator('#search').fill(query); assert.equal(await cards.first().locator('strong').textContent(), title, query);
    }
    await page.locator('#search').fill('no such case'); assert.equal(await count(), 0); assert.ok(await page.locator('#none').isVisible());

    // Matching a real cube: every case is found from its yellow stickers, from any side.
    await page.locator('#search').fill(''); await page.locator('#tap-open').click();
    const sides = id => { const start = apply(solved(), invert(parse(cases.find(c => c.id === id).moves))); return TOP.map(turn => yellows(apply(start, turn))); };
    for (const [id, title] of [['OLL-27', 'OLL 27'], ['OLL-2', 'OLL 2'], ['OLL-57', 'OLL 57']]) for (const look of sides(id)) {
      for (const [place, sticker] of [...look].entries()) await page.locator(`[data-at="${place}-${sticker}"]`).press('Enter');
      assert.equal(await count(), 1, `${id} from its stickers`); assert.equal(await cards.first().locator('strong').textContent(), title);
      assert.match(await page.locator('#tap-result').textContent(), new RegExp(`^It's ${title}`)); if (id === 'OLL-57') await fits('match');
      await page.locator('#tap-clear').click();
    }
    assert.equal(await count(), 57); await page.locator('#tap-open').click(); await page.locator('.tabs [data-set=all]').click(); assert.equal(await count(), 78);

    // A case page: play it, step it, choose layers, keep a favorite.
    await page.locator('#search').fill('t perm'); await page.locator('#search').press('Enter');
    await page.locator('#ways li:nth-child(20)').waitFor(); assert.equal(await page.locator('#case-name').textContent(), 'T perm');
    assert.match(await page.locator('#case-about').textContent(), /2 corners and 2 edges.*once in 18 solves/); await fits('case');
    const current = () => page.locator('#moves [aria-current]').count(), done = () => page.locator('#moves .done').count();
    await page.locator('#next').click(); await page.waitForFunction(() => document.querySelectorAll('#moves .done').length === 1);
    await page.locator('#previous').click(); await page.waitForFunction(() => document.querySelectorAll('#moves .done').length === 0);
    await page.locator('#pace').fill('5'); await page.locator('#play').click(); assert.equal(await page.locator('#play').textContent(), 'Pause');
    await page.waitForFunction(() => document.querySelector('#play').textContent === 'Again', null, { timeout: 15000 }); assert.equal(await done(), 14); assert.equal(await current(), 0);
    await page.locator('#moves button').nth(4).click(); assert.equal(await done(), 5);
    const total = Number.parseInt(await page.locator('#count').textContent());
    for (const layer of ['D', 'B', 'L', 'M', 'f', 'r']) { const chip = page.locator('#layers button', { hasText: new RegExp(`^${layer}$`) }); if (await chip.count()) await chip.click(); }
    const left = Number.parseInt(await page.locator('#count').textContent()); assert.ok(left > 5 && left < total, `${left} of ${total} ways without those layers`);
    for (const text of await page.locator('#ways code').allTextContents()) assert.doesNotMatch(text, /[DBLMfr]/);
    const favorite = await page.locator('#ways code').nth(1).textContent();
    await page.locator('#ways .mine').nth(1).click(); await page.locator('#learned').check(); await page.reload(); await page.locator('#ways li:nth-child(5)').waitFor();
    assert.ok(await page.locator('#learned').isChecked()); assert.equal(await page.locator('#ways .mine[aria-pressed=true]').count(), 1);
    await page.locator('#back').click(); assert.ok((await page.locator('a[href="#PLL-T"]').textContent()).endsWith(favorite)); assert.match(await page.locator('#note').textContent(), /You know 1 of 78/);

    // Every case page opens and lists its ways; old links still work.
    for (const { id } of cases) { await page.goto(`${origin}library/#${id}`); await page.waitForFunction(key => location.hash === `#${key}` && document.querySelectorAll('#ways li').length >= 20, id); }
    await page.goto(`${origin}library/#learn`); assert.equal(await page.locator('#path-first a').count(), 16); await fits('learn');
    await page.locator('a', { hasText: 'Start the guided solve' }).click(); assert.equal(page.url(), `${origin}#walkthrough`); assert.ok(await page.locator('#walkthrough').count());
    assert.deepEqual(errors, []); report.viewports.push({ width, total, left }); await page.close();
    console.log(`PASS ${width}px: lookup, matching, playback, layers, favorites and all ${cases.length} case pages`);
  }
  await writeFile(path.join(evidence, 'library-browser.json'), `${JSON.stringify(report, null, 2)}\n`);
} finally { await browser?.close(); for (const server of servers) server.close(); }
