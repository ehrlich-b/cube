// A flat 5 × 5 grid. Row 0 is the back strip, row 4 the front.
// A yellow mark belongs to a piece (its square on top). A side color
// belongs to just one sticker, even on the same corner.
import { apply, scramble, solved, TOP } from './library-cube.js';

export const edges = [7, 13, 17, 11];
export const strips = [[1, 2, 3], [9, 14, 19], [21, 22, 23], [5, 10, 15]];
export const rim = strips.flat();
export const colors = { F: 'Blue', R: 'Red', B: 'Green', L: 'Orange' };
const ring = Object.keys(colors);
const clamp = n => Math.min(3, Math.max(1, n));
export const piece = i => clamp(Math.floor(i / 5)) * 5 + clamp(i % 5);

export function pattern(stickers, kind) {
  const marks = {};
  for (const { p, n, face } of stickers) {
    if (p[1] !== 1) continue;
    const square = 12 + p[0] + 5 * p[2];
    const at = square + n[0] + 5 * n[2];
    if (kind === 'PLL') {
      if (!n[1]) marks[at] = face;
    } else if (face === 'U' && square !== 12) marks[square] = at;
  }
  return marks;
}

// Turning the top before setup shifts the rim relative to the centers.
// Changing grip instead relabels the whole cube, including the centers,
// while keeping each piece's home position relative to the viewer.
export function view(c, turn, shift, front = c.front ?? 'F') {
  const setup = scramble(c.steps, shift, turn), start = apply(solved(), setup);
  const offset = ring.indexOf(front);
  if (offset) for (const s of start) {
    const i = ring.indexOf(s.face);
    if (i >= 0) s.face = ring[(i + offset) % 4];
  }
  const route = `${c.id}@${turn}${shift}${offset ? front : ''}`;
  return { ...c, turn, shift, front, setup, start, marks: pattern(start, c.kind), route };
}

export function patterns(cases, kind, front) {
  // The last entry catches an already yellow top or a finished cube.
  const all = [...cases.filter(c => c.kind === kind), { kind, steps: [] }];
  const result = [];
  for (const c of all) {
    const seen = new Set();
    for (const turn of TOP.keys()) for (const shift of kind === 'PLL' ? TOP.keys() : [0]) {
      const v = view(c, turn, shift, front), signature = Object.values(v.marks).join(',');
      if (!seen.has(signature)) result.push(v);
      seen.add(signature);
    }
  }
  return result;
}

// Compare only the observations. Keep the closest alternative for invalid
// input, counting a misplaced yellow sticker as a single correction.
export function match(views, input) {
  const entries = Object.entries(input), matches = [], cases = new Map();
  let nearest, errors;
  for (const v of views) {
    const wrong = entries.filter(([at, value]) => v.marks[at] !== value).map(([at]) => Number(at));
    if (!wrong.length) {
      matches.push(v);
      if (v.id && !cases.has(v.id)) cases.set(v.id, v);
    } else if (!nearest || wrong.length < errors.length) {
      nearest = v;
      errors = wrong;
    }
  }
  return { matches, cases, nearest, errors };
}
