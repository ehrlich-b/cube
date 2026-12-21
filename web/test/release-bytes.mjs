import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

// Match the release packager: already compressed tables stay intact.
export function measureReleaseBytes(files) {
  const assets = Object.fromEntries([...files].map(([name, body]) => [name, {
    bytes: body.length,
    gzipBytes: /\.(html|css|js|svg|wasm|json|txt)$/.test(name) ? gzipSync(body, {level:9}).length : body.length,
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
  // This aggregate includes all 78 on-demand last-layer files (~487 KB gzip)
  // as well as the solver, both library addresses and the F2L move index.
  assert.ok(bytes.initialGzip <= 2_000_000, 'initial gzip hosting budget');
  assert.ok(bytes.runtime <= 12_000_000, 'complete runtime byte budget');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.argv[2];
  assert.ok(directory && process.argv.length === 3, 'usage: node web/test/release-bytes.mjs <export directory>');
  const { exportedFiles } = await import('../build-pages.mjs');
  const files = await Promise.all((await exportedFiles(directory)).map(async name =>
    [name, await readFile(path.join(directory, name))]));
  assert.ok(files.some(([name]) => name === 'index.html'), 'exported entry point is required');
  console.log(JSON.stringify(measureReleaseBytes(files)));
}
