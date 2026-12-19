// Use the real Pages export under a subpath. All requests stay in Playwright.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { isDeepStrictEqual } from 'node:util';
import { apply, invert, isOriented, isSolved, parse, solved, TOP } from '../library-cube.js';
import { cases } from '../library-data.js';
import { pattern, patterns } from '../library-pattern.js';
import { enteredCube, fixtures } from './finder-fixtures.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = path.resolve(process.env.CUBE_FINDER_EVIDENCE || path.join(root, '../evidence'));
assert.ok(!output.startsWith(root));
await mkdir(output, { recursive: true });
const home = 'https://cube.test/demo/', library = home + 'library/', finder = library + '#finder';
const errors = [];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
async function open(width) {
  const page = await browser.newPage({ viewport: { width, height: width === 1440 ? 900 : 844 }, hasTouch: width < 900, reducedMotion: 'reduce' });
  page.setDefaultTimeout(7000);
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!url.href.startsWith(home)) { errors.push(url.href); return route.abort(); }
    const name = url.pathname.slice('/demo/'.length);
    return route.fulfill({ path: path.join(root, 'dist/web', name, name.endsWith('/') || !name ? 'index.html' : '') });
  });
  return page;
}

async function journey(width) {
  const page = await open(width), at = selector => page.locator(selector);
  const press = key => page.keyboard.press(key);
  const tabTo = async selector => {
    for (let n = 0; n < 100; n++) {
      if (await at(selector).evaluate(node => node === document.activeElement)) {
        assert.notEqual(await at(selector).evaluate(node => getComputedStyle(node).outlineStyle), 'none', selector);
        return;
      }
      await press('Tab');
    }
    assert.fail('Cannot reach ' + selector + ' by keyboard');
  };
  const activate = async selector => {
    if (width < 900) return at(selector).tap();
    await tabTo(selector);
    await press('Enter');
  };
  const shot = async name => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' overflow');
    await page.waitForTimeout(180); // Let the touch highlight fade.
    await page.screenshot({ path: path.join(output, `${name}-${width}.png`) });
  };
  await page.goto(home);
  assert.equal(await at('header nav a').first().textContent(), 'Find my case →');
  await activate('.finder-link');
  await at('#tile-1').waitFor();
  assert.equal(page.url(), finder);
  assert.equal(await at('#pictures a').count(), 12);
  assert.equal(await at('#expand').textContent(), '+45 more');
  assert.equal(await at('#total').textContent(), '57 matches');
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('#board button:enabled, #shapes button, #modes button')].every(b => b.offsetWidth >= 44 && b.offsetHeight >= 44)));
  await shot('finder');
  if (width === 390) {
    await activate('#jump');
    await at('#expand').scrollIntoViewIfNeeded();
    await shot('limit');
    await activate('#expand');
    assert.equal(await at('#pictures a').count(), 24);
    await at('#shape').selectOption({ label: 'No yellow edges' });
  } else {
    await press('End');
    await shot('limit');
    await press('Home');
    await tabTo('#shape');
    await press('End');
  }
  assert.equal(await at('#pictures a').count(), 8);
  assert.match(await at('#pictures').textContent(), /Diagonal Corners/);
  await shot('group');
  await activate('#tile-2');
  assert.equal(await at('#shape').inputValue(), 'No yellow edges');
  assert.equal(await at('#total').textContent(), '8 matches');
  await activate('#tile-11');
  assert.equal(await at('#total').textContent(), '0 matches');
  assert.match(await at('#repair').textContent(), /No matches in this shape/);
  await activate('#undo');
  assert.equal(await at('#total').textContent(), '8 matches');
  await activate('#clear');
  // An impossible single flipped edge, followed by the proposed correction.
  for (const i of [2, 11, 13, 17]) await activate('#tile-' + i);
  assert.match(await at('#repair').textContent(), /impossible.*outlined.*Move yellow/);
  assert.equal(await at('#board .wrong').count(), 1);
  assert.equal(await at('#pictures a').count(), 0);
  await shot('zero');
  await activate('#repair button');
  assert.ok(await at('#pictures a').count() > 0);
  await activate('#clear');

  // The first five taps name OLL 28 but leave two angles possible.
  for (const i of [6, 7, 8, 16, 22]) await activate('#tile-' + i);
  assert.equal(page.url(), finder);
  assert.equal(await at('#total').textContent(), '1 match');
  assert.match(await at('#guide').textContent(), /OLL 28.*left edge/);
  assert.deepEqual(await at('#pictures a').evaluateAll(links => links.map(link => link.hash)), ['#OLL-28@00', '#OLL-28@10']);
  await shot('angle');
  await activate('#tile-10');
  await at('#case-name').waitFor();
  assert.equal(page.url(), library + '#OLL-28@10');
  const turned = fixtures.find(f => f.id === 'OLL-28' && f.turn === 1);
  const moves = async () => parse((await at('#moves button').allTextContents()).join(' '));
  assert.ok(isOriented(apply(enteredCube(turned), await moves())));
  await page.goBack();
  await at('#board').waitFor();
  await activate('#clear');

  // Sune with the drawing turned, using only individual stickers.
  const target = fixtures.find(f => f.id === 'OLL-27' && f.turn === 1);
  const chosen = [6, 7, 8, 11, 13, 16].map(i => target.marks[i]);
  for (const i of chosen) await activate('#tile-' + i);
  await at('#ways li:nth-child(8)').waitFor();
  assert.equal(await at('#case-name').textContent(), 'OLL 27');
  assert.ok(await at('#clue').isVisible());
  assert.ok(await at('#cube').isHidden());
  await shot('case');
  const setup = (await at('#setup').textContent()).split('then do ')[1];
  await activate('#drill-this');
  await at('#drill-moves').waitFor();
  assert.equal(await at('#drill-moves').textContent(), setup);
  await activate('#drill-help');
  assert.equal(await at('#drill-answer svg').count(), 1);
  await page.goBack();
  await at('#case-name').waitFor();
  await page.goBack();
  await at('#board').waitFor();
  assert.equal(await at('#total').textContent(), '1 match');
  for (const i of chosen) assert.equal(await at('#tile-' + i).getAttribute('aria-pressed'), 'true');
  await shot('one');
  await activate('#undo');
  assert.ok(await at('#pictures a').count() > 1);
  await activate('#clear');

  // Color entry, error and recovery. The palette advances the ring.
  // An all-yellow top leads to the side colors. A finished cube should
  // not be presented as an impossible entry or a case to learn.
  await activate('#shapes button:nth-child(4)');
  for (const i of [6, 8, 16]) await activate('#tile-' + i);
  assert.match(await at('#guide').textContent(), /front center/);
  assert.equal(await at('#pictures a').count(), 0);
  await activate('#palette button:first-child');
  assert.equal(await at('#total').textContent(), '21 matches');
  for (const i of [1, 1, 1, 3, 2]) await activate(`#palette button:nth-child(${i})`);
  assert.match(await at('#repair').textContent(), /sides are solid/);
  await activate('#clear');
  for (let i = 0; i < 5; i++) await activate('#palette button:first-child');
  assert.match(await at('#repair').textContent(), /impossible.*Try/);
  await activate('#undo');
  assert.equal(await at('#board .wrong').count(), 0);
  await shot('rim');
  await activate('#clear');
  // Enter the same rim a blue-front cube can have, but with red in front.
  const t = fixtures.find(f => f.id === 'PLL-T' && f.turn === 1);
  const cube = enteredCube(t, 1);
  await activate('#palette button:nth-child(2)');
  for (const key of [21, 22, 23, 2, 14]) {
    if (page.url() !== finder) break;
    await activate(`#palette button:nth-child(${'FRBL'.indexOf(t.marks[key]) + 1})`);
  }
  await at('#case-name').waitFor();
  assert.equal(await at('#case-name').textContent(), 'T perm');
  assert.ok(isSolved(apply(cube, await moves())), 'red-front T perm ends fully solved');
  await at('#ways li:nth-child(3)').waitFor();
  await shot('red');
  await page.reload();
  await at('#case-name').waitFor();
  assert.match(await at('#setup').textContent(), /red in front/);
  assert.ok(isSolved(apply(cube, await moves())));
  await activate('#drill-this');
  await at('#drill-moves').waitFor();
  assert.match(await at('#drill-say').textContent(), /red in front/);
  await page.waitForTimeout(450);
  await activate('#drill-go');
  await activate('#drill-help');
  const answer = await at('#drill-answer code').textContent();
  assert.ok(isSolved(apply(cube, parse(answer.replace(/[()]/g, '')))), 'practice answer includes the final turn');
  await page.goBack();
  await at('#case-name').waitFor();
  await page.goBack();
  await at('#board').waitFor();
  assert.match(await at('#center').textContent(), /Red/);
  await activate('#center');
  await activate('#palette button:first-child');
  await at('#case-name').waitFor();
  assert.ok(isSolved(apply(enteredCube(t), await moves())), 'changing centers realigns the same rim');
  await page.goBack();
  await at('#board').waitFor();
  await activate('#clear');
  await activate('#palette button:first-child');
  // A picture names the case but not how your cube is turned, so its angles
  // come next. This T perm also has the top a quarter turn off.
  const rimOf = root => root.locator('rect').evaluateAll(rects => Object.fromEntries(rects.map(rect => {
    const { x, y, width, height } = rect.getBBox();
    return [Math.round((x + width / 2) / 24) + 5 * Math.round((y + height / 2) / 24), { '#2468e0': 'F', '#1fa452': 'B', '#d8303a': 'R', '#ff8420': 'L' }[rect.getAttribute('fill')]];
  }).filter(([, face]) => face)));
  const pickLike = async stickers => {
    const cards = at('#pictures a');
    for (let i = 0; i < await cards.count(); i++) if (isDeepStrictEqual(await rimOf(cards.nth(i)), pattern(stickers, 'PLL'))) return activate(`#pictures a[href="${await cards.nth(i).getAttribute('href')}"]`);
    assert.fail('No picture looks like the cube');
  };
  const shifted = apply(solved(), [...TOP[1], ...invert(parse(cases.find(c => c.id === 'PLL-T').moves))]);
  await activate('#expand');
  await activate('#pictures a[href^="#PLL-T@"]');
  assert.equal(page.url(), finder);
  assert.equal(await at('#pictures a').count(), 16);
  assert.ok(await at('#expand').isHidden());
  assert.match(await at('#pictures h3').textContent(), /looks like your cube/);
  await shot('angles');
  await pickLike(shifted);
  await at('#case-name').waitFor();
  assert.equal(await at('#case-name').textContent(), 'T perm');
  assert.ok(isSolved(apply(shifted, await moves())), 'the chosen T perm picture solves a cube with the top turned');
  // Back returns to the angles. Colors narrow them, or rule the case out.
  await page.goBack();
  await at('#board').waitFor();
  assert.equal(await at('#pictures a').count(), 16);
  await activate('#tile-21');
  await activate(`#palette button:nth-child(${'FRBL'.indexOf(pattern(shifted, 'PLL')[21]) + 1})`);
  const fewer = await at('#pictures a').count();
  assert.ok(fewer > 1 && fewer < 16, String(fewer));
  await activate('#undo');
  const angles = patterns([{ id: 'PLL-T', kind: 'PLL', steps: parse(cases.find(c => c.id === 'PLL-T').moves) }], 'PLL', 'F').filter(v => v.id);
  const pairs = [...'FRBL'].flatMap(a => [...'FRBL'].map(b => [a, b]));
  const never = pairs.find(([a, b]) => !angles.some(v => v.marks[21] === a && v.marks[22] === b));
  for (const face of never) await activate(`#palette button:nth-child(${'FRBL'.indexOf(face) + 1})`);
  assert.match(await at('#repair').textContent(), /T perm never looks like that/);
  assert.equal(await at('#board .wrong').count(), 0);
  await activate('#clear');
  // The same for a turned Sune.
  await activate('[data-kind=OLL]');
  await at('#shape').selectOption({ label: 'Yellow cross on top' });
  await activate('#pictures a[href^="#OLL-27@"]');
  assert.equal(await at('#pictures a').count(), 4);
  await activate('#pictures a[href="#OLL-27@10"]');
  await at('#case-name').waitFor();
  assert.ok(isOriented(apply(enteredCube(target), await moves())), 'the chosen OLL 27 picture orients a turned cube');
  await page.goBack();
  await at('#board').waitFor();
  await activate('[data-kind=PLL]');
  await activate('#palette button:first-child');
  await activate('#pictures a[href^="#PLL-Ua@"]');
  await activate('#pictures li:first-child a');
  await at('#ways li:nth-child(3)').waitFor();
  const picture = await at('#case-picture').innerHTML();
  await activate('#rotate');
  assert.notEqual(await at('#case-picture').innerHTML(), picture);
  await activate('#back');
  await at('#board').waitFor();
  assert.equal(await at('[data-kind=PLL]').getAttribute('aria-pressed'), 'true');
  await activate('header .brand');
  await at('#tap-open').waitFor();
  await activate('#tap-open');
  await at('#board').waitFor();
  await page.close();
  console.log(`PASS ${width}px ${width < 900 ? 'touch' : 'keyboard only'}: shape filter, OLL 28 angle, red-front T perm, pictures of turned cubes, corrections, practice, back, picture, library and home links`);
}

async function measure(page, fixture, trial, alternate) {
  // Reset to the empty finder before counting. Reuse the loaded page
  // across the four grips so its algorithm list is already available.
  if (!alternate && trial % 4 === 0) {
    await page.goto(library + '?trial=' + trial + '#finder');
    await page.locator('#tile-1').waitFor();
  } else {
    await page.evaluate(async () => {
      document.getElementById('back').click();
      await new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
      document.querySelector('[data-kind=OLL]').click();
      document.getElementById('clear').click();
    });
  }
  const { id, kind, turn, marks } = fixture;
  const grip = kind === 'PLL' && alternate ? turn : 0;
  const result = await page.evaluate(async ({ kind, marks, grip, alternate, trial }) => {
    const by = selector => document.querySelector(selector);
    const clicks = [], counts = [];
    if (by('#total').textContent !== '57 matches') throw Error('Expected an empty finder');
    const record = event => clicks.push(event.target.id || event.target.title || event.target.textContent);
    by('#finder').addEventListener('click', record);
    function click(button) {
      if (!button?.checkVisibility() || button.disabled) throw Error('Missing control after ' + clicks);
      button.click();
      if (location.hash === '#finder' && by('#total').checkVisibility()) counts.push(parseInt(by('#total').textContent));
    }
    // Cycle the entry order across cases. The second pass uses individual
    // stickers and selects side positions directly instead of following the ring.
    const cycle = list => list.map((_, i) => list[(i + trial) % list.length]);
    if (kind === 'OLL' && alternate) {
      for (const key of cycle([6, 7, 8, 16, 17, 11, 18, 13])) {
        if (location.hash !== '#finder') break;
        click(by('#tile-' + marks[key]));
      }
    } else if (kind === 'OLL') {
      const top = [6, 7, 8, 11, 12, 13, 16, 17, 18];
      const buttons = [...document.querySelectorAll('#shapes button')];
      click(buttons.find(b => [...b.children].every((tile, i) => tile.classList.contains('yellow') === (i === 4 || i % 2 === 1 && marks[top[i]] === top[i]))));
      for (const corner of cycle([6, 8, 16, 18]).slice(0, 3)) click(by('#tile-' + marks[corner]));
    } else {
      click(by('[data-kind=PLL]'));
      const color = { R: 'Red', L: 'Orange', F: 'Blue', B: 'Green' };
      const pick = face => click([...by('#palette').children].find(b => b.textContent === color[face]));
      pick('FRBL'[grip]);
      for (const key of cycle([2, 10, 19, 23, 1, 5, 22, 15, 3, 21, 14, 9])) {
        if (location.hash !== '#finder') break;
        if (alternate) click(by('#tile-' + key));
        const at = by('#board .current').id.slice(5);
        pick(marks[at]);
      }
    }
    by('#finder').removeEventListener('click', record);
    if (location.hash === '#finder') throw Error('Did not open with ' + clicks);
    await new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));
    // Decode the case picture by the visible SVG coordinates and colors.
    const seen = {}, ink = { '#2468e0': 'F', '#1fa452': 'B', '#d8303a': 'R', '#ff8420': 'L' };
    for (const tile of by('#case-picture').querySelectorAll('rect')) {
      const { x, y, width, height } = tile.getBBox(), color = tile.getAttribute('fill');
      const index = Math.round((x + width / 2) / 24) + 5 * Math.round((y + height / 2) / 24);
      if (kind === 'PLL' && ink[color]) seen[index] = ink[color];
      if (kind === 'OLL' && index !== 12 && color === '#ffd91a') seen[index] = true;
    }
    return {
      id: location.hash.slice(1).split('@')[0], clicks, counts, seen,
      setup: by('#setup').textContent.split('then do ')[1],
      moves: [...by('#moves').children].map(b => b.textContent).join(' '),
    };
  }, { kind, marks, grip, alternate, trial });
  const label = `${id} turn ${turn} grip ${grip}, ${result.clicks.join(' ')}`;
  assert.equal(result.id, id, label);
  assert.deepEqual(result.seen, kind === 'PLL' ? marks : Object.fromEntries(Object.values(marks).map(i => [i, true])), label);
  assert.ok(result.counts.every((n, i, list) => n > 0 && (!i || n <= list[i - 1])), label);
  const start = enteredCube(fixture, grip);
  const correct = kind === 'PLL' ? isSolved : isOriented;
  assert.ok(correct(apply(start, invert(parse(result.setup)))), label + ' practice setup');
  assert.ok(correct(apply(start, parse(result.moves))), label + ' displayed moves');
  await page.locator('#ways li:nth-child(3)').waitFor();
  const ways = await page.locator('#ways code').evaluateAll(nodes => nodes.slice(1, 3).map(n => n.textContent));
  for (const way of ways) {
    const after = apply(start, parse(way.replace(/[()]/g, '')));
    assert.ok(correct(after), label + ' alternative ' + way);
  }
  return result.clicks.length;
}

try {
  for (const width of [390, 1440]) await journey(width);
  const page = await open(390), rows = new Map();
  for (const [i, f] of fixtures.entries()) {
    const clicks = await measure(page, f, i, false);
    await measure(page, f, i, true);
    if (i % 78 === 77) console.log('Checked', i + 1, 'entries');
    if (!rows.has(f.id)) rows.set(f.id, []);
    rows.get(f.id).push(clicks);
  }
  const median = values => {
    const sorted = values.toSorted((a, b) => a - b);
    return (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  };
  const entries = [...rows.values()].flat();
  const all = median(entries), perCase = median([...rows.values()].map(counts => Math.max(...counts)));
  assert.ok(all <= 5 && perCase <= 5);
  assert.deepEqual(errors, []);
  const report = [
    '# Finder clicks', '',
    `The median for ${entries.length} entries was **${all} clicks**. Counting the slowest rotation for each of the ${rows.size} cases gives a median of **${perCase} clicks**. Starting on the home page adds one click.`,
    'Each run opens an empty finder at 390 × 844. For OLL, pick the picture of the four edges and mark the yellow sticker on three corners. For PLL, choose the all-yellow top, pick the front center color and answer each highlighted side color. Counts include the mode, center and picture buttons. The case opens automatically.',
    'A second pass checked each case with individual stickers in varying orders, including turns of the whole cube for PLL. The table counts the guided entries only.', '',
    '| Case | 0° | 90° | 180° | 270° |', '|---|---:|---:|---:|---:|',
    ...[...rows].map(([id, counts]) => `| ${id} | ${counts.join(' | ')} |`), '',
  ];
  await writeFile(path.join(output, 'RESULT.md'), report.join('\n'));
  console.log(`PASS ${entries.length} guided and ${entries.length} varied browser entries, oriented pictures, moves and two alternatives each on catalog cubes. Median ${all} clicks, or ${perCase} using the highest count for each case. See ${output}/RESULT.md`);
} finally {
  await browser.close();
}
