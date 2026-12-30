// Find an alternative to each first-listed insertion using sticker geometry.
// The two routes should disagree about just two edges, one visible at UF or UR.
import assert from 'node:assert/strict';
import {apply, invert, parse, solved} from '../web/library-cube.js';
import {pairs} from '../web/library-pairs.js';

import {read, side, up} from './edges.mjs';

const home = solved();
const text = moves => moves.map(m => m.name).join(' ');
const undo = word => text(invert(parse(word)));
// An inverse insertion tells us where each yellow sticker would have to be
// to make a cross. Compare directions at the same edge, ignoring permutation.
function directions(word) {
  const input = apply(home, invert(parse(word)));
  return new Map(input.filter(s => s.face === 'U' && s.p.filter(Boolean).length === 2)
    .map(s => [s.p.join(), s.n.join()]));
}
function choose([first, ...others]) {
  const left = directions(first);
  // Stable sort preserves the library's order among equally short alternatives.
  others.sort((a,b) => parse(a).length - parse(b).length);
  for (const other of others) {
    const right = directions(other);
    const diff = [...left.keys()].filter(k => left.get(k) !== right.get(k));
    if (diff.length !== 2) continue;
    for (const [spot, p] of Object.entries(side)) {
      if (!diff.includes(p.join())) continue;
      const routes = [first, other];
      if (left.get(p.join()) !== '0,1,0') routes.reverse();
      return {spot, routes};
    }
  }
  throw Error('No visible choice for ' + first);
}

function join(...words) {
  const result = [], suffix = ['', '', '2', "'"];
  for (const m of parse(words.join(' '))) {
    const face = m.name[0];
    let amount = m.name.length === 1 ? 1 : m.name.endsWith("2") ? 2 : -1;
    if (result.at(-1)?.name[0] === face) amount += result.pop().quarters;
    amount = (amount + 4) % 4;
    if (amount) result.push({name:face + suffix[amount], quarters:amount});
  }
  return text(result);
}

// Set up from solved. A short edge algorithm and its inverse give angles
// and lines. Compose them for a dot. Also try the library inverses to save turns.
function examples({spot, routes}, ways, index) {
  const samples = new Map();
  function offer(word) {
    const start = apply(home, parse(word));
    const yellow = read(start, spot).face === 'U';
    const ends = routes.map(r => apply(start, parse(r)));
    const mask = up(ends[0]).map(s => s.p.join()).sort().join('/');
    const counts = ends.map(s => up(s).length);
    const best = counts[Number(!yellow)], other = counts[Number(yellow)];
    assert(best >= 2 && best >= other);
    const order = (best === other ? 4 : other === 0 ? 0 : 2) + Number(!yellow);
    const prior = samples.get(mask);
    if (!prior || parse(prior.word).length > parse(word).length) samples.set(mask, {order,word});
  }
  if (index === 0) offer("R U2 R2 F R F' U2"); // a pure dot, including the corners
  for (const w of ways) offer(undo(w));
  const edge = "F R U R' U' F'";
  for (const r of routes) for (const t of ['', 'U', 'U2', "U'"]) {
    for (const pattern of [edge, undo(edge), edge + ' U2 ' + undo(edge)]) {
      offer(join(pattern, t, undo(r)));
    }
  }
  assert.equal(samples.size, 8, 'Missing edge layout in case ' + (index + 1));
  return [...samples.values()].sort((a,b) => a.order - b.order).map(s => s.word);
}

export function discover() {
  return pairs.map((ways,i) => {
    const row = choose(ways);
    return {...row, setups:examples(row,ways,i)};
  });
}
