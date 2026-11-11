import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
for(const line of git('log','--format=%an <%ae>|%cn <%ce>','a9cf738..HEAD').split('\n')){
 assert.equal(line,'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
}
// A clean clone has neither installed test dependencies nor a browser report.
if(!existsSync(new URL('../node_modules/playwright/package.json',import.meta.url))){
 execFileSync('npm',['ci','--ignore-scripts','--no-audit','--no-fund'],{cwd:new URL('../',import.meta.url),stdio:'inherit'});
}
execFileSync(process.execPath,[fileURLToPath(new URL('./masked-browser.mjs',import.meta.url))],{stdio:'inherit'});
const report=JSON.parse(await readFile(new URL('../../../evidence/browser-editor.json',import.meta.url)));
assert.deepEqual(report.errors,[]);assert(report.results.every(r=>r.dialogs===0));
assert.equal(git('status','--porcelain'),'');
console.log('PASS policy: Bryan authors and committers, clean committed candidate, no browser dialogs; no deployment, push, posting, or production access performed.');
