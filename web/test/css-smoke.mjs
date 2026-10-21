// Exercise the retained CSS interaction suite with WebGL unavailable.
import {chromium} from 'playwright';
import {spawnSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const out=path.resolve(process.env.CUBE_EVIDENCE_DIR || '.scratch/explorer');
await mkdir(out,{recursive:true});
const launcher=path.join(out,'chromium-css.sh');
await writeFile(launcher,'#!/bin/sh\nexec "$CUBE_CHROMIUM_EXECUTABLE" --disable-webgl --disable-3d-apis "$@"\n',{mode:0o700});
const result=spawnSync(process.execPath,['web/test/smoke.mjs',...process.argv.slice(2)],{stdio:'inherit',env:{...process.env,CUBE_EVIDENCE_DIR:out,CUBE_CHROMIUM_EXECUTABLE:chromium.executablePath(),CHROMIUM_PATH:launcher}});
if(result.error)throw result.error;
process.exit(result.status ?? 1);
