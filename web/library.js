import { apply, cycles, finish, invert, isOriented, parse, PLACES, Player, scramble, solved, TOP, topView, yellows } from './library-cube.js';
import { cases as library } from './library-data.js';
import { finder, clue } from './library-finder.js';
import { colors, view } from './library-pattern.js';
import { files } from './library-ways.js';

const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const SHAPES = [
  ['Yellow cross on top', [21, 22, 23, 24, 25, 26, 27]], ['T shapes', [33, 45]], ['Squares', [5, 6]], ['C shapes', [34, 46]], ['W shapes', [36, 38]],
  ['Corners done', [28, 57]], ['P shapes', [31, 32, 43, 44]], ['Lines', [51, 52, 55, 56]], ['Fish', [9, 10, 35, 37]], ['Knight moves', [13, 14, 15, 16]],
  ['Awkward shapes', [29, 30, 41, 42]], ['L shapes', [47, 48, 49, 50, 53, 54]], ['Small lightning', [7, 8, 11, 12]], ['Big lightning', [39, 40]], ['No yellow edges', [1, 2, 3, 4, 17, 18, 19, 20]],
];
const SWAPS = [['Edges only', ['Ua', 'Ub', 'H', 'Z']], ['Corners only', ['Aa', 'Ab', 'E']],
  ['Two neighboring corners trade places', ['T', 'Ja', 'Jb', 'Ra', 'Rb', 'F', 'Ga', 'Gb', 'Gc', 'Gd']], ['Two opposite corners trade places', ['Y', 'V', 'Na', 'Nb']]];
const groups = { OLL: SHAPES.map(([name, keys]) => [name, keys.map(key => `OLL-${key}`)]),
  PLL: SWAPS.map(([name, keys]) => [name, keys.map(key => `PLL-${key}`)]) };
// Four-look steps: what to call the case there, which pieces matter, and when else it applies.
const FOUR = { 'OLL-2': ['Dot', 'edges', 'no edge is yellow on top'], 'OLL-45': ['Line', 'edges', 'the yellow edges make a line'], 'OLL-44': ['L shape', 'edges', 'the yellow edges make an L'],
  'PLL-T': ['One matching side', 'corners', 'one side has two matching corners'], 'PLL-Y': ['No matching side', 'corners', 'no side has two matching corners'] };
const FIRST = [['1. Yellow edges', ['OLL-2', 'OLL-45', 'OLL-44']], ['2. Yellow corners', ['OLL-21', 'OLL-22', 'OLL-23', 'OLL-24', 'OLL-25', 'OLL-26', 'OLL-27']],
  ['3. Corners home', ['PLL-T', 'PLL-Y']], ['4. Edges home', ['PLL-Ua', 'PLL-Ub', 'PLL-H', 'PLL-Z']]];
const NOTES = {
  first: 'Two-look OLL, then two-look PLL: 16 algorithms finish any last layer.', PLL: '', OLL: '', all: '',
};
const WORDS = { R: 'right', U: 'top', F: 'front', L: 'left', D: 'bottom', B: 'back', M: 'middle, between left and right', S: 'middle, between front and back', E: 'middle, between top and bottom',
  r: 'right two', l: 'left two', f: 'front two', u: 'top two', d: 'bottom two' };
const spell = moves => moves.map(move => move.name).join(' ');
const squash = text => text.toLowerCase().replace(/[^a-z0-9]/g, '');

// The stored algorithms for these cases turn the whole cube partway. Lead with the usual ones that don't.
const LEAD = { 'PLL-F': "R' U' F' R U R' U' R' F R2 U' R' U' R U R' U R", 'PLL-Ga': "R2 U R' U R' U' R U' R2 D U' R' U R D'", 'PLL-Gb': "R' U' R U D' R2 U R' U R U' R U' R2 D",
  'PLL-Gc': "R2 U' R U' R U R' U R2 D' U R U' R' D", 'PLL-Gd': "R U R' U' D R2 U' R U' R' U R' U R2 D'", 'OLL-14': "R' F R U R' F' R F U' F'", 'OLL-29': "R U R' U' R U' R' F' U' F R U R'",
  'OLL-30': "F U R U2 R' U' R U2 R' U' F'", 'OLL-36': "L' U' L U' L' U L U L F' L' F", 'OLL-52': "R U R' U R U' B U' B' R'", 'OLL-55': "R' F R U R U' R2 F' R2 U' R' U R U R'" };
const turnCube = [1, 1, 1].map(() => parse('y')[0]);
const cases = library.map(({ id, name, moves }) => {
  const [kind, key] = id.split('-'), steps = parse(LEAD[id] ?? moves), start = apply(solved(), invert(steps));
  const sides = [start]; for (const turn of turnCube) sides.push(apply(sides.at(-1), [turn]));
  const title = kind === 'PLL' ? `${key} perm` : `OLL ${key}`, nick = kind === 'OLL' ? name : '';
  return { id, kind, key, title, nick, steps, start, looks: sides.map(side => yellows(side).join('')), words: `${squash(title)} ${squash(nick)} ${squash(`${kind}${key}`)}` };
});
const byId = new Map(cases.map(c => [c.id, c]));

/** Your picks, times and the cases you know, kept in this browser. */
const memory = {
  load() {
    if (this.refused) return;
    let saved; try { saved = JSON.parse(localStorage.getItem('cube-algs')); } catch { /* Start empty. */ }
    const entries = (value, good) => Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {}).filter(([, v]) => good(v))), ids = value => new Set(Array.isArray(value) ? value : []);
    this.picks = entries(saved?.picks, way => /^[RUFLDBMSErlfudxyz'2 ]+$/.test(way?.m) && (way.b === undefined || TOP[way.b]));
    this.times = entries(saved?.times, t => Array.isArray(t?.last) && t.last.length && [...t.last, t.best, t.count].every(Number.isFinite));
    this.known = ids(saved?.known); this.stuck = ids(saved?.stuck); this.drill = saved?.drill;
  },
  /** Another open tab may have saved since, so change what is stored now. */
  change(edit) {
    this.load(); edit(this);
    try { localStorage.setItem('cube-algs', JSON.stringify({ picks: this.picks, known: [...this.known], times: this.times, stuck: [...this.stuck], drill: this.drill })); } catch { this.refused = true; /* Private windows may refuse. */ }
  },
};
memory.load();
/** The turn of the top that lines a case up for these moves. */
const lineUp = (c, m) => Math.max(0, TOP.findIndex(turn => { const end = apply(byId.get(c.id).start, [...turn, ...parse(m)]); return c.kind === 'OLL' ? isOriented(end) : finish(end); }));
const chosen = c => memory.picks[c.id] ? { m: memory.picks[c.id].m, b: lineUp(c, memory.picks[c.id].m) } : { m: spell(c.steps) };
const bare = m => m.replace(/ y['2]?$/, ''); // Nobody turns the cube back afterwards.
const written = way => `${way.b ? `(${TOP[way.b][0].name}) ` : ''}${bare(way.m)}`;

const loaded = new Map();
function waysOf(c) {
  if (!loaded.has(c.id)) loaded.set(c.id, fetch(files[c.id]).then(reply => reply.json()).then(list => {
    const lead = list.find(([m]) => m === spell(c.steps))?.[1] ?? 0;
    return list.map(([m, b, n, e, known]) => ({ m, b: (b - lead + 4) % 4, n, e, known: !!known, l: used(m).join('') }));
  }).catch(error => { loaded.delete(c.id); throw error; }));
  return loaded.get(c.id);
}

// The list of cases.
let set = 'all';

function card(c, four) {
  const link = make('a', { href: `#${c.id}` }), picture = make('span'), name = make('span', { className: 'name' }, make('strong', {}, four?.[0] ?? c.title));
  picture.innerHTML = topView(c.start, four?.[1] ?? c.kind);
  if (c.nick && !four) name.append(' ', make('i', { textContent: c.nick }));
  if (memory.known.has(c.id)) name.append(' ', make('span', { className: 'known', textContent: 'Known' }));
  link.append(picture, make('span', {}, name, make('code', { textContent: written(chosen(c)) })));
  return make('li', {}, link);
}
/** What the search box asks for: a number, a PLL letter, moves, or part of a name. */
function question(text) {
  const query = text.trim().replace(/[’‘′`]/g, "'").replace(/[()[\]]/g, ' ').replace(/([RUFLDB])w/g, (_, letter) => letter.toLowerCase()).trim(), word = squash(query);
  if (!word) return undefined;
  const number = /^(?:oll)?0*(\d+)$/.exec(word)?.[1], letter = /^(?:pll)?([a-z]{1,2}?)(?:perm|permutation)?s?$/.exec(word)?.[1];
  if (number) return c => c.kind === 'OLL' && c.key === number;
  if (letter && cases.some(c => c.kind === 'PLL' && c.key.toLowerCase().startsWith(letter))) return c => c.kind === 'PLL' && c.key.toLowerCase().startsWith(letter);
  if (/^(\s*[RUFLDBMSErlfudxyz]['2]*)+$/.test(query)) {
    const starts = moves => { const typed = moves.match(/[a-zA-Z]['2]*/g).join(' '); return c => spell(c.steps).startsWith(typed) || chosen(c).m.startsWith(typed); };
    return [query, query.toUpperCase()].map(starts).find(test => cases.some(test)) ?? starts(query);
  }
  return c => c.words.split(' ').some(w => w.includes(word)) || squash(`${c.title} ${c.nick}`).includes(word);
}
function browse() {
  const asked = question($('search').value);
  const narrowed = !!$('search').value.trim(), show = narrowed ? 'all' : set;
  const lists = show === 'first' ? FIRST : groups[show] ?? [...groups.PLL, ...groups.OLL];
  let total = 0; const nodes = [];
  for (const [name, ids] of lists) {
    const matching = ids.map(id => byId.get(id)).filter(c => !asked || asked(c));
    if (!matching.length) continue;
    total += matching.length;
    nodes.push(make('h2', { textContent: name }), make('ul', { className: 'cards wide' }, ...matching.map(c => card(c, show === 'first' ? FOUR[c.id] : undefined))));
  }
  $('groups').replaceChildren(...nodes); $('none').hidden = total > 0;
  const known = cases.filter(c => memory.known.has(c.id)).length;
  $('note').textContent = narrowed ? `${total} of 78 cases` : NOTES[set] + (known ? ` You know ${known} of 78.` : '');
  $('note').hidden = !$('note').textContent;
  for (const tab of document.querySelectorAll('button[data-set]')) tab.setAttribute('aria-pressed', String(tab.dataset.set === show));
}

// One case.
let open, ways = [], shownWay, off = new Set(), limit = 30, wide = false, player;
const used = text => [...new Set(parse(text).map(move => move.name[0]).filter(letter => WORDS[letter]))];
// Each saved way starts in the standard grip. Only its displayed
// alignment changes when the finder turns the picture.
const alignment = way => TOP[((way.b ?? 0) + 4 - (open.turn ?? 0)) % 4];
const finalTurn = (c, before, main) => c.kind === 'PLL' ? finish(apply(c.start, [...before, ...main])) ?? [] : [];
const hold = c => `Hold a solved cube with yellow on top and ${colors[c.front ?? 'F'].toLowerCase()} in front`;
const blocked = way => [...(way?.l ?? used(way?.m ?? '').join(''))].filter(letter => off.has(letter));
function play(way, start = false) {
  shownWay = way;
  const before = alignment(way), main = parse(way.m);
  const all = [...before, ...main, ...finalTurn(open, before, main)];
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
// The sets of layers people ask for by name.
const PRESETS = ['RU', 'RUF', 'RUD', 'RUL', 'RUr', 'RUf', 'RUM', 'MU', 'rU'];
const within = (way, letters) => [...way.l].every(letter => letters.includes(letter));
function row(way) {
  const moves = make('code'), before = alignment(way), clash = blocked(way);
  if (before.length) moves.append(make('i', { textContent: `(${spell(before)}) `, title: 'First turn the top to line it up' }));
  moves.append(bare(way.m));
  if (open.setup && open.kind === 'PLL') {
    const last = finalTurn(open, before, parse(way.m));
    if (last.length) moves.append(make('i', { textContent: ` (${spell(last)})`, title: 'Turn the top to finish' }));
  }
  const mine = memory.picks[open.id]?.m, picked = mine ? mine === way.m : !!way.common;
  const pick = make('button', { className: 'mine', textContent: picked ? 'My way' : 'Use this', title: picked ? 'Shown on the list and in practice' : 'Show this one on the list and in practice', onclick: () => {
    memory.change(({ picks }) => { if (way.common) delete picks[open.id]; else picks[open.id] = { m: way.m }; }); play(way);
  } });
  pick.setAttribute('aria-pressed', String(picked));
  const item = make('li', {}, make('button', { className: 'way', onclick: () => { play(way, true); if (matchMedia('(max-width: 860px)').matches) document.querySelector('.watch').scrollIntoView({ block: 'nearest' }); } },
    moves, make('span', { textContent: clash.length && wide ? `turns ${clash.join(', ')}` : `${way.n} turns` })), pick);
  item.dataset.way = written(way); if (way.m === shownWay?.m) item.dataset.shown = ''; if (clash.length && wide) item.dataset.clash = '';
  return item;
}
function listWays() {
  const at = document.activeElement, box = at.closest?.('#layers, #presets')?.id, label = at.dataset?.set ?? at.textContent, focused = at.closest?.('.list li')?.dataset.way, kind = at.className;
  const order = $('order').value, mine = memory.picks[open.id]?.m, easy = (a, b) => a.e - b.e, short = (a, b) => a.n - b.n || a.e - b.e;
  const top = ways.filter(way => way.common || way.known || way.m === mine).sort((a, b) => (b.common ? 1 : 0) - (a.common ? 1 : 0) || easy(a, b));
  $('best').replaceChildren(...top.map(row));
  const others = ways.filter(way => !top.includes(way)), matching = others.filter(way => !blocked(way).length).sort(order === 'n' ? short : easy);
  $('widen').hidden = !others.length; $('widen').setAttribute('aria-expanded', String(wide)); $('search-ways').hidden = !wide || !others.length;
  $('widen').textContent = wide ? 'Hide the computer search' : `Search ${others.length.toLocaleString()} more ways`;
  const letters = Object.keys(WORDS).filter(letter => ways.some(way => way.l.includes(letter)));
  const choose = keep => { off = new Set(letters.filter(letter => !keep.includes(letter))); limit = 30; listWays(); }, on = letters.filter(letter => !off.has(letter)).join('');
  const toggle = (text, pressed, title, onclick, set) => { const button = make('button', { textContent: text, title, onclick }); button.setAttribute('aria-pressed', String(pressed)); if (set) button.dataset.set = set; return button; };
  $('presets').replaceChildren(toggle('Any layer', !off.size, 'Every layer', () => choose(letters), 'any'), ...PRESETS.filter(set => others.some(way => within(way, set))).map(set =>
    toggle([...set].join(' '), off.size > 0 && on === letters.filter(letter => set.includes(letter)).join(''), `${others.filter(way => within(way, set)).length} ways`, () => choose(set), set)));
  $('layers').replaceChildren(...letters.map(letter => {
    const button = toggle(letter, !off.has(letter), `${WORDS[letter]} layer${letter === letter.toLowerCase() ? 's' : ''}`, () => { if (off.has(letter)) off.delete(letter); else off.add(letter); limit = 30; listWays(); });
    button.setAttribute('aria-label', `${letter}, ${button.title}`);
    return button;
  }));
  $('count').textContent = `${matching.length.toLocaleString()} ${matching.length === 1 ? 'way' : 'ways'}`;
  $('why').textContent = order === 'n' ? 'Fewest turns. A half turn counts as one.' : 'Our estimate of hand effort: R and U turns count least; new grips, B and S turns count most.';
  // The cube may be showing a way that the chosen layers rule out.
  const clash = wide ? blocked(shownWay) : [], best = top.filter(way => !blocked(way).length).sort(easy)[0] ?? [...matching].sort(easy)[0]; // A well-known one first.
  $('clash').replaceChildren(...clash.length ? [`The cube is showing one that turns ${clash.join(' and ')}. `, ...best ? [make('button', { className: 'link', textContent: `Show ${bare(best.m)}`, onclick: () => play(best) })] : ['No way on this page keeps to only these layers.']] : []);
  [...$('moves').children].forEach(button => button.classList.toggle('off', clash.includes(button.textContent[0]) && !button.classList.contains('extra')));
  $('ways').replaceChildren(...matching.slice(0, limit).map(row));
  $('more').hidden = matching.length <= limit;
  if (matching.length > limit) $('more').textContent = `+${(matching.length - limit).toLocaleString()} more`;
  // The rebuilt buttons keep the keyboard's place.
  if (box) [...$(box).children].find(button => (button.dataset.set ?? button.textContent) === label)?.focus();
  if (focused) [...document.querySelectorAll('.list li')].find(li => li.dataset.way === focused)?.querySelector(`.${kind}`)?.focus();
}
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
function about(c) {
  if (c.kind === 'OLL') return `${c.nick} · 1 in ${216 / new Set(c.looks).size} solves`;
  const moved = cycles(c.start), edges = moved.filter(m => m.edge).length, corners = moved.length - edges;
  const seen = new Set();
  let state = c.start;
  for (let i = 0; i < 4; i++) {
    const order = []; seen.add(PLACES.flatMap(({ p, sides }) => sides.slice(1).map(n => { const face = state.find(s => s.p.join() === p.join() && s.n.join() === n.join()).face; if (!order.includes(face)) order.push(face); return order.indexOf(face); })).join(''));
    state = apply(state, [turnCube[0]]);
  }
  return `Moves ${[corners && plural(corners, 'corner'), edges && plural(edges, 'edge')].filter(Boolean).join(' and ')} · 1 in ${72 / seen.size} solves`;
}
async function showCase(c) {
  open = c; off = new Set(); limit = 30; $('widen').onclick = () => { wide = !wide; listWays(); }; $('copy').textContent = 'Copy';
  $('case-name').textContent = c.title; $('case-about').textContent = about(c); $('case-picture').innerHTML = topView(c.start, c.kind);
  const found = !!c.setup;
  $('case').classList.toggle('matched', found);
  $('rotate').hidden = $('clue').hidden = !found;
  $('clue').textContent = found ? clue(c) : '';
  $('rotate').onclick = () => {
    const turned = view(c, (c.turn + 1) % 4, c.shift);
    history.replaceState(null, '', '#' + turned.route);
    void showCase(turned);
  };
  $('setup').textContent = spell(c.setup ?? invert(c.steps)); $('setup-hold').textContent = c.front && c.front !== 'F' ? `Setup, with ${colors[c.front].toLowerCase()} in front` : 'Setup'; $('setup').title = $('setup-hold').title = `${hold(c)}, then do these turns`;
  $('learned').checked = memory.known.has(c.id); $('drill-this').href = `#practice-${c.route ?? c.id}`;
  $('back').href = found ? '#finder' : `#${set}`;
  $('back').textContent = found ? 'Back to finder' : 'All cases';
  const group = [...groups.PLL, ...groups.OLL].flatMap(([, ids]) => ids), at = group.indexOf(c.id);
  $('step-cases').replaceChildren(...[[group[at - 1], 'Previous'], [group[at + 1], 'Next']].filter(([id]) => id).map(([id, word]) => { const { title } = byId.get(id), link = make('a', { href: `#${id}`, textContent: word === 'Next' ? `${title} →` : `← ${title}` }); link.setAttribute('aria-label', `${word}: ${title}`); return link; }));
  const common = { m: spell(c.steps), l: used(spell(c.steps)).join(''), n: c.steps.filter(move => !/[xyz]/.test(move.name)).length, e: 0, common: true };
  player ??= new Player($('cube'), marks);
  ways = [common]; play(memory.picks[c.id] ?? common);
  try {
    const found = await waysOf(c);
    if (open !== c) return;
    ways = [common, ...found.filter(way => way.m !== common.m)]; common.e = found.find(way => way.m === common.m)?.e ?? 0; listWays();
  } catch { if (open === c) { $('widen').hidden = false; $('widen').textContent = 'The other ways could not load. Try again'; $('widen').onclick = () => showCase(c); } }
}

// Practice: a fresh scramble to a case you don't get told, against the clock.
const SETS = { known: () => cases.filter(c => memory.known.has(c.id)), first: () => FIRST.flatMap(([, ids]) => ids.map(id => byId.get(id))), PLL: () => cases.filter(c => c.kind === 'PLL'), OLL: () => cases.filter(c => c.kind === 'OLL') };
const seconds = ms => (ms / 1000).toFixed(2), mean = list => list.reduce((sum, ms) => sum + ms, 0) / list.length, recent = c => memory.times[c.id]?.last ?? [];
/** Your way for this case, with the turn of the top it needs on the cube as you hold it. */
function wayFrom(c, stickers) {
  const { m } = chosen(c), main = parse(m);
  for (const [b, turn] of TOP.entries()) {
    const after = apply(stickers, [...turn, ...main]);
    if (c.kind === 'OLL') {
      if (isOriented(after)) return { m, b };
      continue;
    }
    const last = finish(after);
    if (last) return { m: last.length ? `${m} ${spell(last)}` : m, b };
  }
  return { m };
}
let drill, drillOnly;
async function deal() {
  const set = SETS[memory.drill] && SETS[memory.drill]().length ? memory.drill : SETS.known().length > 1 ? 'known' : 'first', pool = drillOnly ? [drillOnly] : SETS[set]();
  for (const button of document.querySelectorAll('[data-drill]')) { button.setAttribute('aria-pressed', String(button.dataset.drill === set)); button.disabled = !SETS[button.dataset.drill]().length; }
  // New cases, slow ones and the ones you got stuck on come up more often.
  const timed = pool.filter(c => recent(c).length), usual = timed.length ? mean(timed.map(c => mean(recent(c)))) : 1;
  const weights = pool.map(c => pool.length > 1 && c === drill?.c ? 0 : memory.stuck.has(c.id) ? 5 : recent(c).length ? Math.min(4, mean(recent(c)) / usual) : 2);
  let at = 0; for (let left = Math.random() * weights.reduce((sum, w) => sum + w); at < pool.length - 1 && (left -= weights[at]) >= 0;) at++;
  const c = pool[at], mine = drill = { c, phase: 'ready', at: performance.now() }; $('drill-moves').textContent = '';
  if (drillOnly?.setup) {
    drill.moves = c.setup;
    showDrill();
    return;
  }
  let moves = c.steps;
  try { const plain = (await waysOf(c)).filter(way => /^[RUFLDB'2 ]+$/.test(way.m) && way.n <= 16); moves = parse(plain[Math.floor(Math.random() * plain.length)].m); } catch { /* The common moves will do. */ }
  if (drill !== mine) return;
  drill.moves = scramble(moves, Math.floor(Math.random() * 4), Math.floor(Math.random() * 4)); showDrill();
}
function showDrill() {
  const { c, phase, moves, ms } = drill, done = phase === 'done';
  $('drill-title').textContent = drillOnly ? `Practice: ${drillOnly.title}` : 'Practice'; $('drill-sets').hidden = !!drillOnly;
  $('drill-say').textContent = done ? '' : phase === 'ready' ? `${hold(c)}. Do these turns, then start the clock and fix the top layer.` : c.kind === 'PLL' ? 'Solve it, then stop the clock.' : 'Make the top all yellow, then stop the clock.';
  $('drill-moves').textContent = phase === 'ready' ? spell(moves) : '';
  $('drill-time').textContent = done ? ms ? seconds(ms) : '' : phase === 'ready' ? '' : '0.00';
  $('drill-go').textContent = done ? 'Next' : phase === 'ready' ? 'Start' : 'Stop';
  $('drill-help').textContent = phase === 'ready' ? drill.peek ? 'Hide the picture' : 'Show the picture' : "I'm stuck"; $('drill-help').hidden = done;
  const picture = make('span'), answer = [];
  const start = c.setup ? c.start : apply(solved(), moves);
  if (done || drill.peek && phase === 'ready') { picture.innerHTML = topView(start, c.kind); answer.push(picture); }
  if (done) {
    const past = memory.times[c.id], words = make('p');
    words.textContent = ms ? past.count > 1 ? `Best ${seconds(past.best)}, last five average ${seconds(mean(recent(c)))}.` : 'Your first time on this one.' : "It will come back soon.";
    answer.push(make('div', {}, make('strong', { textContent: c.title + (c.nick ? `, ${c.nick}` : '') }), make('code', { textContent: written(wayFrom(c, start)) }), words, make('a', { href: `#${c.route ?? c.id}`, textContent: 'Watch it' })));
  }
  $('drill-answer').replaceChildren(...answer);
  const practiced = cases.filter(c => recent(c).length).sort((a, b) => mean(recent(b)) - mean(recent(a)));
  $('drill-times').hidden = !practiced.length;
  $('drill-times').querySelector('tbody').replaceChildren(...practiced.map(c => make('tr', {}, make('td', {}, make('a', { href: `#${c.id}`, textContent: c.title })), ...[seconds(mean(recent(c))), seconds(memory.times[c.id].best), memory.times[c.id].count].map(value => make('td', { textContent: value })))));
}
function tick() { if (drill?.phase !== 'running') return; $('drill-time').textContent = seconds(performance.now() - drill.started); requestAnimationFrame(tick); }
function drillGo() {
  if (!drill?.moves || performance.now() - drill.at < 400) return; // The second half of a double press.
  drill.at = performance.now();
  if (drill.phase === 'done') return void deal();
  if (drill.phase === 'ready') { drill.phase = 'running'; showDrill(); drill.started = performance.now(); tick(); return; }
  drill.ms = performance.now() - drill.started; drill.phase = 'done'; const { id } = drill.c;
  memory.change(({ times, stuck }) => {
    const ms = Math.round(drill.ms), { last = [], best = ms, count = 0 } = times[id] ?? {};
    times[id] = { last: [...last, ms].slice(-5), best: Math.min(best, ms), count: count + 1 }; stuck.delete(id);
  });
  showDrill();
}

let showFinder;
function route() {
  const key = location.hash.slice(1), practicing = /^practice(-|$)/.test(key);
  const [id, angle] = key.replace(/^practice-/, '').split('@'), base = byId.get(id);
  const c = base && /^[0-3]{2}[RBL]?$/.test(angle) ? view(base, Number(angle[0]), Number(angle[1]), angle[2]) : base;
  const page = practicing ? 'practice' : c ? 'case' : ['learn', 'finder'].includes(key) ? key : 'browse';
  for (const main of document.querySelectorAll('main')) main.hidden = main.id !== page;
  player?.stop(); drill = undefined;
  if (page === 'finder') (showFinder ??= finder(cases, groups, $, make))();
  else if (practicing) { drillOnly = c; void deal(); }
  else if (c) { void showCase(c); if (c.setup) $('case-name').focus(); }
  else if (key === 'learn') $('path-first').replaceChildren(...FIRST.flatMap(([name, ids]) => [make('h3', { textContent: name }), make('ul', { className: 'cards wide' }, ...ids.map(id => card(byId.get(id), FOUR[id])))]));
  else { if (key in NOTES) set = key; browse(); }
  document.title = page === 'finder' ? 'Find my case' : practicing ? 'Practice cube algorithms' : c ? `${c.title}${c.nick ? ` (${c.nick})` : ''}: ways to solve it` : key === 'learn' ? 'Learn to solve a cube' : 'Cube algorithms: PLL and OLL';
  for (const link of document.querySelectorAll('.site nav a[href^="#"]')) if (link.hash === (practicing ? '#practice' : '#all') && key !== 'learn') link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  if (page !== 'finder' || !history.state?.focus) scrollTo(0, 0);
}
$('search').addEventListener('input', browse);
$('search').addEventListener('keydown', event => { if (event.key === 'Enter') document.querySelector('#groups a')?.click(); });
for (const tab of document.querySelectorAll('button[data-set]')) tab.onclick = () => { $('search').value = ''; location.hash = tab.dataset.set; set = tab.dataset.set; browse(); };
$('play').onclick = () => player.toggle(); $('previous').onclick = () => player.step(-1); $('next').onclick = () => player.step(1);
$('pace').oninput = () => { player.pace = [900, 560, 330, 190, 100][$('pace').value - 1]; };
$('copy').onclick = async () => { const text = written({ ...shownWay, b: (shownWay.b ?? 0) }); try { await navigator.clipboard.writeText(text); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Not allowed'; } setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500); };
$('order').onchange = () => { limit = 30; listWays(); }; $('more').onclick = () => { limit += 60; listWays(); };
$('learned').onchange = () => memory.change(({ known }) => { if ($('learned').checked) known.add(open.id); else known.delete(open.id); });
for (const button of document.querySelectorAll('[data-drill]')) button.onclick = () => { memory.change(saved => { saved.drill = button.dataset.drill; }); drill = undefined; $('drill-go').focus(); void deal(); };
$('drill-go').onclick = drillGo;
$('drill-help').onclick = () => { if (!drill?.moves) return; if (drill.phase === 'ready') drill.peek = !drill.peek; else { drill.phase = 'done'; memory.change(({ stuck }) => stuck.add(drill.c.id)); } showDrill(); $('drill-go').focus(); }; // Space then works the clock.
addEventListener('keydown', event => {
  if (event.target.closest?.('input, select')) return;
  if (event.key === '/' && !event.ctrlKey && !event.metaKey) { event.preventDefault(); if ($('browse').hidden) { location.hash = 'all'; route(); } $('search').select(); $('search').focus(); return; }
  if (!$('case').hidden && event.key === 'ArrowRight') player.step(1); else if (!$('case').hidden && event.key === 'ArrowLeft') player.step(-1);
  if (event.key !== ' ' || event.target.closest?.('button, a, summary, [role=button]')) return;
  if (!$('practice').hidden && !event.repeat) { event.preventDefault(); drillGo(); }
  if (!$('case').hidden) { event.preventDefault(); player.toggle(); }
});
// A link to a list shows that whole list. The browser's Back button keeps the search.
addEventListener('click', event => { const link = event.target.closest?.('a[href^="#"]'); if (link && link.hash.slice(1) in NOTES) { $('search').value = ''; if (link.hash === location.hash) browse(); } });
// Another tab saved something.
addEventListener('storage', () => { memory.load(); if (!$('browse').hidden) browse(); else if (!$('case').hidden) { $('learned').checked = memory.known.has(open.id); listWays(); } else if (drill?.moves) showDrill(); });
addEventListener('hashchange', route);
route();
