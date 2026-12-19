// Read the Go catalog as face rows, independently of the page's 3D
// coordinates, turns, sticker mapping and rendered diagrams.
import assert from 'node:assert/strict';
import { cases } from '../library-data.js';
import { apply, parse, solved, TOP } from '../library-cube.js';

const face = { B: 'F', G: 'B', O: 'L', R: 'R', Y: 'U', W: 'D' };
const pieces = [[6, 1, 5], [7, 2], [8, 3, 9], [11, 10], [13, 14], [16, 15, 21], [17, 22], [18, 19, 23]];
const cubes = new Map();
export const fixtures = [];
for (const { id, kind, cfen } of cases) {
  const [u, r, f, d, l, b] = cfen.split('|')[1].split('/').map(row => row.replace(/([A-Z])(\d)/g, (_, c, n) => c.repeat(n)));
  // Populate all six faces directly from the catalog, without an algorithm
  // or a setup from the page. Each row is read looking at that face.
  cubes.set(id, solved().map(s => {
    const [x, y, z] = s.p;
    const sticker = { U: u[4 + 3*z + x], D: d[4 - 3*z + x], R: r[4 - 3*y - z],
      F: f[4 - 3*y + x], L: l[4 - 3*y + z], B: b[4 - 3*y - x] }[s.face];
    return { ...s, face: face[sticker] };
  }));
  let grid = [
    '.', b[2], b[1], b[0], '.',
    l[0], u[0], u[1], u[2], r[2],
    l[1], u[3], u[4], u[5], r[1],
    l[2], u[6], u[7], u[8], r[0],
    '.', f[0], f[1], f[2], '.',
  ];
  for (let turn = 0; turn < 4; turn++) {
    const marks = {};
    for (const piece of pieces) {
      const yellow = piece.filter(at => grid[at] === 'Y');
      assert.equal(yellow.length, 1, id);
      if (kind === 'OLL') marks[piece[0]] = yellow[0];
      else for (const at of piece.slice(1)) marks[at] = face[grid[at]];
    }
    fixtures.push({ id, kind, turn, marks });
    // Clockwise rotation of the entire flat drawing, including all four strips.
    grid = grid.map((_, i) => grid[5 * (4 - i % 5) + Math.floor(i / 5)]);
  }
}
assert.equal(new Set(fixtures.map(f => f.id)).size, 78);
assert.equal(fixtures.length, 312);

// The same top drawing can sit above four different front centers. Rotate
// the whole cube to choose one, then turn just the top to match the drawing.
export function enteredCube({ id, turn }, grip = 0) {
  const rotate = parse(['', 'y', 'y2', "y'"][grip]);
  return apply(cubes.get(id), [...rotate, ...TOP[(turn + 4 - grip) % 4]]);
}
