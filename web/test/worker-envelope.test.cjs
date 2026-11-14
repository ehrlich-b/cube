const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(process.env.WORKER_SOURCE || path.join(__dirname, '../worker.js'), 'utf8');
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
async function harness({ loading, prepare, invoke, failLoad, onMessage } = {}) {
  const messages = [], calls = [], preparations = [], loads = [];
  const call = request => {
    calls.push(request);
    if (request.op === 'state') return { state: { cfen: request.cfen || 'solved', size: 3, solved: true } };
    return invoke ? invoke(request) : { state: { cfen: request.cfen || 'solved', solved: true }, moves: [], method: 'test' };
  };
  call.prepare = async request => {
    preparations.push(request);
    await prepare?.(request);
  };
  const self = { postMessage: message => { messages.push(message); onMessage?.(message); } };
  const context = vm.createContext({ self, WebAssembly, Uint8Array, performance, setTimeout });
  const receipt = require('../solve-receipt.js');
  const module = new vm.SourceTextModule(source, { context, identifier: 'worker.js' });
  await module.link(specifier => {
    if (specifier === './engine.js') return new vm.SyntheticModule(['loadEngine'], function () {
      this.setExport('loadEngine', async options => {
        loads.push(options);
        if (failLoad?.(loads.length)) throw Object.assign(new Error('load failed'), { code: 'asset-load' });
        await loading;
        return call;
      });
    }, { context });
    if (specifier === './solve-receipt.js') return new vm.SyntheticModule(['executeSolve', 'sourceAssetID'], function () {
      this.setExport('executeSolve', receipt.executeSolve);
      this.setExport('sourceAssetID', receipt.sourceAssetID);
    }, { context });
    throw new Error(`Unexpected worker import: ${specifier}`);
  });
  await module.evaluate();
  return { messages, calls, preparations, loads, send: data => self.onmessage({ data }) };
}
const envelope = (id = 1, request = { op: 'solve' }, extra = {}) => ({ id, request, ...extra });
const terminals = worker => worker.messages.filter(message => Object.hasOwn(message, 'ok'));

test('malformed envelopes produce one terminal error before loading or bridge invocation', async () => {
  const worker = await harness();
  const malformed = [
    undefined, null, true, 7, 'request', [], {}, { request: { op: 'solve' } },
    ...[undefined, null, false, '', '1', 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, {}, []]
      .map(id => ({ id, request: { op: 'solve' } })),
    { id: 1, request: undefined }, envelope(1, null), envelope(1, []), envelope(1, 'solve'),
    ...[undefined, null, 1, '', 'SOLVE', 'missing', '__proto__', 'constructor', 'toString']
      .map(op => envelope(1, { op })),
    envelope(1, { op: 'solve' }, { unexpected: true }),
    envelope(1, { op: 'solve' }, { module: null }),
    envelope(1, { op: 'solve' }, { module: {} }),
    ...[null, {}, [null], [['coordinates']], [['coordinates', []]], [['coordinates', new Uint8Array()]],
      [['unknown', new Uint8Array(1)]], [['coordinates', new Uint8Array(1)], ['coordinates', new Uint8Array(1)]]]
      .map(assets => envelope(1, { op: 'solve' }, { assets })),
    ...['cfen', 'moves', 'method', 'profile', 'prepareFrames', 'size'].flatMap(key =>
      [null, {}, [], 'wrong', 1.5].filter(value => !(['cfen', 'moves', 'method'].includes(key) && typeof value === 'string'))
        .map(value => envelope(1, { op: 'solve', [key]: value }))),
    ...[0, 1, 8, NaN, Infinity].map(size => envelope(1, { op: 'solve', size })),
    envelope(1, { op: 'solve', cfen: 'x'.repeat(601) }),
    envelope(1, { op: 'solve', moves: 'x'.repeat(65537) }),
    envelope(1, { op: 'solve', method: 'x'.repeat(129) }),
    envelope(1, { op: 'solve', typo: true }),
    envelope(1, { op: 'solve', target: 'target' }),
    envelope(1, { op: 'solve', prepareFrames: true }),
    envelope(1, { op: 'learn', prepareFrames: true, cfen: 'start' }),
    envelope(1, { op: 'find' }), envelope(1, { op: 'find', target: '' }),
    envelope(1, { op: 'find', target: [] }), envelope(1, { op: 'find', target: 'x'.repeat(601) }),
    ...[null, '2', -1, 11, 1.1, NaN, Infinity].map(maxDepth => envelope(1, { op: 'find', target: 'target', maxDepth })),
  ];
  malformed.push({ id: 1 });
  for (const data of malformed) {
    const before = worker.messages.length;
    await worker.send(data);
    const emitted = worker.messages.slice(before);
    assert.equal(emitted.length, 1, `one error for ${String(data)}`);
    assert.equal(emitted[0].ok, false);
    assert.equal(emitted[0].code, 'invalid-request');
    assert.equal(typeof emitted[0].error, 'string');
    assert.equal(emitted[0].id, Number.isSafeInteger(data?.id) && data.id > 0 ? data.id : null);
  }
  assert.equal(worker.loads.length, 0);
  assert.equal(worker.preparations.length, 0);
  assert.equal(worker.calls.length, 0);
  await worker.send(envelope(2));
  assert.equal(worker.calls.filter(r => r.op === 'solve').length, 1);
  assert.equal(terminals(worker).at(-1).ok, true);
  assert.equal(terminals(worker).at(-1).id, 2);
});

test('duplicate active IDs during loading and preparation leave the original and unrelated jobs intact', async () => {
  const loading = deferred(), preparing = deferred(), entered = deferred();
  const worker = await harness({ loading: loading.promise, prepare: async request => {
    if (request.cfen === 'original') { entered.resolve(); await preparing.promise; }
  } });
  const first = worker.send(envelope(10, { op: 'solve', cfen: 'original' }));
  await worker.send(envelope(10));
  assert.equal(worker.calls.length, 0);
  assert.equal(worker.loads.length, 1);
  loading.resolve();
  await entered.promise;
  await worker.send(envelope(10));
  assert.equal(worker.preparations.length, 1);
  assert.equal(worker.calls.filter(r => r.op === 'solve').length, 0);
  await worker.send(envelope(11));
  assert.equal(worker.calls.filter(r => r.op === 'solve').length, 1);
  preparing.resolve();
  await first;
  const terminal = terminals(worker);
  assert.equal(terminal.filter(message => message.code === 'duplicate-id').length, 2);
  assert.equal(terminal.filter(message => message.ok && message.id === 10).length, 1);
  assert.equal(terminal.filter(message => message.ok && message.id === 11).length, 1);
  await worker.send(envelope(10));
  assert.equal(worker.calls.filter(r => r.op === 'solve').length, 3, 'completed IDs may be reused');
});

test('active IDs remain reserved while playback yields between batches', async () => {
  const replay = deferred();
  let count = 0;
  const worker = await harness({
    onMessage: message => { if (message.type === 'frames') replay.resolve(); },
    invoke: request => request.op === 'sequence' ? {
      frames: request.moves.split(' ').map(() => ({ cfen: `frame-${++count}` })),
    } : { moves: Array(33).fill('R'), state: { cfen: 'frame-33' } },
  });
  const original = worker.send(envelope(30, { op: 'solve', cfen: 'start', prepareFrames: true }));
  await replay.promise;
  const before = worker.calls.length;
  await worker.send(envelope(30));
  assert.equal(worker.calls.length, before);
  assert.equal(terminals(worker).at(-1).code, 'duplicate-id');
  await original;
  assert.equal(terminals(worker).filter(message => message.ok).length, 1);
  const prepared = worker.preparations.length;
  await worker.send(envelope(31, { op: 'unknown' }));
  assert.equal(worker.preparations.length, prepared);
  count = 0;
  await worker.send(envelope(32));
  assert.equal(terminals(worker).at(-1).ok, true);
});

test('valid operations, module, cached assets and playback batches retain the protocol', async () => {
  let frame = 0;
  const moves = Array(65).fill('R');
  const worker = await harness({ invoke: request => request.op === 'sequence' ? {
    frames: request.moves.split(' ').map(() => ({ cfen: `frame-${++frame}` })),
  } : { moves, state: { cfen: 'frame-65' }, method: 'reduction' } });
  const module = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
  const assets = [['coordinates', new Uint8Array([1, 2])]];
  await worker.send(envelope(20, { op: 'solve', cfen: 'start', prepareFrames: true, profile: true }, { module, assets }));
  assert.equal(worker.loads[0].module, module);
  assert.equal(worker.loads[0].cachedAssets, assets);
  assert.equal(worker.loads[0].worker, true);
  assert.deepEqual(worker.calls.filter(request => request.op === 'sequence').map(request => request.moves.split(' ').length), [32, 32, 1]);
  assert.deepEqual(worker.calls.filter(request => request.op === 'sequence').map(request => request.cfen), ['start', 'frame-32', 'frame-64']);
  const frames = worker.messages.filter(message => message.type === 'frames');
  assert.deepEqual(frames.map(message => message.completed), [32, 64, 65]);
  assert.equal(frames.flatMap(message => message.frames).length, 65);
  assert.equal(terminals(worker).length, 1);
  assert.equal(terminals(worker)[0].data.method, 'reduction');
  assert.equal(typeof terminals(worker)[0].data.computedMs, 'number');
  assert.ok(worker.messages.every(message => message.id === 20));
  for (const op of ['state', 'twist', 'sequence', 'permutation', 'learn', 'find']) {
    await worker.send(envelope(21, { op, size: 3, cfen: 'start', moves: 'R', ...(op === 'find' ? { target: 'goal', maxDepth: 0 } : {}) }));
    assert.equal(terminals(worker).at(-1).ok, true, op);
  }
});

test('retained engine assets are tagged for current jobs and never a completed ID', async () => {
  const worker = await harness({ prepare: () => worker.loads[0].onAsset('coordinates', new Uint8Array([1])) });
  await worker.send(envelope(40));
  await worker.send(envelope(41));
  const assets = worker.messages.filter(message => message.type === 'asset');
  assert.deepEqual(assets.map(message => message.id), [40, 41]);
  assert.equal(worker.loads.length, 1);
  const before = worker.messages.length;
  worker.loads[0].onAsset('coordinates', new Uint8Array([1]));
  assert.equal(worker.messages.length, before, 'no notifications for completed IDs');
});

test('load, preparation, bridge and playback errors each terminate once and release the ID', async () => {
  const worker = await harness({ failLoad: attempt => attempt === 1 });
  await worker.send(envelope());
  assert.equal(terminals(worker).length, 1);
  assert.equal(terminals(worker)[0].code, 'asset-load');
  await worker.send(envelope());
  assert.equal(worker.loads.length, 2);
  assert.equal(terminals(worker).at(-1).ok, true);
  for (const phase of ['prepare', 'invoke', 'playback']) {
    let fail = true;
    const broken = await harness({
      prepare: () => { if (fail && phase === 'prepare') throw 'preparation failed'; },
      invoke: () => {
        if (fail && phase === 'invoke') throw new Error('bridge failed');
        return { moves: [], state: { cfen: fail && phase === 'playback' ? 'wrong' : 'start' } };
      },
    });
    const request = { op: 'solve', cfen: 'start', prepareFrames: true };
    await broken.send(envelope(1, request));
    assert.equal(terminals(broken).length, 1);
    assert.equal(terminals(broken)[0].ok, false, phase);
    fail = false;
    await broken.send(envelope(1, request));
    assert.equal(terminals(broken).length, 2);
    assert.equal(terminals(broken).at(-1).ok, true);
  }
});

test('Pages 7x7 worker warmup reaches the bridge and permits the next request', async () => {
  const pages = fs.readFileSync(process.env.PAGES_SOURCE || path.join(__dirname, 'pages.mjs'), 'utf8');
  const warmup = pages.match(/worker\.postMessage\([\s\S]*?\);/);
  assert.ok(warmup, 'exercise the Pages worker warmup message');
  const worker = await harness();
  let pending;
  vm.runInNewContext(warmup[0], { worker: { postMessage: data => { pending = worker.send(data); } } });
  await pending;
  assert.equal(worker.calls.length, 1);
  assert.equal(worker.calls[0].op, 'state');
  assert.equal(worker.calls[0].size, 7);
  assert.equal(terminals(worker).length, 1);
  assert.equal(terminals(worker)[0].ok, true);
  assert.equal(terminals(worker)[0].id, 1);
  await worker.send(envelope(2));
  assert.equal(worker.calls.filter(r => r.op === 'solve').length, 1);
  assert.equal(terminals(worker).at(-1).ok, true);
  assert.equal(terminals(worker).at(-1).id, 2);
});

test('browser caller attaches IDs and ignores replies for another request', async () => {
  const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  const compute = app.slice(app.indexOf('function compute(request, label, onIncumbent) {'), app.indexOf('\nfunction setMode('));
  const workers = [];
  const context = vm.createContext({
    Worker: class {
      constructor() { workers.push(this); }
      postMessage(message) { this.sent = message; }
      terminate() { this.terminated = true; }
    },
    URL, performance, setTimeout, clearTimeout, setInterval, clearInterval,
    $: () => ({}), notice() {}, updateControls() {},
    adapter: { revision: 1, accepts: () => true }, solverAssets: {},
  });
  vm.runInContext(`let job, running, computeWorker, requestID = 0, revision = 1;
    const size = 3, state = {}, engine = { module: undefined }, solverAssetBytes = new Map();
    ${compute.replaceAll('import.meta.url', '"https://example.invalid/app.js"')}`, context);
  for (const id of [1, 2]) {
    const pending = vm.runInContext('compute({ op: "solve" }, "Solving")', context);
    const worker = workers.at(-1);
    assert.equal(worker.sent.id, id);
    worker.onmessage({ data: { id: id + 100, revision: 1, ok: false, error: 'stale' } });
    assert.equal(worker.terminated, undefined);
    worker.onmessage({ data: { id, revision: 1, ok: true, data: { moves: [] } } });
    assert.equal((await pending).moves.length, 0);
    assert.equal(worker.terminated, true);
  }
});
