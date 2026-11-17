import { validateRecordedReceipt } from './solve-receipt.js';
// Portable experiment format. Validation never mutates the open experiment.
export const LINK_BYTES = 8192;
export const FILE_BYTES = 16 * 1024 * 1024;
export const HISTORY_LIMIT = 2048;
export const HYPER_HISTORY_LIMIT = 16384;
export const HYPER_MOVE_LIMIT = 8192;
export const MOVE_LIMIT = 4096;
export const byteLength = text => new TextEncoder().encode(text).length;
const moveToken = value => text(value, 8) && /^(?:(?:[1-9]|1[0-9]|20)?[URFDLB]w?|[MESxyz])(?:'|2)?$/.test(value);
const hyperMoveToken = value => text(value, 6) && /^[XYZWVUT][+-]:[XYZWVUT]{2}(?:2|')?$/.test(value);
const fail = () => { throw new Error("Invalid session file."); };
const text = (value, max) => typeof value === "string" && value.length <= max;
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const keys = (value, names) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(key => names.includes(key));

// Recognition pictures come from verified replay frames, including restored
// sessions. Never trust saved sticker arrays or detached algorithm boundaries.
export function stageDetails(stage, frames, start) {
  if (stage.explanation !== undefined && !text(stage.explanation, 512)) fail();
  if (stage.actions === undefined) return [];
  if (!Array.isArray(stage.actions) || stage.actions.length > 8) fail();
  if (!stage.actions.length) return [];
  if (stage.actions.some(action => !action || !text(action.name, 256) || !Array.isArray(action.moves) || action.moves.some(move => !moveToken(move))) ||
      stage.actions.flatMap(action => action.moves).join(" ") !== stage.moves.join(" ")) fail();
  let offset = start;
  return stage.actions.map(action => {
    const before = frames[offset];
    if (!before || (action.before && action.before.cfen !== before.cfen)) fail();
    offset += action.moves.length;
    return { name: action.name, moves: action.moves, before };
  });
}

export function parseSession(source, engine) {
  if (byteLength(source) > FILE_BYTES) throw new Error("Session files must be 16 MiB or smaller.");
  const data = JSON.parse(source);
  if(data?.version===2)return parseHyperSession(data,engine);
  if (!keys(data, ["version", "size", "history", "cursor", "draft", "scramble", "base", "sequence", "explorer", "receipt", "showcase"]) || data.version !== 1 ||
      !integer(data.size, 2, 20) || !text(data.draft, 65536) || !text(data.scramble, 65536) || !text(data.base, 4808) ||
      !Array.isArray(data.history) || !integer(data.history.length, 1, HISTORY_LIMIT) || !integer(data.cursor, 0, data.history.length - 1)) fail();
  validateShowcase(data.showcase, engine);
  if (data.explorer !== undefined) {
    const e = data.explorer;
    if ((e.method !== undefined && (!["kociemba", "beginner", "cfop", "reduction"].includes(e.method) ||
        (data.size === 3 ? e.method === "reduction" : e.method !== "reduction"))) || (e.view !== undefined && !["3d", "net"].includes(e.view)) ||
        (e.mode !== undefined && !["practice", "lesson", "search"].includes(e.mode)) || !keys(e, ["seed", "labels", "camera", "view", "mode", "method"]) || !text(e.seed, 100) || !Array.isArray(e.labels) ||
        e.labels.length !== data.history.length || e.labels.some(label => !text(label, 256)) ||
        !Array.isArray(e.camera) || e.camera.length !== 2 || e.camera.some(value => !Number.isFinite(value) || Math.abs(value) > 36000)) fail();
  }
  const state = cfen => {
    if (!text(cfen, 4808) || !cfen) fail();
    const next = engine({ op: "state", size: data.size, cfen }).state;
    if (next.dimension >= 4 || next.cfen !== cfen) fail();
    return next;
  };
  // Validate provenance too, even though it is only displayed as a label.
  if (data.base) state(data.base);
  engine({ op: "state", size: data.size, cfen: data.base, moves: data.scramble });
  let sequence = null;
  if (data.sequence !== null) {
    const s = data.sequence;
    if (!keys(s, ["base", "moves", "index", "kind", "title", "stages", "selectedStage", "lesson"]) ||
        !Array.isArray(s.moves) || s.moves.length > MOVE_LIMIT || s.moves.some(move => !moveToken(move)) ||
        !integer(s.index, 0, s.moves.length) || !["ALGORITHM", "SOLUTION", "CHECKPOINT", "SEARCH RESULT"].includes(s.kind) ||
        (data.size !== 3 && s.kind === "SEARCH RESULT") || (data.size > 7 && s.kind === "CHECKPOINT") || !text(s.title, 256) ||
        !Array.isArray(s.stages) || s.stages.length > 32 || JSON.stringify(s.stages).length > 262144 ||
        !(s.selectedStage === null || integer(s.selectedStage, 0, s.stages.length - 1))) fail();
    if (s.lesson !== undefined) {
      const l = s.lesson;
      if (s.kind !== "CHECKPOINT" || !keys(l, ["title", "check", "actions", "moves", "after", "focus"]) ||
          !text(l.title, 256) || !text(l.check, 2048) || !Array.isArray(l.actions) || l.actions.length > 64 ||
          l.actions.some(a => !keys(a, ["instruction", "moves"]) || !text(a.instruction, 2048) ||
            !Array.isArray(a.moves) || a.moves.length > MOVE_LIMIT || a.moves.some(m => !moveToken(m))) ||
          (l.focus !== undefined && (l.focus !== "wings" || data.size !== 4))) fail();
      if (l.moves !== undefined && (!Array.isArray(l.moves) || l.moves.some(m => !moveToken(m)))) fail();
    }
    const frames = [state(s.base)];
    for (const move of s.moves) frames.push(engine({ op: "twist", cfen: frames.at(-1).cfen, moves: move }).state);
    if (s.stages.length && s.stages.flatMap(stage => stage.moves).join(" ") !== s.moves.join(" ")) fail();
    let end = 0;
    for (const stage of s.stages) {
      if (!stage || !text(stage.name, 256) || !integer(stage.turns, 0, MOVE_LIMIT) || !Array.isArray(stage.cases) ||
          stage.cases.length > 64 || stage.cases.some(name => !text(name, 256)) || !Array.isArray(stage.moves) || stage.moves.some(move => !moveToken(move))) fail();
      stage.actions = stageDetails(stage, frames, end);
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
  const receipt = data.receipt === undefined ? null : validateRecordedReceipt(data.receipt, {size:data.size, sequence});
  return { data, history, sequence, receipt };
}

export function encodeSession(data) {
  const source = JSON.stringify(data);
  if (byteLength(source) > FILE_BYTES) throw new Error("Session files must be 16 MiB or smaller.");
  return source;
}

export function sessionHash(source) {
  return `#${new URLSearchParams({ session: source })}`;
}

// Shared links use the same bounded dimensions as the browser bridge.
export function sessionSize(text) {
  if (!/^(?:[2-9]|1[0-9]|20)$/.test(text)) throw new Error("Invalid cube size in this link.");
  return Number(text);
}

// Version 2 stores exact twist provenance once; v1 readers above are retained.
function parseHyperSession(d,engine) {
 if(!keys(d,['version','dimension','size','base','moves','cursor','seed','view','scramble','sequence','positions','showcase'])||!((d.dimension===4&&[2,3].includes(d.size))||(d.dimension>=5&&d.dimension<=7&&d.size===3))||
  !text(d.base,400000)||!d.base.startsWith(`H${d.dimension}|`)||!text(d.seed,100)||!text(d.scramble,65536)||!Array.isArray(d.moves)||d.moves.length>=HYPER_HISTORY_LIMIT||
  d.moves.some(m=>!hyperMoveToken(m))||!integer(d.cursor,0,d.moves.length))fail();
 validateShowcase(d.showcase,engine);
 const v=d.view;
 if(!keys(v,['angles','cell','piece','faceShrink','stickerShrink','clip'])||!Array.isArray(v.angles)||v.angles.length!==d.dimension*(d.dimension-1)/2||
  v.angles.some(a=>!Number.isFinite(a)||Math.abs(a)>Math.PI)||!integer(v.cell,0,2*d.dimension-1)||
  !(v.piece===null||integer(v.piece,0,2*d.dimension*d.size**(d.dimension-1)-1))||!Number.isFinite(v.faceShrink)||v.faceShrink<.35||v.faceShrink>.88||
  !Number.isFinite(v.stickerShrink)||v.stickerShrink<.45||v.stickerShrink>.96||!Number.isFinite(v.clip)||v.clip< -2||v.clip>3)fail();
 const state=cfen=>{
  if(!text(cfen,400000)||!cfen.startsWith(`H${d.dimension}|`))fail();
  const next=engine({op:'state',dimension:d.dimension,size:d.size,cfen}).state;
  if(next.cfen!==cfen||next.dimension!==d.dimension||next.size!==d.size)fail();
  return next;
 };
 const history=[state(d.base)];
 for(const move of d.moves)history.push(engine({op:'twist',cfen:history.at(-1).cfen,moves:move}).state);
 // Provenance is bounded and must use the same explicit tangent-plane syntax.
 if(d.scramble)engine({op:'twist',dimension:d.dimension,size:d.size,moves:d.scramble});
 let sequence=null;
 if(d.sequence!==undefined&&d.sequence!==null){
  const s=d.sequence;
  if(!keys(s,['base','moves','index','kind','title','stages','selectedStage'])||
   !Array.isArray(s.moves)||s.moves.length>HYPER_MOVE_LIMIT||s.moves.some(m=>!hyperMoveToken(m))||
   !integer(s.index,0,s.moves.length)||!['ALGORITHM','SOLUTION'].includes(s.kind)||!text(s.title,256)||
   !Array.isArray(s.stages)||s.stages.length>32||JSON.stringify(s.stages).length>262144||
   !(s.selectedStage===null||integer(s.selectedStage,0,s.stages.length-1)))fail();
  const frames=[state(s.base)];
  for(const move of s.moves)frames.push(engine({op:'twist',dimension:d.dimension,size:d.size,cfen:frames.at(-1).cfen,moves:move}).state);
  if(s.stages.length&&s.stages.flatMap(stage=>stage?.moves).join(' ')!==s.moves.join(' '))fail();
  let end=0;
  for(const stage of s.stages){
   if(!stage||!text(stage.name,256)||!integer(stage.turns,0,HYPER_MOVE_LIMIT)||!Array.isArray(stage.cases)||
    stage.cases.length>64||stage.cases.some(name=>!text(name,256))||!Array.isArray(stage.moves)||stage.moves.some(m=>!hyperMoveToken(m)))fail();
   end+=stage.moves.length;
   if(stage.after&&stage.after.cfen!==frames[end]?.cfen)throw new Error('Stage did not reach its verified checkpoint.');
  }
  if(s.kind==='SOLUTION'&&!frames.at(-1).solved)fail();
  sequence={...s,frames};
 }
 const positions=d.positions??history.map(()=>-1);
 if(!Array.isArray(positions)||positions.length!==history.length||positions.some((position,i)=>
  !integer(position,-1,sequence?sequence.moves.length:-1)||(position>=0&&sequence.frames[position].cfen!==history[i].cfen)))fail();
 if(sequence&&(positions[d.cursor]!==sequence.index||history[d.cursor].cfen!==sequence.frames[sequence.index].cfen))fail();
 const data={...d,history:history.map((frame,i)=>({cfen:frame.cfen,move:i?d.moves[i-1]:null,position:positions[i]})),draft:'',sequence,
  explorer:{seed:d.seed,labels:['Start',...d.moves],camera:[-25,-33]}};
 return {data,history,sequence,portable:d};
}

// The session remains the single portable format. A bounded identity connects
// history entries in this tab; each surface publishes only committed edits.
function validateShowcase(value, engine) {
  if (value !== undefined && (!keys(value, ['version', 'id', 'returnID', 'returnSession']) || value.version !== 1 ||
      typeof value.id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(value.id) ||
      (value.returnID !== undefined && (typeof value.returnID !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(value.returnID))))) fail();
  if (value?.returnSession !== undefined) {
    const original = value.returnSession;
    // A return snapshot is a complete session, never another chain of returns.
    if (!original || original.showcase?.returnSession !== undefined || original.showcase?.returnID !== undefined ||
        !value.returnID || original.showcase?.id !== value.returnID) fail();
    parseSession(encodeSession(original), engine);
  }
}
const showcaseKey = id => `cube-showcase-${id}`;
// A failed storage write must also survive navigation to another document in
// this tab. window.name follows same-origin Back/Forward (including BFCache),
// unlike module memory. Keep other window names intact and validate every
// snapshot through parseSession before adopting it. Injected stores use memory
// so non-browser clients have the same failure semantics without global state.
const failedSnapshots = new WeakMap();
const defaultStorage = {};
const fallbackPrefix = 'cube-showcase-fallback:';
function fallbackJournal() {
  const name = window.name;
  if (name.startsWith(fallbackPrefix)) try {
    const journal = JSON.parse(name.slice(fallbackPrefix.length));
    if (keys(journal, ['name', 'snapshots']) && typeof journal.name === 'string' &&
        journal.snapshots && typeof journal.snapshots === 'object' && !Array.isArray(journal.snapshots)) return journal;
  } catch { /* An unrelated window name is opaque, even with our prefix. */ }
  return {name, snapshots:{}};
}
function failedSnapshot(storage, key, source) {
  // An omitted store selects the browser journal without reading the possibly
  // denied sessionStorage property. Explicit stores keep isolated test journals.
  if (typeof window !== 'undefined' && storage === undefined) {
    const journal = fallbackJournal();
    if (source === undefined) return journal.snapshots[key];
    if (source === null) delete journal.snapshots[key];
    else journal.snapshots[key] = source;
    window.name = Object.keys(journal.snapshots).length ? fallbackPrefix + JSON.stringify(journal) : journal.name;
  } else {
    storage ??= defaultStorage;
    let journal = failedSnapshots.get(storage);
    if (!journal) { journal = new Map(); failedSnapshots.set(storage, journal); }
    if (source === undefined) return journal.get(key);
    if (source === null) journal.delete(key);
    else journal.set(key, source);
  }
}
export function rememberShowcase(data, storage) {
  if (!data.showcase) return false;
  const key = showcaseKey(data.showcase.id), source = encodeSession(data);
  try { (storage ?? globalThis.sessionStorage).setItem(key, source); }
  catch { failedSnapshot(storage, key, source); return false; }
  failedSnapshot(storage, key, null);
  return true;
}
export function latestShowcase(prepared, engine, storage) {
  if (!prepared.data.showcase) return prepared;
  const key = showcaseKey(prepared.data.showcase.id);
  let source = failedSnapshot(storage, key);
  if (!source) try { source = (storage ?? globalThis.sessionStorage).getItem(key); } catch { return prepared; }
  if (!source) return prepared;
  const latest = parseSession(source, engine);
  if (latest.data.showcase?.id !== prepared.data.showcase.id) fail();
  return latest;
}
export function handoffHash(data, surface, base, storage) {
  const source = encodeSession(data);
  const stored = rememberShowcase(data, storage);
  // Readers prefer this tab's latest snapshot, including on Back/Forward.
  // Never navigate while an older snapshot could override the outgoing cube.
  if (!stored) throw new Error('Save a session file before continuing. Your return position could not be saved.');
  const hash = `#${new URLSearchParams({[surface === 'demo' ? 'demo' : 'session']:source})}`;
  if (byteLength(base + hash) <= LINK_BYTES) return hash;
  return `#${new URLSearchParams({[surface === 'demo' ? 'demo-local' : 'handoff']:data.showcase.id})}`;
}
export function readHandoff(hash, engine, storage) {
  if (byteLength(hash) > LINK_BYTES) throw new Error('This link is too large. Open a session file instead.');
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  let source = params.get('demo') ?? params.get('session');
  if (source === null) {
    const id = params.get('demo-local') ?? params.get('handoff');
    validateShowcase({version:1, id});
    source = failedSnapshot(storage, showcaseKey(id));
    if (!source) try { source = (storage ?? globalThis.sessionStorage).getItem(showcaseKey(id)); } catch {}
    if (!source) throw new Error('Open your saved session file to continue.');
    const prepared = parseSession(source, engine);
    if (prepared.data.showcase?.id !== id) fail();
    return latestShowcase(prepared, engine, storage);
  }
  return latestShowcase(parseSession(source, engine), engine, storage);
}

export function showcaseReturn(data, engine, storage) {
  const {returnID, returnSession} = data.showcase || {};
  if (!returnID) return data;
  let source = failedSnapshot(storage, showcaseKey(returnID));
  if (!source) try { source = (storage ?? globalThis.sessionStorage).getItem(showcaseKey(returnID)); } catch {}
  // Old experiment files without a snapshot can still return their own puzzle.
  if (!source && !returnSession) return data;
  const original = parseSession(source || encodeSession(returnSession), engine);
  if (original.data.showcase?.id !== returnID) fail();
  return original.portable || original.data;
}
