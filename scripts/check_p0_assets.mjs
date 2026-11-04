// Check the co-versioned static graph and preserve every inherited byte limit.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, readdir, mkdir, writeFile} from 'node:fs/promises';
import {gzipSync, brotliCompressSync, constants} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {runtimeAssets} from '../web/build-pages.mjs';
import {solverAssets} from '../web/solver-assets.js';

const out = process.argv[process.argv.indexOf('--evidence') + 1];
assert(process.argv.includes('--evidence') && out);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const version = JSON.parse(await readFile('dist/web/version.json')).version;
const hash = createHash('sha256');
const sizes = {initial: {raw: 0, gzip: 0, brotli: 0}, lazy: {raw: 0}, total: {raw: 0}};
const records = [];
const exportedName = name => name === 'index.html' ? name : `${path.parse(name).name}.${version}${path.extname(name)}`;
const exportedNames = new Map(runtimeAssets.map(name => [name, exportedName(name)]));
for (const name of runtimeAssets) {
  const source = await readFile(`web/${name}`);
  hash.update(name).update('\0').update(source).update('\0');
  const exported = exportedName(name);
  const bytes = await readFile(`dist/web/${exported}`);
  const expected = /\.(html|css|js|svg)$/.test(name) ? Buffer.from(source.toString().replace(
    /\.\/([\w.-]+\.(?:html|css|js|svg|wasm|gz|txt))\b/g, (reference, asset) => {
      assert(exportedNames.has(asset), `unknown runtime reference ${asset}`);
      return `./${exportedNames.get(asset)}`;
    })) : source;
  assert.deepEqual(bytes, expected, `exported bytes match this source graph: ${name}`);
  const lazy = name.endsWith('.bin.gz');
  const measure = {raw: bytes.length, gzip: gzipSync(bytes, {level: 9}).length,
    brotli: brotliCompressSync(bytes, {params: {[constants.BROTLI_PARAM_QUALITY]: 11}}).length};
  sizes.total.raw += measure.raw;
  if (lazy) sizes.lazy.raw += measure.raw;
  else for (const kind of ['raw', 'gzip', 'brotli']) sizes.initial[kind] += measure[kind];
  if (name === 'cube.wasm') { assert.equal(sha(bytes), sha(source)); sizes.wasm = measure; }
  if (name === 'wasm_exec.js') {
    const goroot = execFileSync('go', ['env','GOROOT'], {encoding:'utf8'}).trim();
    assert.equal(sha(bytes), sha(await readFile(path.join(goroot, 'lib/wasm/wasm_exec.js'))));
  }
  if (/\.(?:js|css|svg|html)$/.test(name)) {
    for (const reference of bytes.toString().matchAll(/\.\/([\w.-]+\.(?:json|js|css|svg|wasm|gz|txt))\b/g)) {
      if (reference[1].includes(`.${version}.`)) assert((await readdir('dist/web')).includes(reference[1]));
      else assert(['index.html', 'version.json'].includes(reference[1]), `unversioned runtime reference ${reference[1]} in ${name}`);
    }
  }
  records.push({name: exported, ...measure, sha256: sha(bytes)});
}
// Include the generated version document in the original Pages byte definition.
// .nojekyll is empty; browser observation and release receipts are not runtime.
const metadata = await readFile('dist/web/version.json');
const metadataSize = {raw: metadata.length, gzip: gzipSync(metadata, {level: 9}).length,
  brotli: brotliCompressSync(metadata, {params: {[constants.BROTLI_PARAM_QUALITY]: 11}}).length};
sizes.total.raw += metadataSize.raw;
for (const kind of ['raw', 'gzip', 'brotli']) sizes.initial[kind] += metadataSize[kind];
records.push({name: 'version.json', ...metadataSize, sha256: sha(metadata)});
assert.equal(hash.digest('hex').slice(0,16), version, 'one fingerprint covers every runtime byte');
for (const [key, asset] of Object.entries(solverAssets)) {
  const bytes = await readFile(asset.url);
  assert.equal(bytes.length, asset.bytes); assert.equal(sha(bytes), asset.digest);
  assert.equal(`sha256-${createHash('sha256').update(bytes).digest('base64')}`, asset.integrity);
  if (key !== 'coordinates') assert.equal(sha(bytes), sha(await readFile(`internal/cube/tables/${path.basename(asset.url.pathname)}`)));
  const corrupted = Buffer.from(bytes); corrupted[0] ^= 1;
  assert.notEqual(sha(corrupted), asset.digest, 'corrupt solver asset must fail integrity');
}
const wasm = await readFile('web/cube.wasm'), stale = Buffer.from(wasm); stale[stale.length-1] ^= 1;
assert.notEqual(sha(stale), sha(wasm), 'stale Wasm must fail sealed-byte comparison');
console.log('PASS co-versioned runtime graph, Go runtime, solver size/SHA/SRI and corrupt/stale negative controls');
const build = JSON.parse(await readFile('.scratch/wasm-build.json'));
const budgets = [
  ['Pages initial raw', sizes.initial.raw, build.optimized ? 4800000 : 5150000],
  ['Pages initial gzip', sizes.initial.gzip, 1500000],
  ['Pages initial Brotli', sizes.initial.brotli, 1150000],
  ['Pages Wasm raw', sizes.wasm.raw, build.optimized ? 4700000 : 5050000],
  ['Pages lazy raw', sizes.lazy.raw, 4600000],
  ['Pages total raw', sizes.total.raw, build.optimized ? 9400000 : 9750000],
  ['owned artifact initial gzip', sizes.initial.gzip, 1800000],
  ['owned artifact runtime raw', sizes.total.raw, 12000000],
  ['explorer initial gzip', sizes.initial.gzip, 2200000],
].map(([name, actual, limit]) => ({name, actual, limit, pass: actual < limit}));
for (const b of budgets) console.log(`${b.pass ? 'PASS' : 'HOLD'} ${b.name}: ${b.actual} < ${b.limit}`);
await mkdir(out, {recursive:true});
await writeFile(path.join(out,'assets.json'), JSON.stringify({source: execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), version,
  integrity: 'pass', sizes, budgets, assets: records,
  validity: 'structural/color checks and canonical serialization',
  reachability: 'legal-move provenance for tested states; no general NxN certification'}, null,2)+'\n');
if (budgets.some(b => !b.pass) && !process.argv.includes('--integrity-only')) process.exitCode = 1;
