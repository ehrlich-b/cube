// Run against the static export with node web/test/four-pairs.mjs dist/web.
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { solved, apply, parse } from '../library-cube.js';
import { pairCases, slots } from '../library-f2l.js';

const origin = 'http://localhost/cube/';
const root = path.resolve(process.argv[2] ?? 'dist/web');
const scramble = "R U' R' U2 F' U F U' R U R' F U F' L' B L B' R' U' R D F' D2 L F2 R2 B'";
const exceptions = ["R2 L2 D B2 D2 R2 D2 F2 L2 U2 R2 U B' F' U2 B' F'", "U F B R2 F' B' U' F2 U2 L2 D' F2 U' L2 D2 F2 U L2"];
const fresh = "F' U2 F2 L' D' U' F U B' R D' L2 R2 U' B2 R' B2 L2 R U' D' B' F2 L2 R";
const joined = "L U' R2 B' L2 R' B2 L B L2 F2 D' B2 R2 U' D R2 U2 L2 F'";
const start = solved();
const signature = stickers => stickers.map(({p,n}) => [p,n]);
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, timeout:90000});
const errors = [];

function reduce(moves) {
  const output = [];
  for (const move of moves) {
    const face = move[0];
    const sum = m => m.length === 1 ? 1 : m[1] === '2' ? 2 : -1;
    let amount = sum(move);
    if (output.at(-1)?.[0] === face) amount += sum(output.pop());
    if (amount % 4) output.push(face + ['', '', '2', "'"][(amount + 4) % 4]);
  }
  return output;
}

function check(setup, solution, distance) {
  let cube = apply(start, parse(setup));
  const filled = new Set();
  const stages = [solution.cross, ...solution.pairs.map(p => p.moves)];
  assert.equal(solution.pairs.length, 4);
  assert.ok(solution.cross.length >= distance && solution.cross.length <= Math.min(8, distance + 2));
  for (const [i, moves] of stages.entries()) {
    if (i) {
      const p = solution.pairs[i - 1], slot = slots.indexOf(p.slot);
      assert.ok(slot >= 0 && !filled.has(p.slot) && moves.length <= 11);
      const word = pairCases(slot)[Number(p.case) - 1].algorithms[p.way - 1];
      assert.ok(['', 'U', 'U2', "U'"].includes(p.setup));
      assert.deepEqual(moves, reduce([p.setup, ...word.split(' ')].filter(Boolean)));
      filled.add(p.slot);
    }
    cube = apply(cube, parse(moves.join(' ')));
    const correct = select => start.every(({p,n}, j) => !select(...p) || String(cube[j].p) === String(p) && String(cube[j].n) === String(n));
    assert.ok(correct((x,y,z) => y === -1 && Math.abs(x) + Math.abs(z) === 1));
    for (const slot of slots) assert.equal(correct((x,y,z) => y <= 0 && x === (slot[1] === 'R' ? 1 : -1) && z === (slot[0] === 'F' ? 1 : -1)), filled.has(slot));
  }
  assert.ok(['', 'U', 'U2', "U'"].includes(solution.finish));
  if (solution.finish) stages.push([solution.finish]);
  assert.ok(stages.flat().length <= 35);
  assert.deepEqual(solution.merged, reduce(stages.flat()));
  assert.deepEqual(signature(apply(cube, parse(solution.finish))), signature(start));
  assert.deepEqual(signature(apply(start, parse(setup + ' ' + solution.merged.join(' ')))), signature(start));
  return stages;
}

try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({viewport:{width,height:844}, reducedMotion:'reduce'});
    page.setDefaultTimeout(90000);
    page.on('pageerror', e => errors.push(e.message));
    const requests = [];
    await page.route('**/*', async route => {
      const url = route.request().url();
      assert.ok(url.startsWith(origin));
      const file = url.slice(origin.length).split(/[?#]/)[0] || 'index.html';
      requests.push(file);
      await route.fulfill({path:path.join(root, file)});
    });
    await page.goto(origin + 'solver.html');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Demo ready');
    const run = page.getByRole('button', {name:'Finish in four pairs', exact:true});
    assert.equal(await page.locator('#pair-box').evaluate(box => box.open), width > 700, `${width}: the scramble box starts folded only on a phone`);
    if (width <= 700) await page.locator('#pair-label').click();
    assert.equal(await run.count(), 1, 'Solve offers Finish in four pairs');
    const paste = async text => {
      await page.locator('#pair-scramble').fill('');
      await page.keyboard.insertText(text);
    };
    const workers = () => requests.filter(file => /^four-pairs-worker\./.test(file));
    const current = () => page.evaluate(() => cubeShowcase.snapshot().state.cfen);
    const home = await current();
    await paste('R x U');
    await run.click();
    assert.match(await page.locator('#pair-message').textContent(), /outer turns/i);
    assert.equal(workers().length, 0);
    await paste(scramble);
    await page.evaluate(() => {
      document.querySelector('#pair-run').click();
      document.querySelector('#pair-cancel').click();
    });
    await page.getByText(/Search canceled/).waitFor();
    assert.equal(await current(), home);
    for (const text of exceptions) {
      await paste(text);
      await run.click();
      await page.getByText(/none found within limit/i).waitFor();
      assert.equal(await current(), home);
    }
    for (const text of [scramble, fresh, joined]) {
      await paste(text);
      const before = performance.now();
      const result = page.waitForEvent('worker', w => w.url().includes('four-pairs-worker.'));
      await run.click();
      await result;
      await page.locator('#pair-plan').waitFor();
      const planMs = Math.round(performance.now() - before);
      assert.ok(workers().length);
      const probe = await page.evaluate(async ({url,text}) => {
        const worker = new Worker(url,{type:'module'});
        return new Promise((resolve,reject) => {
          worker.onmessage = e => { worker.terminate(); resolve(e.data); };
          worker.onerror = e => reject(Error(e.message));
          worker.postMessage(text.split(' '));
        });
      }, {url:origin + workers().at(-1), text});
      assert.ok(probe.nodes <= 2_000_000);
      const stages = check(text, probe.solution, probe.distance);
      assert.equal(await page.locator('#pair-merged').textContent(), probe.solution.merged.join(' '));
      assert.deepEqual(await page.locator('#pair-stages code').allTextContents(), stages.map(stage => stage.join(' ')));
      for (const pair of probe.solution.pairs)
        assert.ok((await page.locator('#pair-stages').textContent()).includes(pair.slot));
      const count = stages.flat().length;
      const sequence = await page.evaluate(() => cubeShowcase.snapshot().session.sequence);
      assert.deepEqual(sequence.moves, stages.flat());
      assert.equal(sequence.index, 0);
      assert.notEqual(await current(), home);
      if (text === joined) assert.ok(probe.solution.finish && count > probe.solution.merged.length);
      assert.equal(await page.locator('#pair-stages button').count(), stages.length);
      assert.match(await page.locator('#pair-counts').textContent(), new RegExp(count + ' staged.*' + probe.solution.merged.length + ' merged'));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      let end = 0, previous;
      for (const stage of stages) {
        previous = await current();
        end += stage.length;
        await page.locator('#pair-next').click();
        assert.equal(await page.locator('#demo-progress').textContent(), end + ' / ' + count);
      }
      assert.equal(await current(), home);
      await page.locator('#pair-undo').click();
      assert.equal(await current(), previous);
      await page.locator('#pair-replay').click();
      await page.waitForFunction(() => document.querySelector('#cube').dataset.solved === 'true');
      assert.equal(await current(), home);
      console.log({width, planMs, scramble:text, staged:count, merged:probe.solution.merged.length, elapsedMs:Math.round(performance.now()-before)});
    }
    await page.locator('#pair-undo').click();
    assert.notEqual(await current(), home);
    await page.locator('#solve').click();
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Solved');
    assert.equal(await current(), home);
    assert.equal(await page.locator('#pair-plan').isVisible(), false);
    assert.equal(await page.evaluate(() => cubeShowcase.snapshot().receipt.method), 'kociemba');
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('PASS four pairs on the exported solver and ordinary Solve');
} finally { await browser.close(); }
