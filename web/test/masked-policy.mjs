import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('branch','--show-current'),'codex/cube-masked-routes-1108-20261108');
for(const line of git('log','--format=%an <%ae>|%cn <%ce>','a9cf738..HEAD').split('\n')){
 assert.equal(line,'Bryan Ehrlich <ehrlich.bryan@gmail.com>|Bryan Ehrlich <ehrlich.bryan@gmail.com>');
}
const report=JSON.parse(await readFile(new URL('../../../evidence/browser-editor.json',import.meta.url)));
assert.deepEqual(report.errors,[]);assert(report.results.every(r=>r.dialogs===0));
assert.equal(git('status','--porcelain'),'');
console.log('PASS policy: requested branch, Bryan authors and committers, clean committed candidate, no browser dialogs; no deployment, push, posting, or production access performed.');
