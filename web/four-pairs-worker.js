import { apply, parse, solved } from './library-cube.js';

// Each oriented piece is identified by the location of its first sticker.
// Number the 24 edge stickers first, then the 24 corner stickers.
const pieces = 'UF UL UB UR FR FL BL BR DF DL DB DR URF UFL ULB UBR DFR DLF DBL DRB'.split(' ');
const home = solved();
const normals = Object.fromEntries(home.map(s => [s.face, s.n]));
const stickers = pieces.flatMap(piece => {
  const p = [0, 1, 2].map(i => [...piece].reduce((sum, f) => sum + normals[f][i], 0));
  return [...piece].map(f => home.find(s => s.face === f && String(s.p) === String(p)));
});
const stickerKey = s => s.p + '/' + s.n;
const index = new Map(stickers.map((s, i) => [stickerKey(s), i]));
const identity = Uint8Array.from(stickers, (_, i) => i);
const goal = Uint8Array.from(pieces, (_, i) => i < 12 ? i * 2 : 24 + (i - 12) * 3);
const turns = new Map();
for (const face of 'UDFBLR') for (const suffix of ['', '2', "'"]) {
  const move = face + suffix;
  turns.set(move, Uint8Array.from(apply(stickers, parse(move)), s => index.get(stickerKey(s))));
}

function advance(state, permutation) {
  const next = new Uint8Array(state.length);
  for (let i = 0; i < state.length; i++) next[i] = permutation[state[i]];
  return next;
}

function merge(moves) {
  const stack = [], suffix = [null, '', '2', "'"];
  for (const move of moves) {
    if (stack.at(-1)?.[0] !== move[0]) stack.push(move);
    else {
      const n = (suffix.indexOf(stack.pop().slice(1)) + suffix.indexOf(move.slice(1))) % 4;
      if (n) stack.push(move[0] + suffix[n]);
    }
  }
  return stack;
}

const crossKey = (state, p = identity) => p[state[8]] | p[state[9]] << 5 | p[state[10]] << 10 | p[state[11]] << 15;
function crossDistances() {
  // BFS on the four labelled bottom edges, independent of the other pieces.
  const distance = new Uint8Array(1 << 20).fill(255);
  const queue = [crossKey(goal)];
  distance[queue[0]] = 0;
  for (const key of queue) {
    const a = key & 31, b = key >> 5 & 31, c = key >> 10 & 31, d = key >> 15;
    for (const p of turns.values()) {
      const next = p[a] | p[b] << 5 | p[c] << 10 | p[d] << 15;
      if (distance[next] !== 255) continue;
      distance[next] = distance[key] + 1;
      queue.push(next);
    }
  }
  return distance;
}

// Slots 0–3 are the middle edges at indices 4–7 and their matching
// bottom corners at 16–19. A key describes the two pieces of one pair.
const pairKey = (state, s, p = identity) => p[state[4 + s]] * 24 + p[state[16 + s]] - 24;
function endingKey(state, s, p = identity) {
  // Cross and three slots are fixed. Encode all ten remaining oriented
  // pieces exactly in base 24 (24^10 < 2^53).
  let key = pairKey(state, s, p);
  for (let i = 0; i < 4; i++) key = key * 576 + p[state[i]] * 24 + p[state[12 + i]] - 24;
  return key;
}

function slotIndex(slot, s, {pairCases, slotNames}) {
  const insertions = Array.from({length: 576}, () => []), endings = new Map();
  const top = ['', 'U', 'U2', "U'"];
  const beforeFinish = ['', "U'", 'U2', 'U'].map(m => m ? advance(goal, turns.get(m)) : goal);
  for (const row of pairCases(s)) for (const [i, word] of row.algorithms.entries()) {
    for (const setup of top) {
      const moves = merge([setup, ...word.split(' ')].filter(Boolean));
      if (moves.length > 11) continue;
      const permutation = moves.reduce((p, m) => advance(p, turns.get(m)), identity);
      const inverse = new Uint8Array(48);
      permutation.forEach((to, from) => { inverse[to] = from; });
      // A library insertion must fix every other lower piece pointwise.
      if (crossKey(goal, permutation) !== crossKey(goal) ||
          slotNames.some((_, other) => other !== s && pairKey(goal, other, permutation) !== pairKey(goal, other)))
        throw Error('Invalid insertion');
      const key = pairKey(goal, s, inverse);
      if (key === pairKey(goal, s)) throw Error('Empty insertion');
      const pair = {slot, name:slotNames[s], case:row.key, way:i + 1, setup, moves};
      insertions[key].push({permutation, pair});
      for (const [j, finish] of top.entries()) {
        const end = endingKey(beforeFinish[j], s, inverse);
        const length = moves.length + Number(!!finish);
        if (!endings.has(end) || length < endings.get(end).length) endings.set(end, {pair, finish, length});
      }
    }
  }
  for (const group of insertions) group.sort((a, b) => a.pair.moves.length - b.pair.moves.length);
  return {insertions, endings};
}

let library;
const distances = crossDistances();
const opposite = {D:'U', B:'F', R:'L'};
function search(scramble) {
  const start = scramble.reduce((state, m) => advance(state, turns.get(m)), goal);
  const distance = distances[crossKey(start)];
  const cross = [], path = [];
  let best = null, nodes = 0;
  // Cumulative node cap, turn caps through pairs two and three, and
  // early exit length. Only widen the prefix limits on a miss.
  for (const [limit, two, three, target] of [[100_000, 18, 25, 29], [450_000, 21, 28, 35], [2_000_000, 29, 32, 35]]) {
    function insert(state, open, count) {
      const third = path.length === 2;
      const bound = third ? three : two;
      for (let s = 0; s < 4; s++) {
        if (!(open & (1 << s))) continue;
        const rest = open ^ (1 << s);
        for (const {permutation, pair} of library[s].insertions[pairKey(state, s)]) {
          const used = count + pair.moves.length;
          if (used > bound) break;
          if (nodes === limit) return true;
          nodes++;
          if (!third) {
            path.push(pair);
            const stop = insert(advance(state, permutation), rest, used);
            path.pop();
            if (stop) return true;
          } else {
            const last = Math.log2(rest);
            const end = library[last].endings.get(endingKey(state, last, permutation));
            if (!end || used + end.length > 35) continue;
            const pairs = [...path, pair, end.pair];
            const merged = merge([...cross, ...pairs.flatMap(p => p.moves), end.finish].filter(Boolean));
            if (!best || merged.length < best.merged.length)
              best = {cross:[...cross], pairs, finish:end.finish, merged};
            if (best.merged.length <= target) return true;
          }
        }
      }
      return false;
    }
    function findCross(state, left, previous) {
      if (nodes === limit) return true;
      nodes++;
      if (!left) {
        if (library.some((_, s) => pairKey(state, s) === pairKey(goal, s))) return false;
        return insert(state, 15, cross.length);
      }
      for (const [move, p] of turns) {
        // Opposite faces commute. Visit only U before D, F before B, L before R.
        if (move[0] === previous || opposite[previous] === move[0] || distances[crossKey(state, p)] >= left) continue;
        cross.push(move);
        const stop = findCross(advance(state, p), left - 1, move[0]);
        cross.pop();
        if (stop) return true;
      }
      return false;
    }
    for (let depth = distance; depth <= Math.min(8, distance + 2); depth++)
      if (findCross(start, depth, '')) break;
    if (best) break;
  }
  return {solution:best, distance, nodes};
}

// The static export decompresses the library asynchronously. Install the
// listener first so the initial request survives that asynchronous import.
self.onmessage = async ({data}) => {
  if (!Array.isArray(data) || !data.length || data.length > 4096 || !data.every(m => turns.has(m)))
    return self.postMessage({error:"Use outer turns only, like R U2 F'."});
  try {
    if (!library) {
      const f2l = await import(new URL('./library-f2l.js', import.meta.url));
      library = f2l.slots.map((slot, s) => slotIndex(slot, s, f2l));
    }
    const started = performance.now();
    self.postMessage({...search(data), computeMs:performance.now() - started});
  } catch {
    self.postMessage({error:'Could not load or search the pair library.'});
  }
};
