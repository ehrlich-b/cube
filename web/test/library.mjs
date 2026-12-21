// The algorithm pages, built and served the way they ship.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { cases } from '../library-data.js';
import { fixtures } from './finder-fixtures.mjs';
import { apply, finish, invert, isOriented, parse, scramble, solved, TOP, yellows } from '../library-cube.js';
import { exportPages, readRuntimeAssets } from '../build-pages.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const evidence = path.resolve(process.env.CUBE_LIBRARY_EVIDENCE || path.join(root, '../evidence'));
assert.ok(!evidence.startsWith(root), 'evidence outside checkout');
await mkdir(evidence, { recursive: true });

// Every listed way solves its case on a cube that had no part in finding it.
let ways = 0;
for (const { id, kind, moves } of cases) {
  const start = apply(solved(), invert(parse(moves))), list = JSON.parse(await readFile(path.join(root, `web/ways/${id}.json`), 'utf8'));
  assert.ok(list.length >= 20, `${id} offers a choice`); assert.ok(list.filter(([text]) => /^[RUFLDB'2 ]+$/.test(text)).length >= 5, `${id} has scrambles`);
  for (const letter of kind === 'OLL' ? [0, 1, 2, 3] : []) assert.ok(list.some(([, before]) => before === letter) || new Set(TOP.map(turn => yellows(apply(start, turn)).join(''))).size < 4, `${id} has ways from every side`);
  for (const [text, before] of list) {
    const end = apply(apply(start, TOP[before]), parse(text)); ways++;
    const mixed = apply(solved(), scramble(parse(text), ways % 4, (ways >> 2) % 4));
    assert.ok(TOP.some(turn => { const fixed = apply(apply(mixed, turn), parse(moves)); return kind === 'PLL' ? finish(fixed) : isOriented(fixed); }), `${id}: scramble from ${text}`);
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
    for (const route of ['', 'index.html', 'library', 'library/', 'library/index.html']) {
      const response = await fetch(`${origin}${route}`); assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /^text\/html\b/);
    }
    const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage(), errors = [];
    page.on('pageerror', error => errors.push(String(error))); page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
    const fits = async name => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} ${name}: no sideways scrolling`); await page.screenshot({ path: path.join(evidence, `library-${width}-${name}.png`) }); };
    const cards = page.locator('#groups .cards a'), count = () => cards.count();
    await page.goto(origin); await cards.first().waitFor(); assert.equal(page.url(), origin, 'the algorithms are the front page');
    for (const [old, now] of [['#scramble=R+U&index=1', 'explorer'], ['#walkthrough', 'solver']]) { await page.goto('about:blank'); await page.goto(origin + old); await page.waitForURL(new RegExp(now)); } // Links from when the solver was the front page.
    await page.goto(`${origin}library/`); await cards.first().waitFor();
    assert.equal(await count(), 119); assert.equal(await page.locator('#groups svg').count(), 119); await fits('all');
    for (const [name, total] of [['first', 16], ['PLL', 21], ['OLL', 57]]) { await page.locator(`.tabs [data-set=${name}]`).click(); assert.equal(await count(), total, name); }

    // Looking a case up by name, number and moves.
    for (const [query, title] of [['t perm', 'T perm'], ['T-Perm', 'T perm'], ['27', 'OLL 27'], ['oll 57', 'OLL 57'], ['bowtie', 'OLL 25'], ["R U R' U R U2 R'", 'OLL 27'], ['J perm', 'Ja perm'], ['g perm', 'Ga perm'], ['t', 'T perm'], ['oll 2', 'OLL 2'], ['OLL 1', 'OLL 1'], ["Rw U R′ U′", 'OLL 24'], ["(R U R' U') R' F", 'T perm'], ['rur', 'T perm']]) {
      await page.locator('#search').fill(query); assert.equal(await cards.first().locator('strong').textContent(), title, query);
    }
    await page.locator('#search').fill('a perm'); assert.deepEqual(await cards.locator('strong').allTextContents(), ['Aa perm', 'Ab perm']);
    await page.locator('#search').fill('no such case'); assert.equal(await count(), 0); assert.ok(await page.locator('#none').isVisible());

    // Matching a real cube: every case is found from its yellow stickers, from any side.
    await page.locator('#search').fill(''); await page.locator('#tap-open').click();
    for (const { id, marks } of fixtures.filter(f => ['OLL-27', 'OLL-2', 'OLL-57'].includes(f.id))) {
      for (const piece of [6, 7, 8, 11, 13, 16]) await page.locator(`#tile-${marks[piece]}`).press('Enter');
      await page.locator('#case-name').waitFor();
      assert.equal(await page.locator('#case-name').textContent(), id.replace('-', ' '));
      await page.goBack();
      await page.locator('#board').waitFor();
      assert.equal(await page.locator('#pictures a').count(), 1, `${id} from its stickers`);
      assert.equal(await page.locator('#pictures strong').textContent(), id.replace('-', ' '));
      if (id === 'OLL-57') await fits('match');
      await page.locator('#clear').click();
    }
    assert.equal(await page.locator('#total').textContent(), '57 matches');
    await page.locator('header .brand').click(); await page.locator('.tabs [data-set=all]').click(); assert.equal(await count(), 119);

    // A case page: play it, step it, choose layers, keep a favorite.
    await page.locator('#search').fill('t perm'); await page.locator('#search').press('Enter');
    await page.locator('#best li:nth-child(2)').waitFor(); assert.equal(await page.locator('#case-name').textContent(), 'T perm');
    assert.equal(await page.locator('#ways').isVisible(), false, 'the computer search waits to be asked'); assert.ok(await page.locator('#best').evaluate(node => node.getBoundingClientRect().bottom < innerHeight), 'the usual algorithms show without scrolling');
    assert.match(await page.locator('#case-about').textContent(), /2 corners and 2 edges · 1 in 18 solves/); await fits('case');
    const current = () => page.locator('#moves [aria-current]').count(), done = () => page.locator('#moves .done').count();
    await page.locator('#next').click(); await page.waitForFunction(() => document.querySelectorAll('#moves .done').length === 1);
    await page.locator('#previous').click(); await page.waitForFunction(() => document.querySelectorAll('#moves .done').length === 0);
    await page.locator('#pace').fill('5'); await page.locator('#play').click(); assert.equal(await page.locator('#play').textContent(), 'Pause');
    await page.waitForFunction(() => document.querySelector('#play').textContent === 'Again', null, { timeout: 15000 }); assert.equal(await done(), 14); assert.equal(await current(), 0);
    await page.locator('#moves button').nth(4).click(); assert.equal(await done(), 5);
    await page.locator('#pace').fill('1'); for (let i = 0; i < 6; i++) { await page.locator('#next').click(); await page.waitForTimeout(40); } assert.ok(await done() >= 10, 'quick taps all count');
    await page.keyboard.press('ArrowRight'); await page.waitForFunction(() => document.querySelectorAll('#moves .done').length >= 12, null, { timeout: 5000 });
    await page.locator('#widen').click(); await page.locator('#ways li:nth-child(20)').waitFor(); await fits('search');
    await page.locator('#layers button').first().press('Enter'); assert.equal(await page.evaluate(() => document.activeElement.textContent), 'R', 'the keyboard keeps its place'); await page.keyboard.press('Enter');
    const total = Number.parseInt(await page.locator('#count').textContent());
    for (const layer of ['D', 'B', 'L', 'M', 'f', 'r']) { const chip = page.locator('#layers button', { hasText: new RegExp(`^${layer}$`) }); if (await chip.count()) await chip.click(); }
    const left = Number.parseInt(await page.locator('#count').textContent()); assert.ok(left > 5 && left < total, `${left} of ${total} ways without those layers`);
    for (const text of await page.locator('#ways code').allTextContents()) assert.doesNotMatch(text, /[DBLMfr]/);
    // Ruling out a layer the cube is using says so, and offers one that fits.
    const turns = page.locator('#moves button'); assert.ok((await turns.allTextContents()).some(move => move.startsWith('F'))); assert.equal(await page.locator('#clash').textContent(), '');
    await page.locator('#presets button').first().click(); await page.locator('#layers button', { hasText: /^F$/ }).click(); assert.match(await page.locator('#clash').textContent(), /turns F\./); assert.ok(await page.locator('#moves .off').count() >= 2); assert.ok(await page.locator('#best [data-clash], #best li[data-clash]').count() >= 1); await fits('clash');
    await page.locator('#clash button').click(); assert.equal(await page.locator('#clash').textContent(), ''); assert.ok((await turns.allTextContents()).every(move => !move.startsWith('F')), 'the one offered keeps to the chosen layers'); await page.locator('#presets button').first().click();
    const favorite = await page.locator('#ways code').nth(1).textContent();
    await page.locator('#ways .mine').nth(1).click(); await page.locator('#learned').check(); await page.reload(); await page.waitForFunction(text => [...document.querySelectorAll('#best li')].some(li => li.querySelector('code').textContent === text), favorite);
    assert.ok(await page.locator('#learned').isChecked()); assert.equal(await page.locator('#best .mine[aria-pressed=true]').count(), 1);
    await page.locator('#back').click(); assert.ok((await page.locator('a[href="#PLL-T"]').textContent()).endsWith(favorite)); assert.match(await page.locator('#note').textContent(), /You know 1 of 119/);

    await page.locator('#search').fill('t perm'); await page.locator('header .brand').click(); await page.waitForFunction(() => document.querySelectorAll('#groups strong').length === 119);
    // A link to a list shows the whole list, whatever was searched before.
    await page.locator('#search').fill('t perm'); await cards.first().click(); await page.locator('#back').click(); await page.waitForFunction(() => document.querySelectorAll('#groups strong').length === 119);

    // Practice: the scramble leads to the case it names, and the times are kept.
    await page.locator('header a', { hasText: 'Practice' }).click(); await page.locator('[data-drill=OLL]').click();
    for (let round = 0; round < 3; round++) {
      await page.waitForFunction(() => document.querySelector('#drill-moves').textContent); const mixed = apply(solved(), parse(await page.locator('#drill-moves').textContent())); if (!round) await fits('practice');
      await page.waitForTimeout(450); await page.keyboard.press('Space'); await page.waitForTimeout(80); await page.keyboard.press('Space'); assert.equal(await page.locator('#drill-go').textContent(), 'Stop', 'a double press is one press'); await page.waitForTimeout(450); if (round === 2) await page.locator('#drill-help').click(); else await page.keyboard.press('Space');
      const name = (await page.locator('#drill-answer strong').textContent()).split(',')[0], known = cases.find(c => c.id === name.replace(' ', '-'));
      assert.ok(TOP.some(turn => isOriented(apply(apply(mixed, turn), parse(known.moves)))), `${name} is what the scramble made`);
      const [, turn, shown] = /^(?:\((.*?)\) )?(.*)$/.exec(await page.locator('#drill-answer code').textContent()); assert.ok(isOriented(apply(mixed, parse(`${turn ?? ''} ${shown}`))), `${name}: the moves shown solve the cube in hand`);
      assert.equal((await page.locator('#drill-time').textContent()) !== '', round < 2);
      if (round === 1) await fits('practice-done'); await page.waitForTimeout(450); await page.locator('#drill-go').click();
    }
    assert.ok(await page.locator('#drill-times tbody tr').count() >= 1);
    // A best time outlives the last five, and two tabs don't undo each other.
    await page.evaluate(() => localStorage.setItem('cube-algs', JSON.stringify({ times: { 'PLL-T': { last: [5000, 5000, 5000, 5000, 5000], best: 900, count: 50 } } })));
    await page.goto(`${origin}library/#practice-PLL-T`); await page.reload(); await page.waitForFunction(() => document.querySelector('#drill-moves').textContent); await page.waitForTimeout(450); await page.locator('#drill-go').click(); await page.waitForTimeout(950); await page.locator('#drill-go').click();
    assert.match(await page.locator('#drill-times tbody tr').textContent(), /^T perm.*0\.9051$/);
    const other = await page.context().newPage(); await other.goto(`${origin}library/#PLL-Y`); await page.goto(`${origin}library/#PLL-T`); await page.locator('#learned').check();
    await other.locator('#learned').check(); await other.close(); assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('cube-algs')).known), ['PLL-T', 'PLL-Y']); await page.reload();
    await page.goto(`${origin}library/#PLL-T`); await page.locator('#drill-this').click(); await page.locator('#drill-title', { hasText: 'Practice: T perm' }).waitFor();
    for (const junk of ['{"picks":null}', '{"known":5,"times":[1]}', 'null', '{"picks":{"PLL-T":{"m":"junk!"}},"times":{"PLL-T":["a"],"PLL-Y":{"last":[1]}}}', '{']) {
      await page.evaluate(text => localStorage.setItem('cube-algs', text), junk); await page.goto(`${origin}library/#all`); await page.reload(); await cards.first().waitFor(); assert.equal(await count(), 119, junk);
    }

    // Every case page opens and lists its ways; old links still work.
    // On every one, set a cube up as the page says: each algorithm it lists solves that cube.
    await page.goto(`${origin}library/#PLL-T`); await page.reload(); await page.locator('#widen').click(); let listed = 0, usual = 0;
    for (const { id, kind } of cases) {
      await page.goto(`${origin}library/#${id}`); await page.waitForFunction(key => document.querySelector('#case-picture svg') && document.title.includes(key.split('-')[1]) && document.querySelectorAll('#best li, #ways li').length >= 20, id);
      const mixed = apply(solved(), parse(await page.locator('#setup').textContent())), top = await page.locator('#best code').allTextContents(), more = await page.locator('#ways code').allTextContents(); usual += top.length; listed += more.length;
      for (const text of [...top, ...more]) { const end = apply(mixed, parse(text.replace(/[()]/g, ''))); assert.ok(['', 'y', "y'", 'y2'].map(turn => apply(end, parse(turn))).some(kind === 'PLL' ? finish : isOriented), `${id}: ${text} solves the cube in hand`); }
    }
    assert.ok(usual >= 220, `${usual} well-known algorithms`); console.log(`PASS ${width}px: ${usual} well-known and ${listed} searched algorithms solve the cube each page sets up`);
    await page.goto(`${origin}library/#learn`); assert.equal(await page.locator('#path-first a').count(), 16); await fits('learn');
    if (width === 390) { await page.setViewportSize({ width: 320, height: 640 }); for (const hash of ['PLL-T', 'practice', 'all', 'learn']) { await page.goto(`${origin}library/#${hash}`); await page.waitForTimeout(150); await fits(`narrow-${hash}`); } }
    await page.locator('a', { hasText: 'Start the guided solve' }).click(); await page.waitForLoadState('networkidle'); await page.waitForTimeout(300); assert.equal(page.url().split('#')[0], `${origin}solver.html`, 'the walkthrough opens, not the explorer'); await fits('walkthrough'); assert.ok(await page.locator('#walkthrough').evaluate(node => { const { top, bottom } = node.getBoundingClientRect(); return top < innerHeight / 2 && bottom > 0; }), 'the guided solve is on screen');
    assert.deepEqual(errors, []); report.viewports.push({ width, total, left }); await page.close();
    console.log(`PASS ${width}px: lookup, matching, playback, layers, favorites and all ${cases.length} case pages`);
  }
  await writeFile(path.join(evidence, 'library-browser.json'), `${JSON.stringify(report, null, 2)}\n`);
} finally { await browser?.close(); for (const server of servers) server.close(); }
