const fs = require('fs');
const vm = require('vm');
globalThis.crypto = require('crypto').webcrypto;
vm.runInThisContext(fs.readFileSync(process.argv[2], 'utf8'));
(async () => {
  const go = new Go();
  const {instance} = await WebAssembly.instantiate(fs.readFileSync(process.argv[3]), go.importObject);
  go.run(instance).catch(e => { console.error(e); process.exit(1); });
  const bytes = fs.readFileSync(process.argv[4]);
  const digest = require('crypto').createHash('sha256').update(bytes).digest('hex');
  const err = cubeLoadSolverAsset('coordinates', bytes, digest);
  if (err) throw Error(err);
  const states = JSON.parse(fs.readFileSync(process.argv[5]));
  const timings = [];
  let passed = 0;
  for (const cfen of states) {
    const start = performance.now();
    const result = JSON.parse(cubeAPI(JSON.stringify({op:'solve', cfen})));
    timings.push(performance.now() - start);
    if (!result.ok) throw Error(result.error);
    const replay = JSON.parse(cubeAPI(JSON.stringify({op:'twist', cfen, moves: result.data.moves.join(' ')})));
    if (replay.ok && replay.data.state.solved) passed++;
  }
  timings.sort((a,b) => a-b);
  console.log(JSON.stringify({count:timings.length, mean_ms:timings.reduce((a,b)=>a+b,0)/timings.length, p99_ms:timings[Math.ceil(timings.length * 0.99) - 1], replay_passed:passed}));
  process.exit(passed === states.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
