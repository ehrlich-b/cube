import { apply, COLORS, invert, parse, solved, square } from './library-cube.js';
import { pairs } from './library-pairs.js';
import { colors } from './library-pattern.js';

export const slots = ['FR', 'FL', 'BL', 'BR'];
export const slotNames = ['Front right', 'Front left', 'Back left', 'Back right'];
const ring = 'FLBR';
const side = (letter, slot) => ring[(ring.indexOf(letter) + slot) % 4];
export const slotSuffix = slot => slot ? '-' + slots[slot] : '';
export const pairGroups = [
  [4, 'Basic inserts'], [10, 'Pieces apart'], [16, 'Pieces touching'], [24, 'White on top'],
  [30, 'Corner in the slot'], [36, 'Edge in the slot'], [41, 'Both in the slot'],
];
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

const sign = slot => [slots[slot].includes('R') ? 1 : -1, slots[slot].includes('F') ? 1 : -1];
const inSlot = ([x, y, z], [right, front]) => y <= 0 && x === right && z === front;
const names = { ...colors, U: 'Yellow', D: 'White' };
const faces = { R: 'right', L: 'left', F: 'front', B: 'back', U: 'up', D: 'down' };
const direction = n => ['L', 'R', 'D', 'U', 'B', 'F'][2 * n.findIndex(Boolean) + Number(n.includes(1))];

export function pairCases(slot) {
  const target = sign(slot);
  return pairs.map((ways, i) => {
    const key = String(i + 1), title = 'F2L ' + key;
    const algorithms = ways.map(m => m.replace(/[FLBR]/g, f => side(f, slot)));
    const steps = parse(algorithms[0]), start = apply(solved(), invert(steps));
    const [, nick, tip] = tips.find(([last]) => last > i);
    const group = pairGroups.find(([last]) => last > i)[1];
    const edge = start.find(s => inSlot(s.home, target) && s.home[1] === 0 && s.face === side('F', slot));
    const white = start.find(s => inSlot(s.home, target) && s.face === 'D');
    const clue = `White faces ${faces[direction(white.n)]}. The edge’s ${names[edge.face].toLowerCase()} sticker faces ${faces[direction(edge.n)]}.`;
    return { kind: 'F2L', id: 'F2L-' + key + slotSuffix(slot), key, title, nick, slot, algorithms, steps, start,
      about: clue + ' ' + tip, words: [title, nick, group, clue, slotNames[slot]].map(s => s.toLowerCase().replace(/[^a-z0-9]/g, '')).join(' ') };
  });
}

export const layersSolved = state => state.every(s => s.home[1] === 1 || s.p.join() === s.home.join() && direction(s.n) === s.face);

// Top view with an unfolded slot at its right. Keep the two faces in
// left-to-right order as seen looking directly at that slot from outside.
export function pairView(state, slot) {
  const target = sign(slot), [x, z] = target;
  let out = '';
  function tile(a, b, w, h, face) {
    out += `<rect x="${a}" y="${b}" width="${w}" height="${h}" rx="2" fill="${face ? COLORS[face] : '#e1e5e9'}" stroke="${face ? '#15181b' : '#c9cdd1'}" stroke-width="${face ? 1.5 : 0.6}"/>`;
  }
  for (const { p, n, face, home } of state) {
    const paint = inSlot(home, target) ? face : null;
    if (p[1] === 1) tile(...square(p, n), paint);
    if (inSlot(p, target)) {
      if (n[1]) tile(115, 73, 22, 12, paint);
      else tile(direction(n) === side('F', slot) ? 103 : 127, p[1] ? 49 : 25, 22, 22, paint);
    }
  }
  // A bracket marks the corner above the slot. Two center colors label its sides.
  out += `<path transform="translate(48 48) scale(${x} ${z})" d="M26 48 H48 V26" fill="none" stroke="#15181b" stroke-width="3"/>`;
  for (const [i, f] of ['F', 'R'].entries()) {
    const face = side(f, slot);
    out += `<text x="${114 + 24*i}" y="15" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="bold">${face}</text><rect x="${103 + 24*i}" y="18" width="22" height="4" fill="${COLORS[face]}"/>`;
  }
  return `<svg width="152" height="98" viewBox="-1 -1 152 98" role="img" aria-label="Top and ${slotNames[slot].toLowerCase()} slot">${out}</svg>`;
}
