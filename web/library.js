import { apply, COLORS, cycles, finish, invert, parse, PLACES, Player, solved, TOP, topView, yellows } from './library-cube.js';
import { cases as library } from './library-data.js';
import { files } from './library-ways.js';

const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const SHAPES = [
  ['Yellow cross on top', [21, 22, 23, 24, 25, 26, 27]], ['T shapes', [33, 45]], ['Squares', [5, 6]], ['C shapes', [34, 46]], ['W shapes', [36, 38]],
  ['Corners done', [28, 57]], ['P shapes', [31, 32, 43, 44]], ['Lines', [51, 52, 55, 56]], ['Fish', [9, 10, 35, 37]], ['Knight moves', [13, 14, 15, 16]],
  ['Awkward shapes', [29, 30, 41, 42]], ['L shapes', [47, 48, 49, 50, 53, 54]], ['Small lightning', [7, 8, 11, 12]], ['Big lightning', [39, 40]], ['Only the center', [1, 2, 3, 4, 17, 18, 19, 20]],
];
const SWAPS = [['Edges only', ['Ua', 'Ub', 'H', 'Z']], ['Corners only', ['Aa', 'Ab', 'E']],
  ['Two neighboring corners trade places', ['T', 'Ja', 'Jb', 'Ra', 'Rb', 'F', 'Ga', 'Gb', 'Gc', 'Gd']], ['Two opposite corners trade places', ['Y', 'V', 'Na', 'Nb']]];
const EDGES = { 'OLL-2': 'Dot', 'OLL-45': 'Line', 'OLL-44': 'L shape' };
const FIRST = [['1. Yellow edges', ['OLL-2', 'OLL-45', 'OLL-44']], ['2. Yellow corners', ['OLL-21', 'OLL-22', 'OLL-23', 'OLL-24', 'OLL-25', 'OLL-26', 'OLL-27']],
  ['3. Corners home', ['PLL-T', 'PLL-Y']], ['4. Edges home', ['PLL-Ua', 'PLL-Ub', 'PLL-H', 'PLL-Z']]];
const NOTES = {
  first: 'Enough to finish any last layer in four steps. Skip a step when that part is already done.',
  PLL: 'The top is already yellow. These move the pieces to where they belong. Arrows show what moves.',
  OLL: 'These make the top all yellow. Gray means any other color.',
  all: 'Do an OLL to make the top yellow, then a PLL to move the pieces home. Front is at the bottom of each picture.',
};
const WORDS = { R: 'right', U: 'top', F: 'front', L: 'left', D: 'bottom', B: 'back', M: 'middle, between left and right', S: 'middle, between front and back', E: 'middle, between top and bottom',
  r: 'right two', l: 'left two', f: 'front two', u: 'top two', d: 'bottom two' };
const spell = moves => moves.map(move => move.name).join(' ');
const squash = text => text.toLowerCase().replace(/[^a-z0-9]/g, '');

const turnCube = [1, 1, 1].map(() => parse('y')[0]);
const cases = library.map(({ id, name, moves }) => {
  const [kind, key] = id.split('-'), steps = parse(moves), start = apply(solved(), invert(steps));
  const sides = [start]; for (const turn of turnCube) sides.push(apply(sides.at(-1), [turn]));
  const title = kind === 'PLL' ? `${key} perm` : `OLL ${key}`, nick = kind === 'OLL' ? name : '';
  return { id, kind, key, title, nick, steps, start, looks: sides.map(side => yellows(side).join('')), words: `${squash(title)} ${squash(nick)} ${squash(`${kind}${key}`)}` };
});
const byId = new Map(cases.map(c => [c.id, c]));

/** Your picks and the cases you know, kept in this browser. */
const memory = (() => {
  let saved = {}; try { saved = JSON.parse(localStorage.getItem('cube-algs')) ?? {}; } catch { /* Start empty. */ }
  const { picks = {}, known = [] } = saved;
  return { picks, known: new Set(known), save() { try { localStorage.setItem('cube-algs', JSON.stringify({ picks, known: [...this.known] })); } catch { /* Private windows may refuse. */ } } };
})();
const chosen = c => memory.picks[c.id] ?? { m: spell(c.steps) };
const written = way => `${way.b ? `(${TOP[way.b][0].name}) ` : ''}${way.m}`;

// The list of cases.
let set = 'all';
const tapped = new Map();
function card(c, edges = false) {
  const link = make('a', { href: `#${c.id}` }), picture = make('span'), title = make('strong', {}, edges ? EDGES[c.id] : c.title);
  picture.innerHTML = topView(c.start, edges ? 'edges' : c.kind);
  if (memory.known.has(c.id)) title.append(make('span', { className: 'known', textContent: 'Known' }));
  link.append(picture, title);
  if (c.nick && !edges) link.append(make('span', { textContent: c.nick }));
  link.append(make('code', { textContent: written(chosen(c)) }));
  return make('li', {}, link);
}
function fits(c) {
  const query = $('search').value.trim(), word = squash(query);
  if (/^\d+$/.test(query)) { if (c.kind !== 'OLL' || c.key !== String(Number(query))) return false; }
  else if (word && !c.words.split(' ').some(w => w.includes(word)) && !spell(c.steps).startsWith(query.replace(/’/g, "'")) && !squash(`perm ${c.key}`).startsWith(word)) return false;
  return !tapped.size || c.looks.some(look => [...tapped].every(([place, sticker]) => look[place] === String(sticker)));
}
function browse() {
  const narrowed = !!$('search').value.trim() || tapped.size > 0, show = narrowed ? 'all' : set;
  const groups = show === 'first' ? FIRST.map(([name, ids]) => [name, ids]) : [
    ...(show !== 'OLL' ? SWAPS.map(([name, keys]) => [name, keys.map(key => `PLL-${key}`)]) : []),
    ...(show !== 'PLL' ? SHAPES.map(([name, keys]) => [name, keys.map(key => `OLL-${key}`)]) : [])];
  let total = 0; const nodes = [];
  for (const [name, ids] of groups) {
    const matching = ids.map(id => byId.get(id)).filter(fits);
    if (!matching.length) continue;
    total += matching.length;
    nodes.push(make('h2', { textContent: name }), make('ul', { className: 'cards' }, ...matching.map(c => card(c, name === FIRST[0][0]))));
  }
  $('groups').replaceChildren(...nodes); $('none').hidden = total > 0;
  const known = cases.filter(c => memory.known.has(c.id)).length;
  $('note').textContent = narrowed ? `${total} of 78 cases` : NOTES[set] + (known ? ` You know ${known} of 78.` : '');
  for (const tab of document.querySelectorAll('.tabs button')) tab.setAttribute('aria-pressed', String(tab.dataset.set === show));
  if (!$('tap').hidden) showTap(total);
}

// Matching a real cube: tap the yellow stickers.
function showTap(total) {
  const size = 124, cell = 28, rects = [];
  const add = (x, y, w, h, place, sticker) => {
    const on = place < 0 || tapped.get(place) === sticker, known = tapped.has(place);
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [key, value] of Object.entries({ x, y, width: w, height: h, rx: 3, fill: on ? COLORS.U : known ? '#8f959b' : '#dfe3e6', stroke: on ? '#8a7300' : '#aab1b6' })) rect.setAttribute(key, value);
    if (place >= 0) {
      rect.setAttribute('role', 'button'); rect.setAttribute('tabindex', '0'); rect.setAttribute('aria-pressed', String(on)); rect.dataset.at = `${place}-${sticker}`;
      const row = ['back', 'middle', 'front'][PLACES[place].p[2] + 1], column = ['left', 'middle', 'right'][PLACES[place].p[0] + 1];
      rect.setAttribute('aria-label', `${row} ${column}, ${sticker ? 'side' : 'top'} ${sticker > 1 ? 'second ' : ''}yellow`);
    }
    rects.push(rect);
  };
  add(size / 2 - cell / 2 + 1, size / 2 - cell / 2 + 1, cell - 2, cell - 2, -1, 0);
  PLACES.forEach(({ p, sides }, place) => sides.forEach((n, sticker) => {
    const x = size / 2 + p[0] * cell - cell / 2 + 1, y = size / 2 + p[2] * cell - cell / 2 + 1, w = cell - 2;
    if (n[1]) add(x, y, w, w, place, sticker);
    else if (n[0]) add(n[0] > 0 ? size - 18 : 2, y, 16, w, place, sticker);
    else add(x, n[2] > 0 ? size - 18 : 2, w, 16, place, sticker);
  }));
  const focus = document.activeElement?.dataset?.at, svg = $('tap-cube');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`); svg.replaceChildren(...rects);
  if (focus) svg.querySelector(`[data-at="${focus}"]`)?.focus();
  const only = total === 1 ? cases.find(fits) : undefined;
  $('tap-result').textContent = !tapped.size ? '' : tapped.size === 8 && [...tapped.values()].every(s => s === 0) ? 'All yellow: you need a PLL. Compare the side colors with the arrows below.'
    : only ? `It's ${only.title}${only.nick ? `, ${only.nick}` : ''}.` : total ? `${total} cases left` : 'No case looks like that. Check a sticker.';
}
function tap(target) {
  const at = target.dataset?.at; if (!at) return;
  const [place, sticker] = at.split('-').map(Number);
  if (tapped.get(place) === sticker) tapped.delete(place); else tapped.set(place, sticker);
  browse();
}

// One case.
let open, ways = [], shownWay, off = new Set(), limit = 30, player;
const used = text => [...new Set(parse(text).map(move => move.name[0]).filter(letter => WORDS[letter]))];
function play(way, start = false) {
  shownWay = way;
  const before = TOP[way.b ?? 0], main = parse(way.m), middle = apply(open.start, [...before, ...main]);
  const after = open.kind === 'PLL' ? finish(middle) ?? [] : [], all = [...before, ...main, ...after];
  player.load(open.start, all, open.kind);
  $('moves').replaceChildren(...all.map((move, i) => {
    const extra = i < before.length || i >= before.length + main.length;
    return make('button', { textContent: move.name, className: extra ? 'extra' : '', title: extra ? 'Line the top up' : '', onclick: () => player.seek(i + 1) });
  }));
  marks(); listWays();
  if (start) player.toggle();
}
function marks() {
  [...$('moves').children].forEach((button, i) => { button.classList.toggle('done', i < player.index); if (i === player.index) button.setAttribute('aria-current', 'step'); else button.removeAttribute('aria-current'); });
  $('play').textContent = player.playing ? 'Pause' : player.index === player.moves.length && player.index ? 'Again' : 'Play';
  $('previous').disabled = player.index === 0; $('next').disabled = player.index === player.moves.length;
}
function listWays() {
  const letters = Object.keys(WORDS).filter(letter => ways.some(way => way.l.includes(letter)));
  $('layers').replaceChildren(...letters.map(letter => {
    const button = make('button', { textContent: letter, title: `${WORDS[letter]} layer${letter === letter.toLowerCase() ? 's' : ''}`, onclick: () => { if (off.has(letter)) off.delete(letter); else off.add(letter); limit = 30; listWays(); } });
    button.setAttribute('aria-pressed', String(!off.has(letter))); button.setAttribute('aria-label', `${letter}, ${button.title}`);
    return button;
  }));
  const order = $('order').value, mine = memory.picks[open.id]?.m;
  const matching = ways.filter(way => ![...way.l].some(letter => off.has(letter)));
  matching.sort((a, b) => (b.common ? 1 : 0) - (a.common ? 1 : 0) || (order === 'n' ? a.n - b.n || a.e - b.e : a.e - b.e));
  $('count').textContent = `${matching.length.toLocaleString()} ${matching.length === 1 ? 'way' : 'ways'}`;
  $('ways').replaceChildren(...matching.slice(0, limit).map(way => {
    const moves = make('code'); if (way.b) moves.append(make('i', { textContent: `(${TOP[way.b][0].name}) `, title: 'First turn the top to line it up' })); moves.append(way.m);
    const row = make('li', {}, make('button', { className: 'way', onclick: () => { play(way, true); if (matchMedia('(max-width: 860px)').matches) $('case').scrollIntoView(); } }, moves, make('span', { textContent: `${way.common ? 'Common · ' : ''}${way.n} turns` })));
    const picked = mine ? mine === way.m : !!way.common;
    const pick = make('button', { className: 'mine', textContent: picked ? 'My way' : 'Use this', onclick: () => {
      if (way.common) delete memory.picks[open.id]; else memory.picks[open.id] = { m: way.m, ...(way.b ? { b: way.b } : {}) };
      memory.save(); play(way);
    } });
    pick.setAttribute('aria-pressed', String(picked)); row.append(pick);
    if (way.m === shownWay?.m) row.dataset.shown = '';
    return row;
  }));
  $('more').hidden = matching.length <= limit;
}
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
function about(c) {
  if (c.kind === 'OLL') return `${c.nick}. Comes up once in ${216 / new Set(c.looks).size} solves.`;
  const moved = cycles(c.start), edges = moved.filter(m => m.edge).length, corners = moved.length - edges;
  const seen = new Set();
  let state = c.start;
  for (let i = 0; i < 4; i++) {
    const order = []; seen.add(PLACES.flatMap(({ p, sides }) => sides.slice(1).map(n => { const face = state.find(s => s.p.join() === p.join() && s.n.join() === n.join()).face; if (!order.includes(face)) order.push(face); return order.indexOf(face); })).join(''));
    state = apply(state, [turnCube[0]]);
  }
  return `Moves ${[corners && plural(corners, 'corner'), edges && plural(edges, 'edge')].filter(Boolean).join(' and ')}. Comes up once in ${72 / seen.size} solves.`;
}
async function showCase(c) {
  open = c; off = new Set(); limit = 30;
  $('case-name').textContent = c.title; $('case-about').textContent = about(c); $('case-picture').innerHTML = topView(c.start, c.kind);
  $('setup').textContent = `Hold a solved cube with yellow on top and blue in front, then do ${spell(invert(c.steps))}`;
  $('learned').checked = memory.known.has(c.id); $('back').href = `#${set}`;
  const group = [...SWAPS.flatMap(([, keys]) => keys.map(key => `PLL-${key}`)), ...SHAPES.flatMap(([, keys]) => keys.map(key => `OLL-${key}`))], at = group.indexOf(c.id);
  $('step-cases').replaceChildren(...[[group[at - 1], 'Previous'], [group[at + 1], 'Next']].filter(([id]) => id).map(([id, word]) => make('a', { href: `#${id}`, textContent: `${word}: ${byId.get(id).title}` })));
  const common = { m: spell(c.steps), l: used(spell(c.steps)).join(''), n: c.steps.filter(move => !/[xyz]/.test(move.name)).length, e: 0, common: true };
  player ??= new Player($('cube'), marks);
  ways = [common]; play(memory.picks[c.id] ?? common);
  try {
    const found = (await (await fetch(files[c.id])).json()).map(([m, b, n, e]) => ({ m, b, n, e, l: used(m).join('') }));
    if (open !== c) return;
    ways = [common, ...found.filter(way => way.m !== common.m)]; listWays();
  } catch { if (open === c) $('count').textContent = 'The other ways could not load. Reload to try again.'; }
}

function route() {
  const key = decodeURIComponent(location.hash.slice(1)), c = byId.get(key);
  for (const id of ['browse', 'learn', 'case']) $(id).hidden = id !== (c ? 'case' : key === 'learn' ? 'learn' : 'browse');
  player?.stop();
  if (c) void showCase(c);
  else if (key === 'learn') $('path-first').replaceChildren(...FIRST.flatMap(([name, ids]) => [make('h3', { textContent: name }), make('ul', { className: 'cards' }, ...ids.map(id => card(byId.get(id), name === FIRST[0][0])))]));
  else { if (NOTES[key]) set = key; browse(); }
  document.title = c ? `${c.title}${c.nick ? ` (${c.nick})` : ''}: ways to solve it` : key === 'learn' ? 'Learn to solve a cube' : 'Cube algorithms: PLL and OLL';
  scrollTo(0, 0);
}
$('search').addEventListener('input', browse);
$('search').addEventListener('keydown', event => { if (event.key === 'Enter') document.querySelector('#groups a')?.click(); });
for (const tab of document.querySelectorAll('.tabs button')) tab.onclick = () => { $('search').value = ''; tapped.clear(); location.hash = tab.dataset.set; set = tab.dataset.set; browse(); };
$('tap-open').onclick = () => { $('tap').hidden = !$('tap').hidden; $('tap-open').setAttribute('aria-expanded', String(!$('tap').hidden)); if ($('tap').hidden) tapped.clear(); browse(); };
$('tap-clear').onclick = () => { tapped.clear(); browse(); };
$('tap-cube').addEventListener('click', event => tap(event.target));
$('tap-cube').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); tap(event.target); } });
$('play').onclick = () => player.toggle(); $('previous').onclick = () => player.step(-1); $('next').onclick = () => player.step(1);
$('pace').oninput = () => { player.pace = [900, 560, 330, 190, 100][$('pace').value - 1]; };
$('order').onchange = () => { limit = 30; listWays(); }; $('more').onclick = () => { limit += 60; listWays(); };
$('learned').onchange = () => { if ($('learned').checked) memory.known.add(open.id); else memory.known.delete(open.id); memory.save(); };
addEventListener('keydown', event => {
  if ($('case').hidden || event.target.closest?.('input, select, button, a, summary')) return;
  if (event.key === ' ') { event.preventDefault(); player.toggle(); } else if (event.key === 'ArrowRight') player.step(1); else if (event.key === 'ArrowLeft') player.step(-1);
});
addEventListener('hashchange', route);
route();
