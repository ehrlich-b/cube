import { encodeSession, rememberShowcase, handoffHash, readHandoff, HISTORY_LIMIT } from './session.js';
import { loadEngine } from './engine.js';
import { createReceiptView, validateReceipt, sourceAssetID, portableReceipt, countMoves, RECEIPT_VERSION } from './solve-receipt.js';
import { createShowcaseCompare } from './showcase-compare.js';
import { createShowcaseInspector } from './showcase-inspector.js';
import { createExperimentShelf, experimentSession } from './showcase-experiments.js';
import { createDemoOwnership } from './showcase-demo.js';
import { PuzzleAdapter, practiceMix } from './puzzle-adapter.js';
import { examples, timings, machine } from './showcase-data.js';
// Existing shared links belonged to the explorer; keep their complete fragment.
function openSessionLink() {
  if (!location.hash || ['#library', '#engine-showcase', '#walkthrough'].includes(location.hash) || new URLSearchParams(location.hash.slice(1)).has('demo') || new URLSearchParams(location.hash.slice(1)).has('demo-local')) return;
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
const colors = { W:'#ffffff', Y:'#ffd91a', R:'#d8303a', O:'#ff8420', B:'#2468e0', G:'#1fa452' };
const adapter = new PuzzleAdapter();
const receiptView = createReceiptView($('run-receipt'), {moves:$('moves'),time:$('time')});
let receipt = null;
function clearReceipt(message) {
  stopReplay(); $('pair-plan').hidden = true;
  receipt = null; chosen = null; $('demo-playhead').hidden = true; inspector.clear(); receiptView.clear(message); comparison.refresh();
}
let state, history = [], historyIndex = 0, labels = [], revision = 0, id = 0, worker, job;
let chosen = null, camera = [-26, -35], retained = {}, exploreOnly = null, sessionEngine;
let showcase = {version:1, id:crypto.randomUUID()}, restoring = false;
const pendingDemo = new URLSearchParams(location.hash.slice(1)).has('demo') || new URLSearchParams(location.hash.slice(1)).has('demo-local');
let manualActive = false;
const manualQueue = [];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const canceled = () => Object.assign(new Error('Cube changed'), {name:'AbortError'});
function invalidateInput() {
  clearReceipt(); cancelWork();
}
function cancelWork() {
  stopReplay();
  revision++;
  job?.cancel();
  worker?.terminate(); worker = null;
}
const demo = createDemoOwnership({
  cancel: cancelWork, reducedMotion: motion.matches, hidden: document.hidden,
  changed: ({state: owner, playing, completed}) => {
    document.body.dataset.demoState = owner;
    $('demo-control').textContent = owner === 'user' || owner === 'failed' || completed ? 'Replay demo' : playing ? 'Take control' : 'Play demo';
  },
});
const inspector = createShowcaseInspector($('solve-inspector'), {
  decode: cfen => receiptStates.get(cfen), display: displayCube, current: () => state,
  canInspect: () => !!state && !manualActive && !demo.snapshot().playing && !job,
  changed: inspecting => {
    stopReplay();
    refreshCursor();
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
    choose(row.receipt, row.frames);
    receipt = row.receipt; receiptView.show(receipt);
    receiptStates.clear(); receiptStates.set(receipt.initialCFEN,row.frames[0]); receiptStates.set(receipt.resultingCFEN,row.frames.at(-1));
    inspector.show(receipt); publish();
    $('status').textContent = `${row.label} result selected`;
    $('solve-inspector').querySelector('[data-inspect-before]').focus();
  },
});
function render(next, move = null, reset = false, sequenceIndex = null) {
  state = next; adapter.commit(next);
  if (chosen) {
    const index = sequenceIndex ?? chosen.frames.findIndex(frame => frame.cfen === next.cfen);
    if (index >= 0) chosen.index = index;
    else clearReceipt();
  }
  const position = chosen ? chosen.index : -1;
  const entry = {cfen:next.cfen, move:move && /^(?:[URFDLBMESxyz]|[1-9][URFDLB]w?)(?:2|')?$/.test(move) ? move : null, position};
  if (reset) { history = [entry]; labels = ['Start']; historyIndex = 0; }
  else {
    history = history.slice(0, historyIndex + 1); labels = labels.slice(0, historyIndex + 1);
    history.push(entry); labels.push(move || `Step ${position}`); historyIndex++;
  }
  displayCube(next); refreshCursor(); publish();
  inspector.refresh(); comparison.refresh();
}
function choose(result, frames) {
  chosen = {base:result.initialCFEN, moves:[...result.moves], index:0, kind:'SOLUTION', title:`Your path to solved · ${result.method}`, stages:[], selectedStage:null, frames};
  history = history.map(entry => ({...entry, position:frames.findIndex(frame => frame.cfen === entry.cfen)}));
  chosen.index = Math.max(0, history[historyIndex].position);
  refreshCursor();
}
function refreshCursor() {
  $('demo-playhead').hidden = !chosen;
  if (!chosen) return;
  const total = chosen.moves.length, index = inspector.place(chosen.index, total);
  $('demo-cursor').max = total; $('demo-cursor').value = index;
  $('demo-progress').textContent = `${index} / ${total}`;
  receiptView.place(index, total);
  if (!$('pair-plan').hidden) placeStage(index, total);
}
function sessionData() {
  if (exploreOnly) return structuredClone(exploreOnly);
  const {frames, ...sequence} = chosen || {};
  return {version:1, size:state.size, history:history.map(entry => ({...entry, position:chosen ? entry.position : -1})),
    cursor:historyIndex, draft:retained.draft || '', scramble:retained.scramble || '', base:retained.base || '',
    explorer:{seed:retained.seed || 'practice', labels:[...labels], camera:[...camera]},
    sequence:chosen ? sequence : null, ...(receipt && chosen ? {receipt:portableReceipt(receipt)} : {}), showcase};
}
function publish() {
  if (!state || restoring) return;
  const data = sessionData(); rememberShowcase(data);
  try {
    const base = new URL('./solver.html', location.href).href;
    window.history.replaceState(null, '', handoffHash(data, 'demo', base));
  } catch { /* The active cube remains available for a session-file export. */ }
}
function displayCube(next) {
  for (const face of document.querySelectorAll('#cube [data-face]')) {
    face.style.gridTemplateColumns = `repeat(${next.size}, 1fr)`;
    face.replaceChildren(...next.faces[face.dataset.face].map(color => { const tile = document.createElement('span'); tile.style.background = colors[color]; return tile; }));
  }
  $('state').textContent = next.solved ? 'Solved' : 'Mixed';
  $('cube').dataset.solved = String(next.solved);
}
function lock(value) { for (const name of ['size','scramble','solve','pair-run']) $(name).disabled = value; }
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
        $('status').textContent = state.solved ? 'Solved' : $('pair-plan').hidden ? 'Ready to solve' : 'Four pairs';
      } catch (error) { if (error.name !== 'AbortError') {clearReceipt('Solve unavailable'); $('status').textContent = error.message;} }
    }
  } finally { manualActive = false; lock(false); inspector.refresh(); comparison.refresh(); publish(); }
}
async function mix() {
  const size = Number($('size').value);
  retained = {};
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
  return checkSolution(result, {initialCFEN, size, method, revision:inputRevision});
}
async function checkSolution(result, expected, scramble) {
  const {initialCFEN} = expected;
  const solution = {frames:[]};
  let replay = (await request({op:'state',cfen:initialCFEN})).state;
  const first = replay;
  receiptStates.clear(); receiptStates.set(initialCFEN, replay);
  for (let index = 0; index < result.moves.length; index += 32) {
    const batch = await request({op:'sequence', cfen:replay.cfen, moves:result.moves.slice(index,index+32).join(' ')});
    solution.frames.push(...batch.frames);
    replay = batch.frames.at(-1);
  }
  if (result.state.cfen !== replay.cfen || !result.state.solved) throw new Error('This solve did not replay to solved.');
  const checked = validateReceipt(result.receipt, {...expected, moves:result.moves, replay});
  if (scramble) {
    retained = {scramble}; $('size').value = '3';
    render(first, null, true);
  }
  receipt = checked;
  choose(receipt, [first, ...solution.frames]);
  receiptView.show(receipt);
  receiptStates.set(receipt.resultingCFEN, replay); inspector.show(receipt);
  return {result,solution};
}

// The search runs synchronously off the main thread. Cancel by terminating
// this worker, including while its module graph is loading.
function searchPairs(moves) {
  const search = new Worker(new URL('./four-pairs-worker.js', import.meta.url), {type:'module'});
  return new Promise((resolve, reject) => {
    const finish = (error, data) => {
      search.onmessage = search.onerror = search.onmessageerror = null;
      search.terminate(); job = null;
      if (error) reject(error); else resolve(data);
    };
    job = {cancel:() => finish(canceled())};
    search.onmessage = ({data}) => finish(data.error ? Error(data.error) : null, data);
    search.onerror = search.onmessageerror = event => { event.preventDefault(); finish(Error('Search unavailable.')); };
    search.postMessage(moves);
  });
}

// On a phone the box starts folded, so that the cube and its buttons are on the first screen.
$('pair-box').open = matchMedia('(min-width: 701px)').matches;
$('pair-form').onsubmit = event => {
  event.preventDefault();
  const field = $('pair-scramble'), message = $('pair-message');
  const tokens = field.value.trim().replace(/[’′]/g, "'").split(/\s+/);
  if (tokens.length > 4096 || !tokens.every(m => /^[UDFBLR][2']?$/.test(m))) {
    message.textContent = "Use 1–4,096 outer turns separated by spaces, like R U' F2.";
    return;
  }
  userAction(async () => {
    field.readOnly = true;
    $('pair-run').hidden = true; $('pair-cancel').hidden = false;
    message.textContent = 'Searching the pair library…';
    try {
      const {solution, computeMs} = await searchPairs(tokens);
      if (!solution) { message.textContent = 'Search complete · none found within limit.'; return; }
      const {cross, pairs, finish, merged} = solution;
      const stages = [{name:'Cross', moves:cross}, ...pairs.map((p, i) => ({
        name:`${i + 1} · ${p.name} (${p.slot})`, moves:p.moves, cases:[`F2L ${p.case} · Way ${p.way}`],
      }))];
      if (finish) stages.push({name:'Final U', moves:[finish]});
      // Replay both paths through the ordinary Go engine before changing the live cube.
      const scramble = tokens.join(' '), moves = stages.flatMap(s => s.moves);
      const {state:first} = await request({op:'state', size:3, moves:scramble});
      const {state:end} = await request({op:'state', cfen:first.cfen, moves:merged.join(' ')});
      const expected = {initialCFEN:first.cfen, size:3, method:'Four pairs', revision};
      const result = {state:end, moves, receipt:{
        ...expected, version:RECEIPT_VERSION, sourceAssetID, computeMs, setupMs:null,
        resultingCFEN:end.cfen, moves, counts:countMoves(moves,3), replayStatus:end.solved ? 'solved' : 'unsolved',
      }};
      await checkSolution(result, expected, scramble);
      chosen.stages = stages.map(stage => ({cases:[], ...stage, turns:stage.moves.length}));
      showPairPlan(merged, finish);
      message.textContent = '';
      $('cube').closest('.playground').scrollIntoView({block:'start'});
    } catch (error) {
      message.textContent = error.name === 'AbortError' ? 'Search canceled.' : error.message;
    } finally {
      field.readOnly = false;
      $('pair-run').hidden = false; $('pair-cancel').hidden = true;
    }
  });
};
$('pair-cancel').onclick = cancelWork;

let replayTimer, boundaries = [];
function stopReplay() {
  if (!replayTimer) return;
  clearInterval(replayTimer); replayTimer = null;
  $('pair-replay').textContent = 'Replay';
}
function showPairPlan(merged, finish) {
  $('pair-counts').textContent = `${chosen.moves.length} staged turns · ${merged.length} merged turns · ${finish ? 'Final ' + finish : 'No final U'}`;
  $('pair-merged').textContent = merged.join(' ');
  $('pair-merged').parentElement.open = false;
  boundaries = [0];
  $('pair-stages').replaceChildren(...chosen.stages.map(stage => {
    const end = boundaries.at(-1) + stage.turns;
    boundaries.push(end);
    const button = document.createElement('button');
    const word = document.createElement('code'), count = document.createElement('small');
    word.textContent = stage.moves.join(' ') || 'Already in place';
    count.textContent = end;
    button.append(stage.name, word, count);
    button.title = [...stage.cases, `Go to turn ${end}`].join(' · ');
    button.onclick = () => { stopReplay(); seek(end); };
    return button;
  }));
  $('pair-plan').hidden = false;
  placeStage(0, chosen.moves.length);
}
function placeStage(index, total) {
  $('pair-position').textContent = `Turn ${index} of ${total}`;
  $('pair-undo').disabled = index === 0;
  $('pair-next').disabled = index === total;
  [...$('pair-stages').children].forEach((button, i) => {
    if (index === boundaries[i + 1]) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
}
$('pair-undo').onclick = () => { stopReplay(); seek(boundaries.findLast(end => end < Number($('demo-cursor').value))); };
$('pair-next').onclick = () => { stopReplay(); seek(boundaries.find(end => end > Number($('demo-cursor').value))); };
$('pair-replay').onclick = () => {
  if (replayTimer) { stopReplay(); return; }
  seek(0);
  $('pair-replay').textContent = 'Stop';
  replayTimer = setInterval(() => {
    if (chosen.index + 1 >= chosen.moves.length || historyIndex + 1 >= HISTORY_LIMIT) stopReplay();
    seek(chosen.index + 1);
  }, motion.matches ? 0 : 300);
};

async function solve() {
  $('status').textContent = 'Solving…';
  const {result} = await verifiedSolve();
  render(result.state, 'Solve');
}
const manualTurn = token => { if (exploreOnly) return; return userAction(async () => render((await request({op:'twist',cfen:state.cfen,moves:token})).state, token)); };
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
  if (exploreOnly) return;
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); manualTurn(face.dataset.face); }
  });
}
addEventListener('keydown', event => {
  if (exploreOnly) return;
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
globalThis.cubeShowcase = Object.freeze({snapshot:() => ({...adapter.snapshot(), ownership:demo.snapshot(), history:structuredClone(history), receipt:structuredClone(receipt), inspection:inspector.snapshot(), comparison:comparison.snapshot(), pending:!!job, manualActive, session:state ? structuredClone(sessionData()) : null, camera:[...camera], exploreOnly:!!exploreOnly})});
document.body.dataset.demoState = 'loading';
$('demo-control').textContent = motion.matches || document.hidden ? 'Play demo' : 'Take control';
// Two frames allow the stage to paint before starting the real worker.
requestAnimationFrame(() => requestAnimationFrame(() => { if (pendingDemo) void restoreDemo(); else if (demo.snapshot().state === 'loading' && demo.ticket() === 0) void startDemo(); }));

function note(message) { $('handoff-note').hidden = false; $('handoff-note').textContent = message; }
async function restoreDemo() {
  try {
    sessionEngine ??= adapter.connect(await loadEngine());
    // Validate everything before canceling work or replacing the active cube.
    const prepared = readHandoff(location.hash, sessionEngine);
    const {data} = prepared;
    if (!data.showcase) throw new Error('This session has no demo to return to.');
    demo.take(); cancelWork(); manualQueue.length = 0;
    restoring = true;
    $('pair-plan').hidden = true;
    inspector.clear(); receiptView.clear();
    showcase = data.showcase;
    // Lessons and search retain their full snapshot for the explorer too.
    exploreOnly = data.dimension === 4 || data.size > 7 || (prepared.sequence && prepared.sequence.kind !== 'SOLUTION') ? (prepared.portable || data) : null;
    document.body.dataset.exploreOnly = String(!!exploreOnly);
    history = data.history; historyIndex = data.cursor;
    labels = data.explorer?.labels || history.map((entry, i) => entry.move || (i ? 'Move' : 'Start'));
    camera = data.explorer?.camera || [-26,-35];
    retained = {draft:data.draft, scramble:data.scramble, base:data.base, seed:data.explorer?.seed};
    chosen = prepared.sequence; receipt = prepared.receipt || null;
    state = prepared.history[data.cursor]; adapter.commit(state);
    receiptStates.clear();
    if (chosen) { receiptStates.set(chosen.base, chosen.frames[0]); receiptStates.set(chosen.frames.at(-1).cfen, chosen.frames.at(-1)); }
    if (exploreOnly) {
      note('Explore-only · Continue this puzzle in the explorer. Your return position is kept.');
      $('state').textContent = 'Explore-only';
    } else {
      $('size').value = data.size;
      $('cube').style.transform = `rotateX(${camera[0]}deg) rotateY(${camera[1]}deg)`;
      displayCube(state);
      if (receipt) {receiptView.show(receipt); inspector.show(receipt);}
      note('Your cube · Demo paused');
    }
    refreshCursor(); $('demo-playhead').hidden = !!exploreOnly || !chosen;
    $('demo-control').disabled = !!exploreOnly;
    $('status').textContent = exploreOnly ? 'Explore-only' : 'Demo paused';
    restoring = false; publish(); comparison.refresh();
  } catch (error) { restoring = false; note(`${error.message} The open cube was kept.`); }
}
$('demo-cursor').addEventListener('input', event => {
  if (!chosen || manualActive || job || exploreOnly) return;
  // Returning to playback moves the slider back, so read it first.
  stopReplay();
  seek(Number(event.target.value));
});
function seek(index) {
  demo.take(); inspector.returnToPlayback();
  if (index === chosen.index || historyIndex + 1 >= HISTORY_LIMIT) return;
  render(chosen.frames[index], null, false, index);
  $('status').textContent = $('pair-plan').hidden ? 'Demo paused' : state.solved ? 'Solved' : 'Four pairs';
}
document.querySelector('.explore').addEventListener('click', event => {
  event.preventDefault();
  if (!state || manualActive) { note('Wait for your turn to finish.'); return; }
  try {
    const data = sessionData();
    const target = new URL(event.currentTarget.href); target.hash = '';
    target.hash = handoffHash(data, 'explorer', target.href);
    demo.take(); cancelWork();
    location.assign(target.href);
  } catch (error) { note(error.message); $('demo-save').hidden = false; }
});
$('demo-save').onclick = () => {
  if (!state) return;
  const url = URL.createObjectURL(new Blob([encodeSession(sessionData())], {type:'application/json'}));
  const link = document.createElement('a'); link.href = url; link.download = 'cube-session.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
addEventListener('hashchange', () => {
  const params = new URLSearchParams(location.hash.slice(1));
  if (params.has('demo') || params.has('demo-local')) void restoreDemo();
});
addEventListener('pagehide', () => { demo.take(); cancelWork(); manualQueue.length = 0; });
addEventListener('pageshow', event => { if (event.persisted && state) void restoreDemo(); });

createExperimentShelf($('experiments'), {
  capabilities: preset => adapter.capabilitiesFor(preset),
  open: async preset => {
    if (!state || manualActive) { note('Wait for your turn to finish.'); return; }
    try {
      const original = sessionData();
      // Verify the original has been saved before preparing a different puzzle.
      handoffHash(original, 'demo', new URL('./solver.html', location.href).href);
      demo.take(); cancelWork();
      sessionEngine ??= adapter.connect(await loadEngine());
      const returnSession = {...original, showcase:{version:1, id:original.showcase.id}};
      const data = experimentSession(preset, sessionEngine, {version:1, id:crypto.randomUUID(), returnID:original.showcase.id, returnSession});
      const target = new URL(document.querySelector('.explore').href); target.hash = '';
      target.hash = handoffHash(data, 'explorer', target.href);
      location.assign(target.href);
    } catch (error) { note(error.message); $('demo-save').hidden = false; }
  },
});
