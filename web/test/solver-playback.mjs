// What the solver says about a solution must match the move the cube is on, and
// "Compare methods" must look like what it is. Pass the static export directory.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(process.argv[2] ?? 'dist/web');
const evidence = path.resolve(process.env.CUBE_SOLVER_EVIDENCE || '../evidence');
await mkdir(evidence, { recursive: true });
const origin = 'http://localhost/cube/';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, timeout: 60000 });
const errors = [];

async function openPage(file, reducedMotion) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion });
  page.setDefaultTimeout(60000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = route.request().url();
    assert.ok(url.startsWith(origin));
    await route.fulfill({ path: path.join(root, url.slice(origin.length).split(/[?#]/)[0] || 'index.html') });
  });
  await page.goto(origin + file);
  return page;
}
const status = (page, text) => page.waitForFunction(text => document.querySelector('#status').textContent === text, text);

// The counter, the status texts and the "Compare methods" control as painted.
const read = (page, when) => page.evaluate(async when => {
  const button = document.querySelector('[data-compare-start]');
  await Promise.all(button.getAnimations().map(animation => animation.finished));
  const rgba = color => { const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number); return { rgb: [r, g, b], a }; };
  const over = (top, under) => top.rgb.map((v, i) => v * top.a + under[i] * (1 - top.a));
  const light = rgb => rgb.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
  const contrast = (a, b) => Math.round((Math.max(light(a), light(b)) + .05) / (Math.min(light(a), light(b)) + .05) * 100) / 100;
  const style = getComputedStyle(button), opacity = Number(style.opacity);
  const panel = rgba(getComputedStyle(button.closest('.playground')).backgroundColor).rgb;
  const fill = over(rgba(style.backgroundColor), panel);
  const faded = rgb => over({ rgb, a: opacity }, panel);
  const text = id => document.querySelector(id)?.textContent ?? '';
  return {
    when,
    counter: document.querySelector('#demo-playhead').hidden ? null : text('#demo-progress'),
    slider: document.querySelector('#demo-cursor').value,
    state: text('#state'), status: text('#status'), receipt: text('[data-receipt-status]'),
    receiptSaysSolved: document.querySelector('#run-receipt').textContent.includes('Replayed to solved'),
    compare: { disabled: button.disabled, opacity, color: style.color, fill: style.backgroundColor,
      fillContrast: contrast(faded(fill), panel), textContrast: contrast(faded(over(rgba(style.color), fill)), faded(fill)) },
  };
}, when);

// "Replayed to solved" describes the cube only when the last move has been played.
const atEnd = counter => { const [index, total] = (counter ?? '').split(' / '); return index !== undefined && index === total; };
const looksRight = ({ when, compare }) => {
  if (compare.disabled) assert.ok(compare.fillContrast < 1.5, `${when}: disabled button looks enabled, ${compare.fillContrast}:1`);
  else {
    assert.equal(compare.opacity, 1, when);
    assert.ok(compare.fillContrast >= 3, `${when}: enabled button looks disabled, ${compare.fillContrast}:1 against its panel`);
  }
  assert.ok(compare.textContrast >= 4.5, `${when}: button text ${compare.textContrast}:1`);
};

async function comparedPlayback() {
  const page = await openPage('solver.html', 'reduce');
  const records = [];
  const record = async when => { records.push(await read(page, when)); console.log(JSON.stringify(records.at(-1))); return records.at(-1); };
  await status(page, 'Demo ready');
  for (const key of ['u', 'f', 'r', 'f']) await page.keyboard.press(key);
  await page.waitForFunction(() => cubeShowcase.snapshot().history.length === 5 && !cubeShowcase.snapshot().manualActive);
  await status(page, 'Ready to solve');
  await record('before Solve');
  await page.locator('#solve').click();
  await status(page, 'Solved');
  await page.waitForFunction(() => !cubeShowcase.snapshot().manualActive);
  const solved = await record('after Solve');
  // Before and After show an end of the solution without moving playback.
  const press = end => page.locator(`[data-inspect-${end}]`).click();
  await press('before');
  const before = await record('Before pressed');
  await press('after');
  const after = await record('After pressed');
  await press('return');
  const returned = await record('returned');
  // Click and read in one task, before the comparison can finish.
  await page.evaluate(() => document.querySelector('[data-compare-start]').click());
  await record('while comparing');
  await page.locator('[data-compare-use=beginner]:enabled').click();
  await page.waitForFunction(() => document.querySelector('#status').textContent === 'Beginner result selected');
  const selected = await record('Beginner selected');
  await page.locator('.playground').scrollIntoViewIfNeeded();
  const picture = path.join(evidence, 'solver-beginner-selected.png');
  await page.screenshot({ path: picture });
  console.log('screenshot', picture);
  const total = await page.locator('#demo-cursor').getAttribute('max');
  const slid = [];
  for (const move of ['5', total, '0']) {
    await page.locator('#demo-cursor').fill(move);
    slid.push(await record('slider at ' + move));
  }
  await page.screenshot({ path: path.join(evidence, 'solver-beginner-start.png') });
  await press('after');
  const afterAtStart = await record('After pressed at 0');
  await press('return');
  await press('before');
  await page.screenshot({ path: path.join(evidence, 'solver-before-pressed.png') });
  await page.locator('#demo-cursor').press('ArrowRight');
  const moved = await record('slider moved from Before');
  await page.close();

  assert.equal(selected.counter, `0 / ${total}`);
  assert.equal(selected.state, 'Mixed');
  for (const row of records) {
    if (row.receiptSaysSolved) assert.ok(atEnd(row.counter), `${row.when}: "Replayed to solved" at ${row.counter}`);
  }
  for (const row of records) {
    if (row.receiptSaysSolved) assert.equal(row.state, 'Solved', `${row.when}: "Replayed to solved" with the cube ${row.state}`);
  }
  records.forEach(looksRight);
  const moves = solved.counter.split(' / ')[1];
  const shows = (row, index, count, state, line) => {
    assert.deepEqual([row.counter, row.slider, row.state, row.receipt],
      [`${index} / ${count}`, String(index), state, `This run · ${line}`], row.when);
  };
  shows(before, 0, moves, 'Mixed', 'Solution checked · At the start');
  shows(after, moves, moves, 'Solved', 'Replayed to solved');
  for (const key of ['counter', 'slider', 'state', 'receipt']) assert.equal(returned[key], solved[key], `returned: ${key}`);
  shows(afterAtStart, total, total, 'Solved', 'Replayed to solved');
  shows(moved, 1, total, 'Mixed', 'Solution checked · Part way through');
  const [middle, end, start] = slid;
  assert.equal(end.counter, `${total} / ${total}`);
  assert.equal(end.state, 'Solved');
  assert.equal(end.receipt, 'This run · Replayed to solved');
  assert.equal(start.counter, `0 / ${total}`);
  assert.equal(start.receipt, 'This run · Solution checked · At the start');
  assert.equal(middle.receipt, 'This run · Solution checked · Part way through');
  const [disabled, enabled] = [records[0].compare, selected.compare];
  assert.equal(disabled.disabled, true);
  assert.equal(enabled.disabled, false);
  assert.notEqual(disabled.color, enabled.color);
  console.log('PASS compared Beginner playback: counter, receipt line and Compare methods at', total, 'moves');
}

// The opening demo plays its solution move by move. Check every change to it.
async function openingDemo() {
  const page = await openPage('solver.html', 'no-preference');
  await page.evaluate(() => {
    globalThis.seen = [];
    new MutationObserver(() => seen.push({
      counter: document.querySelector('#demo-playhead').hidden ? null : document.querySelector('#demo-progress').textContent,
      receipt: document.querySelector('#run-receipt').textContent,
    })).observe(document.querySelector('.playground'), { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await status(page, 'Solved');
  const seen = await page.evaluate(() => globalThis.seen);
  await page.close();
  const playing = seen.filter(row => row.counter && !atEnd(row.counter));
  console.log('opening demo', JSON.stringify({ changes: seen.length, beforeTheEnd: playing.length }));
  assert.ok(playing.length > 0, 'saw the solution part way through');
  for (const row of playing) assert.ok(!row.receipt.includes('Replayed to solved'), `demo: "Replayed to solved" at ${row.counter}`);
  assert.ok(seen.at(-1).receipt.includes('Replayed to solved'));
  console.log('PASS opening demo says "Replayed to solved" only at its last move');
}

// The explorer shows the same receipt beside its own playback.
async function explorer() {
  const page = await openPage('solver.html', 'reduce');
  // The export fingerprints the explorer's name, so follow the site's link.
  await page.goto(origin + (await page.locator('header nav a', { hasText: 'Explorer' }).getAttribute('href')).replace(/^\.\//, ''));
  await page.locator('#scramble:enabled').click();
  await page.waitForFunction(() => document.querySelector('#state-label').textContent.includes('Mixed') && !document.querySelector('#solve').disabled);
  await page.locator('#solve').click();
  await page.locator('#result-receipt').waitFor();
  await page.waitForFunction(() => !document.querySelector('#solve').disabled);
  const line = async when => {
    const row = { when, counter: await page.locator('#progress').textContent(),
      receipt: await page.locator('#result-receipt [data-receipt-status]').textContent() };
    console.log(JSON.stringify(row));
    return row;
  };
  const start = await line('explorer after Solve');
  const total = await page.locator('#scrubber').getAttribute('max');
  await page.locator('#scrubber').fill(total);
  const end = await line('explorer at the end');
  await page.locator('#scrubber').fill('1');
  const middle = await line('explorer at 1');
  const inspected = [];
  for (const press of ['before', 'after', 'return']) {
    await page.locator(`[data-inspect-${press}]`).click();
    inspected.push({ ...await line(`explorer ${press} pressed at 1`), slider: await page.locator('#scrubber').inputValue() });
  }
  await page.close();
  assert.equal(start.counter, `0 / ${total}`);
  assert.equal(start.receipt, 'This run · Solution checked · At the start');
  assert.equal(end.receipt, 'This run · Replayed to solved');
  assert.equal(middle.receipt, 'This run · Solution checked · Part way through');
  for (const [row, index, expected] of [[inspected[0], '0', start.receipt], [inspected[1], total, end.receipt], [inspected[2], '1', middle.receipt]]) {
    assert.deepEqual([row.counter, row.slider, row.receipt], [`${index} / ${total}`, index, expected], row.when);
  }
  console.log('PASS explorer receipt line follows playback');
}

const failures = [];
for (const part of [comparedPlayback, openingDemo, explorer]) {
  try { await part(); } catch (error) { failures.push(error); console.log('FAIL', part.name, error.message.split('\n')[0]); }
}
await browser.close();
assert.deepEqual(errors, []);
assert.equal(failures.length, 0, failures.length + ' part(s) failed');
