// Exercise the same search input and result links on source or exported pages.
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(process.argv[2] ?? 'web');
const origin = 'http://localhost/cube/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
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
  assert.deepEqual(await results("L'"), ['OLL-36'], 'a marked turn is still a move');
  assert.deepEqual(await results('L U'), ['PLL-Na'], 'two turns are still moves');
  await input.fill('sune');
  await input.press('Enter');
  await page.locator('#case-name').waitFor();
  assert.equal(await page.locator('#case-name').textContent(), 'OLL 27');
  assert.deepEqual(errors, []);
  console.log('PASS headings, two-look names, nicknames, PLL letters and Enter on an exact match');
} finally { await browser.close(); }
