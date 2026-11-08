import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';

// Match the release packager: already compressed tables stay intact.
export function measureReleaseBytes(files) {
  const assets = Object.fromEntries([...files].map(([name, body]) => [name, {
    bytes: body.length,
    gzipBytes: (name === "library" || /\.(html|css|js|svg|wasm|json|txt)$/.test(name)) ? gzipSync(body, {level:9}).length : body.length,
    lazy: /\.bin\.[a-f0-9]{16}\.gz$/.test(name),
  }]));
  return {
    assets,
    bytes: {
      runtime: Object.values(assets).reduce((n, f) => n + f.bytes, 0),
      lazy: Object.values(assets).filter(f => f.lazy).reduce((n, f) => n + f.bytes, 0),
      initialGzip: Object.values(assets).filter(f => !f.lazy).reduce((n, f) => n + f.gzipBytes, 0),
    },
  };
}

export function checkReleaseBytes(bytes) {
  assert.ok(bytes.lazy < 4_600_000, 'lazy solver byte budget');
  assert.ok(bytes.initialGzip <= 1_800_000, 'initial gzip hosting budget');
  assert.ok(bytes.runtime <= 12_000_000, 'complete runtime byte budget');
}
