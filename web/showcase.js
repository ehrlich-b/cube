import { createReceiptView, validateReceipt, sourceAssetID } from './solve-receipt.js';
import { createShowcaseCompare } from './showcase-compare.js';
import { createShowcaseInspector } from './showcase-inspector.js';
import { createDemoOwnership } from './showcase-demo.js';
import { PuzzleAdapter, practiceMix } from './puzzle-adapter.js';
import { examples, timings, machine } from './showcase-data.js';
// Existing shared links belonged to the explorer; keep their complete fragment.
function openSessionLink() {
  if (!location.hash || ['#library', '#engine-showcase'].includes(location.hash)) return;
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
const adapter = new PuzzleAdapter();
const receiptView = createReceiptView($('run-receipt'), {moves:$('moves'),time:$('time')});
let receipt = null;
function clearReceipt(message) { receipt = null; inspector.clear(); receiptView.clear(message); comparison.refresh(); }
let state, history = [], revision = 0, id = 0, worker, job;
let manualActive = false;
const manualQueue = [];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const canceled = () => Object.assign(new Error('Cube changed'), {name:'AbortError'});
function invalidateInput() {
  revision++;
  clearReceipt();
  job?.cancel();
  worker?.terminate(); worker = null;
}
const demo = createDemoOwnership({
  cancel: invalidateInput, reducedMotion: motion.matches, hidden: document.hidden,
  changed: ({state: owner, playing, completed}) => {
    document.body.dataset.demoState = owner;
    $('demo-control').textContent = owner === 'user' || owner === 'failed' || completed ? 'Replay demo' : playing ? 'Take control' : 'Play demo';
  },
});
const inspector = createShowcaseInspector($('solve-inspector'), {
  decode: cfen => receiptStates.get(cfen), display: displayCube, current: () => state,
  canInspect: () => !!state && !manualActive && !demo.snapshot().playing && !job,
  changed: inspecting => {
    $('status').textContent = inspecting ? `Inspecting ${inspecting}` : state.solved ? 'Solved' : 'Ready to solve';
  },
});
const receiptStates = new Map();
const comparison = createShowcaseCompare($('method-compare'), {
  currentReceipt: () => receipt,
  available: () => !!state && state.size === 3 && !manualActive && !job && !demo.snapshot().playing,
  canSelect: () => !!state && state.size === 3 && !manualActive && !job && !demo.snapshot().playing,
  select: async row => {
    demo.take(); invalidateInput();
    render(row.frames[0], null, true);
    receipt = row.receipt; receiptView.show(receipt);
    receiptStates.clear(); receiptStates.set(receipt.initialCFEN,row.frames[0]); receiptStates.set(receipt.resultingCFEN,row.frames.at(-1));
    inspector.show(receipt);
    $('status').textContent = `${row.label} result selected`;
    $('solve-inspector').querySelector('[data-inspect-before]').focus();
  },
});
function render(next, move = null, reset = false) {
  state = next; adapter.commit(next);
  if (reset) history = [{cfen:next.cfen, move:null}];
  else history.push({cfen:next.cfen, move});
  displayCube(next);
  inspector.refresh(); comparison.refresh();
}
function displayCube(next) {
  for (const face of document.querySelectorAll('#cube [data-face]')) {
    face.style.gridTemplateColumns = `repeat(${next.size}, 1fr)`;
    face.replaceChildren(...next.faces[face.dataset.face].map(color => { const tile = document.createElement('span'); tile.style.background = colors[color]; return tile; }));
  }
  $('state').textContent = next.solved ? 'Solved' : 'Mixed';
  $('cube').dataset.solved = String(next.solved);
}
function lock(value) { for (const name of ['size','scramble','solve']) $(name).disabled = value; }
function request(request) {
  const inputRevision = revision, requestedRevision = adapter.revision, requestID = ++id;
  worker ??= new Worker(new URL('./worker.js', import.meta.url), {type:'module'});
  const activeWorker = worker;
  return new Promise((resolve, reject) => {
    let finished = false;
    const finish = (error, result) => {
      if (finished) return;
      finished = true; clearTimeout(timer);
      activeWorker.onmessage = activeWorker.onerror = activeWorker.onmessageerror = null;
      job = null;
      if (!error && (revision !== inputRevision || !adapter.accepts(requestedRevision))) error = canceled();
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => { finish(new Error('Solver timed out')); activeWorker.terminate(); if (worker === activeWorker) worker = null; }, 120000);
    job = {cancel:() => finish(canceled())};
    activeWorker.onmessage = ({data}) => {
      if (finished || data.id !== requestID || revision !== inputRevision || data.type) return;
      if (data.revision !== inputRevision || data.sourceAssetID !== sourceAssetID) { finish(new Error('This solve came from a different engine or cube revision. Solve again.')); return; }
      finish(data.ok ? null : new Error(data.error), data.data);
    };
    activeWorker.onerror = event => { event.preventDefault(); finish(new Error('Solver unavailable')); activeWorker.terminate(); if (worker === activeWorker) worker = null; };
    activeWorker.onmessageerror = () => finish(new Error('Solver unavailable'));
    try { activeWorker.postMessage({id:requestID, revision:inputRevision, request}); }
    catch (error) { finish(error); }
  });
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function playback(frames, moves, ticket) {
  for (const [index, frame] of frames.entries()) {
    await delay(motion.matches ? 0 : 160);
    // A frame computed before takeover must never commit after it.
    if (!demo.accepts(ticket)) return false;
    render(frame, moves[index]);
  }
  return true;
}
async function startDemo(ticket = demo.ticket()) {
  try {
    const initial = await request({op:'state', size:Number($('size').value)});
    if (!demo.accepts(ticket)) return;
    render(initial.state, null, true);
    demo.ready(ticket);
    clearReceipt();
    if (!demo.snapshot().playing) { $('status').textContent = 'Demo ready'; return; }
    const moves = ['R', 'U', 'F2', 'L'];
    const mixed = await request({op:'sequence', cfen:state.cfen, moves:moves.join(' ')});
    if (!demo.accepts(ticket)) return;
    $('status').textContent = 'Mixing…';
    if (!await playback(mixed.frames, moves, ticket)) return;
    $('status').textContent = 'Solving…';
    const {result, solution} = await verifiedSolve();
    if (!demo.accepts(ticket)) return;
    $('status').textContent = 'Playing solution…';
    if (!await playback(solution.frames, result.moves, ticket)) return;
    $('status').textContent = 'Solved'; demo.complete(ticket); inspector.refresh(); comparison.refresh();
  } catch (error) {
    if (error.name === 'AbortError' || !demo.accepts(ticket)) return;
    $('status').textContent = error.message; demo.fail(ticket); clearReceipt('Solve unavailable');
  }
}
async function userAction(action) {
  demo.take();
  if (manualQueue.length >= 32) return;
  manualQueue.push(action);
  if (manualActive) return;
  manualActive = true; lock(true);
  try {
    while (manualQueue.length) {
      const next = manualQueue.shift();
      try {
        if (!state) render((await request({op:'state',size:Number($('size').value)})).state, null, true);
        clearReceipt();
        await next?.();
        $('status').textContent = state.solved ? 'Solved' : 'Ready to solve';
      } catch (error) { if (error.name !== 'AbortError') {clearReceipt('Solve unavailable'); $('status').textContent = error.message;} }
    }
  } finally { manualActive = false; lock(false); inspector.refresh(); comparison.refresh(); }
}
async function mix() {
  const size = Number($('size').value);
  const moves = practiceMix(String(Date.now()) + Math.random(), size).join(' ');
  const resized = size !== state.size;
  const result = await request({op:'state', size, ...(!resized ? {cfen:state.cfen} : {}), moves});
  render(result.state, 'Scramble', resized);
  clearReceipt();
}
async function verifiedSolve() {
  clearReceipt('Solving…');
  const initialCFEN = state.cfen, size = state.size, inputRevision = revision;
  const method = size === 3 ? 'kociemba' : 'reduction';
  const result = await request({op:'solve', cfen:initialCFEN, method});
  const solution = {frames:[]};
  let replay = (await request({op:'state',cfen:initialCFEN})).state;
  receiptStates.clear(); receiptStates.set(initialCFEN, replay);
  for (let index = 0; index < result.moves.length; index += 32) {
    const batch = await request({op:'sequence', cfen:replay.cfen, moves:result.moves.slice(index,index+32).join(' ')});
    solution.frames.push(...batch.frames);
    replay = batch.frames.at(-1);
  }
  if (result.state.cfen !== replay.cfen || !result.state.solved) throw new Error('This solve did not replay to solved.');
  receipt = validateReceipt(result.receipt,{initialCFEN,size,method,revision:inputRevision,moves:result.moves,replay});
  receiptView.show(receipt);
  receiptStates.set(receipt.resultingCFEN, replay); inspector.show(receipt);
  return {result,solution};
}
async function solve() {
  $('status').textContent = 'Solving…';
  const {result} = await verifiedSolve();
  render(result.state, 'Solve');
}
const manualTurn = token => userAction(async () => render((await request({op:'twist',cfen:state.cfen,moves:token})).state, token));
$('scramble').onclick = () => userAction(mix);
$('solve').onclick = () => userAction(solve);
$('size').onchange = () => userAction(mix);
$('demo-control').onclick = () => {
  const {state:owner, playing, completed} = demo.snapshot();
  if ((owner === 'loading' || owner === 'demo') && playing && !completed) userAction();
  else {
    // An explicit replay may replace a pending visitor action, never the reverse.
    manualQueue.length = 0;
    const ticket = demo.replay();
    void startDemo(ticket);
  }
};
for (const face of document.querySelectorAll('#cube [data-face]')) {
  face.addEventListener('click', () => manualTurn(face.dataset.face));
  face.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); manualTurn(face.dataset.face); }
  });
}
addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.target.closest('input,textarea,select,[contenteditable]')) return;
  if (!/^[urfdlb]$/i.test(event.key)) return;
  event.preventDefault(); manualTurn(event.key.toUpperCase() + (event.shiftKey ? "'" : ''));
});
function pauseDemo() {
  if (!['loading','demo'].includes(demo.snapshot().state)) return;
  demo.pause(); $('status').textContent = state ? 'Demo paused' : 'Loading…';
}
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseDemo(); });
motion.addEventListener('change', () => { if (motion.matches) pauseDemo(); });
// Read-only diagnostics use the same committed state as the visible stickers.
globalThis.cubeShowcase = Object.freeze({snapshot:() => ({...adapter.snapshot(), ownership:demo.snapshot(), history:structuredClone(history), receipt:structuredClone(receipt), inspection:inspector.snapshot(), comparison:comparison.snapshot(), pending:!!job, manualActive})});
document.body.dataset.demoState = 'loading';
$('demo-control').textContent = motion.matches || document.hidden ? 'Play demo' : 'Take control';
// Two frames allow the stage to paint before starting the real worker.
requestAnimationFrame(() => requestAnimationFrame(() => { if (demo.snapshot().state === 'loading' && demo.ticket() === 0) void startDemo(); }));
