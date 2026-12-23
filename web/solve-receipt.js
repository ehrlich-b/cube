// The exported filename fingerprints the complete, source-bound engine graph.
export const sourceAssetID = new URL('./cube.wasm', import.meta.url).pathname.split('/').at(-1);
export const RECEIPT_VERSION = 1;
export const MOVE_PREVIEW_LIMIT = 12;
const receiptFields = ['version', 'sourceAssetID', 'revision', 'size', 'method', 'initialCFEN', 'moves',
  'resultingCFEN', 'computeMs', 'setupMs', 'counts', 'replayStatus'];

// Transport only recorded fields. Import provenance is derived by the reader,
// never accepted as a claim from the sender or written over the source identity.
export function portableReceipt(receipt) {
  return Object.fromEntries(receiptFields.map(key => [key, receipt[key]]));
}

export function validateRecordedReceipt(receipt, {size, sequence}) {
  const fail = () => { throw new Error('Invalid solve receipt. The open cube was kept.'); };
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
      Object.keys(receipt).some(key => !receiptFields.includes(key)) ||
      typeof receipt.sourceAssetID !== 'string' || !receipt.sourceAssetID || receipt.sourceAssetID.length > 256 ||
      !Number.isSafeInteger(receipt.revision) || receipt.revision < 0 ||
      typeof receipt.method !== 'string' || !receipt.method || receipt.method.length > 64 ||
      size > 7 || !sequence || sequence.kind !== 'SOLUTION') fail();
  validateReceipt(receipt, {initialCFEN:sequence.base, size, method:receipt.method, revision:receipt.revision,
    moves:sequence.moves, replay:sequence.frames.at(-1), assetID:receipt.sourceAssetID});
  return {...receipt, recorded:true, sourceMatches:receipt.sourceAssetID === sourceAssetID};
}

export function countMoves(moves, size) {
  if (size !== 3) return {moves: moves.length}; // Preserve reduction's token count.
  const gripRotations = moves.filter(move => /^[xyz](?:2|')?$/.test(move)).length;
  return {faceTurns: moves.length - gripRotations, gripRotations};
}

// Only the synchronous engine invocation is compute. Engine/data preparation and
// replay each have their own boundary; playback happens later on the main thread.
export async function executeSolve({call, request, revision, onFrames, onIncumbent, clock = () => performance.now()}) {
  const initial = call({op:'state', cfen:request.cfen, size:request.size, moves:request.moves}).state;
  await call.prepare(request);
  const started = clock();
  // Loading and prepare may fetch assets. Without separate download boundaries,
  // their elapsed time cannot establish an engine-only setup duration.
  const setupMs = null;
  const result = call(request, onIncumbent);
  const computeMs = clock() - started;
  let replay = call({op:'state', cfen:initial.cfen}).state;
  for (let index = 0; index < result.moves.length; index += 32) {
    const batch = call({op:'sequence', cfen:replay.cfen, moves:result.moves.slice(index,index+32).join(' ')}).frames;
    replay = batch.at(-1);
    if (request.prepareFrames) onFrames?.(batch, Math.min(index+32,result.moves.length),result.moves.length);
    // Yield between replay batches; none of this is included in compute.
    await new Promise(resolve => setTimeout(resolve,0));
  }
  if (replay.cfen !== result.state.cfen) throw new Error('Sequence did not reach its verified checkpoint.');
  const receipt = {
    version:RECEIPT_VERSION, sourceAssetID, revision, size:initial.size, method:result.method,
    initialCFEN:initial.cfen, moves:[...result.moves], resultingCFEN:replay.cfen,
    computeMs, setupMs, counts:countMoves(result.moves,initial.size),
    replayStatus:replay.solved && replay.cfen === result.state.cfen ? 'solved' : 'unsolved',
  };
  return {...result, computedMs:computeMs, receipt};
}

export function validateReceipt(receipt, {initialCFEN, size, method, revision, moves, replay, assetID = sourceAssetID}) {
  const fail = () => { throw new Error('This solve could not be verified. Solve again.'); };
  if (!receipt || receipt.version !== RECEIPT_VERSION || receipt.sourceAssetID !== assetID ||
      receipt.revision !== revision || receipt.initialCFEN !== initialCFEN || receipt.size !== size || receipt.method !== method ||
      !Array.isArray(moves) || JSON.stringify(receipt.moves) !== JSON.stringify(moves) ||
      !Number.isFinite(receipt.computeMs) || receipt.computeMs < 0 ||
      (receipt.setupMs !== null && (!Number.isFinite(receipt.setupMs) || receipt.setupMs < 0)) ||
      JSON.stringify(receipt.counts) !== JSON.stringify(countMoves(moves,size)) ||
      receipt.replayStatus !== 'solved' || !replay?.solved || receipt.resultingCFEN !== replay.cfen) fail();
  return receipt;
}

export function createReceiptView(root, {moves, time}) {
  const details = root.querySelector('details'), summary = root.querySelector('summary');
  const status = root.querySelector('[data-receipt-status]'), fields = root.querySelector('dl');
  const close = () => {details.open = false; summary.focus();};
  root.querySelector('[data-receipt-close]').onclick = close;
  details.addEventListener('keydown', event => {if (event.key === 'Escape') {event.preventDefault(); close();}});
  // The check covers the whole solution; the line says where the cube is in it.
  let shown = null, at = null;
  const line = () => {
    if (!shown) return;
    const text = shown.recorded ? `Recorded on another run · Verified replay${shown.sourceMatches ? '' : ' · Different source version'}`
      : `This run · ${at && at.index === at.total ? 'Replayed to solved'
        : `Solution checked${!at ? '' : at.index ? ' · Part way through' : ' · At the start'}`}`;
    // A live region: announce a change of place, not every move.
    if (status.textContent !== text) status.textContent = text;
  };
  const place = (index, total) => {at = {index,total}; line();};
  const clear = (message = 'No solve yet') => {
    shown = at = null;
    moves.textContent = time.textContent = '—'; status.textContent = `This run · ${message}`;
    details.open = false; details.hidden = true; fields.replaceChildren();
  };
  const show = receipt => {
    if (receipt.replayStatus !== 'solved') {clear('Replay unverified'); return;}
    const counts = receipt.counts;
    moves.textContent = receipt.size === 3 ? `${counts.faceTurns} turns · ${counts.gripRotations} grips` : `${counts.moves} moves`;
    time.textContent = `${Math.round(receipt.computeMs)} ms`;
    shown = receipt; line();
    const row = (name, value) => {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = name; dd.textContent = value; fields.append(dt,dd); return dd;
    };
    fields.replaceChildren();
    row('Puzzle', `${receipt.size} × ${receipt.size}`); row('Method',receipt.method);
    row('Source asset',receipt.sourceAssetID); row('Receipt',`v${receipt.version} · revision ${receipt.revision}`);
    row('Start CFEN',receipt.initialCFEN);
    const moveRow = row('Returned moves', receipt.moves.slice(0,MOVE_PREVIEW_LIMIT).join(' ') || 'None');
    if (receipt.moves.length > MOVE_PREVIEW_LIMIT) {
      const more = document.createElement('button'); more.type = 'button'; more.textContent = `+${receipt.moves.length-MOVE_PREVIEW_LIMIT} more`;
      more.onclick = () => {moveRow.textContent = receipt.moves.join(' ');}; moveRow.append(' ',more);
    }
    row('Result CFEN',receipt.resultingCFEN);
    if (receipt.size === 3) {row('Face turns',counts.faceTurns); row('Grip rotations',counts.gripRotations);}
    else row('Moves',counts.moves);
    row(receipt.recorded ? 'Recorded compute' : 'Compute',`${receipt.computeMs.toFixed(2)} ms`);
    if (receipt.setupMs !== null) row('Setup', `${receipt.setupMs.toFixed(2)} ms`);
    row('Replay',receipt.recorded ? (receipt.sourceMatches ? 'Verified replay' : 'Verified replay · Different source version') : 'Checked · ends solved');
    details.hidden = false;
  };
  clear(); return {clear,show,place};
}
