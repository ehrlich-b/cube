import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Worker} from 'node:worker_threads';

const module = await WebAssembly.compile(await readFile(new URL('../cube.wasm', import.meta.url)));
const worker = new Worker(new URL('./progressive-driver.mjs', import.meta.url));
let id = 0;
const request = request => new Promise((resolve, reject) => {
  const current = ++id;
  const timer = setTimeout(() => reject(new Error('Worker timed out')), 30000);
  const receive = data => {
    if (data.id !== current || !Object.hasOwn(data, 'ok')) return;
    clearTimeout(timer); worker.off('message', receive);
    data.ok ? resolve(data.data) : reject(new Error(data.error));
  };
  worker.on('message', receive);
  worker.postMessage({id:current, revision:1, module, request});
});
try {
  const start = await request({op:'state', size:3, moves:'R'});
  const fromMoves = await request({op:'solve', size:3, moves:'R'});
  const fromCFEN = await request({op:'solve', cfen:start.state.cfen});
  assert.equal(fromMoves.receipt.initialCFEN, start.state.cfen);
  assert.equal(fromMoves.receipt.resultingCFEN, fromCFEN.receipt.resultingCFEN);
  assert.equal(fromMoves.receipt.replayStatus, 'solved');
  console.log('PASS worker move-based and CFEN solves share the verified start and result');
} finally { await worker.terminate(); }
