import {readFile,writeFile,readdir,copyFile,mkdir,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import path from 'node:path';
import assert from 'node:assert/strict';
const root=process.cwd(),dist=path.join(root,'dist/web'),out=path.resolve(process.env.CUBE_EVIDENCE_DIR || path.join(root,'.scratch/explorer'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const command=(name,args)=>execFileSync(name,args,{encoding:'utf8'}).trim();
const source=command('git',['rev-parse','HEAD']);
if(process.argv.includes('--check')) {
 const release=JSON.parse(await readFile(path.join(dist,'release.json')));
 assert.equal(release.source,source);
 for(const line of (await readFile(path.join(dist,'SHA256SUMS'),'utf8')).trim().split('\n')){
  const [hash,name]=line.split('  ');assert.equal(sha(await readFile(path.join(dist,name))),hash,name);
 }
 const runtime=JSON.parse(await readFile(path.join(dist,'runtime-requests.json')));assert.equal(runtime.source,source);
 assert(runtime.requests.some(r=>r.url.endsWith('.wasm')));assert(runtime.requests.some(r=>r.url.endsWith('.gz')));
 assert(runtime.requests.every(r=>r.url.startsWith('/') && !r.url.includes('://')));
 assert(release.initialGzipBytes<2200000,'portable initial gzip budget: 2.2 MB');
 console.log(`PASS hostable release ${source}: ${release.initialGzipBytes} initial gzip bytes; ${release.assets.length} bundled assets, checksums and local runtime requests`);
} else {
 await mkdir(out,{recursive:true});
 const browser=JSON.parse(await readFile(path.join(out,'browser.json')));assert.equal(browser.source,source);
 const names=(await readdir(dist)).filter(n=>!['release.json','SHA256SUMS'].includes(n)).sort();
 const assets=await Promise.all(names.map(async name=>{const b=await readFile(path.join(dist,name));return {name,bytes:b.length,gzipBytes:gzipSync(b,{level:9}).length,sha256:sha(b)};}));
 const initial=[...new Set(browser.initialMetrics[0].requests.filter(r=>r.status===200).map(r=>r.url==='/'?'index.html':r.url.slice(1)))];
 const initialGzipBytes=initial.reduce((total,name)=>total+assets.find(a=>a.name===name).gzipBytes,0);
 const release={source,integratedSource:'afd417ca4322a88cb5907a1bcd45c0f9363782e0',tools:{go:command('go',['version']),node:process.version,npm:command('npm',['--version']),python:command('python3',['--version']),three:JSON.parse(await readFile('web/node_modules/three/package.json')).version,playwright:JSON.parse(await readFile('web/node_modules/playwright/package.json')).version,chromium:browser.browser},initialGzipBytes,initialRequests:initial,assets,qualification:'Local static preview; physical-device qualification remains open.'};
 await writeFile(path.join(dist,'release.json'),JSON.stringify(release,null,2)+'\n');
 const checksums=[...assets.map(a=>`${a.sha256}  ${a.name}`),`${sha(await readFile(path.join(dist,'release.json')))}  release.json`].join('\n')+'\n';
 await writeFile(path.join(dist,'SHA256SUMS'),checksums);
 await writeFile(path.join(out,'release.json'),JSON.stringify(release,null,2)+'\n');
 await writeFile(path.join(out,'SHA256SUMS'),checksums);
 await rm(path.join(out,'dist-web'),{recursive:true,force:true});
 await mkdir(path.join(out,'dist-web'),{recursive:true});
 for(const name of [...names,'release.json','SHA256SUMS'])await copyFile(path.join(dist,name),path.join(out,'dist-web',name));
 console.log(`Release ${source}: ${initialGzipBytes} initial gzip bytes, ${assets.length} assets`);
}
