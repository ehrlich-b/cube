// Inspect reduction checkpoints for candidate scrambles using the real Wasm API.
// Usage: node web/test/explore.cjs 4 "2R2 U 2R2 F R U'"
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
globalThis.crypto ??= webcrypto;
vm.runInThisContext(fs.readFileSync(path.join(__dirname, "../wasm_exec.js"), "utf8"));
function call(request) {
  const response = JSON.parse(globalThis.cubeAPI(JSON.stringify(request)));
  if (!response.ok) throw new Error(response.error);
  return response.data;
}
(async () => {
  const size = Number(process.argv[2] || 4);
  const moves = process.argv[3] || "2R2 U 2R2 F R U'";
  const go = new Go();
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(path.join(__dirname, "../cube.wasm")), go.importObject);
  go.run(instance).catch(error => { console.error(error); process.exit(1); });
  const { solverAssets } = await import("../solver-assets.js");
  for (const name of ["coordinates", `nxn-${size}`]) {
    const asset = solverAssets[name];
    const error = globalThis.cubeLoadSolverAsset(name, fs.readFileSync(asset.url), asset.digest);
    if (error) throw new Error(error);
  }
  const start = call({ op: "twist", size, moves }).state;
  const result = call({ op: "solve", cfen: start.cfen });
  console.log(JSON.stringify({ size, scramble: moves, start: start.cfen, moves: result.moves,
    stages: result.stages.map(({ name, start, end, receipt }) => ({ name, start, end, receipt })) }, null, 2));
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
