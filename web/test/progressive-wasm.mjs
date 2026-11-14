import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import os from "node:os";

const fixtures = JSON.parse(await readFile(new URL("../../test/fixtures/progressive.json", import.meta.url)));
const module = await WebAssembly.compile(await readFile(new URL("../cube.wasm", import.meta.url)));
const worker = new Worker(new URL("./progressive-driver.mjs", import.meta.url));
const samples = [];
try {
  for (const [index, cfen] of fixtures.entries()) {
    const started = performance.now();
    const stream = [];
    const final = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Sample ${index} timed out`)), 30000);
      const error = caught => { clearTimeout(timer); reject(caught); };
      const receive = data => {
        assert.equal(data.id, index + 1);
        assert.equal(data.revision, index);
        if (data.type === "incumbent") stream.push({ ms: performance.now() - started, moves: data.data.moves });
        if (Object.hasOwn(data, "ok")) {
          clearTimeout(timer); worker.off("error", error); worker.off("message", receive);
          if (!data.ok) reject(new Error(data.error)); else resolve(data.data);
        }
      };
      worker.once("error", error); worker.on("message", receive);
      worker.postMessage({ id: index + 1, revision: index, module, request: { op: "solve", cfen, keepSearching: true } });
    });
    // Already solved/certified states may finish without an intermediate event.
    if (!stream.length) stream.push({ ms: performance.now() - started, moves: final.moves });
    assert.deepEqual(stream.at(-1).moves, final.moves);
    samples.push({ index, cfen, stream });
    console.error(`sample ${index}: first ${stream[0].ms.toFixed(2)} ms, ${stream.map(s => s.moves.length).join(" → ")}`);
  }
  console.log(JSON.stringify({ seed: 2026100709, sample: "small sample: first 20 uniform fixtures", runtime: process.version,
    machine: { logicalCores: os.cpus().length, memoryGiB: Math.round(os.totalmem() / 2 ** 30) },
    timing: "Wall time from posting to the production worker, compiled module shared; worker and verified assets reused after first sample; includes preparation and message delivery. Search budget is 5 s after table initialization.", samples }));
} finally { await worker.terminate(); }
