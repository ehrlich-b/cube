// Run against the library source, or pass the static export directory, then optionally the names of the parts to run.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { apply, parse, solved, invert } from '../library-cube.js';
import { pairs } from '../library-pairs.js';
import { painted, pixels, shoot } from './paint.mjs';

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
// Screenshot a view, check that its text is painted, and save it under this name.
const fits = async (page, name, required, fullPage = false) => {
  const { width } = page.viewportSize();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  await shoot(page, { fullPage, path: name && path.join(evidence, `f2l-${width}-${name}.png`) });
  await painted(page, required);
};

// Fixed sampling points independent of the SVG layout code. Sample all 21
// top and rim locations, the unfolded edge, corner, underside and two keys.
const samples = [];
for (const y of [26, 50, 74]) for (const x of [26, 50, 74]) samples.push([x, y]);
for (const x of [26, 50, 74]) samples.push([x, 4], [x, 91], [4, x], [91, x]);
samples.push([114, 36], [138, 36], [114, 60], [138, 60], [126, 79], [114, 20], [138, 20]);
// Two points on each arm of the bracket, at all four corners. Only the corner
// over the slot may be drawn. These are read as 'dark' or 'light'.
const brackets = slots.map(name => [name.includes('R') ? 1 : -1, name.includes('F') ? 1 : -1]);
const marks = brackets.flatMap(([x, z]) => [[48 + 37 * x, 48 + 48 * z], [48 + 48 * x, 48 + 37 * z]]);

function expected(slot, setup) {
  const [a, b] = ['FR', 'LF', 'BL', 'RB'][slot];
  const targetX = slots[slot].includes('R') ? 1 : -1, targetZ = slots[slot].includes('F') ? 1 : -1;
  const result = [...Array(26).fill(blank), palette[a], palette[b]];
  for (const { p: [x, y, z], n, face, home } of apply(solved(), setup)) {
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
  // Then the bracket at each corner, and the two face letters from left to right.
  result.push(...brackets.flatMap((_, at) => at === slot ? ['dark', 'dark'] : ['light', 'light']), a + b);
  return result;
}

// Read the diagrams from the last screenshot so CSS, clipping and overlays affect
// the colors we check. The diagram's view box starts at (-1, -1) and spans 152 × 98.
function readPictures(page, selector) {
  return page.locator(selector).evaluateAll((containers, { samples, marks }) => {
    const { ctx, x: offsetX, y: offsetY, width, height } = globalThis.shot;
    return containers.map(container => {
      const svg = container.querySelector('svg');
      const id = container.hash || location.hash;
      if (!svg?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
        throw Error(id + ' diagram is not visible');
      }
      const box = container.getBoundingClientRect();
      if (box.left + offsetX < 0 || box.top + offsetY < 0 ||
          box.right + offsetX > width || box.bottom + offsetY > height) {
        throw Error(id + ' is outside the screenshot');
      }
      const rect = svg.getBoundingClientRect();
      const letters = [...svg.querySelectorAll('text')]
        .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
        .map(text => text.textContent).join('');
      return [...samples, ...marks].map(([x, y], i) => {
        const px = Math.floor(rect.left + offsetX + (x + 1) * rect.width / 152);
        const py = Math.floor(rect.top + offsetY + (y + 1) * rect.height / 98);
        const rgb = ctx.getImageData(px, py, 1, 1).data.slice(0, 3);
        if (i >= samples.length) return Math.max(...rgb) < 128 ? 'dark' : 'light';
        return '#' + [...rgb].map(c => c.toString(16).padStart(2, '0')).join('');
      }).concat(letters);
    });
  }, { samples, marks });
}

async function pictures(page) {
  for (const [slot, name] of slots.entries()) {
    await page.locator('#browse-slots button').nth(slot).click();
    const suffix = slot ? '-' + name : '';
    await page.locator(`#groups a[href="#F2L-41${suffix}"]`).waitFor();
    const cards = await page.locator('#groups a').evaluateAll(links =>
      links.map(link => ({ hash: link.hash, lead: link.querySelector('code').textContent })));
    assert.equal(cards.length, 41);
    await fits(page, slot ? undefined : 'catalog', { '#groups h2': 7, '#note': 1, '#groups a strong': 41, '#groups a i': 41, '#groups a code': 41, '#browse-slots button': 4 }, true);
    const colors = await readPictures(page, '#groups a');
    for (const [i, { hash, lead }] of cards.entries()) {
      assert.equal(hash, `#F2L-${i + 1}${suffix}`);
      assert.deepEqual(colors[i], expected(slot, invert(parse(lead))), hash);
    }
    assert.equal(new Set(colors.map(pixels => pixels.join())).size, 41, 'distinct diagrams');
  }
  console.log('PASS catalog text and 28 screenshot colors on 41 distinct pictures × 4 slots');
}

// Everything a case page shows: its name and tip, three algorithms, the player and its controls.
const caseParts = { '#back': 1, '#step-cases a': 1, '#setup-hold': 1, '#case-slots button': 4, '#case-name': 1, '#case-about': 1, '#best .way code': 3, '#best .way span': 3, '#best .mine': 3,
  '#cube': 1, '.watch .controls button': 4, '#pace': 1, '#setup': 1, '#learned': 1, '#drill-this': 1, '#widen': 1 };

// Where the player's camera puts the middle of each visible sticker: it looks down
// over the slot's outer edge from 17 cubies away. Written apart from the player.
function cubePoints(slot, stickers, width, height) {
  const right = slots[slot].includes('R') ? 1 : -1, front = slots[slot].includes('F') ? 1 : -1;
  const yaw = right * (front === 1 ? -.65 : .65 - Math.PI), [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(.56), Math.sin(.56)];
  return stickers.filter(({ n }) => n[1] === 1 || n[0] === right || n[2] === front).map(({ p, n, face, home }) => {
    const [x, y, z] = p.map((v, i) => v + n[i] / 2);
    const across = x * cy + z * sy, depth = z * cy - x * sy;
    const scale = 3.3 * Math.min(width, height) / (17 - depth * cp - y * sp);
    // Last-layer pieces are gray while you solve a pair.
    return { at: [width / 2 + across * scale, height / 2 - (y * cp - depth * sp) * scale], color: home[1] === 1 ? 'gray' : face };
  });
}

// The player shades each sticker, so name colors by hue, then white and gray by brightness.
const colorName = ([r, g, b]) => {
  const high = Math.max(r, g, b), low = Math.min(r, g, b);
  if (high < 60) return 'black';
  if (high - low < 30) return low > 180 ? 'D' : 'gray';
  const distance = hex => { const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), max = Math.max(...rgb); return Math.hypot(...[r, g, b].map((v, i) => v / high - rgb[i] / max)); };
  return ['R', 'F', 'L', 'B'].sort((a, b) => distance(palette[a]) - distance(palette[b]))[0];
};

/** After a screenshot: all 27 visible stickers of the player's cube match this state. */
async function cubeShows(page, slot, stickers, what) {
  const { width, height } = await page.locator('#cube').boundingBox();
  const points = cubePoints(slot, stickers, width, height);
  assert.equal(points.length, 27);
  const seen = await pixels(page, '#cube', points.map(({ at }) => at));
  assert.deepEqual(seen.map(colorName), points.map(({ color }) => color), `${caseSlug(page)} cube ${what}`);
}

// Press the player's buttons and each listed algorithm, as a visitor would.
async function playCase(page, slot, setup, ways) {
  const start = apply(solved(), setup), done = page.locator('#moves .done');
  const shows = async (moves, count, what) => {
    await page.clock.runFor(180 * count + 60);
    assert.equal(await done.count(), count, `${caseSlug(page)} turns done ${what}`);
    await shoot(page, { only: '#cube' });
    await cubeShows(page, slot, apply(start, moves.slice(0, count)), what);
  };
  const [first, ...others] = ways.map(parse);
  await page.locator('#next').click();
  await shows(first, 1, 'after Next');
  await page.locator('#previous').click();
  await page.clock.runFor(240);
  assert.equal(await done.count(), 0, caseSlug(page) + ' Back returns to the start');
  await page.locator('#play').click();
  await shows(first, first.length, 'after Play');
  assert.equal(await page.locator('#play').textContent(), 'Again');
  for (const [i, moves] of others.entries()) {
    await page.locator('#best .way').nth(i + 1).click();
    assert.equal((await page.locator('#moves button').allTextContents()).join(' '), ways[i + 1]);
    await shows(moves, moves.length, 'after playing ' + ways[i + 1]);
  }
}

async function casePainted(page, slot, setup, name) {
  const turns = await page.locator('#moves button').count();
  assert.ok(turns > 2, 'the player lists its turns');
  await fits(page, name, { ...caseParts, '#moves button': turns }, true);
  assert.deepEqual(await readPictures(page, '#case-picture'), [expected(slot, setup)], caseSlug(page) + ' sticker colors');
  await cubeShows(page, slot, apply(solved(), setup), 'shows the case');
}
const caseSlug = page => new URL(page.url()).hash.slice(1);

// What a case page says in words, written out here rather than taken from the site.
const tips = [
  [2, 'Paired', 'Move the pair out of the way, open the slot and bring it back.'],
  [4, 'Split pair', 'Open the slot to meet the edge, then close it on the pair.'],
  [8, 'Matching colors', 'Hide the corner and bring the edge alongside it. Keep the matching stickers together as you insert.'],
  [10, 'Different colors', 'Hide the corner and move the edge across from it. They join as you open the slot.'],
  [14, 'Mismatched pair', 'Separate the pieces first. Line up the edge while the corner is out of the way.'],
  [16, 'Backwards pair', 'The top stickers match but the edge is on the wrong side. Split the pair before inserting.'],
  [18, 'White up, touching', 'Turn the corner onto its side with a half turn of the top while the slot is open.'],
  [22, 'White up, apart', 'Bring the edge over the slot and swing the corner onto its side to join it.'],
  [24, 'White up, reversed', 'Separate the pieces and turn white to the side before bringing them back together.'],
  [26, 'Corner solved', 'Lift the corner to meet the edge, then put them back together.'],
  [30, 'Twisted corner', 'Lift the corner out so white can turn down as the edge goes in.'],
  [31, 'Flipped edge', 'Lift the edge out under the white sticker and bring the pair back together.'],
  [32, 'Edge solved', 'Take the edge out briefly to turn white away from the top.'],
  [34, 'Edge solved', 'Move the corner aside, lift the edge to join it and insert the pair.'],
  [36, 'Flipped edge', 'Lift the edge out and line it up with the corner before inserting.'],
  [37, 'Flipped edge', 'The corner is solved. Take both pieces out to reverse the edge.'],
  [39, 'Twisted corner', 'The edge is solved. Lift both pieces to turn white down.'],
  [41, 'Twisted and flipped', 'Take both pieces out. Separate them to fix the edge and turn white down.'],
];
const slotWords = ['Front right', 'Front left', 'Back left', 'Back right'];
const sideColor = { F: 'blue', R: 'red', L: 'orange', B: 'green' };
const toward = n => [['left', 'right'], ['down', 'up'], ['back', 'front']].flatMap(([low, high], axis) => n[axis] ? [n[axis] > 0 ? high : low] : [])[0];

/** The sentence under the case's name, read off the setup's cube. */
function words(slot, i, setup) {
  const [x, z] = brackets[slot], front = 'FLBR'[slot];
  const pieces = apply(solved(), setup).filter(s => s.home[0] === x && s.home[2] === z);
  const white = pieces.find(s => s.home[1] === -1 && s.face === 'D');
  const edge = pieces.find(s => s.home[1] === 0 && s.face === front);
  const [, nick, tip] = tips.find(([last]) => last > i);
  return `${nick} · White faces ${toward(white.n)}. The edge’s ${sideColor[front]} sticker faces ${toward(edge.n)}. ${tip}`;
}

async function caseSays(page, slot, i, setup) {
  const says = await page.evaluate(() => ({
    name: document.querySelector('#case-name').textContent,
    about: document.querySelector('#case-about').textContent,
    pressed: [...document.querySelectorAll('#case-slots button[aria-pressed=true]')].map(button => button.textContent),
  }));
  assert.deepEqual(says, { name: 'F2L ' + (i + 1), about: words(slot, i, setup), pressed: [slotWords[slot]] }, caseSlug(page));
}

// The practice picture must show the turns listed beside it, and those turns
// must make the case in the address after some turn of the top.
async function practicePictures(page, width) {
  const numbers = width > 800 ? [...pairs.keys()] : [0, 13, 26, 40];
  let count = 0;
  for (const slot of slots.keys()) for (const i of numbers) {
    const id = caseId(slot, i), faces = ['FRBL', 'LFRB', 'BLFR', 'RBLF'][slot];
    const setup = invert(parse(pairs[i][0].replace(/[FRBL]/g, f => faces['FRBL'.indexOf(f)])));
    await page.goto(origin + '#practice-' + id);
    await page.waitForFunction(title => document.querySelector('#drill-title').textContent === title &&
      document.querySelector('#drill-moves').textContent, `Practice: F2L ${i + 1} · ${slots[slot]}`);
    await page.locator('#drill-help').click();
    await fits(page, undefined, { '#drill-answer svg': 1, '#drill-moves': 1 }, true);
    const [shown] = await readPictures(page, '#drill-answer');
    const moves = parse(await page.locator('#drill-moves').textContent());
    assert.deepEqual(shown, expected(slot, moves), id + ' practice picture matches its turns');
    const turned = ['', 'U', 'U2', "U'"].map(turn => expected(slot, [...setup, ...turn ? parse(turn) : []]).join());
    assert.ok(turned.includes(shown.join()), id + ' practice picture shows the case in the address');
    count++;
  }
  console.log('PASS', count, 'practice pictures show the case in the address at', width, 'px');
}

// Check one case page as painted, and on request every published way.
async function checkCase(page, slot, i, readWays) {
  const faces = ['FRBL', 'LFRB', 'BLFR', 'RBLF'][slot], id = caseId(slot, i);
  await page.locator(`#drill-this[href="#practice-${id}"]`).waitFor();
  const setup = await page.locator('#setup').textContent();
  const ways = pairs[i].map(m => m.replace(/[FRBL]/g, f => faces['FRBL'.indexOf(f)]));
  assert.equal(setup, invert(parse(ways[0])).map(m => m.name).join(' '), id);
  await caseSays(page, slot, i, parse(setup));
  await casePainted(page, slot, parse(setup));
  if (!readWays) return 0;
  await playCase(page, slot, parse(setup), ways.slice(0, 3));

  // The exact lists checked by Go must be the ones that reach the player.
  const row = await page.evaluate(() => {
    const el = id => document.getElementById(id);
    if (!el('search-ways').hidden || el('best').children.length !== 3) throw Error(location.hash);
    el('widen').click();
    if (!el('more').hidden) el('more').click();
    return { about: el('case-about').textContent,
      ways: [...document.querySelectorAll('#best code, #ways code')].map(n => n.textContent) };
  });
  assert.deepEqual(row.ways, ways, id);
  await fits(page, undefined, { '#best code': 3, '#ways code': ways.length - 3 }, true);
  assert.equal(row.about, words(slot, i, parse(setup)), id);
  const start = apply(solved(), parse(setup));
  for (const way of ways) assert.ok(solvedLayers(apply(start, parse(way))), way);
  return ways.length;
}
const caseId = (slot, i) => 'F2L-' + (i + 1) + (slot ? '-' + slots[slot] : '');

async function inPage(browser, width, half) {
  const page = await openPage(browser, width);
  let count = 0, pages = 0;
  await page.goto(origin + '#F2L-1');
  await page.locator('#pace').fill('5');
  for (const slot of half) for (const i of pairs.keys()) {
    await page.goto(origin + '#' + caseId(slot, i));
    count += await checkCase(page, slot, i, true);
    pages++;
  }
  assert.equal(count, 2828);
  assert.equal(pages, 82);
  await page.finish();
  console.log('PASS', count, 'published ways and', pages, 'in-page links for', half.map(slot => slots[slot]).join(' and '), 'at', width, 'px, painted text, 28 diagram colors, 27 cube stickers, Play, Next, Back and three algorithms');
}

// Load a new document for every case. The export links to /cube/#F2L-..., and
// /cube/index.html#F2L-... remains a public address.
async function freshLoads(browser, width, file) {
  let pages = 0;
  for (const slot of slots.keys()) {
    // Chromium keeps memory from old documents until their page closes.
    const page = await openPage(browser, width);
    for (const i of pairs.keys()) {
      const id = caseId(slot, i), url = origin + file + '#' + id;
      // Moving between fragments alone would reuse the previous document.
      await page.goto('about:blank');
      assert.ok(await page.goto(url), id + ' loaded a new document');
      assert.equal(page.url(), url);
      await checkCase(page, slot, i);
      pages++;
    }
    await page.finish();
  }
  assert.equal(pages, 164);
  console.log('PASS', pages, `fresh loads of /cube/${file} at`, width, 'px, painted text, 28 diagram colors and 27 cube stickers');
}

// A focused button can be transparent, clipped or covered. Read what is painted:
// the selected slot is white text on a dark fill. Skip the edge and round corners.
async function buttonPixels(button) {
  const png = (await button.screenshot({ scale: 'css' })).toString('base64');
  return button.evaluate(async (_, png) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(5, 5, image.width - 10, image.height - 10);
    let dark = 0, light = 0;
    for (let i = 0; i < data.length; i += 4) {
      const rgb = [...data.slice(i, i + 3)];
      if (Math.max(...rgb) < 64) dark++;
      if (Math.min(...rgb) > 191) light++;
    }
    return { dark: dark * 4 / data.length, light: light * 4 / data.length };
  }, png);
}

async function keyboardSlot(page, group, slot) {
  const button = page.locator('#' + group + '-slots button').nth(slot);
  // The previous case's buttons stay attached while hash navigation shows the next case.
  await button.waitFor({ state: 'visible' });
  await button.press('Enter');
  await button.and(page.locator('[aria-pressed=true]')).waitFor();
  assert.ok(await button.evaluate(b => b === document.activeElement), group + ' slot retains focus');
  const { dark, light } = await buttonPixels(button);
  assert.ok(dark > 0.5 && light > 0.005, `${group} focused slot is visible: ${dark} dark, ${light} light pixels`);
  // The focus ring goes all the way round, though a neighboring button may cover one side.
  const { width, height } = await button.boundingBox(), ring = [], out = 3.5;
  for (let t = 0.1; t < 0.95; t += 0.1) ring.push([t * width, -out], [t * width, height + out], [-out, t * height], [width + out, t * height]);
  await shoot(page);
  const blue = (await pixels(page, button, ring)).filter(([r, , b]) => b > 150 && b - r > 80).length / ring.length;
  assert.ok(blue >= 0.7, `${group} focused slot has a focus ring: ${blue}`);
  console.log('PASS Enter keeps focus on', group, slots[slot]);
}

async function firstTurns(page) {
  const search = page.locator('#search');
  for (const [turn, count] of [['R', 41], ['U', 32], ['F', 17]]) {
    await search.fill(turn);
    const rows = await page.locator('#groups a').evaluateAll(links =>
      links.map(a => [a.querySelector('strong').textContent, a.querySelector('code').textContent]));
    assert.equal(rows.length, count, turn);
    const expected = pairs.flatMap((list, i) => {
      const way = list.find(m => m.startsWith(turn + ' '));
      return way ? [['F2L ' + (i + 1), way]] : [];
    });
    assert.deepEqual(rows, expected, turn);
    await fits(page, undefined, { '#groups a svg': count, '#groups a code': count }, true);
    console.log('PASS', turn, count, 'cases starting with that turn');
  }
  await search.fill('');
}

async function browse(page) {
  const cards = page.locator('#groups a'), search = page.locator('#search');
  await page.goto(origin + '#F2L');
  await search.fill('no such case');
  assert.equal(await cards.count(), 0);
  await fits(page, 'empty', { '#none': 1 });
  await search.fill('27');
  assert.equal(await cards.count(), 1);
  await fits(page, 'one', { '#groups a code': 1 });
  await search.fill('Twisted corner');
  assert.ok(await cards.count() > 1);
  await search.fill('F2L-27');
  await cards.click();
  await keyboardSlot(page, 'case', 1);
  await page.locator('#drill-this[href="#practice-F2L-27-FL"]').waitFor();
  const setup = parse(await page.locator('#setup').textContent());
  await casePainted(page, 1, setup, 'case');
  console.log('PASS F2L 27 FL case screenshot matches its setup');
  await page.locator('#widen').click();
  assert.equal(await page.locator('#ways li').count(), 30);
  assert.match(await page.locator('#more').textContent(), /^\+\d+ more$/);
  await page.locator('#more').scrollIntoViewIfNeeded();
  await fits(page, 'limit', { '#ways code': 5, '#more': 1 });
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
    await fits(page, undefined, { '#drill-say': 1, '#drill-moves': 1, '#drill-go': 1, '#drill-help': 1 }, true);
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

// Each page has its own browser context, storage and paused clock.
async function openPage(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = route.request().url();
    assert.ok(url.startsWith(origin));
    const file = url.slice(origin.length);
    await route.fulfill({ path: path.join(root, url.endsWith('/') ? file + 'index.html' : file) });
  });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  // A loaded machine can take over a second to get here; the clock cannot pause in its past.
  await page.clock.pauseAt(new Date('2026-01-01T00:10:00Z'));
  page.finish = async () => {
    assert.deepEqual(errors, []);
    await page.close();
  };
  return page;
}

// Use every other control on one case page and check what each one does.
async function controls(page) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost' });
  await page.goto(origin + '#F2L-28');
  await page.locator('#step-cases a').first().click();
  await page.locator('#drill-this[href="#practice-F2L-27"]').waitFor();
  const start = apply(solved(), parse(await page.locator('#setup').textContent()));
  const strip = page.locator('#moves button'), done = page.locator('#moves .done');
  const shows = async (count, what) => {
    assert.equal(await done.count(), count, what);
    await shoot(page, { only: '#cube' });
    await cubeShows(page, 0, apply(start, parse((await strip.allTextContents()).slice(0, count).join(' '))), what);
  };
  await strip.nth(3).click();
  await shows(4, 'after pressing the fourth turn');
  await page.locator('#pace').fill('5');
  await strip.nth(3).focus();
  await page.keyboard.press('ArrowRight');
  await page.clock.runFor(240);
  await shows(5, 'after the right arrow');
  await page.keyboard.press('ArrowLeft');
  await page.clock.runFor(240);
  await shows(4, 'after the left arrow');
  await page.locator('#pace').fill('1');
  await page.locator('#next').click();
  await page.clock.runFor(500);
  assert.equal(await done.count(), 4, 'a slow turn is still moving');
  await page.clock.runFor(1000);
  await shows(5, 'after a slow turn');

  await page.locator('#copy').click();
  await page.locator('#copy').filter({ hasText: 'Copied' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), (await strip.allTextContents()).join(' '));

  await page.locator('#widen').click();
  const codes = () => page.locator('#ways code').allTextContents();
  const everyWay = pairs[26].slice(3);
  await page.locator('#presets button[data-set=RUF]').click();
  assert.deepEqual(await codes(), everyWay.filter(way => /^[RUF'2 ]+$/.test(way)).slice(0, 30), 'only R, U and F');
  await page.locator('#presets button[data-set=any]').click();
  await page.locator('#layers button', { hasText: /^F$/ }).click();
  assert.deepEqual(await codes(), everyWay.filter(way => !way.includes('F')).slice(0, 30), 'no F');
  await page.locator('#presets button[data-set=any]').click();
  await page.locator('#order').selectOption('n');
  const lengths = (await codes()).map(way => way.split(' ').length);
  assert.ok(lengths.length === 30 && lengths.every((n, i) => !i || n >= lengths[i - 1]), 'shortest first');
  await page.locator('#pace').fill('5');
  const way = (await codes())[4];
  await page.locator('#ways .way').nth(4).click();
  assert.equal((await strip.allTextContents()).join(' '), way);
  await page.clock.runFor(180 * way.split(' ').length + 60);
  await shows(way.split(' ').length, 'after playing a searched way');

  await page.locator('#learned').check();
  await page.locator('#back').click();
  const card = page.locator('#groups a[href^="#F2L-27"]');
  assert.equal(await card.locator('.known').textContent(), 'Known');
  await fits(page, undefined, { '#groups .known': 1 }, true);
  await card.click();
  assert.ok(await page.locator('#learned').isChecked());
  await page.locator('#step-cases a').last().click();
  await page.locator('#drill-this[href="#practice-F2L-28"]').waitFor();
  assert.ok(!await page.locator('#learned').isChecked());
  console.log('PASS move strip, arrow keys, speed, copy, layer filters, order, searched way, known mark and case links');
}

async function visit(browser, width) {
  const page = await openPage(browser, width);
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
  await firstTurns(page);
  await keyboardSlot(page, 'browse', 1);
  await keyboardSlot(page, 'browse', 0);
  await pictures(page);
  await browse(page);
  await exactMove(page);
  await drill(page, 'F2L-27');
  await fits(page, 'practice', { '#drill-time': 1, '#drill-answer svg': 1, '#drill-answer code': 1, '#drill-go': 1, '#drill-times td': 4 }, true);
  await page.locator('header a[href="#practice"]').click();
  await page.locator('[data-drill=F2L]').click();
  await keyboardSlot(page, 'practice', 3);
  assert.match(await page.locator('#drill-say').textContent(), /back right pair/);
  await page.locator('#drill-help').click();
  await fits(page, undefined, { '#drill-answer svg': 1, '#drill-moves': 1 }, true);
  await page.clock.runFor(500);
  await page.locator('#drill-go').click();
  await page.locator('#drill-help').click();
  assert.match(await page.locator('#drill-answer strong').textContent(), /F2L .*BR/);
  assert.equal(await page.locator('#drill-times tbody tr').count(), 1, 'skips do not record times');
  await controls(page);
  await practicePictures(page, width);
  await page.finish();
}

// The suite is slow on a shared machine, so each part can also be run on its own.
const parts = Object.fromEntries([390, 1440].flatMap(width => [
  [`${width}-visit`, browser => visit(browser, width)],
  [`${width}-play-1`, browser => inPage(browser, width, [0, 1])],
  [`${width}-play-2`, browser => inPage(browser, width, [2, 3])],
  [`${width}-fresh`, browser => freshLoads(browser, width, '')],
  [`${width}-index`, browser => freshLoads(browser, width, 'index.html')],
]));
const names = Object.keys(parts);
const asked = process.argv.slice(3);
const unknown = asked.filter(name => !Object.hasOwn(parts, name));
assert.deepEqual(unknown, [], `unknown part; the parts are ${names.join(' ')}`);
const chosen = asked.length ? [...new Set(asked)] : names;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
try {
  // Four pages at a time: ten at once starve each other on a shared machine.
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < chosen.length) {
      const name = chosen[next++], started = Date.now();
      await parts[name](browser);
      console.log('PASS part', name, Math.round((Date.now() - started) / 1000) + 's');
    }
  }));
} finally { await browser.close(); }
console.log(chosen.length === names.length ? `PASS all ${names.length} parts`
  : `PASS ${chosen.length} of ${names.length} parts: ${chosen.join(' ')}`);
