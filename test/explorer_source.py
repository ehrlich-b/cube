#!/usr/bin/env python3
"""Pin integration ancestry, retained fixture identities and local toolchain."""
import hashlib,json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
out=root.parent/'evidence';out.mkdir(exist_ok=True)
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True).strip()
source='afd417ca4322a88cb5907a1bcd45c0f9363782e0'
assert git('rev-parse','afd417c')==source
subprocess.run(['git','merge-base','--is-ancestor',source,'HEAD'],cwd=root,check=True)
ancestors={}
for short in ['6dc38e8','3a111a2','b20d2c7','7d64b34']:
 full=git('rev-parse',short);subprocess.run(['git','merge-base','--is-ancestor',full,source],cwd=root,check=True);ancestors[short]=full
fixtures={}
for name in ['test/nxn_oracle.py','test/nxn_oracle_test.py','test/reduction-fixtures.json','web/test/api.test.cjs','web/test/smoke.mjs','docs/verification-2026-10-03.md','docs/verification-full-2026-10-03.md','docs/wasm-size.md']:
 data=(root/name).read_bytes();base=subprocess.check_output(['git','show',f'{source}:{name}'],cwd=root)
 assert data==base,'accepted fixture was changed: '+name
 fixtures[name]=hashlib.sha256(data).hexdigest()
report={'integratedSource':source,'candidate':git('rev-parse','HEAD'),'ancestors':ancestors,'integrationCommit':git('show','--no-patch','--format=fuller',source),'retainedFixtures':fixtures,'tools':{tool:subprocess.check_output(args,text=True).strip() for tool,args in {'go':['go','version'],'node':['node','--version'],'npm':['npm','--version'],'python':['python3','--version']}.items()},'receiptAvailability':{'suppliedIntegrationReview':False,'suppliedIntegrationGates':False,'reason':'No review/gate receipts were supplied in this checkout; the named parent directory is unavailable. Historical docs are source context only. Fresh affected checks are executed for this candidate.'}}
(out/'source.json').write_text(json.dumps(report,indent=2)+'\n')
print('PASS full integrated SHA, all four ancestors, accepted fixture hashes and toolchain receipts')
print('LIMIT: current integration review/gate receipts unavailable; historical missing-browser smoke is not treated as a pass')
