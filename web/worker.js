import { loadEngine } from "./engine.js";
import { executeSolve, sourceAssetID } from "./solve-receipt.js";

const fields = {
  state: [], twist: [], sequence: [], permutation: [], learn: [],
  solve: ["method", "prepareFrames", "keepSearching"], find: ["target", "maxDepth"],
};
const record = value => value !== null && typeof value === "object" &&
  Object.prototype.toString.call(value) === "[object Object]";
const validID = id => Number.isSafeInteger(id) && id > 0;
function invalid(message) {
  throw Object.assign(new Error(message), { code: "invalid-request" });
}

function validate(data) {
  if (!record(data) || !validID(data.id)) invalid("Use a positive safe integer request ID.");
  if (Object.keys(data).some(key => !["id", "revision", "request", "module", "assets"].includes(key))) invalid("Unknown envelope field.");
  if (data.module !== undefined && !(data.module instanceof WebAssembly.Module)) invalid("module must be a compiled WebAssembly module.");
  if (data.assets !== undefined && (!Array.isArray(data.assets) || Array.from(data.assets).some(entry =>
    !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" ||
    !/^(coordinates|nxn-[2-7])$/.test(entry[0]) || !(entry[1] instanceof Uint8Array) ||
    entry[1].length === 0 || entry[1].length > 10 * 1024 * 1024) ||
    new Set(data.assets.map(entry => entry[0])).size !== data.assets.length)) invalid("Invalid cached assets.");
  const request = data.request;
  if (!record(request) || !Object.hasOwn(request, "op") || typeof request.op !== "string" ||
    !Object.hasOwn(fields, request.op)) invalid("Unknown or missing operation.");
  const allowed = ["op", "size", "cfen", "moves", "profile", ...fields[request.op]];
  if (Object.keys(request).some(key => !allowed.includes(key))) invalid("Unknown request field.");
  for (const [key, limit] of [["cfen", 600], ["moves", 65536], ["method", 128], ["target", 600]]) {
    if (Object.hasOwn(request, key) && (typeof request[key] !== "string" || request[key].length > limit)) invalid(`${key} must be a bounded string.`);
  }
  if (Object.hasOwn(request, "size") && (!Number.isInteger(request.size) || request.size < 2 || request.size > 7)) invalid("size must be an integer from 2 to 7.");
  for (const key of ["profile", "prepareFrames", "keepSearching"]) {
    if (Object.hasOwn(request, key) && typeof request[key] !== "boolean") invalid(`${key} must be a boolean.`);
  }
  if (request.op === "find" && (!request.target || (Object.hasOwn(request, "maxDepth") &&
    (!Number.isInteger(request.maxDepth) || request.maxDepth < 0 || request.maxDepth > 10)))) invalid("Supply a target and an integer search depth from 0 to 10.");
  // Cube notation and solver semantics remain the Go API's responsibility.
  if (request.prepareFrames && !request.cfen) invalid("Playback preparation requires a starting CFEN.");
}


const activeIDs = new Set();
let engine, sendAsset;
let queue = Promise.resolve();
// Register before loading finishes so the first request is never lost.
self.onmessage = ({ data }) => {
  const id = validID(data?.id) ? data.id : null;
  try {
    validate(data);
    if (activeIDs.has(id)) throw Object.assign(new Error("Request ID is already active."), {code:"duplicate-id"});
    activeIDs.add(id);
  } catch (error) { self.postMessage({id, revision:data?.revision, ok:false, error:error.message, code:error.code}); return; }
  // Serialize requests so the retained engine always reports assets to the
  // request whose preparation caused the download.
  queue = queue.then(() => run(data)).finally(() => activeIDs.delete(id));
};

async function run(data) {
  const send = message => self.postMessage({ ...message, id: data.id, revision: data.revision, sourceAssetID });
  sendAsset = (key, bytes) => send({ type: "asset", key, bytes });
  try {
    const started = performance.now();
    engine ??= loadEngine({ module: data.module, worker: !!data.request?.prepareFrames,
      cachedAssets: data.assets, onAsset: (key, bytes) => sendAsset(key, bytes) });
    send({ type: "progress", phase: "loading" });
    const loading = engine;
    let call;
    try { call = await loading; }
    catch (error) { if (engine === loading) engine = undefined; throw error; }
    if (!data.request) return;
    const { request } = data;
    if (request.op === "solve") {
      send({ type: "progress", phase: "solving" });
      const result = await executeSolve({call, request, revision:data.revision,
        onIncumbent: incumbent => send({type:"incumbent", data:incumbent}),
        onFrames:(frames,completed,total) => {
          send({type:"progress", phase:"replay", completed,total});
          send({type:"frames", frames,completed,total});
        }});
      send({ok:true, data:result});
      return;
    }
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
    send({ ok: false, error: error?.message ?? String(error), code: error?.code });
  }
};
