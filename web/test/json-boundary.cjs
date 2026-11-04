const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
globalThis.crypto ??= require("node:crypto").webcrypto;
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../wasm_exec.js"), "utf8"));

(async () => {
  const go = new Go();
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(path.join(__dirname, "../cube.wasm")), go.importObject);
  go.run(instance).catch(error => { console.error(error); process.exit(1); });
  const call = text => JSON.parse(globalThis.cubeAPI(text));
  const home = call('{"op":"state"}');
  assert.equal(home.ok, true);
  assert.deepEqual(call('{"OP":"state","Size":3,"unknown":{"nested":[1,true,null]}}'), home);
  assert.deepEqual(call('{"op":"state","size":null,"moves":null}'), home);
  assert.deepEqual(call('{"op":"state","size":2,"SIZE":3}'), home);
  for (const text of ['{', '[]', 'true', '42', '"state"', '{"op":3}', '{"moves":false}',
    '{"size":"3"}', '{"maxDepth":1.5}', '{"size":1e100}', '{"size":9007199254740992}',
    '{"profile":"false"}', '{"__proto__":{"op":"state"}}']) {
    const response = call(text);
    assert.equal(response.ok, false, text);
    assert.equal(typeof response.error, "string");
    assert(response.error.length, text);
  }
  const name = 'unknown "solver" \\ 😀\n\u0000';
  const response = call(JSON.stringify({ op: name }));
  assert.equal(response.ok, false);
  assert(response.error.includes("unknown operation"));
  const frames = call('{"op":"sequence","moves":"R U"}').data.frames;
  assert.equal(frames.length, 2);
  assert.deepEqual(frames[1], call('{"op":"state","moves":"R U"}').data.state);
  assert.deepEqual(call('{"op":"sequence"}').data.frames, []);
  const solved = call('{"op":"solve","profile":true}').data;
  assert.deepEqual(solved.moves, []);
  for (const value of Object.values(solved.runtime)) assert.equal(typeof value, "number");
  assert.deepEqual(call('{"op":"state"}'), home, "rejected requests preserve the engine");
  console.log("PASS host JSON: request types, case folding, nulls, numeric bounds, Unicode, arrays, profiling and recovery");
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
