import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { cases } from '../library-data.js';
import { apply, isOriented, isSolved, parse, solved, TOP } from '../library-cube.js';
import { enteredCube, fixtures } from './finder-fixtures.mjs';

const shifted = process.argv.includes('--shift');
const source = new URL('../library-pattern.js', import.meta.url);
async function subject() {
  if (!shifted) return import(source);
  // Exercise the actual matching code with exactly the back-left strip
  // sticker displaced one column. Neither the fixture nor the checkout changes.
  const code = (await readFile(source, 'utf8'))
    .replace("'./library-cube.js'", JSON.stringify(new URL('./library-cube.js', source)))
    .replace('const at = square +', 'const at = (square === 6 && n[2] === -1 ? 1 : 0) + square +');
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}
const { match, pattern, patterns } = await subject();
const catalog = cases.map(c => ({ ...c, steps: parse(c.moves) }));
const views = { OLL: patterns(catalog, 'OLL'), PLL: patterns(catalog, 'PLL') };
for (const { id, kind, turn, marks } of fixtures) {
  const label = `sticker mapping for ${id} at ${90 * turn} degrees`;
  const { matches } = match(views[kind], marks);
  assert.deepEqual(matches.map(v => v.id), [id], label);
  const v = matches[0];
  assert.deepEqual(v.marks, marks, label);
  assert.deepEqual(apply(solved(), v.setup), v.start);
  // Stop at the first unique result, as the actual page does.
  const input = {};
  const order = kind === 'OLL' ? [6, 7, 8, 11, 13, 16, 17, 18] : [21, 22, 23, 2, 14];
  let previous = views[kind];
  for (const i of order) {
    input[i] = marks[i];
    const result = match(views[kind], input);
    assert.ok(result.matches.every(view => previous.includes(view)), label);
    previous = result.matches;
    if (previous.length === 1) break;
  }
  assert.deepEqual(previous.map(view => view.route), [v.route], label);
}
console.log('PASS all 78 cases × 4 rotations from independent catalog stickers, complete and incremental');

const prefix = { 6: 6, 7: 7, 8: 8, 16: 16, 17: 22 };
assert.deepEqual(match(views.OLL, prefix).matches.map(v => v.route), ['OLL-28@00', 'OLL-28@10']);
assert.deepEqual(match(views.OLL, { ...prefix, 11: 10 }).matches.map(v => v.route), ['OLL-28@10']);
for (const [grip, front] of ['F', 'R', 'B', 'L'].entries()) {
  const list = patterns(catalog, 'PLL', front);
  for (const f of fixtures.filter(f => f.kind === 'PLL')) {
    const start = enteredCube(f, grip);
    const { matches } = match(list, f.marks);
    const label = `${f.id} at ${f.turn} with ${front} in front`;
    assert.deepEqual(pattern(start, 'PLL'), f.marks, label);
    assert.deepEqual(matches.map(v => v.id), [f.id], label);
    const [v] = matches;
    assert.equal(v.start.find(s => s.p.join() === '0,0,1').face, front, label);
    const moves = [...TOP[(4 - v.turn) % 4], ...v.steps, ...TOP[(4 - v.shift) % 4]];
    assert.ok(isSolved(apply(start, moves)), label);
  }
}
console.log('PASS ambiguous OLL 28 and all 21 PLLs × 4 angles × 4 front centers on catalog cubes');

for (const [kind, list] of Object.entries(views)) {
  const size = kind === 'OLL' ? 216 : 288;
  assert.equal(list.length, size);
  assert.equal(new Set(list.map(v => JSON.stringify(v.marks))).size, size);
  for (const v of list) {
    const end = apply(v.start, [...TOP[(4 - v.turn) % 4], ...v.steps, ...TOP[(4 - v.shift) % 4]]);
    assert.ok(isSolved(end), v.route);
    if (kind === 'OLL') assert.ok(isOriented(end));
  }
}
console.log('PASS all 216 yellow patterns and 288 colored rims, including finished states and shifted colors');

for (const [kind, entry] of [['OLL', { 7: 2, 11: 11, 13: 13, 17: 17 }], ['PLL', { 21: 'F', 22: 'F', 23: 'F', 2: 'F' }]]) {
  const { matches, nearest, errors } = match(views[kind], entry);
  assert.equal(matches.length, 0);
  assert.equal(errors.length, 1);
  const fixed = { ...entry, [errors[0]]: nearest.marks[errors[0]] };
  assert.ok(match(views[kind], fixed).matches.length > 0);
}
console.log('PASS impossible top and rim entries each identify a single sufficient correction');
assert.ok(!shifted, 'Displaced sticker escaped detection');
const fault = spawnSync(process.execPath, [process.argv[1], '--shift'], { encoding: 'utf8' });
assert.equal(fault.status, 1, fault.stderr);
assert.match(fault.stderr, /AssertionError.*sticker mapping for/);
console.log('PASS shifted mapping rejected with exit 1:', fault.stderr.match(/AssertionError.*/)[0]);
