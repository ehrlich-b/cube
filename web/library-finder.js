import { COLORS, topView } from './library-cube.js';
import { colors, edges, match, patterns, piece, rim, strips } from './library-pattern.js';

const sides = ['back', 'right', 'front', 'left'];
// The front row and two more edges determine the entire colored rim.
const order = [21, 22, 23, 2, 14, ...rim];
const names = ['back', 'middle', 'front'], columns = ['left', 'middle', 'right'];
const cornerName = i => names[Math.floor(i / 5) - 1] + ' ' + columns[i % 5 - 1];
function position(i) {
  const x = i % 5, y = Math.floor(i / 5);
  if (y === 0 || y === 4) return `${sides[y / 2]} side, ${columns[x - 1]}`;
  if (x === 0 || x === 4) return `${x ? 'right' : 'left'} side, ${names[y - 1]}`;
  return `top, ${cornerName(i)}`;
}

const pairs = marks => sides.filter((_, i) => marks[strips[i][0]] === marks[strips[i][2]]);
export function clue({ kind, marks }) {
  const on = kind === 'PLL' ? pairs(marks) : sides.filter((_, i) => marks[edges[i]] === edges[i]);
  if (kind === 'PLL') {
    if (on.length === 4) return 'The corners match on all four sides.';
    return on.length ? `Look for matching corners on the ${on.join(' and ')}.` : 'No side has two matching corners.';
  }
  const corners = [6, 8, 16, 18].filter(i => marks[i] === i);
  const shape = on.length === 4 ? 'Yellow cross' : !on.length ? 'No yellow edges on top' : `Yellow edges at the ${on.join(' and ')}`;
  if (corners.length === 1) return `${shape}. Only the ${cornerName(corners[0])} corner faces up.`;
  return `${shape}. ${corners.length || 'No'} corners face up.`;
}

// Group by features that are visible before you know which pieces swap.
function pictures(kind, found, groups) {
  return kind === 'PLL'
    ? [[4, 'Matching corners on every side'], [1, 'One side with matching corners'], [0, 'No matching corners']]
      .map(([count, title]) => [title, [...found.values()].filter(v => pairs(v.marks).length === count)])
    : groups.OLL.map(([label, ids]) => [label, ids.map(id => found.get(id)).filter(Boolean)]);
}

export function finder(cases, groups, $, make) {
  const catalog = {}, cells = new Map(), shortcuts = new Map();
  const blank = kind => ({ kind, marks: {}, active: 0, shape: '', only: '' });
  let state = blank('OLL'), undo = [], limit = 12;
  const pressed = (button, on) => button.setAttribute('aria-pressed', String(on));
  function change(next, open = true) {
    undo.push(state);
    if (undo.length > 50) undo.shift();
    state = next;
    limit = 12;
    render(open);
  }
  function color(face) {
    const next = { ...state };
    if (state.active) next.marks = { ...state.marks, [state.active]: face };
    else next.front = face;
    next.active = order.find(i => !next.marks[i]) ?? 21;
    change(next);
  }
  function tap(i) {
    if (state.kind === 'PLL') {
      state = { ...state, active: i };
      render();
    } else {
      const marks = { ...state.marks }, key = piece(i);
      if (marks[key] === i) delete marks[key];
      else marks[key] = i;
      change({ ...state, marks });
    }
  }

  for (let i = 1; i < 24; i++) {
    if (i === 4 || i === 20) continue;
    const cell = make('button', { id: `tile-${i}`, onclick: () => tap(i) });
    cell.style.gridArea = `${Math.floor(i / 5) + 1} / ${i % 5 + 1}`;
    cells.set(i, cell);
    $('board').append(cell);
  }
  $('board').onkeydown = event => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: 5, ArrowUp: -5 }[event.key];
    if (!step) return;
    event.preventDefault();
    let i = Number(event.target.id.slice(5));
    do {
      if (step === 1 && i % 5 === 4 || step === -1 && i % 5 === 0) return;
      i += step;
    } while (cells.get(i)?.disabled);
    cells.get(i)?.focus();
  };

  for (const mask of [0, 5, 10, 15, 9, 3, 12, 6]) {
    const top = edges.filter((_, i) => mask & 1 << i);
    const marks = Object.fromEntries(edges.map(i => [i, top.includes(i) ? i : i + (i - 12)]));
    const label = sides.filter((_, i) => top.includes(edges[i])).join(' and ') || 'none';
    const button = make('button', { title: `Yellow edges on top: ${label}`, onclick: () => change({ ...state, marks: { ...state.marks, ...marks } }) });
    for (const i of [6, 7, 8, 11, 12, 13, 16, 17, 18]) button.append(make('i', { className: i === 12 || top.includes(i) ? 'yellow' : '' }));
    button.setAttribute('aria-label', button.title);
    shortcuts.set(button, marks);
    $('shapes').append(button);
  }
  for (const [face, name] of Object.entries(colors)) {
    const button = make('button', { textContent: name, onclick: () => color(face) });
    button.style.setProperty('--swatch', COLORS[face]);
    $('palette').append(button);
  }
  for (const button of $('modes').children) button.onclick = () => {
    if (button.dataset.kind !== state.kind) change(blank(button.dataset.kind));
  };
  $('undo').onclick = () => { state = undo.pop(); render(); };
  $('clear').onclick = () => change(blank(state.kind), false);
  $('jump').onclick = () => { $('total').focus(); $('total').scrollIntoView(); };
  $('shape').onchange = () => change({ ...state, shape: $('shape').value });
  $('center').onclick = () => { state = { ...state, active: 0 }; render(); };
  $('expand').onclick = () => {
    const count = $('pictures').querySelectorAll('a').length;
    limit += 12;
    render();
    $('pictures').querySelectorAll('a')[count]?.focus();
  };

  function render(open = false) {
    const { kind, marks, active, front, shape, only } = state, pll = kind === 'PLL';
    const views = catalog[pll ? front ?? 'F' : kind] ??= patterns(cases, kind, front);
    // A chosen picture names the case. Its angle still has to match the cube.
    const { cases: found, matches, nearest, errors } = match(only ? views.filter(v => v.id === only) : views, marks);
    const invalid = !matches.length;
    const available = pictures(kind, found, groups).filter(([name, list]) => list.length || name === shape);
    const selected = available.filter(([name]) => !shape || name === shape);
    const ids = new Set(selected.flatMap(([, list]) => list.map(v => v.id)));
    const choices = shape ? matches.filter(v => ids.has(v.id) || !v.id) : matches;
    history.replaceState({ state, undo, limit, focus: document.activeElement.id }, '');
    // One name can still fit several angles. Include the finished cube
    // until a sticker rules it out, too.
    if (open && choices.length === 1) {
      if (choices[0].id) { location.hash = choices[0].route; return; }
      if (!pll && !shape) { change(blank('PLL')); return; }
    }
    for (const b of $('modes').children) pressed(b, b.dataset.kind === kind);
    $('undo').disabled = !undo.length;
    $('clear').disabled = !shape && !only && !front && !Object.keys(marks).length;
    $('shortcuts').hidden = pll;
    $('palette').hidden = !pll;
    $('center').hidden = !pll;
    $('center').disabled = !front;
    $('center').textContent = front ? `Center · ${colors[front]}` : 'Center color';
    pressed($('center'), !active);
    $('guide').textContent = edges.every(i => marks[i]) ? 'Now tap the yellow sticker on each corner.' : 'Tap yellow stickers on top or on the sides.';
    if (pll) $('guide').textContent = active
      ? `Pick the color at the ring (${position(active)}). Tap a side sticker to edit it.`
      : 'Pick the front center color. It’s just below the top row.';
    for (const [i, cell] of cells) {
      const side = rim.includes(i), key = pll ? i : piece(i);
      const fixed = i === 12 || pll && !side;
      cell.disabled = fixed || pll && !front;
      const face = fixed || !pll && marks[key] === i ? 'U' : pll && marks[i];
      cell.style.backgroundColor = COLORS[face] || (marks[key] ? '#a1abb7' : '');
      cell.className = [side && 'side', pll && active === i && 'current', invalid && !only && errors[0] === key && (pll || face) && 'wrong'].filter(Boolean).join(' ');
      cell.setAttribute('aria-label', position(i) + (pll ? ', ' + (colors[face] || (fixed ? 'yellow' : 'unmarked')) : ', yellow'));
      pressed(cell, pll ? active === i : !!face);
    }
    for (const [button, edgeMarks] of shortcuts) pressed(button, edges.every(i => marks[i] === edgeMarks[i]));

    const finished = choices.some(v => !v.id);
    const ambiguous = ids.size === 1 && !finished && choices.length > 1;
    if (ids.size === 1 && finished) $('guide').textContent += ' Check one more sticker to rule out a finished cube.';
    if (ambiguous && !pll) {
      const [first] = choices;
      const key = Object.keys(first.marks).map(Number).find(i => choices.some(v => v.marks[i] !== first.marks[i]));
      const where = edges.includes(key) ? sides[edges.indexOf(key)] + ' edge' : cornerName(key) + ' corner';
      $('guide').textContent = `${first.title} fits more than one way. Mark yellow on the ${where}.`;
    }
    $('guide').hidden = !ids.size;
    $('repair').replaceChildren();
    if (invalid && only) {
      $('repair').append(`${nearest.title} never looks like that.`, make('button', { textContent: 'Show all cases', onclick: () => change({ ...state, only: '' }) }));
    } else if (invalid) {
      const key = errors[0], value = nearest.marks[key];
      const fix = pll ? `Try ${colors[value].toLowerCase()} on the ${position(key)}` : `Move yellow to the ${position(value)}`;
      $('repair').append('That pattern is impossible. Check the outlined sticker.', make('button', { textContent: fix, onclick: () => change({ ...state, marks: { ...marks, [key]: value } }) }));
    } else if (shape && !ids.size) {
      $('repair').append('No matches in this shape.', make('button', { textContent: 'Show all shapes', onclick: () => change({ ...state, shape: '' }) }));
    } else if (!found.size) {
      $('repair').textContent = pll ? 'The sides are solid. Turn the top until the colors line up.' : 'The top is yellow. Choose “Top is all yellow” to match the sides.';
    }
    renderPictures(available, ambiguous ? [['Choose the picture that looks like your cube', choices]] : selected, ids.size, ambiguous ? [] : matches);
  }

  // One name can fit several angles, and the moves only work from yours.
  // Such a card leads to its angles. The angles themselves are all shown.
  function renderPictures(available, selected, total, matches) {
    const { kind, shape } = state;
    const select = $('shape');
    // A rim alone cannot determine the final turn. Wait for the center
    // before offering picture links, just as for sticker entry.
    const needsCenter = kind === 'PLL' && !state.front;
    $('matches').hidden = needsCenter;
    select.replaceChildren(new Option('All shapes', ''), ...available.map(([name]) => new Option(name)));
    select.value = shape;
    select.hidden = !shape && available.length < 2;
    $('total').textContent = total === 1 ? '1 match' : `${total} matches`;
    $('jump').textContent = $('total').textContent + ' ↓';
    $('jump').hidden = !total || needsCenter;
    $('pictures').replaceChildren();
    if (needsCenter) return;
    let left = matches.length ? limit : Infinity;
    for (const [name, list] of selected) {
      if (left <= 0 || !list.length) break;
      const cards = list.slice(0, left).map(v => {
        const picture = make('span', { innerHTML: topView(v.start, kind) });
        const link = make('a', { href: '#' + v.route }, picture, make('strong', { textContent: v.title }));
        if (v.nick) link.append(make('span', { textContent: v.nick }));
        if (matches.filter(m => m.id === v.id).length > 1) link.onclick = event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          change({ ...state, only: v.id, shape: '' });
          $('jump').onclick();
        };
        return make('li', {}, link);
      });
      $('pictures').append(make('h3', { textContent: name }), make('ul', { className: 'cards' }, ...cards));
      left -= cards.length;
    }
    $('expand').hidden = total <= limit;
    if (total > limit) $('expand').textContent = `+${total - limit} more`;
  }
  return () => {
    const saved = history.state;
    if (saved?.state) ({ state, undo, limit } = saved);
    render();
    $(saved?.focus)?.focus();
  };
}
