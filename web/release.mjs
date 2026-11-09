import assert from 'node:assert/strict';
import { copyFile, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { exportedFiles } from './build-pages.mjs';
import { sealRelease, sha256 } from './build-release.mjs';

const dist = path.resolve('dist/web');
if (process.argv.includes('--check')) {
  const release = JSON.parse(await readFile(path.join(dist, 'release.json')));
  assert.equal(release.source, execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim());
  const lines = (await readFile(path.join(dist, 'SHA256SUMS'), 'utf8')).trim().split('\n');
  const names = [];
  for (const line of lines) {
    const match = /^([a-f0-9]{64})  ([\w.-]+(?:\/[\w.-]+)*)$/.exec(line);
    assert(match && match[2].split('/').every(part => part !== '.' && part !== '..'), 'Malformed checksum record');
    const [, digest, name] = match;
    assert(!names.includes(name), 'Duplicate checksum record');
    names.push(name);
    assert.equal(sha256(await readFile(path.join(dist, name))), digest, name);
  }
  assert.deepEqual(names.sort(), (await exportedFiles(dist)).filter(n => n !== 'SHA256SUMS').sort());
  for (const name of ['deploy.sh', 'verify-release.py', 'SHIP.md']) assert(names.includes(name));
  console.log(`PASS sealed release ${release.release}: ${release.bytes.runtime} runtime bytes`);
} else {
  for (const [source, name] of [['scripts/deploy.sh','deploy.sh'], ['scripts/verify-release.py','verify-release.py'], ['deploy/SHIP.md','SHIP.md']]) {
    await copyFile(source, path.join(dist, name));
  }
  await sealRelease(dist);
}
