import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createShowcaseInspector} from '../showcase-inspector.js';

// Exercise the actual shared manual-turn boundary with the real inspector.
// Only the renderer and engine are replaced; browser coverage reads GPU colors.
const source = await readFile(new URL('../app.js', import.meta.url), 'utf8');
const handler = source.slice(source.indexOf('async function executeManualTurn('), source.indexOf('\nconst orient =', source.indexOf('async function executeManualTurn(')));
assert.ok(handler.includes('History is full.'));
function node() {
  return {hidden:false, disabled:false, textContent:'', attributes:{},
    setAttribute(key, value) {this.attributes[key] = value;}, focus() {}};
}
async function exercise(code, endpoint, outcome, pointer) {
  const nodes = Object.fromEntries(['before', 'after', 'return', 'status'].map(name => [`[data-inspect-${name}]`, node()]));
  const root = {querySelector: key => nodes[key], addEventListener() {}};
  let state = {cfen:'playback', solved:false}, rendered, label = 'Playback view', revision = 2;
  const history = Array.from({length:outcome === 'rejected' ? 2048 : 2}, () => 'playback');
  let cursor = history.length - 1, sequence = {index:1, moves:['R', 'U']}, message;
  const view = {render: next => {rendered = next.cfen;}};
  const inspector = createShowcaseInspector(root, {
    decode:cfen => ({cfen}), display:next => view.render(next), current:() => state,
    canInspect:() => true, changed:mode => {label = mode ? `Inspecting ${mode}` : 'Playback view';},
  });
  const receipt = {initialCFEN:'start', resultingCFEN:'solved', replayStatus:'solved', moves:['R','U']};
  inspector.show(receipt);
  nodes[`[data-inspect-${endpoint === 'start' ? 'before' : 'after'}]`].onclick();
  const snapshot = () => structuredClone({state, rendered, label, status:nodes['[data-inspect-status]'].textContent,
    inspection:inspector.snapshot(), history, cursor, sequence, revision});
  const before = snapshot();
  const compile = new Function('engine', 'view', 'inspector', 'historyIndex', 'HISTORY_LIMIT', 'state', 'updateControls',
    'notice', 'invalidateInput', 'clearSequence', 'turn', '$', 'scheduleTurns', `let busy = ${pointer}; ${code}; return executeManualTurn;`);
  const run = compile(() => ({state:{cfen:'turned', solved:false}}), view, inspector, cursor, 2048, state, () => {},
    next => {message = next;}, () => revision++, () => {inspector.clear(); sequence = null;},
    async (_token, _duration, settle, next) => {await settle?.(); state = next; history.push(next.cfen); cursor++; view.render(state);}, () => ({value:0}), () => {});
  await run(outcome === 'canceled' ? null : 'R', pointer || outcome === 'canceled' ? async () => {rendered = 'preview';} : null);
  const after = snapshot();
  if (outcome !== 'committed') {
    assert.deepEqual(after, before, `${endpoint}/${outcome}/${pointer ? 'pointer' : 'keyboard'}: cube, labels, receipt and playback must agree`);
    if (outcome === 'rejected') assert.match(message, /History is full/);
    inspector.returnToPlayback();
    assert.equal(rendered, 'playback');
    assert.equal(label, 'Playback view');
    assert.deepEqual(history, before.history); assert.equal(cursor, before.cursor);
    assert.deepEqual(sequence, before.sequence); assert.deepEqual(receipt, before.inspection.receipt);
  } else {
    assert.equal(rendered, 'turned'); assert.equal(label, 'Playback view');
    assert.equal(inspector.snapshot().receipt, null); assert.equal(inspector.active(), false);
    assert.equal(sequence, null); assert.equal(history.length, before.history.length + 1);
    assert.equal(cursor, before.cursor + 1); assert.match(message, /Turned R/);
  }
}
for (const endpoint of ['start', 'solved']) for (const outcome of ['rejected', 'canceled', 'committed']) for (const pointer of [false, true]) {
  await exercise(handler, endpoint, outcome, pointer);
}
const broken = handler.replace('inspector.restoreView(); }\n  finally', 'view.render(state); }\n  finally');
assert.notEqual(broken, handler, 'negative control restores the former shared error boundary');
for (const endpoint of ['start', 'solved']) for (const pointer of [false, true]) {
  await assert.rejects(exercise(broken, endpoint, 'rejected', pointer), {code:'ERR_ASSERTION'});
}
console.log('PASS 12 endpoint/outcome/input component cases and 4 rejected-turn negative controls; lossless return and immutable receipt');
