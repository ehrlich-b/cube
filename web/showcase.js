import { practiceMix } from './puzzle-adapter.js';
import { examples, timings, machine } from './showcase-data.js';
// Existing shared links belonged to the explorer; keep their complete fragment.
function openSessionLink() {
  if (!location.hash || location.hash === '#library') return;
  const explorer = new URL(document.querySelector('.explore').href);
  explorer.hash = location.hash;
  location.replace(explorer.href);
}
openSessionLink();
addEventListener('hashchange', openSessionLink);
const $ = id => document.getElementById(id);
$('examples').textContent = examples.map(example => `$ ${example}`).join('\n');
$('timing-machine').textContent = `${machine.cores} cores · ${machine.memoryGiB} GiB RAM`;
for (const row of timings) {
  const tr = document.createElement('tr');
  for (const value of [`${row.size} × ${row.size}`, row.moves, `${row.ms} ms`]) { const td = document.createElement('td'); td.textContent = value; tr.append(td); }
  $('timings').append(tr);
}
const colors = { W:'#fffcef', Y:'#f3d45d', R:'#e7604c', O:'#f3a44d', B:'#6aa7db', G:'#81c388' };
let state, busy = true, id = 0, worker;
function render(next) {
  state = next;
  for (const face of document.querySelectorAll('[data-face]')) {
    face.style.gridTemplateColumns = `repeat(${next.size}, 1fr)`;
    face.replaceChildren(...next.faces[face.dataset.face].map(color => { const tile = document.createElement('span'); tile.style.background = colors[color]; return tile; }));
  }
  $('state').textContent = next.solved ? 'Solved' : 'Mixed';
  $('cube').dataset.solved = String(next.solved);
}
function lock(value) { busy = value; for (const name of ['size','scramble','solve']) $(name).disabled = value; }
function request(request) {
  return new Promise((resolve, reject) => {
    const job = ++id, timer = setTimeout(() => reject(new Error('Solver timed out')), 120000);
    worker.onmessage = ({data}) => {
      if (data.id !== job || data.type) return;
      clearTimeout(timer); data.ok ? resolve(data.data) : reject(new Error(data.error));
    };
    worker.onerror = event => { event.preventDefault(); clearTimeout(timer); reject(new Error('Solver unavailable')); };
    worker.postMessage({id:job, request});
  });
}
async function mix() {
  const size = Number($('size').value);
  const moves = practiceMix(String(Date.now()) + Math.random(), size).join(' ');
  render((await request({op:'state', size, moves})).state);
  $('moves').textContent = $('time').textContent = '—'; $('status').textContent = 'Ready to solve';
}
async function solve() {
  $('status').textContent = 'Solving…';
  const result = await request({op:'solve', cfen:state.cfen, method:state.size === 3 ? 'kociemba' : 'reduction'});
  $('moves').textContent = result.moves.length; $('time').textContent = `${Math.round(result.computedMs)} ms`;
  render(result.state); $('status').textContent = 'Solved';
}
async function run(action) { if (busy) return; lock(true); try { await action(); } catch (error) { $('status').textContent = error.message; } finally { lock(false); } }
$('scramble').onclick = () => run(mix);
$('solve').onclick = () => run(solve);
$('size').onchange = () => run(mix);
// Two frames give the browser an opportunity to paint before loading any solver data.
requestAnimationFrame(() => requestAnimationFrame(async () => {
  try { worker = new Worker(new URL('./worker.js', import.meta.url), {type:'module'}); await mix(); await solve(); }
  catch (error) { $('status').textContent = error.message; }
  finally { lock(false); }
}));
