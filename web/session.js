// Portable experiment format. Validation never mutates the open experiment.
export const LINK_BYTES = 8192;
export const FILE_BYTES = 16 * 1024 * 1024;
export const HISTORY_LIMIT = 2048;
export const MOVE_LIMIT = 4096;
export const byteLength = text => new TextEncoder().encode(text).length;
const moveToken = value => text(value, 8) && /^(?:(?:[1-9]|1[0-9]|20)?[URFDLB]w?|[MESxyz])(?:'|2)?$/.test(value);
const fail = () => { throw new Error("Invalid session file."); };
const text = (value, max) => typeof value === "string" && value.length <= max;
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const keys = (value, names) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(key => names.includes(key));

// Older downloads wrap the explorer's complete hash, including experiments
// too large for a share link. Only files may bypass the URL byte limit.
export function legacyFileHash(source) {
  if (byteLength(source) > FILE_BYTES) throw new Error("Session files must be 16 MiB or smaller.");
  const data = JSON.parse(source);
  if (!data || !Object.hasOwn(data, "hash")) return null;
  if (!keys(data, ["version", "hash"]) || data.version !== 1 || typeof data.hash !== "string" || !data.hash.startsWith("#")) fail();
  const params = new URLSearchParams(data.hash.slice(1));
  const allowed = ["size", "state", "scramble", "current", "draft", "alg", "index", "kind", "title", "stages", "explorer"];
  if (![...params.keys()].length || [...params.keys()].some(key => !allowed.includes(key) || params.getAll(key).length !== 1)) fail();
  return data.hash.slice(1);
}

export function parseSession(source, engine) {
  if (byteLength(source) > FILE_BYTES) throw new Error("Session files must be 16 MiB or smaller.");
  const data = JSON.parse(source);
  if (!keys(data, ["version", "size", "history", "cursor", "draft", "scramble", "base", "sequence", "explorer"]) || data.version !== 1 ||
      !integer(data.size, 2, 20) || !text(data.draft, 65536) || !text(data.scramble, 65536) || !text(data.base, 4808) ||
      !Array.isArray(data.history) || !integer(data.history.length, 1, HISTORY_LIMIT) || !integer(data.cursor, 0, data.history.length - 1)) fail();
  if (data.explorer !== undefined) {
    const e = data.explorer;
    if (!keys(e, ["seed", "labels", "camera"]) || !text(e.seed, 100) ||
        !Array.isArray(e.labels) || e.labels.length !== data.history.length || e.labels.some(label => !text(label, 256)) ||
        !Array.isArray(e.camera) || e.camera.length !== 2 || e.camera.some(value => !Number.isFinite(value) || Math.abs(value) > 36000)) fail();
  }
  const state = cfen => {
    if (!text(cfen, 4808) || !cfen) fail();
    const next = engine({ op: "state", size: data.size, cfen }).state;
    if (next.cfen !== cfen) fail();
    return next;
  };
  // Validate provenance too, even though it is only displayed as a label.
  if (data.base) state(data.base);
  engine({ op: "state", size: data.size, cfen: data.base, moves: data.scramble });
  let sequence = null;
  if (data.sequence !== null) {
    const s = data.sequence;
    if (!keys(s, ["base", "moves", "index", "kind", "title", "stages", "selectedStage"]) ||
        !Array.isArray(s.moves) || s.moves.length > MOVE_LIMIT || s.moves.some(move => !moveToken(move)) ||
        !integer(s.index, 0, s.moves.length) || !["ALGORITHM", "SOLUTION", "CHECKPOINT", "SEARCH RESULT"].includes(s.kind) ||
        (data.size !== 3 && ["CHECKPOINT", "SEARCH RESULT"].includes(s.kind)) || !text(s.title, 256) ||
        !Array.isArray(s.stages) || s.stages.length > 32 || JSON.stringify(s.stages).length > 262144 ||
        !(s.selectedStage === null || integer(s.selectedStage, 0, s.stages.length - 1))) fail();
    const frames = [state(s.base)];
    for (const move of s.moves) frames.push(engine({ op: "twist", cfen: frames.at(-1).cfen, moves: move }).state);
    if (s.stages.length && s.stages.flatMap(stage => stage.moves).join(" ") !== s.moves.join(" ")) fail();
    let end = 0;
    for (const stage of s.stages) {
      if (!stage || !text(stage.name, 256) || !integer(stage.turns, 0, MOVE_LIMIT) || !Array.isArray(stage.cases) ||
          stage.cases.length > 64 || stage.cases.some(name => !text(name, 256)) || !Array.isArray(stage.moves) || stage.moves.some(move => !moveToken(move))) fail();
      end += stage.moves.length;
      if (stage.after && stage.after.cfen !== frames[end]?.cfen) throw new Error("Stage did not reach its verified checkpoint.");
    }
    if (s.kind === "SOLUTION" && !frames.at(-1).solved) fail();
    sequence = { ...s, frames };
  }
  const history = data.history.map((entry, index) => {
    if (!keys(entry, ["cfen", "move", "position"]) || !integer(entry.position, -1, sequence ? sequence.moves.length : -1) ||
        !(entry.move === null || (index > 0 && moveToken(entry.move)))) fail();
    const next = state(entry.cfen);
    if (entry.position >= 0 && sequence.frames[entry.position].cfen !== next.cfen) fail();
    if (entry.move !== null && engine({ op: "twist", cfen: data.history[index - 1].cfen, moves: entry.move }).state.cfen !== next.cfen) fail();
    return next;
  });
  if (sequence && (data.history[data.cursor].position !== sequence.index || history[data.cursor].cfen !== sequence.frames[sequence.index].cfen)) fail();
  return { data, history, sequence };
}

export function encodeSession(data) {
  const source = JSON.stringify(data);
  if (byteLength(source) > FILE_BYTES) throw new Error("Session files must be 16 MiB or smaller.");
  return source;
}

export function sessionHash(source) {
  return `#${new URLSearchParams({ session: source })}`;
}
