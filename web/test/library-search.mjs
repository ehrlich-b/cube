// Exercise the same search input and result links on source or exported pages.
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { painted, shoot } from './paint.mjs';

const root = path.resolve(process.argv[2] ?? 'web');
const origin = 'http://localhost/cube/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    assert.ok(url.startsWith(origin));
    return route.fulfill({ path: path.join(root, url.slice(origin.length) || 'index.html') });
  });
  await page.goto(origin);
  const input = page.locator('#search');
  async function results(query) {
    await input.fill(query);
    const ids = await page.locator('#groups a').evaluateAll(links => links.map(a => a.hash.slice(1).split('~')[0]));
    console.log(query, ids.join(' '));
    await shoot(page);
    await painted(page, ids.length ? { '#groups h2': 1, '#groups a svg': ids.length, '#groups a strong': ids.length, '#groups a code': ids.length } : { '#none': 1 });
    return ids;
  }

  // Two-look names can overlap a different group. Keep the named case first.
  for (const [query, numbers] of [
    ['T shape', [33, 45]], ['C shape', [34, 46]], ['P shape', [31, 32, 43, 44]],
    ['L shape', [44, 47, 48, 49, 50, 53, 54]], ['L', [44, 47, 48, 49, 50, 53, 54]], ['l', [44, 47, 48, 49, 50, 53, 54]],
    ['knight', [13, 14, 15, 16]], ['kn', [13, 14, 15, 16]],
    ['dot', [2]], ['line', [45, 51, 52, 55, 56]], ['W', [36, 38]], ['pi', [22]],
    ['yellow corners', [21, 22, 23, 24, 25, 26, 27]], ['big lightning', [39, 40]],
  ]) assert.deepEqual(await results(query), numbers.map(n => 'OLL-' + n), query);
  for (const [query, keys] of [
    ['one matching side', ['T']], ['no matching side', ['Y']], ['corners only', ['Aa', 'Ab', 'E']],
    ['A', ['Aa', 'Ab']], ['E', ['E']], ['F', ['F']], ['G', ['Ga', 'Gb', 'Gc', 'Gd']],
    ['H', ['H']], ['J', ['Ja', 'Jb']], ['N', ['Na', 'Nb']], ['R', ['Ra', 'Rb']],
    ['T', ['T']], ['U', ['Ua', 'Ub']], ['V', ['V']], ['Y', ['Y']], ['Z', ['Z']],
  ]) assert.deepEqual(await results(query), keys.map(key => 'PLL-' + key), query);

  for (const [query, number] of [
    ['sune', 27], ['anti sune', 26], ['antisune', 26], ['fat sune', 7], ['fat anti-sune', 8],
    ['kite', 9], ['anti-kite', 10], ['upstairs', 12], ['H OLL', 21], ['car', 21], ['blinker', 22],
    ['chameleon', 24], ['arrow', 28], ['key', 33], ['bowtie', 25], ['oll27', 27],
  ]) assert.equal((await results(query))[0], 'OLL-' + number, query);
  assert.deepEqual(await results('pieces apart'), [5, 6, 7, 8, 9, 10].map(n => 'F2L-' + n));
  assert.deepEqual(await results('un'), [], 'no mid-word matches in Sune or Gun');
  for (const [query, first] of [['t perm', 'PLL-T'], ['J perm', 'PLL-Ja'], ['27', 'OLL-27'],
    ['rur', 'PLL-T'], ['Rw U R′ U′', 'OLL-24']]) assert.equal((await results(query))[0], first, query);
  // A marked turn is still a move. Slots other than Front right say which they are.
  const titles = () => page.locator('#groups strong').allTextContents();
  const leftTurn = await results("L'");
  assert.equal(leftTurn[0], 'OLL-36');
  assert.ok(leftTurn.length > 1 && leftTurn.slice(1).every(id => /^F2L-\d+-FL$/.test(id)));
  assert.ok((await titles()).slice(1).every(name => /^F2L \d+ · FL$/.test(name)));
  assert.equal((await results('L U'))[0], 'PLL-Na', 'two turns are still moves');
  // A slot in the query picks that slot's cards. FL alone is two turns.
  const pairIds = (numbers, slot) => numbers.map(n => `F2L-${n}${slot}`), every = Array.from({ length: 41 }, (_, i) => i + 1);
  for (const query of ['F2L 27 BL', 'F2L-27-BL', '27 bl', 'F2L 27 back left']) assert.deepEqual(await results(query), ['F2L-27-BL'], query);
  assert.deepEqual(await results('back left'), pairIds(every, '-BL'));
  assert.deepEqual(await results('front right'), pairIds(every, ''));
  assert.deepEqual(await results('f2l br'), pairIds(every, '-BR'));
  assert.deepEqual(await results('F2L 27 FR'), ['F2L-27']);
  for (const slot of ['FL', 'BL']) assert.deepEqual(await results(slot), pairIds(every, '-' + slot));
  assert.deepEqual(await results('FR'), await results('F R'), 'FR is still two turns');
  assert.deepEqual((await results('bl')), ['OLL-22'], 'bl starts Blinker');

  // Either order and either way of saying a slot.
  for (const query of ['BL 27', 'bl27', 'F2L BL 27', 'left back 27', '27 back left slot']) assert.deepEqual(await results(query), ['F2L-27-BL'], query);
  assert.deepEqual(await results('F2L BR 27'), ['F2L-27-BR']);
  for (const query of ['left back', 'Left back slot', 'back left slot']) assert.deepEqual(await results(query), pairIds(every, '-BL'), query);
  const groups = [[1, 4], [5, 10], [11, 16], [17, 24], [25, 30], [31, 36], [37, 41]];
  const both = (a, b) => groups.flatMap(([from, to]) => [a, b].flatMap(slot => pairIds(every.slice(from - 1, to), slot)));
  assert.deepEqual(await results('back slot'), both('-BL', '-BR'));
  assert.equal(await page.locator('#note').textContent(), '82 cases in two slots');
  assert.deepEqual(await results('left slot'), both('-FL', '-BL'));
  assert.deepEqual(await results('27 back slot'), ['F2L-27-BL', 'F2L-27-BR']);
  // Text that is all turns stays moves.
  for (const [typed, turns] of [['BL2', 'B L2'], ['FR2', 'F R2']]) assert.deepEqual(await results(typed), await results(turns), typed);

  // All gives the same answers whichever slot was opened last.
  const answers = [];
  for (const visit of ['F2L-1', 'F2L-10-BL', 'F2L-3-FL', 'F2L-BR', 'practice-F2L-5-BL']) {
    await page.goto('about:blank');
    await page.goto(origin + '#' + visit);
    await page.locator('header .brand').click();
    await page.locator('#browse button[data-set=all][aria-pressed=true]').waitFor();
    const all = await results('');
    assert.equal(all.length, 119);
    assert.ok(all.every(id => !/^F2L-\d+-/.test(id)), 'All lists Front right after ' + visit);
    const seen = [];
    for (const query of ["U R U' R'", "R U' R' U R U' R'", '27', 'F2L', "L' U' L"]) seen.push(await results(query));
    assert.equal(seen[0].length, 17);
    assert.equal(seen[1][0], 'F2L-27');
    assert.deepEqual(seen[2], ['OLL-27', 'F2L-27']);
    assert.ok(seen[4].some(id => id.endsWith('-FL')), 'moves for another slot find it');
    answers.push(seen);
  }
  for (const seen of answers) assert.deepEqual(seen, answers[0]);
  const wideMoves = await results('Rw U');
  assert.equal(wideMoves[0], 'OLL-24');

  // The F2L view looks through its own cases first, then all of them.
  await page.goto(origin + '#F2L');
  const pressed = selector => page.locator(selector + '[aria-pressed=true]').allTextContents();
  for (const [query, ids] of [['27', ['F2L-27']], ['F2L 27 BL', ['F2L-27-BL']], ['T perm', ['PLL-T']], ['L shape', [44, 47, 48, 49, 50, 53, 54].map(n => 'OLL-' + n)], ['no such case', []]]) {
    assert.deepEqual(await results(query), ids, query + ' in F2L');
    assert.deepEqual(await pressed('button[data-set]'), [query.includes('27') ? 'F2L 41' : 'All 119'], query);
  }
  assert.equal((await results('sune'))[0], 'OLL-27', 'sune in F2L');
  for (const [query, ids] of [['T', ['PLL-T']], ['W', ['OLL-36', 'OLL-38']], ['C', ['OLL-34', 'OLL-46']], ['pi', ['OLL-22']], ['Rw U', wideMoves], ['BL', pairIds(every, '-BL')]]) {
    assert.deepEqual(await results(query), ids, query + ' in F2L');
  }
  assert.equal((await results("r u r'")).filter(id => id.startsWith('F2L')).length, (await results("R U R'")).length, 'lowercase typing in F2L');
  // Pressing another slot replaces the one typed.
  await results('F2L 27 BL');
  assert.deepEqual(await pressed('#browse-slots button'), ['Back left']);
  await page.locator('#browse-slots button').nth(0).click();
  assert.equal(await input.inputValue(), 'F2L 27');
  assert.deepEqual(await page.locator('#groups a').evaluateAll(links => links.map(a => a.hash)), ['#F2L-27']);
  // Back from a case found outside F2L: All cases lists everything and F2L keeps its slot.
  await page.goto(origin + '#F2L-BL');
  await input.fill('sune');
  await input.press('Enter');
  await page.locator('#case-name').waitFor();
  assert.equal(await page.locator('#back').textContent(), 'All cases');
  await page.locator('#back').click();
  await page.locator('#browse button[data-set=all][aria-pressed=true]').waitFor();
  assert.equal(await page.locator('#groups a').count(), 119);
  await page.locator('#browse button[data-set=F2L]').click();
  await page.locator('#browse-slots button[aria-pressed=true]').waitFor();
  assert.equal(new URL(page.url()).hash, '#F2L-BL');
  assert.deepEqual(await pressed('#browse-slots button'), ['Back left']);

  // "You know" counts a case marked in any slot, and counts it once.
  const known = async (...ids) => {
    await page.evaluate(ids => localStorage.setItem('cube-algs', JSON.stringify({ known: ids })), ids);
    await page.goto('about:blank');
    await page.goto(origin + '#all');
    await page.locator('#groups a').first().waitFor();
    return (await page.locator('#note').textContent()).trim();
  };
  assert.equal(await known('F2L-27-BL'), 'You know 1 of 119.');
  assert.equal(await known('F2L-27-BL', 'F2L-27'), 'You know 1 of 119.');
  assert.equal(await known('F2L-27-BL', 'F2L-27', 'F2L-28-FL'), 'You know 2 of 119.');
  assert.equal(await known('F2L-27-BL', 'F2L-28-FL', 'OLL-27'), 'You know 3 of 119.');
  await page.evaluate(() => localStorage.clear());

  await page.goto(origin + '#all');
  await input.fill('sune');
  await input.press('Enter');
  await page.locator('#case-name').waitFor();
  assert.equal(await page.locator('#case-name').textContent(), 'OLL 27');
  assert.deepEqual(errors, []);
  console.log('PASS headings, two-look names, nicknames, PLL letters and Enter on an exact match');
} finally { await browser.close(); }
