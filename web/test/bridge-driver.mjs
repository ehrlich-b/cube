import fs from "node:fs";
import vm from "node:vm";
import readline from "node:readline";
import { webcrypto } from "node:crypto";
import { loadEngine } from "../engine.js";
import { turnGeometry, stickerAddress } from "../cube-view.js";
import { parseMove, parseSize, capabilities } from "../cube-contract.js";

globalThis.crypto ??= webcrypto;
const [runtime, probePath, enginePath] = process.argv.slice(2);
vm.runInThisContext(fs.readFileSync(runtime, "utf8"));
const probeGo = new Go();
const probe = await WebAssembly.instantiate(fs.readFileSync(probePath), probeGo.importObject);
probeGo.run(probe.instance).catch(error => { console.error(error); process.exit(1); });
const module = await WebAssembly.compile(fs.readFileSync(enginePath));
let fetches = 0, installs = 0, solves = 0;
globalThis.fetch = async () => { fetches++; throw new Error("Unexpected asset request"); };
const engine = await loadEngine({ module });
const rawAPI = globalThis.cubeAPI, rawInstall = globalThis.cubeLoadSolverAsset;
globalThis.cubeAPI = json => {
  if (JSON.parse(json).op === "solve") solves++;
  return rawAPI(json);
};
globalThis.cubeLoadSolverAsset = (...args) => { installs++; return rawInstall(...args); };

async function execute({ kind, request }) {
  if (kind === "probe") return JSON.parse(globalThis.bridgeProbe(JSON.stringify(request)));
  if (kind === "api") return JSON.parse(globalThis.cubeAPI(JSON.stringify(request)));
  if (kind === "capabilities") return capabilities(request.size);
  if (kind === "size") {
    try { return { size: parseSize(request.text) }; } catch (error) { return { error: error.message }; }
  }
  if (kind === "prepare") {
    fetches = installs = solves = 0;
    let error;
    try { await engine.prepare(request); } catch (caught) { error = caught.message; }
    return { error, fetches, installs, solves };
  }
  if (kind === "geometry") {
    try {
      const move = parseMove(request.moves, request.size);
      const { axis, angle, selected } = turnGeometry(request.moves, request.size);
      const positions = [];
      for (const face of "FBLRUD") for (let row = 0; row < request.size; row++)
        for (let col = 0; col < request.size; col++) positions.push(selected(stickerAddress(face, row, col, request.size)));
      return { ...move, axis, angle, positions };
    } catch (error) { return { error: error.message }; }
  }
  throw new Error(`Unknown driver kind ${kind}`);
}
for await (const line of readline.createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  console.log(JSON.stringify(await execute(request)));
}
process.exit(0);
