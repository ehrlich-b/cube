import { loadEngine } from "./engine.js";

let engine, sendAsset;
let queue = Promise.resolve();
// Register before loading finishes so the first request is never lost.
self.onmessage = ({ data }) => {
  // Serialize requests so the retained engine always reports assets to the
  // request whose preparation caused the download.
  queue = queue.then(() => run(data));
};

async function run(data) {
  const send = message => self.postMessage({ ...message, id: data.id, revision: data.revision });
  sendAsset = (key, bytes) => send({ type: "asset", key, bytes });
  try {
    engine ??= loadEngine({ module: data.module, worker: !!data.request?.prepareFrames,
      cachedAssets: data.assets, onAsset: (key, bytes) => sendAsset(key, bytes) });
    const started = performance.now();
    send({ type: "progress", phase: "loading" });
    const loading = engine;
    let call;
    try { call = await loading; }
    catch (error) { if (engine === loading) engine = undefined; throw error; }
    if (!data.request) return;
    const { request } = data;
    await call.prepare(request);
    send({ type: "progress", phase: "solving" });
    const result = call(request, incumbent => send({ type: "incumbent", data: incumbent }));
    const computedMs = performance.now() - started;
    if (request.prepareFrames) {
      send({ type: "progress", phase: "replay", completed: 0, total: result.moves.length });
      let cfen = request.cfen;
      // Send small verified batches instead of thousands of main-thread WASM
      // calls or one large structured clone. Cancellation terminates any phase.
      for (let index = 0; index < result.moves.length; index += 32) {
        const frames = call({ op: "sequence", cfen, moves: result.moves.slice(index, index + 32).join(" ") }).frames;
        cfen = frames.at(-1).cfen;
        send({ type: "frames", frames, completed: Math.min(index + 32, result.moves.length), total: result.moves.length });
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (cfen !== result.state.cfen) throw new Error("Sequence did not reach its verified checkpoint.");
    }
    send({ ok: true, data: { ...result, computedMs } });
  } catch (error) {
    send({ ok: false, error: error.message, code: error.code });
  }
};
