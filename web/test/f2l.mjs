// Run against the library source, or pass the static export directory.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { apply, parse, solved, invert } from '../library-cube.js';
import { pairs } from '../library-pairs.js';

const root = path.resolve(process.argv[2] ?? 'web');
const evidence = path.resolve(process.env.CUBE_LIBRARY_EVIDENCE || '../evidence');
await mkdir(evidence, { recursive: true });
const origin = 'http://localhost/cube/';

const home = solved();
const solvedLayers = state => state.every((s, i) => s.home[1] === 1 ||
  s.p.join() === s.home.join() && s.n.join() === home[i].n.join());
const slots = ['FR', 'FL', 'BL', 'BR'];
const palette = { R: '#d8303a', F: '#2468e0', D: '#ffffff', L: '#ff8420', B: '#1fa452' };
const blank = '#e1e5e9';
const fits = async (page, name) => {
  const { width } = page.viewportSize();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  await page.screenshot({ path: path.join(evidence, `f2l-${width}-${name}.png`) });
};

// Fixed sampling points independent of the SVG layout code. Sample all 21
// top and rim locations, the unfolded edge, corner, underside and two keys.
const samples = [];
for (const y of [26, 50, 74]) for (const x of [26, 50, 74]) samples.push([x, y]);
for (const x of [26, 50, 74]) samples.push([x, 4], [x, 91], [4, x], [91, x]);
samples.push([114, 36], [138, 36], [114, 60], [138, 60], [126, 79], [114, 20], [138, 20]);

function expected(slot, lead) {
  const [a, b] = ['FR', 'LF', 'BL', 'RB'][slot];
  const targetX = slots[slot].includes('R') ? 1 : -1, targetZ = slots[slot].includes('F') ? 1 : -1;
  const result = [...Array(26).fill(blank), palette[a], palette[b]];
  for (const { p: [x, y, z], n, face, home } of apply(solved(), invert(parse(lead)))) {
    if (home[0] !== targetX || home[2] !== targetZ || home[1] > 0) continue;
    let index;
    if (y === 1) {
      if (n[1]) index = 4 + x + z * 3;
      if (n[2]) index = 9 + 4 * (x + 1) + Number(z > 0);
      if (n[0]) index = 11 + 4 * (z + 1) + Number(x > 0);
    } else {
      assert.deepEqual([x, z], [targetX, targetZ]);
      const left = 'FB'.includes(a) ? n[2] : n[0];
      index = n[1] ? 25 : 21 - 2 * y + Number(!left);
    }
    result[index] = palette[face];
  }
  assert.equal(result.filter(color => color !== blank).length, 7);
  return result;
}

async function pictures(page) {
  for (const [slot, name] of slots.entries()) {
    await page.locator('#browse-slots button').nth(slot).click();
    const suffix = slot ? '-' + name : '';
    await page.locator(`#groups a[href="#F2L-41${suffix}"]`).waitFor();
    const cards = await page.locator('#groups a').evaluateAll(async (links, samples) =>
      Promise.all(links.map(async link => {
        const canvas = document.createElement('canvas'), img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(link.querySelector('svg')));
        await img.decode();
        canvas.width = img.width; canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const pixels = samples.map(([x, y]) => '#' + [...ctx.getImageData(x + 1, y + 1, 1, 1).data.slice(0, 3)]
          .map(c => c.toString(16).padStart(2, '0')).join(''));
        return { pixels, hash: link.hash, lead: link.querySelector('code').textContent };
      })), samples);
    assert.equal(cards.length, 41);
    for (const [i, { pixels, hash, lead }] of cards.entries()) {
      assert.equal(hash, `#F2L-${i + 1}${suffix}`);
      assert.deepEqual(pixels, expected(slot, lead), hash);
    }
    assert.equal(new Set(cards.map(c => c.pixels.join())).size, 41, 'distinct diagrams');
    if (!slot) await fits(page, 'catalog');
  }
  console.log('PASS raster colors at 28 positions on 41 distinct pictures × 4 slots');
}

// The exact lists checked by Go must be the ones that reach the player.
async function published(page) {
  const rows = await page.evaluate(async () => {
    const rows = [];
    for (const label of ['', '-FL', '-BL', '-BR']) for (let i = 1; i <= 41; i++) {
      const changed = new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
      location.hash = 'F2L-' + i + label;
      await changed;
      const el = id => document.getElementById(id);
      if (!el('search-ways').hidden || el('best').children.length !== 3) throw Error(location.hash);
      el('widen').click();
      if (!el('more').hidden) el('more').click();
      rows.push({ setup: el('setup').textContent, about: el('case-about').textContent,
        ways: [...document.querySelectorAll('#best code, #ways code')].map(n => n.textContent) });
    }
    return rows;
  });
  let count = 0;
  for (const [i, row] of rows.entries()) {
    const faces = ['FRBL', 'LFRB', 'BLFR', 'RBLF'][Math.floor(i / 41)];
    const ways = pairs[i % 41].map(m => m.replace(/[FRBL]/g, f => faces['FRBL'.indexOf(f)]));
    assert.deepEqual(row.ways, ways);
    assert.equal(row.setup, invert(parse(ways[0])).map(m => m.name).join(' '));
    assert.match(row.about, /White faces/);
    const start = apply(solved(), parse(row.setup));
    for (const way of ways) {
      const end = apply(start, parse(way));
      assert.ok(solvedLayers(end), way);
      count++;
    }
  }
  console.log('PASS all', count, 'published ways and 164 setups');
}

async function browse(page) {
  const cards = page.locator('#groups a'), search = page.locator('#search');
  await page.goto(origin + '#F2L');
  await search.fill('no such case');
  assert.equal(await cards.count(), 0);
  await fits(page, 'empty');
  await search.fill('27');
  assert.equal(await cards.count(), 1);
  await fits(page, 'one');
  await search.fill('Twisted corner');
  assert.ok(await cards.count() > 1);
  await search.fill('F2L-27');
  await cards.click();
  await page.locator('#case-slots button').nth(1).click();
  await page.locator('#drill-this[href="#practice-F2L-27-FL"]').waitFor();
  await fits(page, 'case');
  await page.locator('#widen').click();
  assert.equal(await page.locator('#ways li').count(), 30);
  assert.match(await page.locator('#more').textContent(), /^\+\d+ more$/);
  await page.locator('#more').scrollIntoViewIfNeeded();
  await fits(page, 'limit');
  const pick = await page.locator('#ways code').first().textContent();
  await page.locator('#ways .mine').first().click();
  await page.reload();
  assert.equal((await page.locator('#moves button').allTextContents()).join(' '), pick);
  await page.locator('#back').click();
  await search.fill(pick);
  await search.press('Enter');
  await page.locator('#case-name').waitFor();
  assert.equal((await page.locator('#moves button').allTextContents()).join(' '), pick);
  await page.locator('#back').click();
  await page.locator('#browse-slots button').first().click();
  await page.locator('#groups a[href="#F2L-1"]').waitFor();
}

async function drill(page, id) {
  const button = page.locator('#drill-go');
  const click = () => button.evaluate(el => el.click());
  const time = () => page.locator('#drill-time').textContent();
  await page.locator('#drill-this').click();
  const row = page.locator('#drill-times tbody tr').filter({ has: page.locator(`a[href="#${id}"]`) });
  for (const duration of [1840, 1120]) {
    await page.locator('#drill-moves').filter({ hasText: /\S/ }).waitFor();
    const setup = parse(await page.locator('#drill-moves').textContent());
    await page.clock.runFor(500);
    await click();
    assert.equal(await button.textContent(), 'Stop');
    await page.clock.runFor(560);
    assert.ok(Math.abs(Number(await time()) - 0.56) <= 0.03, 'live clock shows elapsed time');
    await page.clock.runFor(duration - 560);
    console.log('live', await time(), duration);
    assert.ok(Math.abs(Number(await time()) * 1000 - duration) <= 30, 'clock keeps advancing');
    await click();
    await page.clock.runFor(500);
    assert.equal(await time(), (duration / 1000).toFixed(2), 'stop freezes elapsed time');
    const answer = parse((await page.locator('#drill-answer code').textContent()).replace(/[()]/g, ''));
    const end = apply(solved(), [...setup, ...answer]);
    assert.ok(solvedLayers(end), 'revealed moves solve both layers');
    const saved = await page.evaluate(id => JSON.parse(localStorage.getItem('cube-algs')).times[id], id);
    const last = duration === 1840 ? [1840] : [1840, 1120];
    assert.deepEqual(saved, { last, best: duration, count: last.length });
    assert.deepEqual((await row.locator('td').allTextContents()).slice(1),
      [last.length === 1 ? '1.84' : '1.48', (duration / 1000).toFixed(2), String(last.length)]);
    if (last.length === 1) await click();
  }
  console.log('PASS live clock, stop, saved milliseconds, average, best and answers for', id);
}

async function exactMove(page) {
  const search = page.locator('#search'), moves = "R U' R' U R U' R'";
  await search.fill(moves);
  assert.ok((await page.locator('#groups strong').allTextContents()).includes('F2L 6'), 'longer prefix match competes with F2L 27');
  assert.equal(await page.locator('#groups strong').first().textContent(), 'F2L 27');
  await search.press('Enter');
  await page.locator('#case-name').waitFor();
  assert.equal(await page.locator('#case-name').textContent(), 'F2L 27');
  assert.equal((await page.locator('#moves button').allTextContents()).join(' '), moves);
  console.log('PASS exact F2L 27 first and Enter loads the exact turns');
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const url = route.request().url();
      assert.ok(url.startsWith(origin));
      const file = url.slice(origin.length);
      await route.fulfill({ path: path.join(root, url.endsWith('/') ? file + 'index.html' : file) });
    });
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
    console.log(width, root);
    if (process.argv[2]) {
      await page.goto(origin + 'library/#OLL-27');
      assert.equal(await page.locator('#case-name').textContent(), 'OLL 27');
      await page.goto(origin + 'library/index.html#PLL-T');
      assert.equal(await page.locator('#case-name').textContent(), 'T perm');
      await page.goto(origin + 'index.html#all');
      assert.equal(await page.locator('#groups a').count(), 119);
      console.log('PASS index.html and library/ with old OLL and PLL links');
    }
    await page.goto(origin + '#F2L');
    await pictures(page);
    if (width === 390) await published(page);
    await browse(page);
    await exactMove(page);
    await drill(page, 'F2L-27');
    await fits(page, 'practice');
    await page.locator('header a[href="#practice"]').click();
    await page.locator('[data-drill=F2L]').click();
    await page.locator('#practice-slots button').nth(3).click();
    assert.match(await page.locator('#drill-say').textContent(), /back right pair/);
    await page.locator('#drill-help').click();
    assert.ok(await page.locator('#drill-answer svg').isVisible());
    await page.clock.runFor(500);
    await page.locator('#drill-go').click();
    await page.locator('#drill-help').click();
    assert.match(await page.locator('#drill-answer strong').textContent(), /F2L .*BR/);
    assert.equal(await page.locator('#drill-times tbody tr').count(), 1, 'skips do not record times');
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally { await browser.close(); }
