// Exercise the actual browser Wasm and portable serializer without a browser mock.
const fs = require('node:fs'), vm = require('node:vm');
const assert = require('node:assert/strict');
globalThis.crypto ??= require('node:crypto').webcrypto;
vm.runInThisContext(fs.readFileSync('web/wasm_exec.js', 'utf8'));
(async () => {
  const go = new Go();
  const {instance} = await WebAssembly.instantiate(fs.readFileSync('web/cube.wasm'), go.importObject);
  go.run(instance);
  const call = request => JSON.parse(cubeAPI(JSON.stringify(request)));
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (!process.argv.includes('--sessions')) {
    fs.writeFileSync(1, JSON.stringify(input.map(call)));
  } else {
    const {parseSession, encodeSession} = await import('../web/session.js');
    const engine = request => { const r = call(request); assert(r.ok, r.error); return r.data; };
    const report = [];
    for (const data of input) {
      const source = encodeSession(data), parsed = parseSession(source, engine);
      assert.equal(encodeSession(parsed.data), source);
      const before = structuredClone(parsed.data);
      const controls = [d => d.version = 2, d => d.size = 21, d => d.cursor = -1,
        d => d.history[1].move = 'F', d => d.history[0].cfen = 'YB|Y999999/R4/B4/W4/O4/G4'];
      for (const edit of controls) {
        const invalid = structuredClone(before); edit(invalid);
        assert.throws(() => parseSession(JSON.stringify(invalid), engine));
        assert.deepEqual(parsed.data, before);
      }
      report.push({size: data.size, frames: parsed.history, cursor: parsed.data.cursor,
        exactRoundTrip: true, rejectionControls: controls.length});
    }
    fs.writeFileSync(1, JSON.stringify(report));
  }
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
