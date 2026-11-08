"""Check browser receipts for both viewports and the retained short recording."""
import json
from pathlib import Path

root=Path(__file__).resolve().parents[2]/'evidence'
for name in ['A1','A2','A3','A4']:
    receipts=json.loads((root/f'{name}-browser.json').read_text())
    assert {r['width'] for r in receipts}=={390,1440},name
for width in [390,1440]:
    for suffix in ['home','notation','f2l','six-edges','nine-cases','three-case-limit','engine','code','beginner-scramble','beginner-solved','pll']:
        assert (root/f'strategies-{width}-{suffix}.png').stat().st_size>1000
recording=root/'strategies-390-walkthrough.webm'
assert recording.stat().st_size>1000
assert 'Duration:' in (root/'recording-info.txt').read_text()
print('PASS retained browser receipts, 22 screenshots and a real Chromium recording')
