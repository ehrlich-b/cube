// A 3×3 cube small enough to live in the page: turns, pictures of the last layer,
// and a canvas that shows each turn moving.
const LAYERS = {
  R: [0, 1, [1]], L: [0, -1, [-1]], M: [0, -1, [0]], r: [0, 1, [0, 1]], l: [0, -1, [-1, 0]], x: [0, 1, [-1, 0, 1]],
  U: [1, 1, [1]], D: [1, -1, [-1]], E: [1, -1, [0]], u: [1, 1, [0, 1]], d: [1, -1, [-1, 0]], y: [1, 1, [-1, 0, 1]],
  F: [2, 1, [1]], B: [2, -1, [-1]], S: [2, 1, [0]], f: [2, 1, [0, 1]], b: [2, -1, [-1, 0]], z: [2, 1, [-1, 0, 1]],
};
const FACES = { U: [0, 1, 0], D: [0, -1, 0], R: [1, 0, 0], L: [-1, 0, 0], F: [0, 0, 1], B: [0, 0, -1] };
export const COLORS = { U: '#ffd91a', D: '#ffffff', R: '#d8303a', L: '#ff8420', F: '#2468e0', B: '#1fa452' };
const QUIET = '#8f959b';
const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** A quarter turn clockwise, seen from the positive end of the axis. */
function rotate(v, axis) {
  const a = (axis + 1) % 3, b = (axis + 2) % 3, w = [...v];
  w[a] = v[b]; w[b] = -v[a] || 0;
  return w;
}

export function parse(text) {
  return text.trim().split(/\s+/).filter(Boolean).map(token => {
    const match = /^([RLUDFBMESxyzrludfb])(w?)(2?)('?)$/.exec(token.replace('’', "'"));
    if (!match) throw Error(`Can't read the move ${token}`);
    const letter = match[2] ? match[1].toLowerCase() : match[1], [axis, sign, slices] = LAYERS[letter];
    const quarters = match[3] ? 2 : match[4] ? -1 : 1;
    return { name: letter + (match[3] || match[4]), axis, slices, quarters: quarters * sign };
  });
}
export const invert = moves => moves.toReversed().map(move => ({ ...move, quarters: -move.quarters,
  name: /2$/.test(move.name) ? move.name : move.name.endsWith("'") ? move.name.slice(0, -1) : `${move.name}'` }));

export function solved() {
  const stickers = [];
  for (const [face, n] of Object.entries(FACES)) for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
    const axis = n.findIndex(Boolean), p = [...n]; p[(axis + 1) % 3] = a; p[(axis + 2) % 3] = b;
    stickers.push({ face, home: p, p, n });
  }
  return stickers;
}
export function apply(stickers, moves) {
  for (const { axis, slices, quarters } of moves) stickers = stickers.map(sticker => {
    if (!slices.includes(sticker.p[axis])) return sticker;
    let { p, n } = sticker;
    for (let i = (quarters + 4) % 4; i > 0; i--) { p = rotate(p, axis); n = rotate(n, axis); }
    return { ...sticker, p, n };
  });
  return stickers;
}
/** Turns that lead from a solved cube to the case these moves solve, with the top turned to any side. */
export const scramble = (moves, first, last) => [...TOP[first], ...invert(moves), ...TOP[last]];
export const isSolved = stickers => Object.values(FACES).every(n => new Set(stickers.filter(s => same(s.n, n)).map(s => s.face)).size === 1);
/** First two layers solved, and yellow on top. */
export const isOriented = stickers => stickers.every(s => s.home[1] === 1 ? s.face !== 'U' || s.n[1] === 1 : same(s.p, s.home) && same(s.n, s.home.map((v, i) => FACES[s.face][i] && v)));

export const TOP = [0, 1, 2, -1].map(quarters => quarters ? [{ name: ['', 'U', 'U2'][quarters] || "U'", axis: 1, slices: [1], quarters }] : []);
/** The turns of the top that finish the cube, or undefined. */
export const finish = stickers => TOP.find(top => isSolved(apply(stickers, top)));

/** Last-layer places, going round from the front left. Each lists its stickers: up, then the sides. */
export const PLACES = [[-1, 1, 1], [0, 1, 1], [1, 1, 1], [1, 1, 0], [1, 1, -1], [0, 1, -1], [-1, 1, -1], [-1, 1, 0]].map(p =>
  ({ p, sides: [[0, 1, 0], ...['F', 'R', 'B', 'L'].map(f => FACES[f]).filter(n => n.some((v, i) => v && v === p[i]))] }));
/** For each place, which of its stickers is yellow. */
export const yellows = stickers => PLACES.map(({ p, sides }) => sides.findIndex(n => stickers.find(s => same(s.p, p) && same(s.n, n)).face === 'U'));

const round = v => Math.round(v * 10) / 10;
/** Where each sticker of the top view goes: three by three, with a thin strip on each side. */
export function square(p, n) {
  const x = 34 + p[0] * 24, y = 34 + p[2] * 24;
  if (n[1]) return [x + 5, y + 5, 22, 22];
  if (n[0]) return [n[0] > 0 ? 88 : 1, y + 5, 7, 22];
  return [x + 5, n[2] > 0 ? 88 : 1, 22, 7];
}
export function topView(stickers, kind) {
  let out = '';
  for (const { p, n, face } of stickers) if (p[1] === 1) {
    const [x, y, w, h] = square(p, n), corner = p[0] !== 0 && p[2] !== 0;
    // Four-look steps care about edges or corners only.
    const color = kind === 'edges' && corner ? (n[1] ? '#eceef0' : '') : kind === 'corners' && !corner && !n[1] ? '#dfe3e6' : kind !== 'PLL' && kind !== 'flat' && kind !== 'corners' && face !== 'U' ? (n[1] ? '#c9cdd1' : '') : COLORS[face];
    if (color) out += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.5" fill="${color}"/>`;
  }
  if (kind === 'PLL' || kind === 'corners') out += arrows(stickers, kind === 'corners');
  return `<svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true">${out}</svg>`;
}
/** Which pieces move where, after the turn of the top that leaves the most in place. */
export function cycles(stickers) {
  let best;
  for (const top of TOP) {
    const pieces = new Map(apply(stickers, top).filter(s => s.face === 'U').map(s => [s.p.join(), s.home.join()]));
    const moved = [...pieces].filter(([at, home]) => at !== home);
    if (!best || moved.length < best.length) best = Object.assign(moved, { top });
  }
  const back = best.top.map(move => ({ ...move, quarters: -move.quarters }));
  return best.map(([at, home]) => {
    const place = point => apply([{ p: point, n: [0, 1, 0] }], back)[0].p;
    return { from: place(at.split(',').map(Number)), to: place(home.split(',').map(Number)), edge: at.split(',').some(v => v === '0') };
  });
}
function arrows(stickers, corners) {
  const moved = cycles(stickers).filter(({ edge }) => !corners || !edge), key = v => v.join();
  return moved.map(({ from, to, edge }) => {
    const both = moved.some(other => key(other.from) === key(to) && key(other.to) === key(from));
    if (both && key(from) > key(to)) return '';
    const a = [50 + from[0] * 24, 50 + from[2] * 24], b = [50 + to[0] * 24, 50 + to[2] * 24], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u = [(b[0] - a[0]) / length, (b[1] - a[1]) / length], head = (at, s) => `M${round(at[0] - s * u[0] * 6 - u[1] * 3.6)} ${round(at[1] - s * u[1] * 6 + u[0] * 3.6)}L${round(at[0])} ${round(at[1])}L${round(at[0] - s * u[0] * 6 + u[1] * 3.6)} ${round(at[1] - s * u[1] * 6 - u[0] * 3.6)}`;
    const p = [a[0] + u[0] * 3, a[1] + u[1] * 3], q = [b[0] - u[0] * 3, b[1] - u[1] * 3];
    return `<path d="M${p.map(round).join(' ')}L${q.map(round).join(' ')}${head(q, 1)}${both ? head(p, -1) : ''}" fill="none" stroke="#14181c" stroke-width="${edge ? 2 : 2.4}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join('');
}

const turned = (v, axis, angle) => {
  const a = (axis + 1) % 3, b = (axis + 2) % 3, c = Math.cos(angle), s = Math.sin(angle), w = [...v];
  w[a] = v[a] * c + v[b] * s; w[b] = v[b] * c - v[a] * s;
  return w;
};
const shade = (hex, light) => `rgb(${[1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * light)).join(' ')})`;

/** Plays turns on a canvas. Drag it to look from another side. */
export class Player {
  moves = []; index = 0; playing = false; pace = 330;
  #states = []; #frame = 0; #turn; #target; #yaw = -.6; #pitch = .56; #kind = 'PLL';
  constructor(canvas, changed) {
    this.canvas = canvas; this.changed = changed; this.context = canvas.getContext('2d');
    let drag;
    canvas.addEventListener('pointerdown', event => { drag = [event.clientX, event.clientY]; canvas.setPointerCapture(event.pointerId); });
    canvas.addEventListener('pointermove', event => {
      if (!drag) return;
      this.#yaw += (event.clientX - drag[0]) * .009; this.#pitch = Math.max(-1.3, Math.min(1.3, this.#pitch + (event.clientY - drag[1]) * .009));
      drag = [event.clientX, event.clientY]; this.draw();
    });
    for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { drag = undefined; });
    canvas.addEventListener('dblclick', () => this.resetView());
    new ResizeObserver(() => this.draw()).observe(canvas);
  }
  resetView() { this.#yaw = -.6; this.#pitch = .56; this.draw(); }
  get state() { return this.#states[this.index]; }
  load(start, moves, kind, slot) {
    if (kind === 'F2L') {
      const x = [1, -1, -1, 1][slot], z = [1, 1, -1, -1][slot];
      this.#yaw = x * (z === 1 ? -.65 : .65 - Math.PI);
      this.#pitch = .56;
    } else if (this.#kind === 'F2L') this.#yaw = -.6;
    this.stop(); this.moves = moves; this.#kind = kind; this.index = 0;
    this.#states = [start]; for (const move of moves) this.#states.push(apply(this.#states.at(-1), [move]));
    this.draw(); this.changed();
  }
  stop() { cancelAnimationFrame(this.#frame); this.#turn = this.#target = undefined; this.playing = false; }
  seek(index) { this.stop(); this.index = Math.max(0, Math.min(this.moves.length, index)); this.draw(); this.changed(); }
  toggle() {
    if (this.playing) { this.seek(this.index); return; }
    if (this.index === this.moves.length) this.seek(0);
    this.playing = true; this.changed(); this.#next(1);
  }
  /** A tap during a turn finishes that turn and starts the next. */
  step(direction) { this.seek(this.#target ?? this.index); this.#next(direction); }
  #next(direction) {
    const from = this.index, move = this.moves[direction > 0 ? from : from - 1];
    if (!move) { this.playing = false; this.changed(); return; }
    this.#target = from + direction;
    const land = () => { this.index = from + direction; this.#turn = this.#target = undefined; this.draw(); if (this.playing) this.#next(1); this.changed(); };
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches, length = this.pace * (Math.abs(move.quarters) === 2 ? 1.5 : 1), start = performance.now();
    if (still && !this.playing) { land(); return; }
    const tick = now => {
      const t = Math.min(1, (now - start) / length), eased = still ? 0 : t * t * (3 - 2 * t);
      if (t === 1) { land(); return; }
      this.#turn = { move, angle: move.quarters * Math.PI / 2 * (direction > 0 ? eased : 1 - eased), state: this.#states[direction > 0 ? from : from - 1] };
      this.draw(); this.#frame = requestAnimationFrame(tick);
    };
    this.#frame = requestAnimationFrame(tick);
  }
  draw() {
    const { canvas, context } = this, density = Math.min(devicePixelRatio || 1, 2), width = canvas.clientWidth * density, height = canvas.clientHeight * density;
    if (!width || !this.#states.length) return;
    if (canvas.width !== Math.round(width) || canvas.height !== Math.round(height)) { canvas.width = Math.round(width); canvas.height = Math.round(height); }
    context.clearRect(0, 0, canvas.width, canvas.height);
    const turn = this.#turn, state = turn?.state ?? this.state, far = 17;
    const look = v => turned(turned(v, 1, -this.#yaw), 0, -this.#pitch), eye = turned(turned([0, 0, far], 0, this.#pitch), 1, this.#yaw);
    const size = Math.min(width, height) * 3.3, project = v => { const [x, y, z] = look(v), s = size / (far - z); return [width / 2 + x * s, height / 2 - y * s]; };
    const cells = new Map();
    for (const sticker of state) { const key = sticker.p.join(); if (!cells.has(key)) cells.set(key, { p: sticker.p, stickers: [] }); cells.get(key).stickers.push(sticker); }
    const axis = turn?.move.axis ?? 0, slabs = [-1, 0, 1].sort((a, b) => Math.abs(b - eye[axis]) - Math.abs(a - eye[axis]));
    for (const slab of slabs) {
      const spin = turn?.move.slices.includes(slab) ? v => turned(v, axis, turn.angle) : v => v;
      const pieces = [...cells.values()].filter(cell => cell.p[axis] === slab).map(cell => { const c = spin(cell.p); return { ...cell, distance: Math.hypot(c[0] - eye[0], c[1] - eye[1], c[2] - eye[2]) }; });
      pieces.sort((a, b) => b.distance - a.distance);
      for (const { p, stickers } of pieces) for (const n of Object.values(FACES)) {
        const middle = p.map((v, i) => v + n[i] * .5), out = spin(n), at = spin(middle);
        if (out.reduce((sum, v, i) => sum + v * (eye[i] - at[i]), 0) <= 0) continue;
        const flat = n.findIndex(Boolean), a = (flat + 1) % 3, b = (flat + 2) % 3;
        const corner = (u, v, r) => { const q = [...middle]; q[a] += u * r; q[b] += v * r; return project(spin(q)); };
        const light = .8 + .2 * Math.max(0, look(out)[1]) + .06 * look(out)[2];
        this.#patch([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => corner(u, v, .5)), 0, '#16191d');
        const sticker = stickers.find(s => same(s.n, n));
        if (sticker) this.#patch([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => corner(u, v, .435)), .2, shade(this.#color(sticker), Math.min(1, light)));
        if (sticker) this.over?.(sticker, corner, context, width);
      }
    }
  }
  #color({ face, home }) {
    if (this.quiet?.(home)) return QUIET;
    const muted = this.#kind === 'F2L' || this.#kind === 'OLL' && face !== 'U';
    return muted && home[1] === 1 ? QUIET : COLORS[face];
  }
  #patch(points, bend, color) {
    const { context } = this, mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    context.beginPath();
    points.forEach((point, i) => {
      const before = mix(point, points[(i + 3) % 4], bend), after = mix(point, points[(i + 1) % 4], bend);
      if (i) context.lineTo(...before); else context.moveTo(...before);
      context.quadraticCurveTo(...point, ...after);
    });
    context.closePath(); context.fillStyle = color; context.fill();
    if (!bend) { context.strokeStyle = color; context.lineWidth = 1; context.stroke(); }
  }
}
