if (document.body.classList.contains("landing")) {
  await Promise.all([import(new URL("./showcase.js", import.meta.url)), import(new URL("./strategies.js", import.meta.url))]);
} else {
const { parseSize, capabilities } = await import(new URL("./cube-contract.js", import.meta.url));
const { loadEngine } = await import(new URL("./engine.js", import.meta.url));
const { ExplorerView } = await import(new URL("./explorer-view.js", import.meta.url));
const { PuzzleAdapter, practiceMix, hyperMix } = await import(new URL("./puzzle-adapter.js", import.meta.url));
const { LINK_BYTES, FILE_BYTES, HISTORY_LIMIT, HYPER_HISTORY_LIMIT, HYPER_MOVE_LIMIT, MOVE_LIMIT, byteLength, parseSession, encodeSession, sessionHash, rememberShowcase, latestShowcase, handoffHash, readHandoff, stageDetails, showcaseReturn } = await import(new URL("./session.js", import.meta.url));
const { colors } = await import(new URL("./cube-view.js", import.meta.url));
const { sessionSize } = await import(new URL("./session.js", import.meta.url));
const { createShowcaseInspector } = await import(new URL("./showcase-inspector.js", import.meta.url));
const { createShowcaseCompare } = await import(new URL("./showcase-compare.js", import.meta.url));
const { validateReceipt, portableReceipt, createReceiptView } = await import(new URL("./solve-receipt.js", import.meta.url));
const { solverAssets } = await import(new URL("./solver-assets.js", import.meta.url));
const { describeTurn, inverseTurn, colorNames } = await import(new URL("./follow-guide.js", import.meta.url));
const { correctionTurns, recoverVerifiedPath } = await import(new URL("./follow-recovery.js", import.meta.url));

const $ = id => document.getElementById(id);
const view = new ExplorerView($("cube"), $("net"), $("camera"), $("stage"));
const adapter = new PuzzleAdapter();
let historyLabels = ["Start"];
let engine, state, initial, history = [], historyPositions = [], historyIndex = 0, busy = false, running = false, sequence = null, job = null;
let historyMoves = [null], revision = 0, requestID = 0;
const LOCAL_SESSION = "cube-session-v1";
let scramble = "", baseCFEN = "", currentMode = "practice";
let restoring = true;
let showcase;
const returnDemo = document.createElement("a");
returnDemo.textContent = "Return to demo"; returnDemo.hidden = true;
document.querySelector(".header-actions").prepend(returnDemo);
returnDemo.addEventListener("click", event => {
  event.preventDefault();
  if (!engine || busy || restoring) return;
  running = false; invalidateInput(); view.cancelDrag();
  try {
    const home = new URL("./solver.html", location.href).href;
    const data = showcaseReturn(sessionData(), engine);
    location.assign(home + handoffHash(data, "demo", home));
  } catch (error) { notice(error.message, true); }
});
let following = false, followPending = null, recovering = false;
let followCorrections = [];
let dimension = 3, hyperView;
let size = 3, saved3x3Method = "kociemba";
let computeWorker;
// At most one compressed copy of each manifest asset (<4.6 MB total). Expanded
// tables stay in the active worker and are released on size changes/cancel.
const solverAssetBytes = new Map();
const pendingHash = location.hash.slice(1);
const buildVersion = new URL(import.meta.url).pathname.match(/\/app\.([a-f0-9]{16})\.js$/)?.[1];
async function ensureHyperView() {
 if(hyperView)return;
 const {HyperView}=await import(new URL('./hyper-view.js',import.meta.url));
 hyperView=new HyperView($("hypercube"),()=>{if(engine&&state&&!restoring)persistHash();},token=>safe(()=>manualTurn(token)));
}
const render3=view.render.bind(view),animate3=view.animate.bind(view);
view.render=next=>next.dimension>=4?hyperView.render(next):render3(next);
view.animate=(token,duration)=>dimension>=4?Promise.resolve():animate3(token,duration);
const inspector = createShowcaseInspector($("solve-inspector"), {
  decode: cfen => engine({op:"state", cfen}).state,
  display: next => view.render(next), current: () => state,
  canInspect: () => !!engine && !busy && !job && !restoring && !view.drag,
  pause: () => { running = false; }, changed: inspecting => {
    refreshPlayback(false); updateControls(false);
    $("state-label").textContent = inspecting ? `Inspecting ${inspecting}` : state.solved ? "● Solved" : "● Mixed";
  },
});
const receiptView = createReceiptView($("result-receipt"), {moves:$("result-moves"), time:$("result-time")});
function clearReceipt() {
  inspector.clear(); receiptView.clear(); $("result-receipt").hidden = true;
  for (const key of ['solveMs', 'solveWallMs', 'solveRuntime']) delete $("cube").dataset[key];
}
function showReceipt(receipt) {
  inspector.show(receipt); receiptView.show(receipt); $("result-receipt").hidden = false;
  if (sequence) receiptView.place(sequence.index, sequence.moves.length);
  if (receipt.recorded) {
    $("sequence-kind").textContent = 'VERIFIED REPLAY';
    $("sequence-title").textContent = `Recorded solution · ${receipt.method}`;
  }
}
const comparison = createShowcaseCompare($("method-compare"), {
  currentReceipt: () => inspector.snapshot().receipt,
  available: () => !!engine && !busy && !job && !restoring && !running && size === 3 && dimension === 3,
  canSelect: () => !!engine && !busy && !job && !restoring && !running && !view.drag && size === 3 && dimension === 3,
  module: () => engine?.module,
  select: async row => {
    clearReceipt(); invalidateInput(); clearSequence();
    freshState(row.frames[0]);
    await prepareSequence(row.receipt.moves, "SOLUTION", `Your path to solved · ${row.method}`, row.receipt.resultingCFEN, [], row.frames);
    showReceipt(row.receipt); updateControls();
    $("solve-inspector").querySelector('[data-inspect-before]').focus();
    notice(`${row.label} result ready. Play or inspect either end.`);
  },
});
const primaryControls = ["scramble", "solve", "solve-method", "size", "turn-layer", "turn-width", "slice-rail", "reset", "run-algorithm", "start-lesson", "parity-example", "find", "import", "export", "save-session", "open-session"];

function notice(message, error = false) {
  $("notice").textContent = message;
  $("notice").classList.toggle("error", error);
}

function updateControls(persist = true) {
  const locked = !engine || busy || restoring || pendingTurns.length > 0;
  const followLocked = locked || !!job;
  $("follow-start").hidden = following || dimension !== 3 || !sequence;
  $("follow-start").disabled = followLocked;
  $("follow-back").disabled = followLocked || !!followPending || recovering || !sequence?.index;
  $("follow-next").disabled = followLocked || !!followPending || recovering || sequence?.index === sequence?.moves.length;
  $("follow-confirm").disabled = followLocked || !followPending || recovering;
  for (const id of ["follow-correct", "follow-add-correction", "follow-clear-corrections", "follow-correction", "follow-reenter", "follow-resume", "follow-mismatch", "follow-exit"]) $(id).disabled = followLocked;
  $("keep-searching-option").hidden = size !== 3 || dimension !== 3 || $("solve-method").value !== "kociemba";
  $("keep-searching").disabled = locked || !!job;
  if(hyperView)for(const button of $("hyper-twists").querySelectorAll("button"))button.disabled=locked;
  $("rewind-hyper").disabled=locked||!scramble||historyIndex===0;
  $("paint-use").disabled=locked;
  for (const id of primaryControls) $(id).disabled = locked || following || (!!job && ["solve", "solve-method", "start-lesson", "find", "run-algorithm", "reset"].includes(id)) || ((size > 7 || (dimension===4 && id==="solve-method") || dimension>=5) && ["solve", "solve-method"].includes(id));
  for (const button of document.querySelectorAll("[data-move]")) button.disabled = locked || following || (size % 2 === 0 && /^[MES]/.test(button.dataset.move));
  for (const id of ["tab-lesson", "start-lesson", "parity-example"]) $(id).disabled = locked || following || !!job || size > 7 || dimension >= 4;
  for (const id of ["tab-search", "find"]) $(id).disabled = locked || following || !!job || size !== 3 || dimension >= 4;
  $("undo").disabled = locked || following || historyIndex === 0;
  $("redo").disabled = locked || following || historyIndex === history.length - 1;
  const inspecting = inspector.active();
  inspector.refresh();
  $("share").textContent = inspector.snapshot().receipt ? 'Share result ↗' : 'Share ↗';
  comparison.refresh();
  $("back-step").disabled = inspecting || locked || !!job || !sequence || sequence.index === 0;
  $("step").disabled = inspecting || locked || !!job || !sequence || sequence.index === sequence.moves.length;
  $("play").disabled = inspecting || !engine || !!job || pendingTurns.length > 0 || !sequence || (busy && !running) || (!running && sequence.index === sequence.moves.length);
  $("scrubber").disabled = inspecting || locked || !!job;
  $("sequence-moves").inert = inspecting || locked || !!job;
  $("checkpoints").inert = inspecting || locked || !!job;
  $("play").textContent = running ? "Pause" : "Play";
  $("cancel-task").hidden = !job;
  $("reload").disabled = busy || pendingTurns.length > 0 || !!job || (restoring && !!state);
  if (engine && state) renderLog();
  if (persist && engine && state && !busy && !pendingTurns.length && !job && !restoring) persistHash();
}

function invalidateInput() {
  revision++;
  job?.cancel("The cube changed. Start again from this position.");
}

function showState(next) {
  // A committed state also replaces any unfinished gesture, even at the same CFEN.
  hyperView?.clearChoice();
  if (size !== next.size || dimension !== (next.dimension||3)) configureSize(next.size,next.dimension||3);
  if (state && (state.cfen !== next.cfen || state.size !== next.size)) job?.cancel();
  state = next;
  adapter.commit(next);
  view.render(state);
  renderLog();
  updateFocus();
  $("state-label").textContent = state.solved ? "● Solved" : "● Mixed";
  $("state-label").classList.toggle("mixed", !state.solved);
  $("cfen").value = state.cfen;
  updateControls();
}

function configureSize(nextSize,nextDimension=3) {
  const dimensionChanged=dimension!==nextDimension;
  dimension=nextDimension;
  document.querySelector('footer span:first-child').textContent=dimension>=5?`${dimension*2} facets. ${dimension} dimensions.`:dimension===4?'Eight cells. New perspectives.':'Six faces. Endless possibilities.';
  document.querySelector('footer span:last-child').textContent=dimension>=4?'Explicit planes · No account needed':'WCA notation · No account needed';
  document.body.dataset.dimension=dimension;
  document.querySelector('.state-card p.muted').textContent=dimension>=4?'Save every move, your selected piece and view.':'CFEN records every sticker, including rotated grips.';
  $("hypercube").hidden=dimension<4;
  const netSelected = $("view-net").getAttribute("aria-pressed") === "true";
  $("stage").hidden=dimension>=4 || netSelected;
  $("net").hidden=dimension>=4 || !netSelected;
  $("rewind-hyper").hidden=dimension<4;
  // Reduction tables are sizable. Reuse them for this size, without keeping
  // several dimensions' caches alive when a phone switches cube sizes.
  if (nextSize !== size || dimensionChanged) invalidateInput();
  if ((nextSize !== size || dimensionChanged) && computeWorker) {
    computeWorker.terminate();
    computeWorker = null;
  }
  if (size === 3) saved3x3Method = $("solve-method").value;
  size = nextSize;
  initial = engine({ op: "state", size, dimension }).state;
  $("size").value = dimension>=5?`h${dimension}-${size}`:dimension===4?`h${size}`:size;
  $("size-label").textContent = dimension>=4?`${size}${({4:'⁴',5:'⁵',6:'⁶',7:'⁷'})[dimension]}`:`${size} × ${size}`;
  $("layer-max").textContent = size;
  $("slice-focus").hidden = size < 8;
  $("slice-rail").max = size;
  $("size-note").hidden = size === 3 && dimension<4;
  $("size-note").textContent = dimension>=5 ? "Choose a facet, then a twist plane." : dimension===4 ? "Eight cells. Choose a cell, then a twist plane." : size > 7 ? "Explore every layer. Solve supports 2 × 2 to 7 × 7." : "Solve and Learn: 2–7. Beginner, CFOP and Search: 3 × 3.";
  for (const option of $("solve-method").options) {
    option.hidden = option.disabled = (option.value === "reduction") === (size === 3);
  }
  $("solve-method").value = size === 3 ? saved3x3Method : "reduction";
  $("turn-layer").replaceChildren(...Array.from({ length: size }, (_, index) => {
    const option = document.createElement("option");
    option.value = index + 1;
    option.textContent = index === 0 ? "1 · outer" : String(index + 1);
    return option;
  }));
  $("turn-width").value = "single";
  updateMoveLabels();
  if (size > 7 || dimension === 4 || (size !== 3 && currentMode === "search")) setMode("practice");
}

function selectedMove(token) {
  if (!/^[URFDLB]/.test(token)) return token;
  const depth = Number($("turn-layer").value);
  const wide = $("turn-width").value === "wide";
  return (depth === 1 ? "" : depth) + token[0] + (wide ? (depth === 1 ? "" : "w") : "") + token.slice(1);
}

function updateMoveLabels() {
  for (const button of $("move-buttons").children) {
    const token = selectedMove(button.dataset.move);
    button.textContent = token.replace("'", "′");
    button.setAttribute("aria-label", `Turn ${token}`);
  }
  updateFocus();
  updateViewHint();
}

function updateViewHint() {
  $("view-hint").textContent = $("stage").hidden ? "U above · L F R B across · D below" :
    `Drags use Layer ${$("turn-layer").value} · ${$("turn-width").value === "wide" ? "Wide" : "Single"}; background orbits`;
}

function updateFocus() {
  const depth = Number($("turn-layer").value);
  $("slice-rail").value = depth;
  $("slice-label").textContent = `${depth} / ${size}`;
  $("focus-label").textContent = `R · ${$("turn-width").value === "wide" ? "layers 1–" : "layer "}${depth}`;
  if (!state || state.size !== size || size < 8) return;
  const column = size - depth, row = Math.floor(size / 2);
  const tiles = [];
  for (let y = row - 2; y <= row + 2; y++) for (let x = column - 2; x <= column + 2; x++) {
    const tile = document.createElement("span");
    tile.style.background = colors[state.faces.F[y * size + x]] || "transparent";
    const valid = x >= 0 && x < size && y >= 0 && y < size;
    tile.classList.toggle("selected", valid && (x === column || ($("turn-width").value === "wide" && x > column)));
    tile.style.visibility = valid ? "visible" : "hidden";
    tiles.push(tile);
  }
  $("focus-grid").replaceChildren(...tiles);
  $("focus-grid").dataset.inputSticker = "";
  $("focus-grid").dataset.face = "F";
  $("focus-grid").dataset.index = row * size + column;
  for (const sticker of view.stickers.values()) {
    const x = Number(sticker.dataset.index) % size;
    sticker.toggleAttribute("data-focus", sticker.dataset.face === "F" && (x === column || ($("turn-width").value === "wide" && x > column)));
  }
}

function record(next, move = null, label = null) {
  // Follow positions live in the verified sequence. Keep recent undo history
  // bounded without stopping a longer solution or repeated back/forward steps.
  if (following && historyIndex + 1 >= HISTORY_LIMIT) {
    history.shift(); historyMoves.shift(); historyLabels.shift(); historyPositions.shift();
    historyMoves[0] = null;
    historyIndex--;
  }
  if (historyIndex + 1 >= (dimension===4?HYPER_HISTORY_LIMIT:HISTORY_LIMIT)) throw new Error("History is full. Save this session before starting another.");
  invalidateInput();
  historyMoves = historyMoves.slice(0, historyIndex + 1);
  historyMoves.push(move);
  historyLabels = historyLabels.slice(0, historyIndex + 1);
  historyLabels.push(label ?? move ?? "Move");
  history = history.slice(0, historyIndex + 1);
  history.push(next);
  historyPositions = historyPositions.slice(0, historyIndex + 1);
  historyPositions.push(sequence ? sequence.frames.indexOf(next) : -1);
  historyIndex++;
}

function clearSequence() {
  clearReceipt();
  document.body.removeAttribute("data-parity-lesson");
  exitFollow();
  running = false;
  sequence = null;
  historyPositions = history.map(() => -1);
  $("playback").hidden = true;
  $("lesson-content").replaceChildren();
  $("search-result").replaceChildren();
}

function freshState(next, newScramble = "", newBase = "") {
  invalidateInput();
  historyMoves = [null];
  clearSequence();
  historyLabels = ["Start"];
  history = [next];
  historyPositions = [-1];
  historyIndex = 0;
  scramble = newScramble;
  baseCFEN = newBase;
  $("scramble-text").textContent = scramble || (baseCFEN ? "Imported CFEN state" : "Start solved, or mix things up.");
  showState(next);
}

async function turn(token, duration = Number($("speed").value), settle = null, next = null) {
  next ??= engine({ op: "twist", cfen: state.cfen, moves: token }).state;
  const inputRevision = revision;
  await (settle ? settle() : view.animate(token, duration));
  if (inputRevision !== revision) throw new Error("The cube changed. Start again from this position.");
  record(next, token);
  showState(next);
}

const MAX_PENDING_TURNS = 32;
const pendingTurns = [];
let inputInFlight = false, queueOverflow = false, drainTimer = null;
function updateQueue() {
  $("turn-queue").textContent = queueOverflow ? "Queue full (32 pending); extra turn ignored. Escape clears pending turns." :
    pendingTurns.length ? `${pendingTurns.length} turn${pendingTurns.length === 1 ? "" : "s"} queued · Escape clears pending turns` : "No turns queued";
}
function scheduleTurns() {
  if (drainTimer !== null || !pendingTurns.length) return;
  // Even a zero-duration animation yields to input before the next turn.
  drainTimer = setTimeout(() => {
    drainTimer = null;
    if (busy || job || running || !pendingTurns.length) return;
    const token = pendingTurns.shift();
    queueOverflow = false;
    updateQueue();
    safe(() => executeManualTurn(token));
  }, 0);
}
function clearPendingTurns() {
  if (drainTimer !== null) { clearTimeout(drainTimer); drainTimer = null; }
  pendingTurns.length = 0;
  queueOverflow = false;
  updateQueue();
  updateControls(false);
}
async function manualTurn(token, settle = null) {
  if (settle) return executeManualTurn(token, settle);
  if (!engine || following || restoring || running || (view.drag && !view.drag.candidates)) return;
  if (!busy && !pendingTurns.length) return executeManualTurn(token);
  if (busy && !inputInFlight) return;
  if (pendingTurns.length >= MAX_PENDING_TURNS) queueOverflow = true;
  else pendingTurns.push(token);
  updateQueue();
  updateControls(false);
}

async function executeManualTurn(token, settle = null) {
  const replanParity = sequence?.lesson?.focus === "wings";
  if (!settle && (!engine || busy)) return;
  busy = true;
  inputInFlight = true;
  updateControls();
  try {
    if (token) {
      if (historyIndex + 1 >= (dimension===4?HYPER_HISTORY_LIMIT:HISTORY_LIMIT)) throw new Error("History is full. Save this session before starting another.");
      // Validate before discarding inspection, playback or undoable state.
      const next = engine({ op: "twist", cfen: state.cfen, moves: token }).state;
      inspector.clear();
      invalidateInput();
      clearSequence();
      await turn(token, Number($("speed").value), settle, next);
      notice(`Turned ${token}.`);
    } else { await settle(); inspector.restoreView(); }
  }
  catch (error) { notice(error.message, true); inspector.restoreView(); }
  finally { busy = false; inputInFlight = false; updateControls(); scheduleTurns(); }
  if (token && replanParity) await hint(true);
}

const orient = view.orient.bind(view);
view.orient = () => { orient(); if (engine && state && !restoring) persistHash(); };
$("mix-seed").addEventListener("input", () => { if (engine && state && !restoring) persistHash(); });
view.selectMove = selectedMove;
view.onTurnStart = () => {
  if (!engine || following || busy || job || running || pendingTurns.length) return false;
  busy = true;
  inputInFlight = true;
  updateControls();
  return true;
};
view.onTurnEnd = (token, settle) => safe(() => manualTurn(token, settle));

function refreshPlayback(persist = true) {
  if (!sequence) return;
  // The place shown is an inspected end, or where playback stands.
  const at = inspector.place(sequence.index, sequence.moves.length);
  $("progress").textContent = `${at} / ${sequence.moves.length}`;
  receiptView.place(at, sequence.moves.length);
  $("scrubber").value = at;
  const first = sequence.highlighted < 0 ? 0 : Math.min(sequence.highlighted, at);
  const last = sequence.highlighted < 0 ? sequence.moves.length - 1 : Math.max(sequence.highlighted, at);
  for (let index = first; index <= last && index < sequence.moves.length; index++) {
    const button = sequence.buttons[index];
    button.classList.toggle("done", index < at);
    button.classList.toggle("current", index === at);
    if (index === at) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  }
  let end = 0, currentStage, selectedStage;
  for (const [index, stage] of sequence.stages.entries()) {
    end += stage.moves.length;
    if (index === sequence.selectedStage && end === at) selectedStage = { stage, end, index };
    if (!currentStage || at >= end) currentStage = { stage, end, index };
  }
  currentStage = selectedStage || currentStage;
  for (const [index, button] of [...$("checkpoints").children].entries()) {
    button.setAttribute("aria-current", currentStage?.index === index && currentStage.end === at ? "step" : "false");
  }
  if (currentStage) {
    const { stage, end } = currentStage;
    const receipt = stage.receipt;
    const checks = receipt ? [receipt.centersSolved ? "Centers solved" : "Centers in progress",
      receipt.edgesPaired ? "12 edges paired" : "Edges in progress",
      ...(receipt.reducedLegal ? ["Legal 3x3"] : receipt.edgesPaired ? [
        ...(receipt.ollParity ? ["OLL parity remains"] : []), ...(receipt.pllParity ? ["PLL parity remains"] : [])] : [])].join(" · ") : stage.cases.join(" + ");
    $("checkpoint-state").textContent = `${stage.name} · ${at === end ? "checkpoint" : `boundary at move ${end}`} · ${checks}`;
  }
  sequence.highlighted = at;
  refreshFollow();
  updateControls(persist);
}

async function sequenceFrames(moves, stages, expected, preparedFrames, start = state) {
  const frames = preparedFrames || [start];
  if (!preparedFrames) for (const [index, move] of moves.entries()) {
    frames.push(engine({ op: "twist", cfen: frames.at(-1).cfen, moves: move }).state);
    if (index % 32 === 31) await new Promise(requestAnimationFrame);
  }
  if (expected && frames.at(-1).cfen !== expected) throw new Error("Sequence did not reach its verified checkpoint.");
  if (stages.length) {
    if (stages.flatMap(stage => stage.moves).join(" ") !== moves.join(" ")) throw new Error("Stage moves differ from the verified solution.");
    let end = 0;
    for (const stage of stages) {
      stage.actions = stageDetails(stage, frames, end);
      end += stage.moves.length;
      if (stage.after?.cfen && stage.after.cfen !== frames[end].cfen) throw new Error("Stage did not reach its verified checkpoint.");
    }
  }
  return frames;
}

// A setup can free a different pair. Compare the two side columns immediately
// before and after the insertion to identify the slot the algorithm filled.
function insertedSlot(before, after) {
  const matches = (face, edge) => face[edge] === face[4] && face[edge + 3] === face[4];
  for (const [slot, a, b] of [["FR", 5, 3], ["FL", 3, 5], ["BL", 5, 3], ["BR", 3, 5]]) {
    const solved = faces => matches(faces[slot[0]], a) && matches(faces[slot[1]], b);
    if (!solved(before.faces) && solved(after.faces)) return slot;
  }
}

function caseLabel(name, before, after) {
  if (before.size !== 3) return name;
  const id = name.split(" · ", 1)[0];
  if (!/^F2L-([1-9]|[1-3]\d|4[01])$/.test(id) &&
      !/^OLL-([1-9]|[1-4]\d|5[0-7])$/.test(id) &&
      !/^PLL-([EFHTVYZ]|[AJNRU][ab]|G[a-d])$/.test(id)) return name;
  const slot = id.startsWith("F2L-") && insertedSlot(before, after);
  const link = document.createElement("a");
  link.href = "./index.html#" + id + (slot && slot !== "FR" ? "-" + slot : "");
  link.textContent = name;
  return link;
}

async function prepareSequence(moves, kind, title, expected, stages = [], preparedFrames) {
  clearReceipt();
  const limit=dimension===4?HYPER_MOVE_LIMIT:MOVE_LIMIT;
  if (moves.length > limit) throw new Error(`Sequences allow at most ${limit} moves.`);
  const inputRevision = revision;
  const wasBusy = busy;
  busy = true;
  updateControls();
  try {
    // Validate the complete candidate before replacing playback or history.
    const frames = await sequenceFrames(moves, stages, expected, preparedFrames);
    if (revision !== inputRevision) throw new Error("The cube changed. Start again from this position.");
    if (kind === "ALGORITHM") clearSequence();
    historyPositions = history.map(() => -1);
    historyPositions[historyIndex] = 0;
    sequence = { moves, frames, index: 0, historyStart: historyIndex, kind, title, stages, selectedStage: null, buttons: [], highlighted: -1 };
    $("sequence-kind").textContent = kind;
    $("sequence-title").textContent = title;
    $("sequence-count").textContent = `${moves.length} moves`;
    $("scrubber").max = moves.length;
    $("sequence-moves").replaceChildren();
    $("checkpoints").replaceChildren();
    $("checkpoints").hidden = stages.length === 0;
    $("checkpoint-state").hidden = stages.length === 0;
    $("sequence-moves").classList.toggle("grouped", stages.length > 0);
    const appendMove = (parent, move, index) => {
      const button = document.createElement("button");
      button.textContent = move;
      button.title = `Jump to after move ${index + 1}`;
      button.addEventListener("click", () => jump(index + 1));
      sequence.buttons.push(button);
      parent.append(button);
    };
    if (stages.length) {
      let index = 0;
      for (const [stageIndex, stage] of stages.entries()) {
        const start = index, end = start + stage.moves.length;
        const checkpoint = document.createElement("button");
        checkpoint.type = "button";
        checkpoint.textContent = `${stage.name}${start === end ? " · skip" : ""}`;
        checkpoint.dataset.index = end;
        checkpoint.dataset.stage = stage.name;
        checkpoint.title = `Jump to ${stage.name} complete · move ${end}`;
        checkpoint.addEventListener("click", () => jump(end, stageIndex));
        $("checkpoints").append(checkpoint);
        const group = document.createElement("section");
        group.className = "sequence-stage";
        group.dataset.stage = stage.name;
        const heading = document.createElement("h3");
        heading.textContent = `${stage.name} · ${stage.turns} turns`;
        const cases = document.createElement("p");
        cases.className = "case-name";
        stage.cases.forEach((name, i) => {
          if (i) cases.append(" + ");
          cases.append(caseLabel(name, stage.actions.at(-1)?.before ?? frames[start], frames[end]));
        });
        const buttons = document.createElement("div");
        group.append(heading, cases);
        if (stage.explanation) {
          const why = document.createElement("p");
          why.className = "stage-why";
          why.textContent = stage.explanation;
          group.append(why);
        }
        if (stage.actions?.length) {
          for (const action of stage.actions) {
            const row = document.createElement("div");
            row.className = "case-action";
            const picture = document.createElement("div");
            picture.className = "recognition-net";
            picture.setAttribute("role", "img");
            picture.setAttribute("aria-label", `Cube before ${action.name}`);
            for (const face of ["U", "L", "F", "R", "B", "D"]) {
              const tiles = document.createElement("div");
              tiles.dataset.face = face;
              for (const color of action.before.faces[face]) {
                const tile = document.createElement("i");
                tile.style.background = colors[color];
                tiles.append(tile);
              }
              picture.append(tiles);
            }
            const detail = document.createElement("div");
            const label = document.createElement("p");
            label.className = "action-name";
            label.append(caseLabel(action.name, action.before, frames[index + action.moves.length]));
            const turns = document.createElement("div");
            turns.className = "action-moves";
            for (const move of action.moves) appendMove(turns, move, index++);
            detail.append(label, turns);
            row.append(picture, detail);
            group.append(row);
          }
        } else {
          group.append(buttons);
          for (const move of stage.moves) appendMove(buttons, move, index++);
        }
        $("sequence-moves").append(group);
      }
    } else {
      const fragment = document.createDocumentFragment();
      for (const [index, move] of moves.entries()) {
        appendMove(fragment, move, index);
        if (size !== 3 && index % 64 === 63) await new Promise(requestAnimationFrame);
      }
      $("sequence-moves").append(fragment);
    }
    if (sequence.buttons.length > 64) {
      let visible = 64;
      const more = document.createElement("button");
      more.dataset.more = "";
      const reveal = () => {
        sequence.buttons.forEach((button, index) => { button.hidden = index >= visible; });
        more.textContent = `+${Math.max(0, sequence.buttons.length - visible)} more`;
        more.hidden = visible >= sequence.buttons.length;
      };
      more.addEventListener("click", () => { visible += 64; reveal(); });
      reveal();
      $("sequence-moves").append(more);
    }
    $("playback").hidden = false;
    refreshPlayback();
  } finally { busy = wasBusy; updateControls(); }
}

function inverseHyper(token){return token.endsWith('2')?token:token.endsWith("'")?token.slice(0,-1):token+"'";}
function exitFollow() {
  following = false; followPending = null; recovering = false;
  document.body.dataset.follow = "false";
  $("follow").hidden = true;
  $("follow-recovery").hidden = true;
  view.setFollowGuide(null);
}

function refreshFollow() {
  if (!following || !sequence) return;
  const move = followPending?.move || sequence.moves[sequence.index];
  const guide = move ? describeTurn(move, size) : null;
  $("follow-count").textContent = `${followPending?.backward ? "Undo step" : "Step"} ${followPending?.ordinal ?? Math.min(sequence.moves.length, sequence.index + 1)} of ${sequence.moves.length}`;
  $("follow-words").textContent = guide?.words || (state.solved ? "All six faces solved." : "Checkpoint complete.");
  $("follow-status").textContent = followPending ? "Make this turn on your cube, then confirm the result matches." : move ? "Ready? Preview the result, then turn your cube." : "Compare all six faces with your cube.";
  const start = state;
  const faceColor = face => colorNames[start.faces[face][Math.floor(size*size/2)]];
  $("follow-grip").textContent = size % 2 ? `Keep ${faceColor("U")} on top and ${faceColor("F")} in front.` : "Keep the same top and front as the labeled view.";
  view.setFollowGuide(guide ? {...guide, move} : null);
}

function startFollow() {
  if (!sequence || busy || job || dimension !== 3) return;
  inspector.returnToPlayback();
  running = false; following = true; followPending = null; recovering = false;
  document.body.dataset.follow = "true";
  $("follow").hidden = false;
  $("follow-recovery").hidden = true;
  $("view-3d").click();
  view.center();
  refreshFollow(); updateControls();
  $("follow").scrollIntoView({block:"nearest"});
}

async function followNext() {
  if (!following || followPending || recovering || busy || job || sequence.index >= sequence.moves.length) return;
  const previousIndex = sequence.index;
  followPending = {move:sequence.moves[sequence.index], ordinal:sequence.index+1};
  await stepSequence();
  if (sequence.index === previousIndex) followPending = null;
  refreshFollow(); updateControls();
}

function followBack() {
  if (!following || followPending || recovering || busy || job || !sequence.index) return;
  const index = sequence.index;
  const pending = {move:inverseTurn(sequence.moves[index-1]), ordinal:index, backward:true};
  if (jump(index-1)) followPending = pending;
  refreshFollow(); updateControls();
}

function describeCorrection() {
  $("follow-correction-description").textContent = describeTurn($("follow-correction").value, size).words;
  $("follow-corrections").textContent = followCorrections.length ? `${followCorrections.length} extra turns recorded. Choose the next turn.` : "";
}

function recoverFollow() {
  if (!following || busy || job) return;
  recovering = true;
  $("follow-recovery").hidden = false;
  $("follow-error").textContent = "";
  followCorrections = [];
  $("follow-corrections").textContent = "";
  $("follow-correction").replaceChildren();
  for (const move of correctionTurns(size)) {
    const option = document.createElement("option");
    option.value = move; option.textContent = describeTurn(move,size).words;
    $("follow-correction").append(option);
  }
  describeCorrection();
  $("follow-faces").replaceChildren();
  for (const [face,name] of Object.entries({U:"Top",R:"Right",F:"Front",D:"Bottom",L:"Left",B:"Back"})) {
    const label = document.createElement("label"); label.textContent = name;
    const input = document.createElement("input"); input.dataset.face = face;
    input.setAttribute("aria-label", `${name} sticker colors`); input.value = state.faces[face].join("");
    input.maxLength = size*size; input.spellcheck = false;
    label.append(input); $("follow-faces").append(label);
  }
  updateControls();
}

async function replanFollow(reenter) {
  if (!following || !recovering || busy || job) return;
  $("follow-error").textContent = "";
  try {
    let next, correction;
    if (reenter) {
      const faces = [...$("follow-faces").querySelectorAll("input")].map(input => input.value.trim().toUpperCase());
      if (faces.some(face => face.length !== size*size || !/^[WYROBG]+$/.test(face))) throw new Error(`Enter ${size*size} colors for every face.`);
      next = engine({op:"state", cfen:state.cfen.split("|")[0]+"|"+faces.join("/")}).state;
    } else {
      correction = [...followCorrections, $("follow-correction").value];
      next = engine({op:"twist", cfen:state.cfen, moves:correction.join(" ")}).state;
    }
    busy = true; updateControls();
    // Undo any recorded drift, then follow the already verified suffix.
    let result = next.solved ? {moves:[], state:next} : null;
    if (!result && sequence.frames.at(-1).solved) {
      if (correction) result = {moves:[...correction.toReversed().map(inverseTurn), ...sequence.moves.slice(sequence.index)], state:sequence.frames.at(-1)};
      else {
        const moves = await recoverVerifiedPath(engine, next, sequence);
        if (moves) result = {moves, state:sequence.frames.at(-1)};
      }
    }
    // Keep the existing checkpoint recoverable until the whole replacement is verified.
    if (!result) {
      if (!capabilities(size).solve) throw new Error("Record the extra turns in order, including layers and grip changes, then replan. Or return to the preview.");
      result = await computeSequence({op:"solve", cfen:next.cfen, method:$("solve-method").value, prepareFrames:false}, "Replanning from your real cube…");
    }
    if (result.moves.length > MOVE_LIMIT) throw new Error("The corrected path is too long. Match the preview and try again.");
    const frames = await sequenceFrames(result.moves, result.stages || [], result.state.cfen, null, next);
    freshState(next, "", next.cfen);
    await prepareSequence(result.moves, "SOLUTION", "Your corrected path to solved", result.state.cfen, result.stages || [], frames);
    busy = false; startFollow();
    notice("New solution ready. Continue with your corrected cube.");
  } catch (error) { $("follow-error").textContent = error.message; }
  finally { busy = false; updateControls(); }
}

$("follow-start").addEventListener("click", startFollow);
$("follow-next").addEventListener("click", () => safe(followNext));
$("follow-back").addEventListener("click", followBack);
$("follow-confirm").addEventListener("click", () => {
  if (!following || !followPending || recovering || busy || job) return;
  followPending = null; finishSequence(); refreshFollow(); updateControls();
});
$("follow-mismatch").addEventListener("click", recoverFollow);
$("follow-correction").addEventListener("change", describeCorrection);
$("follow-add-correction").addEventListener("click", () => {
  if (!recovering || busy || job) return;
  if (followCorrections.length >= MOVE_LIMIT - 1) { $("follow-error").textContent = "Too many extra turns. Return to the preview."; return; }
  followCorrections.push($("follow-correction").value);
  describeCorrection();
});
$("follow-clear-corrections").addEventListener("click", () => {
  if (!recovering || busy || job) return;
  followCorrections = [];
  describeCorrection();
});
$("follow-resume").addEventListener("click", () => { recovering = false; $("follow-recovery").hidden = true; updateControls(); });
$("follow-correct").addEventListener("click", () => safe(() => replanFollow(false)));
$("follow-reenter").addEventListener("click", () => safe(() => replanFollow(true)));
$("follow-exit").addEventListener("click", () => { exitFollow(); updateControls(); });

function jump(index, selectedStage = null) {
  if (inspector.active() || !sequence || busy || job) return false;
  running = false;
  index = Math.max(0, Math.min(sequence.moves.length, index));
  // 4D sessions retain the actual forward or inverse twists for every scrub.
  if (!following && historyIndex + 1 >= (dimension===4?HYPER_HISTORY_LIMIT:HISTORY_LIMIT)) { notice("History is full. Save this session before starting another.", true); return false; }
  if(dimension===4){
    const from=sequence.index,step=index>=from?1:-1;
    if(historyIndex+Math.abs(index-from)>=HYPER_HISTORY_LIMIT){notice("History is full. Save this session before starting another.",true);return;}
    for(let at=from;at!==index;at+=step){
      const token=step===1?sequence.moves[at]:inverseHyper(sequence.moves[at-1]);
      if(historyIndex+1>=HYPER_HISTORY_LIMIT)throw new Error("History is full. Save this session before starting another.");
      record(sequence.frames[at+step],token);
    }
  }else record(sequence.frames[index], null, `Step ${index}`);
  sequence.index = index;
  sequence.selectedStage = selectedStage;
  showState(sequence.frames[index]);
  refreshPlayback();
  finishSequence();
  return true;
}

function finishSequence() {
  if (!sequence || sequence.index !== sequence.moves.length || (following && followPending)) return;
  running = false;
  if (sequence.kind === "CHECKPOINT") notice("Checkpoint reached. Compare the check above, then ask for your next hint.");
  else notice(state.solved ? (dimension===4?"Puzzle complete. All eight cells are solved.":"Cube complete. All six faces are solved.") : "Sequence complete.");
}

async function stepSequence() {
  if (inspector.active() || !sequence || busy || job || sequence.index >= sequence.moves.length) return;
  busy = true;
  updateControls();
  try {
    await turn(sequence.moves[sequence.index], Number($("speed").value), null, sequence.frames[sequence.index + 1]);
    sequence.index++;
    finishSequence();
    refreshPlayback();
  } catch (error) { running = false; notice(error.message, true); view.render(state); }
  finally { busy = false; updateControls(); }
}

async function playSequence() {
  if (running) { running = false; updateControls(); return; }
  if (inspector.active() || following || !sequence || busy || job || pendingTurns.length) return;
  running = true;
  updateControls();
  while (running && sequence && sequence.index < sequence.moves.length) {
    if(dimension===4 && Number($("speed").value)===70){
      busy=true;updateControls();
      try{
        const end=Math.min(sequence.index+8,sequence.moves.length);
        while(sequence.index<end){
          record(sequence.frames[sequence.index+1],sequence.moves[sequence.index]);
          sequence.index++;
        }
        showState(sequence.frames[sequence.index]);finishSequence();refreshPlayback();
      }catch(error){running=false;notice(error.message,true);view.render(state);}
      finally{busy=false;updateControls();}
    }else await stepSequence();
    if(dimension===4 && running)await new Promise(requestAnimationFrame);
  }
  running = false;
  refreshPlayback();
}

function compute(request, label, onIncumbent) {
  const inputRevision = revision, id = ++requestID;
  if (job) throw new Error("Another task is already running.");
  running = false;
  const requestedRevision = adapter.revision;
  const retainWorker = dimension===4 || size !== 3;
  const worker = retainWorker ? (computeWorker ??= new Worker(new URL("./worker.js", import.meta.url), { type: "module" })) :
    new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  const frames = request.prepareFrames ? [state] : null;
  notice(label);
  return new Promise((resolve, reject) => {
    let deliveries = Promise.resolve();
    let finished = false, phase = "loading", completed = 0, total = 0, computedWallMs;
    const started = performance.now();
    const progress = () => {
      if (request.op !== "solve" || (size === 3 && dimension!==4)) return;
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      notice(phase === "replay" ? `Preparing playback · ${completed} / ${total} moves. Cancel anytime.` :
        `${phase === "loading" ? "Loading the cube engine" : `Solving ${dimension===4?`${size}⁴`:`${size} × ${size}`}`} · ${seconds}s elapsed. Cancel anytime.`);
    };
    const ticker = setInterval(progress, 250);
    const finish = (error, result) => {
      if (finished) return;
      if (!error && revision !== inputRevision) error = new Error("The cube changed. Start again from this position.");
      finished = true;
      clearTimeout(timer);
      clearInterval(ticker);
      // Termination interrupts synchronous WASM search without waiting for it to yield.
      if (error || !retainWorker) {
        worker.terminate();
        if (worker === computeWorker) computeWorker = null;
      }
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      job = null;
      $("cancel-search").hidden = true;
      $("find").hidden = false;
      updateControls();
      if (!error && !adapter.accepts(requestedRevision)) error = new Error("Cube changed. Solve again.");
      if (error) reject(error); else resolve({ ...result, ...(frames ? { frames } : {}), computedWallMs: computedWallMs ?? performance.now() - started });
    };
    const timeout = request.op === "solve" && size !== 3 ? 120000 : 30000;
    const timer = setTimeout(() => finish(new Error(request.op === "find" ? "The search took more than 30 seconds. Try a smaller depth or a more flexible target." : "The solver reached its time limit. Try again or use a simpler state.")), timeout);
    job = { cancel: message => finish(new Error(message || `${request.op === "find" ? "Search" : "Computation"} canceled.`)) };
    updateControls();
    worker.onmessage = ({ data }) => {
      deliveries = deliveries.then(async () => {
        if (finished || data.id !== id || data.revision !== inputRevision || revision !== inputRevision) return;
        if (data.type === "asset") {
          if (Object.hasOwn(solverAssets, data.key) && data.bytes instanceof Uint8Array && data.bytes.length === solverAssets[data.key].bytes) {
            solverAssetBytes.set(data.key, data.bytes);
          }
        } else if (data.type === "progress" || data.type === "frames") {
          phase = data.type === "frames" ? "replay" : data.phase;
          if (phase === "replay" && computedWallMs === undefined) computedWallMs = performance.now() - started;
          completed = data.completed || 0; total = data.total || 0;
          if (data.frames) frames.push(...data.frames);
          progress();
        } else if (data.type === "incumbent") {
          if (adapter.accepts(requestedRevision)) await onIncumbent?.(data.data);
        } else finish(data.ok ? null : Object.assign(new Error(data.error), { code: data.code }), data.data);
      }).catch(error => finish(error));
    };
    worker.onerror = event => {
      if (finished || revision !== inputRevision) return;
      event.preventDefault();
      finish(Object.assign(new Error(event.message || "The cube worker could not start. Check your connection and try again."), { code: "asset-load" }));
    };
    const assets = [...solverAssetBytes].filter(([key]) => key === "coordinates" || key === `nxn-${size}`);
    worker.onmessageerror = () => finish(new Error("The cube worker could not return its result. Try again."));
    try { worker.postMessage({ id, revision: inputRevision, request, module: engine.module, assets }); }
    catch (error) { finish(error); }
  });
}

function setMode(mode) {
  if (mode === "lesson" && (size > 7 || dimension === 4) || mode === "search" && (size !== 3 || dimension === 4)) return;
  currentMode = mode;
  for (const name of ["practice", "lesson", "search"]) {
    $(name).hidden = name !== mode;
    $(`tab-${name}`).setAttribute("aria-selected", String(name === mode));
    $(`tab-${name}`).tabIndex = name === mode ? 0 : -1;
  }
  if (engine && state && !restoring) persistHash();
}

async function computeSequence(request, label, onIncumbent) {
  clearReceipt();
  const inputRevision = revision;
  const result = await compute(request, label, onIncumbent);
  if (revision !== inputRevision) throw new Error("The cube changed. Start again from this position.");
  return result;
}

async function solve() {
  if (dimension!==4 && !capabilities(size).solve) throw new Error("Solve is available on 2 × 2 through 7 × 7.");
  const started = performance.now();
  const startCFEN = state.cfen, inputRevision = revision;
  const progressive = dimension === 3 && size === 3 && $("solve-method").value === "kociemba" && $("keep-searching").checked;
  const present = async result => {
    await prepareSequence(result.moves, "SOLUTION", `Your path to solved${result.method === "kociemba" ? " · not proven shortest" : ""} · ${result.method}`, result.state.cfen, result.stages, result.frames);
  };
  const result = await computeSequence({ op: "solve", dimension, size, unverified:!!state.unverified, keepSearching: progressive, cfen: startCFEN, method: $("solve-method").value, prepareFrames: dimension === 4 || size !== 3, profile: $("cube").hasAttribute("data-profile-solve") }, "Finding a verified solution…", async result => {
    await present(result);
    notice(`${result.moves.length} moves · not proven shortest · Searching for fewer…`);
  });
  await present(result);
  if (result.method === "cfop") {
    const compact = await computeSequence({ op: "solve", cfen: startCFEN, method: "kociemba" }, "Comparing with Kociemba…");
    const turns = moves => moves.filter(move => !/^[xyz]/.test(move)).length;
    $("sequence-title").textContent = `CFOP ${turns(result.moves)} turns · Kociemba ${turns(compact.moves)} turns`;
  }
  $("cube").dataset.solveMs = result.solveMs ?? result.computedMs;
  $("cube").dataset.solveWallMs = result.computedWallMs ?? performance.now() - started;
  if (result.runtime) $("cube").dataset.solveRuntime = JSON.stringify(result.runtime);
  if (dimension === 3) {
    const receipt = validateReceipt(result.receipt, {initialCFEN:startCFEN, size, method:result.method,
      revision:inputRevision, moves:result.moves, replay:sequence.frames.at(-1)});
    showReceipt(receipt);
  }
  updateControls();
  notice(result.moves.length ? "Solution ready. Play, step through, or drag the slider to explore." : "Your cube is already solved.");
}

async function hint(parity = false) {
  if (size !== 3) {
    const result = await computeSequence({ op: "solve", cfen: state.cfen, method: "reduction", prepareFrames: true }, "Planning your checkpoints…");
    const lesson = {
      title: parity ? "4 × 4 · Wing parity" : `${size} × ${size} · Solve and Learn`,
      check: parity ? "After OLL parity, the paired wings have a legal orientation. Finish reduction before the final 3 × 3." : "Click a checkpoint to inspect its completed state.",
      actions: [{ instruction: parity ? "A paired edge can look flipped on an even cube. Watch the outlined wings: the correction turns inner layers, then restores the centers and pairs." : size === 2 ? "Place and orient the eight corners." : "Build centers, pair wings, correct parity when needed, then solve the reduced cube.", moves: [] }],
      ...(parity ? { focus: "wings" } : {})
    };
    await prepareSequence(result.moves, "CHECKPOINT", lesson.title, result.state.cfen, result.stages, result.frames);
    sequence.lesson = lesson;
    showLesson(lesson);
    setMode("lesson");
    updateControls();
    notice("Checkpoints ready. Play the correction or explore each boundary.");
    return;
  }
  if ($("solve-method").value === "cfop") {
    const result = await computeSequence({ op: "solve", cfen: state.cfen, method: "cfop" }, "Planning your CFOP checkpoint…");
    const stage = result.stages.find(stage => stage.moves.length);
    if (!stage) { notice("Lesson complete."); return; }
    const lesson = { title: stage.name, check: stage.cases.join(" · "), actions: [{ instruction: stage.cases.join(" · "), moves: stage.moves }] };
    await prepareSequence(stage.moves, "CHECKPOINT", stage.name, stage.after.cfen, [stage]);
    sequence.lesson = lesson;
    showLesson(lesson);
    updateControls();
    return;
  }
  const result = await computeSequence({ op: "learn", cfen: state.cfen }, "Planning your next beginner checkpoint…");
  const step = result.steps[0];
  if (!step) { $("lesson-content").textContent = "All six faces are solved. You’ve reached the final checkpoint."; notice("Lesson complete."); return; }
  showLesson(step);
  await prepareSequence(step.moves, "CHECKPOINT", step.title, step.after.cfen, [{ name: step.title, cases: [step.check], moves: step.moves, turns: step.moves.filter(move => !/^[xyz]/.test(move)).length, after: step.after }]);
  sequence.lesson = { title: step.title, check: step.check, actions: step.actions };
  updateControls();
  notice("Follow the moves, check your cube, then get the next hint. Your own turns are always recoverable.");
}

async function parityExample() {
  configureSize(4);
  const moves = "2R2 B2 U2 2L U2 2R' U2 2R U2 F2 2R F2 2L' B2 2R2";
  freshState(engine({ op: "twist", size: 4, moves }).state, moves);
  setView("net");
  await hint(true);
}

function showLesson(step) {
  document.body.toggleAttribute("data-parity-lesson", step.focus === "wings");
  $("lesson-content").replaceChildren();
  const title = document.createElement("h3");
  title.textContent = step.title;
  $("lesson-content").append(title);
  for (const action of step.actions) {
    const box = document.createElement("div");
    box.className = "lesson-action";
    box.textContent = action.instruction;
    const moves = document.createElement("code");
    moves.textContent = action.moves.join(" ");
    box.append(moves);
    $("lesson-content").append(box);
  }
  const check = document.createElement("p");
  check.className = "checkpoint-check";
  check.textContent = `Check: ${step.check}`;
  $("lesson-content").append(check);
  const next = document.createElement("button");
  next.className = "secondary";
  next.textContent = "Next hint →";
  next.addEventListener("click", () => { if (!busy && !job) safe(() => hint(step.focus === "wings")); });
  $("lesson-content").append(next);
}

async function find() {
  const startCFEN = state.cfen;
  const target = $("target").value.trim();
  const maxDepth = Number($("depth").value);
  if (!Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 10) throw new Error("Choose a whole-number depth from 0 to 10.");
  const pending = computeSequence({ op: "find", cfen: startCFEN, target, maxDepth }, "Searching from your current cube… You can cancel anytime.");
  $("find").hidden = true;
  $("cancel-search").hidden = false;
  const result = await pending;
  if (!result.found) { $("search-result").textContent = `No path found within ${maxDepth} moves.`; notice("Search finished. Try a larger depth or allow more wildcard stickers."); return; }
  $("search-result").textContent = result.moves.length ? `Found ${result.moves.length} moves: ${result.moves.join(" ")}` : "Your cube already matches this target.";
  await prepareSequence(result.moves, "SEARCH RESULT", "Your path to the pattern", result.state.cfen);
  notice("Search complete. Play the result to reach your target.");
}

function randomScramble() {
  return dimension>=4?hyperMix($("mix-seed").value||"practice",dimension):practiceMix($("mix-seed").value || "practice", size);
}

async function mix() {
  const moves = randomScramble();
  freshState(initial, moves.join(" "));
  busy = true;
  updateControls();
  try {
    for (const move of moves) {
      await turn(move, 65);
      // Save each committed frame even while the next scramble turn animates.
      persistHash();
    }
    notice(dimension>=4?`${dimension>=5?30:50}-move practice mix. Rewind follows your move history.`:size === 3 ? "Fresh scramble. Try a sequence, a lesson, or a full solution." : size > 7 ? "Fresh scramble. Explore every layer." : "Fresh scramble. Explore layers or play a full solution.");
  }
  finally { busy = false; updateControls(); }
}

async function algorithm() {
  const moves = engine({ op: "twist", size, moves: $("algorithm").value }).moves;
  if (!moves.length) throw new Error("Type an algorithm first, for example R U R' U'.");
  await prepareSequence(moves, "ALGORITHM", "Explore your sequence");
  await playSequence();
}

async function restoreHash(text, allowLarge = false) {
  if (!allowLarge && byteLength(`${new URL("./solver.html", location.href).href}#${text}`) > LINK_BYTES) throw new Error("This link is too large. Open a session file instead.");
  if (text === "file-required") throw new Error("Open your saved session file to restore this cube.");
  if (text === "local") {
    const source = sessionStorage.getItem(LOCAL_SESSION);
    if (!source) throw new Error("Open your saved session file to restore this cube.");
    return restoreSession(source, true);
  }
  const portable = new URLSearchParams(text);
  if (portable.has("handoff")) {
    const prepared = readHandoff(text, engine);
    return restoreSession(encodeSession(prepared.portable || prepared.data));
  }
  if (portable.has("session")) return restoreSession(portable.get("session"), true);
  const params = new URLSearchParams(text);
  let newBase = params.get("state") || "";
  if(/^H[4567]\|/.test(newBase))throw new Error("Open a hypercube session link instead.");
  const newScramble = params.get("scramble") || "";
  const alg = params.get("alg") || "";
  const sizeText = params.get("size") || "3";
  const nextSize = parseSize(sizeText);
  // Validate the entire link before changing any visible state.
  const next = engine({ op: "state", size: nextSize, cfen: newBase, moves: newScramble }).state;
  if (newBase) newBase = engine({ op: "state", size: nextSize, cfen: newBase }).state.cfen;
  const moves = engine({ op: "twist", size: nextSize, moves: alg }).moves;
  if (moves.length >= HISTORY_LIMIT) throw new Error("Too many moves in this link.");
  const indexText = params.get("index") || "0";
  if (!/^\d+$/.test(indexText) || Number(indexText) > moves.length) throw new Error("Invalid playback position in this link.");
  const index = Number(indexText);
  const current = engine({ op: "twist", cfen: next.cfen, moves: moves.slice(0, index).join(" ") }).state;
  if (params.has("current") && engine({ op: "state", size: nextSize, cfen: params.get("current") }).state.cfen !== current.cfen) {
    throw new Error("The saved cube does not match its playback position.");
  }
  const kind = params.get("kind") || "ALGORITHM";
  if (nextSize !== 3 && ["CHECKPOINT", "SEARCH RESULT"].includes(kind)) throw new Error("Lessons and search are 3x3-only.");
  if (!["ALGORITHM", "SOLUTION", "CHECKPOINT", "SEARCH RESULT"].includes(kind)) throw new Error("Invalid sequence kind in this link.");
  const title = params.get("title") || "Shared sequence";
  if (title.length > 256) throw new Error("The sequence title is too long.");
  const stages = JSON.parse(params.get("stages") || "[]");
  if (!Array.isArray(stages) || stages.length > 32 || stages.some(stage => !stage || typeof stage.name !== "string" || stage.name.length > 256 || !Number.isInteger(stage.turns) || !Array.isArray(stage.cases) || stage.cases.length > 64 || stage.cases.some(name => typeof name !== "string" || name.length > 256) || !Array.isArray(stage.moves) || stage.moves.some(move => typeof move !== "string")) || (stages.length && stages.flatMap(stage => stage.moves).join(" ") !== moves.join(" "))) {
    throw new Error("Invalid playback stages in this link.");
  }
  const explorer = params.has("explorer") ? JSON.parse(params.get("explorer")) : null;
  let savedHistory;
  if (explorer) {
    if (nextSize !== 3 || explorer.version !== 1 || typeof explorer.seed !== "string" || explorer.seed.length > 100 || !Array.isArray(explorer.history) || !explorer.history.length || explorer.history.length > HISTORY_LIMIT || !Array.isArray(explorer.labels) || explorer.labels.length !== explorer.history.length || explorer.labels.some(label => typeof label !== "string" || label.length > 256) || !Number.isInteger(explorer.index) || explorer.index < 0 || explorer.index >= explorer.history.length || !Array.isArray(explorer.camera) || explorer.camera.length !== 2 || explorer.camera.some(value => !Number.isFinite(value) || Math.abs(value) > 36000)) throw new Error("Invalid explorer session.");
    savedHistory = explorer.history.map(cfen => engine({op:"state",size:3,cfen}).state);
    if (explorer.positions && (!Array.isArray(explorer.positions) || explorer.positions.length !== savedHistory.length || explorer.positions.some((position, i) => !Number.isInteger(position) || position < -1 || position > moves.length || (position >= 0 && engine({op:"twist",cfen:next.cfen,moves:moves.slice(0,position).join(" ")}).state.cfen !== savedHistory[i].cfen)))) throw new Error("Invalid saved log positions.");
    if (savedHistory[explorer.index].cfen !== current.cfen) throw new Error("Saved log does not match the current cube.");
  }
  const wasBusy = busy;
  restoring = true;
  busy = true;
  updateControls();
  try {
    const frames = await sequenceFrames(moves, stages, null, null, next);
    if (kind === "SOLUTION" && !frames.at(-1).solved) throw new Error("The saved solution does not finish solved.");
    job?.cancel("The cube changed. Start again from this position.");
    // Rebuild teaching text from the sequence's starting cube, including links
    // saved before lessons carried their instructions through a reload.
    let lesson;
    if (kind === "CHECKPOINT") {
      const result = await compute({ op: "learn", cfen: next.cfen }, "Restoring your beginner checkpoint…");
      lesson = result.steps[0];
      if (!lesson || lesson.moves.join(" ") !== moves.join(" ")) throw new Error("The saved moves do not match this beginner checkpoint.");
      const after = engine({ op: "twist", cfen: next.cfen, moves: moves.join(" ") }).state;
      if (after.cfen !== lesson.after.cfen) throw new Error("The saved lesson did not reach its verified checkpoint.");
    }
    freshState(next, newScramble, newBase);
    $("algorithm").value = params.get("draft") ?? alg;
    if (lesson) { showLesson(lesson); setMode("lesson"); }
    if (moves.length || params.has("index")) {
      await prepareSequence(moves, kind, title, null, stages, frames);
      history = sequence.frames.slice();
      historyMoves = [null, ...moves];
      historyLabels = ["Start", ...moves];
      historyPositions = history.map((_, position) => position);
      historyIndex = index;
      sequence.index = index;
      showState(current);
      refreshPlayback();
    }
    if (explorer) {
      history = savedHistory; historyLabels = explorer.labels; historyIndex = explorer.index;
      // Legacy logs did not distinguish physical turns from arbitrary jumps.
      historyMoves = history.map(() => null);
      historyPositions = explorer.positions || history.map(frame => sequence ? sequence.frames.findIndex(candidate => candidate.cfen === frame.cfen) : -1);
      $("mix-seed").value = explorer.seed;
      [view.pitch, view.yaw] = explorer.camera;
      view.orient(); renderLog();
    }
  } finally { restoring = false; busy = wasBusy; updateControls(); }
  updateControls();
  notice(moves.length ? "Saved cube loaded. Press Play to continue its sequence." : "Saved cube loaded.");
}

function sessionData() {
  const saved = sequence ? { base: sequence.frames[0].cfen, moves: sequence.moves, index: sequence.index, kind: sequence.kind,
    title: sequence.title, selectedStage: sequence.selectedStage,
    stages: sequence.stages.map(stage => ({ ...stage, after: stage.after ? { cfen: stage.after.cfen } : undefined })) } : null;
  if(dimension>=4)return {version:2,dimension,size,...(showcase ? {showcase} : {}),base:history[0].cfen,moves:historyMoves.slice(1),cursor:historyIndex,seed:$("mix-seed").value,view:hyperView.export(),scramble,sequence:saved,positions:sequence?[...historyPositions]:history.map(()=>-1)};
  const receipt = inspector.snapshot().receipt;
  return { version: 1, size, ...(showcase ? {showcase} : {}), history: history.map((frame, index) => ({ cfen: frame.cfen, move: historyMoves[index] ?? null, position: sequence ? historyPositions[index] : -1 })),
    explorer: { seed: $("mix-seed").value, labels: [...historyLabels], camera: [view.pitch, view.yaw], method: $("solve-method").value, mode: currentMode, view: $("net").hidden ? "3d" : "net" },
    cursor: historyIndex, draft: $("algorithm").value, scramble, base: baseCFEN,
    ...(receipt ? {receipt:portableReceipt(receipt)} : {}),
    sequence: sequence ? { base: sequence.frames[0].cfen, moves: sequence.moves, index: sequence.index, kind: sequence.kind,
      title: sequence.title, selectedStage: sequence.selectedStage, ...(sequence.lesson ? { lesson: sequence.lesson } : {}),
      stages: sequence.stages.map(stage => ({ ...stage, actions: stage.actions?.map(({ name, moves }) => ({ name, moves })), after: stage.after ? { cfen: stage.after.cfen } : undefined })) } : null };
}

function persistHash() {
  const data = sessionData();
  rememberShowcase(data);
  returnDemo.hidden = !showcase;
  if (showcase) returnDemo.href = new URL("./solver.html", location.href).href + "#demo-local=" + (showcase.returnID || showcase.id);
  const source = encodeSession(data);
  const hash = sessionHash(source);
  const fits = byteLength(new URL("./solver.html", location.href).href + hash) <= LINK_BYTES;
  // A full local copy allows reload even when the share link cannot hold it.
  try { sessionStorage.setItem(LOCAL_SESSION, source); }
  catch {
    if (!fits) {
      historyReplace(showcase ? `#handoff=${showcase.id}` : "#file-required");
      notice("Save a session file before reloading; this cube is too large for a link.", true); return false;
    }
  }
  $("session-file-note").hidden = fits;
  const nextHash = fits ? hash : showcase ? `#handoff=${showcase.id}` : "#local";
  if (location.hash !== nextHash) historyReplace(nextHash);
}

async function restoreSession(source, useLatest = false) {
  if (byteLength(source) > FILE_BYTES) throw new Error("Session files must be 16 MiB or smaller.");
  const legacy = JSON.parse(source);
  if (legacy?.version === 1 && typeof legacy.hash === "string" && Object.keys(legacy).every(key => ["version", "hash"].includes(key))) {
    if (!legacy.hash.startsWith("#") || !new URLSearchParams(legacy.hash.slice(1)).has("explorer")) throw new Error("Invalid session file.");
    return restoreHash(legacy.hash.slice(1), true);
  }
  let prepared = parseSession(source, engine);
  if (useLatest) prepared = latestShowcase(prepared, engine);
  const { data, sequence: saved } = prepared;
  job?.cancel("The cube changed. Start again from this position.");
  const wasBusy = busy;
  restoring = true;
  busy = true;
  updateControls();
  try {
    if(data.dimension>=4)await ensureHyperView();
    let lesson;
    if (saved?.kind === "CHECKPOINT" && !saved.lesson) {
      const result = await compute({ op: "learn", cfen: saved.base }, "Restoring your beginner checkpoint…");
      lesson = result.steps[0];
      if (!lesson || lesson.moves.join(" ") !== saved.moves.join(" ") || lesson.after.cfen !== saved.frames.at(-1).cfen) {
        throw new Error("The saved moves do not match this beginner checkpoint.");
      }
    }
    running = false;
    view.cancelDrag();
    showcase = data.showcase;
    freshState(prepared.history[data.cursor], data.scramble, data.base);
    if(data.dimension>=4)hyperView.restore(data.view);
    if (data.explorer?.method) $("solve-method").value = data.explorer.method;
    $("algorithm").value = data.draft;
    if (lesson) { showLesson(lesson); setMode("lesson"); }
    if (saved) {
      await prepareSequence(saved.moves, saved.kind, saved.title, null, saved.stages, saved.frames);
      sequence.index = saved.index;
      sequence.selectedStage = saved.selectedStage;
      if (saved.lesson) { sequence.lesson = saved.lesson; showLesson(saved.lesson); }
    }
    history = prepared.history;
    historyMoves = data.history.map(entry => entry.move);
    historyLabels = data.explorer?.labels || data.history.map((entry, index) => entry.move ?? (index ? "Move" : "Start"));
    $("mix-seed").value = data.explorer?.seed ?? "practice";
    [view.pitch, view.yaw] = data.explorer?.camera || [-25, -33];
    if (data.dimension !== 4) setView(data.explorer?.view || "3d");
    setMode(data.explorer?.mode || (saved?.kind === "CHECKPOINT" ? "lesson" : "practice"));
    view.orient();
    historyPositions = data.history.map(entry => entry.position);
    historyIndex = data.cursor;
    if (prepared.receipt) showReceipt(prepared.receipt);
    showState(history[historyIndex]);
    if (sequence) refreshPlayback();
    notice(prepared.receipt ? 'Recorded result opened. Moves verified to solved.' : "Session opened. Every move is ready.");
  } finally { restoring = false; busy = wasBusy; updateControls(); }
}

function saveSession() {
  const source = encodeSession(sessionData());
  const url = URL.createObjectURL(new Blob([source], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "cube-session.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copy(text, message) {
  try { await navigator.clipboard.writeText(text); notice(message); }
  catch {
    notice("Clipboard unavailable. The text is selected so you can copy it.");
    const field = document.createElement("input");
    field.readOnly = true;
    field.value = text;
    field.setAttribute("aria-label", "Text to copy");
    field.style.width = "100%";
    field.style.marginTop = "8px";
    $("notice").append(field);
    field.select();
  }
}

async function safe(action) {
  try { await action(); }
  catch (error) {
    notice(error.message, true);
    if (error.code !== "asset-load" || !buildVersion) return;
    try {
      const response = await fetch(new URL("./version.json", import.meta.url), { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!response.ok) return;
      const { version } = await response.json();
      if (/^[a-f0-9]{16}$/.test(version) && version !== buildVersion) {
        $("update-notice").hidden = false;
        if ($("notice").textContent === error.message) notice("Your cube and playback will be kept when you reload.");
      }
    } catch { /* An unavailable version check leaves the original network error visible. */ }
  }
}

for (const prime of [false, true]) for (const face of ["U", "D", "L", "R", "F", "B"]) {
  const button = document.createElement("button");
  const token = face + (prime ? "'" : "");
  button.textContent = face + (prime ? "′" : "");
  button.dataset.move = token;
  button.disabled = true;
  button.classList.toggle("prime", prime);
  button.setAttribute("aria-label", `Turn ${token}`);
  button.addEventListener("click", () => safe(() => manualTurn(selectedMove(token))));
  $("move-buttons").append(button);
}
for (const token of ["M", "E", "S", "x", "y", "z", "Rw", "Lw", "Uw", "Dw", "Fw", "Bw"]) {
  const button = document.createElement("button");
  button.dataset.move = token;
  button.textContent = token;
  button.disabled = true;
  button.addEventListener("click", event => safe(() => manualTurn(token + (event.shiftKey ? "'" : ""))));
  $("extra-moves").append(button);
}
for (const mode of ["practice", "lesson", "search"]) $(`tab-${mode}`).addEventListener("click", () => setMode(mode));
document.querySelector(".tabs").addEventListener("keydown", event => {
  const modes = dimension === 4 || size > 7 ? ["practice"] : size === 3 ? ["practice", "lesson", "search"] : ["practice", "lesson"];
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const index = event.key === "Home" ? 0 : event.key === "End" ? modes.length - 1 : (modes.indexOf(currentMode) + (event.key === "ArrowRight" ? 1 : modes.length - 1)) % modes.length;
  setMode(modes[index]);
  $(`tab-${modes[index]}`).focus();
});
$("scramble").addEventListener("click", () => safe(mix));
$("solve-method").addEventListener("change", updateControls);
$("solve").addEventListener("click", () => safe(solve));
$("solve-method").addEventListener("change", () => { if (engine && state && !restoring) persistHash(); });
$("run-algorithm").addEventListener("click", () => safe(algorithm));
$("algorithm").addEventListener("input", () => { if (engine && state && !restoring) persistHash(); });
$("start-lesson").addEventListener("click", () => safe(() => hint(sequence?.lesson?.focus === "wings")));
$("parity-example").addEventListener("click", () => safe(parityExample));
$("find").addEventListener("click", () => safe(find));
$("cancel-search").addEventListener("click", () => job?.cancel());
$("cancel-task").addEventListener("click", () => job?.cancel());
async function startPuzzle(value) {
  const isHypercube = value.startsWith("h");
  if (isHypercube) await ensureHyperView();
  const higher = /^h([5-7])-3$/.exec(value);
  configureSize(higher ? 3 : Number(value.replace("h", "")), higher ? Number(higher[1]) : isHypercube ? 4 : 3);
  freshState(initial);
}

$("size").addEventListener("change", () => safe(async () => {
  await startPuzzle($("size").value);
  notice(dimension >= 4 ? `${$("size-label").textContent} ready. Select a facet and plane.` : `${size} × ${size} cube ready.`);
}));
$("rewind-hyper").addEventListener("click",()=>safe(async()=>{
 if(busy||dimension<4||!scramble)return;
 // This is history navigation, not a search or a general solution.
 restoreHistory(-historyIndex);notice("Rewound to before the practice mix. Redo retraces the saved moves.");
}));
$("slice-rail").addEventListener("input", () => { $("turn-layer").value = $("slice-rail").value; updateMoveLabels(); });
$("orbit-mode").addEventListener("click", () => {
  view.cancelDrag(); view.orbitOnly = !view.orbitOnly;
  $("orbit-mode").setAttribute("aria-pressed", String(view.orbitOnly));
  $("orbit-mode").textContent = view.orbitOnly ? "Turn layers" : "Orbit view";
});
for (const id of ["turn-layer", "turn-width"]) $(id).addEventListener("change", updateMoveLabels);
$("play").addEventListener("click", () => safe(playSequence));
$("step").addEventListener("click", () => safe(stepSequence));
$("back-step").addEventListener("click", () => jump(sequence.index - 1));
$("scrubber").addEventListener("input", event => jump(Number(event.target.value)));
$("reset").addEventListener("click", () => { freshState(initial); notice("Cube reset to solved."); });
function restoreHistory(delta) {
  running = false;
  if (busy || pendingTurns.length || historyIndex + delta < 0 || historyIndex + delta >= history.length) return;
  inspector.returnToPlayback();
  invalidateInput();
  historyIndex += delta;
  const position = historyPositions[historyIndex];
  if (sequence && position >= 0 && sequence.frames[position]?.cfen === history[historyIndex].cfen) {
    sequence.index = position;
  } else clearSequence();
  showState(history[historyIndex]);
  if (sequence) refreshPlayback();
  notice(delta < 0 ? "Last move undone." : "Move redone.");
}
$("undo").addEventListener("click", () => restoreHistory(-1));
$("redo").addEventListener("click", () => restoreHistory(1));
$("home-view").addEventListener("click", () => view.center());
function setView(mode) {
  view.cancelDrag();
  $("stage").hidden = mode !== "3d";
  $("net").hidden = mode !== "net";
  if (mode === "3d") view.orient();
  $("view-3d").setAttribute("aria-pressed", String(mode === "3d"));
  $("view-net").setAttribute("aria-pressed", String(mode === "net"));
  updateViewHint();
  if (engine && state && !restoring) persistHash();
}
for (const mode of ["3d", "net"]) $(`view-${mode}`).addEventListener("click", () => setView(mode));
$("import").addEventListener("click", () => safe(() => {
  const cfen = $("cfen").value.trim();
  if (!cfen) throw new Error("Enter a CFEN cube state before importing.");
  if(/^H[4567]\|/.test(cfen))throw new Error("Open a hypercube session file or link instead.");
  const next = engine({ op: "state", cfen }).state;
  freshState(next, "", next.cfen);
  notice("Physical cube state imported.");
}));
$("export").addEventListener("click", () => { $("cfen").value = state.cfen; $("cfen").select(); safe(() => copy(state.cfen, "CFEN copied. Paste it here later to restore your cube.")); });
$("save-session").addEventListener("click", () => safe(() => { saveSession(); notice("Session saved."); }));
$("open-session").addEventListener("click", () => $("session-file").click());
$("session-file").addEventListener("change", () => safe(async () => {
  const file = $("session-file").files[0];
  $("session-file").value = "";
  if (!file) return;
  if (file.size > FILE_BYTES) throw new Error("Session files must be 16 MiB or smaller.");
  const inputRevision = revision;
  const source = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  if (inputRevision !== revision || busy) throw new Error("The cube changed. Open the file again.");
  await restoreSession(source);
}));
$("share").addEventListener("click", () => safe(async () => {
  if (!engine || busy || job) return;
  const source = encodeSession(sessionData());
  // Shared links use the solver page, which routes fragments to the current explorer.
  const hash = sessionHash(source);
  const link = new URL("./solver.html", location.href).href + hash;
  if (byteLength(new URL("./solver.html", location.href).href + hash) > LINK_BYTES) {
    saveSession();
    notice("Too large for a link. Share the saved session file.");
    return;
  }
  persistHash();
  await copy(link, "Link copied. Every move and playback position is included.");
}));
function historyReplace(hash) { window.history.replaceState(null, "", hash || location.pathname); }
$("reload").addEventListener("click", () => safe(() => {
  if (busy || pendingTurns.length || job || (restoring && state)) return;
  if (engine && state && persistHash() === false) return;
  location.replace(new URL("./solver.html", location.href).href + location.hash);
}));
window.addEventListener("hashchange", () => {
  if (!engine) return;
  running = false; invalidateInput();
  safe(() => restoreHash(location.hash.slice(1)));
});
window.addEventListener("pagehide", () => { running = false; invalidateInput(); });
window.addEventListener("pageshow", event => {
  if (event.persisted && engine && showcase) safe(() => restoreSession(encodeSession(sessionData()), true));
});
// Clear queued work before a descendant handles Escape and settles its drag.
window.addEventListener("keydown", event => {
  if (event.key === "Escape" && pendingTurns.length) { clearPendingTurns(); event.preventDefault(); }
}, true);
let layerDigits = "", layerTypedAt = 0;
window.addEventListener("keydown", event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.target.closest("input,textarea,select,[contenteditable]")) return;
  if (event.key === "?") { event.preventDefault(); $("keyboard-help").togglePopover(); return; }
  if ($("keyboard-help").matches(":popover-open")) return;
  if(dimension>=4)return;
  const key = event.key.toLowerCase();
  if (/^[0-9]$/.test(key) && !busy && !job) {
    event.preventDefault();
    const now = performance.now();
    let digits = now - layerTypedAt < 1000 ? layerDigits + key : key;
    if (Number(digits) > size) digits = key;
    layerDigits = digits; layerTypedAt = now;
    if (Number(digits) >= 1 && Number(digits) <= size) { $("turn-layer").value = Number(digits); updateMoveLabels(); }
    return;
  }
  if (key === "w" && !busy && !job) {
    event.preventDefault(); $("turn-width").value = $("turn-width").value === "wide" ? "single" : "wide";
    updateMoveLabels(); return;
  }
  layerDigits = "";
  const token = "xyz".includes(key) && key.length === 1 ? key : "urfdlbmes".includes(key) && key.length === 1 ? key.toUpperCase() : "";
  if (!token) return;
  event.preventDefault();
  safe(() => manualTurn(selectedMove(token + (event.shiftKey ? "'" : ""))));
});

safe(async () => {
  engine = adapter.connect(await loadEngine());
  // Shared sessions take precedence over a starting size from the explorer link.
  const requestedSize = new URL(location.href).searchParams.get("size");
  const picker = $("size");
  const directSize = !pendingHash && [...picker.options].some(option => option.value === requestedSize);
  await startPuzzle(directSize ? requestedSize : "3");
  try {
    if (pendingHash === 'session-file') notice('Open your saved session file to continue.', true);
    else if (pendingHash) {
      await restoreHash(pendingHash);
    }
    else notice("Ready when you are. Turn a face or start with a scramble.");
  } catch (error) {
    restoring = false;
    updateControls(false);
    throw error;
  } finally { restoring = false; }
  updateControls();
});

function renderLog() {
  const log = $("move-log");
  const start = Math.max(0, historyIndex - 7), end = Math.min(history.length, start + 9);
  log.replaceChildren();
  if (start) { const more=document.createElement("span"); more.textContent=`+${start} more`;log.append(more); }
  for(let i=start;i<end;i++) {
    const button=document.createElement("button"); button.textContent=`${i} · ${historyLabels[i] || "Step"}`;
    button.setAttribute("aria-label",`Restore move ${i}: ${historyLabels[i] || "Step"}`);
    button.setAttribute("aria-current",i===historyIndex?"step":"false");
    button.disabled=busy || pendingTurns.length > 0 || !!job;
    button.onclick=()=>restoreHistory(i-historyIndex);log.append(button);
  }
  if(end<history.length) {const more=document.createElement("span");more.textContent=`+${history.length-end} more`;log.append(more);}
}
globalThis.cubeExplorer = Object.freeze({snapshot:()=>({...adapter.snapshot(),historyIndex,historyLength:history.length,comparison:comparison.snapshot(),inspection:inspector.snapshot(),receipt:inspector.snapshot().receipt,session:structuredClone(sessionData()),camera:{pitch:view.pitch,yaw:view.yaw},seed:$("mix-seed").value,log:{states:history.map(frame=>frame.cfen),labels:[...historyLabels],index:historyIndex},dimension,hyperView:dimension>=4?hyperView.export():null,rendered:dimension>=4?state?.ids:view.committedFaces()}), cancel:()=>job?.cancel()});

globalThis.hyperExplorer = Object.freeze({pick:(x,y)=>hyperView?.pick(x,y),screenPoint:i=>hyperView?.screenPoint(i),referencePick:(x,y)=>hyperView?.referencePick(x,y),visiblePixelMatches:(x,y,id)=>hyperView?.visiblePixelMatches(x,y,id),settings:()=>hyperView?.export(),drawCalls:()=>hyperView?.renderer?.info.render.calls, metrics:()=>hyperView?.metrics(), frameTime:()=>{const start=performance.now();hyperView.draw();hyperView.renderer.getContext().finish();return performance.now()-start;}, diagnostics:()=>hyperView?{width:hyperView.renderer.domElement.width,height:hyperView.renderer.domElement.height,pixelRatio:hyperView.renderer.getPixelRatio(),aspect:hyperView.camera.aspect}:null});

// Face grids are viewed from outside, with the top and front held fixed.
const paintFaces = ['U','R','F','D','L','B'];
const paintNames = {U:'Top',R:'Right',F:'Front',D:'Bottom',L:'Left',B:'Back'};
const paintColors = {W:'White',R:'Red',G:'Green',Y:'Yellow',O:'Orange',B:'Blue'};
const paintKey = 'cube-stickers-v1';
let painted = Object.fromEntries(paintFaces.map((f,i)=>[f,Array.from({length:9},(_,j)=>j===4?'WRGYOB'[i]:'')]));
try {
  const draft = JSON.parse(localStorage.getItem(paintKey));
  if (draft && paintFaces.every(f=>Array.isArray(draft[f]) && draft[f].length===9 && draft[f].every(c=>c==='' || Object.hasOwn(paintColors,c)))) painted=draft;
} catch {}
let paintColor='W', paintHistory=[];
function paintSave() { try { localStorage.setItem(paintKey,JSON.stringify(painted)); } catch {} }
function paintChange(fn) { paintHistory.push(JSON.stringify(painted)); fn(); paintSave(); paintRender(); $('paint-error').textContent=''; }
function paintRender() {
  const focused=document.activeElement?.dataset.paintSticker;
  $('paint-palette').replaceChildren(...Object.entries(paintColors).map(([c,name])=>{
    const b=document.createElement('button'); b.type='button'; b.textContent=name; b.style.background=colors[c]; if('RB'.includes(c)) b.style.color='#fff'; b.setAttribute('aria-pressed',String(c===paintColor));
    b.onclick=()=>{paintColor=c; paintRender();}; return b;
  }));
  const all=paintFaces.flatMap(f=>painted[f]);
  $('paint-counts').textContent=Object.entries(paintColors).map(([c,n])=>`${n}: ${9-all.filter(x=>x===c).length} left`).join(' · ');
  $('paint-net').replaceChildren(...['U','L','F','R','B','D'].map(f=>{
    const section=document.createElement('div'); section.className='paint-face'; section.dataset.face=f;
    const label=document.createElement('strong'); label.textContent=paintNames[f]; section.append(label);
    const grid=document.createElement('div'); grid.className='paint-grid';
    painted[f].forEach((c,i)=>{const b=document.createElement('button'); b.type='button'; b.dataset.paintSticker=`${f}${i}`; b.style.background=c?colors[c]:'#eee'; if(c&&'RB'.includes(c)) b.style.color='#fff'; b.setAttribute('aria-label',`${paintNames[f]} sticker ${i+1}, ${paintColors[c] || 'empty'}`); b.onclick=()=>paintChange(()=>painted[f][i]=paintColor); grid.append(b);});
    section.append(grid); const rotate=document.createElement('button'); rotate.type='button'; rotate.textContent='Rotate ↻'; rotate.setAttribute('aria-label',`Rotate ${paintNames[f]} face clockwise`); rotate.onclick=()=>paintChange(()=>{const old=painted[f]; painted[f]=[6,3,0,7,4,1,8,5,2].map(i=>old[i]);}); section.append(rotate); return section;
  }));
  if(focused) document.querySelector(`[data-paint-sticker="${focused}"]`)?.focus();
  $('paint-undo').disabled=!paintHistory.length;
}
$('paint-undo').onclick=()=>{if(paintHistory.length){painted=JSON.parse(paintHistory.pop()); paintSave(); paintRender(); $('paint-error').textContent='';}};
$('paint-use').onclick=()=>{
  if (!engine || busy || restoring) return;
  const all=paintFaces.flatMap(f=>painted[f]);
  if(all.includes('')) { $('paint-error').textContent=`Paint all stickers. ${all.filter(c=>!c).length} remain empty.`; return; }
  const wrong=Object.entries(paintColors).filter(([c])=>all.filter(x=>x===c).length!==9);
  if(wrong.length) { $('paint-error').textContent='Each color needs nine stickers. Check '+wrong.map(([c,n])=>`${n} (${all.filter(x=>x===c).length})`).join(', ')+'.'; return; }
  const cfen='YB|'+paintFaces.map(f=>painted[f].join('')).join('/');
  try { const next=engine({op:'state',size:3,cfen}).state; freshState(next,'',next.cfen); $('paint-error').textContent='Cube ready. Choose Solve this cube.'; }
  catch(error) {
    let message=error.message;
    if (/odd number of flipped edges/.test(message)) message=message.replace(/.*odd number of flipped edges: (.*); check.*/, 'Edge orientations do not balance. Check these pieces: $1.');
    else if (/corner twists do not balance/.test(message)) message=message.replace(/.*corner twists do not balance: (.*); check.*/, 'Corner orientations do not balance. Check these pieces: $1.');
    else if (/permutation parity differ/.test(message)) message=message.replace(/.*permutation parity differ; check moved edges \((.*)\) and corners \((.*)\) against your cube/, 'Piece positions do not balance. Check these moved edges: $1; corners: $2.');
    else if (/duplicate (edge|corner)/.test(message)) message=message.replace(/duplicate (edge|corner) (.*)/, 'The $2 $1 appears twice. Check both pieces against your cube.');
    else if (/centers do not match/.test(message)) message='The center colors do not match a possible orientation. Check the top and front and all six centers.';
    $('paint-error').textContent=message;
  }
};
paintRender();
}
