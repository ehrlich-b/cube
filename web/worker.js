import { loadEngine } from "./engine.js";
import { executeSolve, sourceAssetID } from "./solve-receipt.js";

let engine;
const activeIDs = new Map();
// Verified assets belong to the retained engine. Notify current jobs so a later
// request never receives an asset tagged with the first request's completed ID.
function publishAsset(key, bytes) {
  for (const [id, revision] of activeIDs) self.postMessage({ type: "asset", key, bytes, id, revision, sourceAssetID });
}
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
  const allowed = ["op", "size", "dimension", "unverified", "cfen", "moves", "profile", ...fields[request.op]];
  if (Object.keys(request).some(key => !allowed.includes(key))) invalid("Unknown request field.");
  for (const [key, limit] of [["cfen", 4808], ["moves", 65536], ["method", 128], ["target", 600]]) {
    if (Object.hasOwn(request, key) && (typeof request[key] !== "string" || request[key].length > limit)) invalid(`${key} must be a bounded string.`);
  }
  if (Object.hasOwn(request, "size") && (!Number.isInteger(request.size) || request.size < 2 || request.size > 7)) invalid("size must be an integer from 2 to 7.");
  for (const key of ["profile", "prepareFrames", "keepSearching", "unverified"]) {
    if (Object.hasOwn(request, key) && typeof request[key] !== "boolean") invalid(`${key} must be a boolean.`);
  }
  if (Object.hasOwn(request, "dimension") && ![3, 4].includes(request.dimension)) invalid("dimension must be 3 or 4.");
  if (request.op === "find" && (!request.target || (Object.hasOwn(request, "maxDepth") &&
    (!Number.isInteger(request.maxDepth) || request.maxDepth < 0 || request.maxDepth > 10)))) invalid("Supply a target and an integer search depth from 0 to 10.");
  // Cube notation and solver semantics remain the Go API's responsibility.
  if (request.prepareFrames && !request.cfen && request.dimension !== 4) invalid("Playback preparation requires a starting CFEN.");
}

// IDs are positive safe integers, echoed on every response. Each incoming message
// gets one terminal response. A duplicate active ID gets duplicate-id without
// entering the engine or canceling the original job; IDs may be reused only after
// completion. Invalid IDs are reported as null. Validation precedes engine loading.
// Register before loading finishes so the first request is never lost.
self.onmessage = async ({ data }) => {
  const id = validID(data?.id) ? data.id : null;
  const post = message => self.postMessage({ ...message, id, revision:data?.revision, sourceAssetID });
  let accepted = false;
  try {
    validate(data);
    if (activeIDs.has(id)) throw Object.assign(new Error("Request ID is already active."), { code: "duplicate-id" });
    activeIDs.set(id, data.revision);
    accepted = true;
    engine ??= loadEngine({ module: data.module, worker: !!data.request.prepareFrames,
      cachedAssets: data.assets, onAsset: publishAsset })
      .catch(error => { engine = undefined; throw error; });
    const started = performance.now();
    post({ type: "progress", phase: "loading" });
    const call = await engine;
    const { request } = data;
    if (request.op === "solve" && request.dimension !== 4) {
      post({type:"progress", phase:"solving"});
      const result = await executeSolve({call, request, revision:data.revision,
        onIncumbent: incumbent => post({type:"incumbent", data:incumbent}),
        onFrames: (frames, completed, total) => {
          post({type:"progress", phase:"replay", completed, total});
          post({type:"frames", frames, completed, total});
        }});
      post({ok:true, data:result});
      return;
    }
    await call.prepare(request);
    post({ type: "progress", phase: "solving" });
    const result = call(request);
    const computedMs = performance.now() - started;
    if (request.prepareFrames) {
      post({ type: "progress", phase: "replay", completed: 0, total: result.moves.length });
      let cfen = call({ op: "state", dimension: request.dimension, size: request.size,
        cfen: request.cfen, moves: request.moves }).state.cfen;
      // Send small verified batches instead of thousands of main-thread WASM
      // calls or one large structured clone. Cancellation terminates any phase.
      for (let index = 0; index < result.moves.length; index += 32) {
        const frames = call({ op: "sequence", dimension: request.dimension, cfen, moves: result.moves.slice(index, index + 32).join(" ") }).frames;
        cfen = frames.at(-1).cfen;
        post({ type: "frames", frames, completed: Math.min(index + 32, result.moves.length), total: result.moves.length });
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (cfen !== result.state.cfen) throw new Error("Sequence did not reach its verified checkpoint.");
    }
    post({ ok: true, data: { ...result, computedMs } });
  } catch (error) {
    post({ ok: false, error: error?.message ?? String(error), code: error?.code });
  } finally {
    if (accepted) activeIDs.delete(id);
  }
};
