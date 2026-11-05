"""Validate headless 3⁴ samples without certifying physical hardware."""
import hashlib
import json
import math

VIEWPORTS = ((390, 844), (1440, 900))
DEVICES = ('Pixel 6a Chrome', 'iPhone 13 Safari', 'M1 MacBook Air Chrome')


def percentile(values, fraction):
    return sorted(values)[math.ceil(len(values) * fraction) - 1]


def summarize(sample, source, width, height):
    assert sample['source'] == source, 'stale source'
    assert sample['viewport'] == {'width': width, 'height': height}, 'viewport'
    assert sample['dimension'] == 4 and sample['size'] == 3, 'expected 3⁴'
    assert sample['measurement'] == 'headless-browser-emulation', 'emulation label'
    assert sample['qualification'] is False, 'physical qualification forbidden'
    for key in ('platform', 'osVersion', 'browser', 'userAgent'):
        assert isinstance(sample[key], str) and sample[key], key
    machine = sample.get('machine')
    assert isinstance(machine, dict), 'machine'
    for key in ('cores', 'memoryBytes'):
        assert type(machine.get(key)) is int and machine[key] > 0, key
    for key in ('frameMs', 'inputMs'):
        values = sample[key]
        assert isinstance(values, list) and len(values) == 120, key
        assert all(type(v) in (int, float) and math.isfinite(v) and
                   (v > 0 if key == 'frameMs' else v >= 0) for v in values), key
    assert type(sample['colorCalls']) is int and sample['colorCalls'] > 0
    assert sample['lazy4DResources'], 'missing lazy renderer receipt'
    for resource in sample['lazy4DResources']:
        assert type(resource['decodedBodySize']) is int and resource['decodedBodySize'] > 0
    return {
        'measurement': sample['measurement'], 'qualification': False,
        'dimension': 4, 'size': 3, 'viewport': sample['viewport'],
        'machine': {key: machine[key] for key in ('cores', 'memoryBytes')},
        'samples': len(sample['frameMs']),
        'frameP95': percentile(sample['frameMs'], .95),
        'frameP99': percentile(sample['frameMs'], .99),
        'inputDispatchP95': percentile(sample['inputMs'], .95),
        'colorCalls': sample['colorCalls'], 'wholeTabMiB': None,
        'lazy4DResources': sample['lazy4DResources'],
    }


def write_reports(out, source):
    samples = []
    for width, height in VIEWPORTS:
        path = out / f'raw-linux-chromium-{width}.json'
        data = path.read_bytes()
        summary = summarize(json.loads(data), source, width, height)
        samples.append({'path': path.name, 'sha256': hashlib.sha256(data).hexdigest(), **summary})
    devices = [{'device': device, 'status': 'not_measured', 'rawSamples': None,
                'reason': 'Physical hardware timing was not measured.'}
               for device in DEVICES]
    artifact = {
        'source': source, 'status': 'measured-emulation',
        'protocol': 'Headless Chromium on this host; 3⁴ after a 50-move mix, rotating XY for 150 requestAnimationFrame callbacks; discard 30 warm-up frames and retain 120 intervals. Nearest-rank percentiles. Viewports emulate layout and touch only.',
        'diagnosticSamples': samples, 'devices': devices,
        'namedHardwareQualified': False,
        'physicalPublicationTargets': {
            'desktop': {'frameP95Ms': 18, 'frameP99Ms': 33, 'inputP95Ms': 50, 'wholeTabMiB': 192},
            'phone': {'frameP95Ms': 34, 'frameP99Ms': 50, 'inputP95Ms': 100, 'wholeTabMiB': 160},
            'colorCalls': 16, 'colorPickAtlasCalls': 32, 'incrementalLazy4DBytes': 500000,
        },
        'incrementalLazy4DBytes': max(sum(r['decodedBodySize'] for r in s['lazy4DResources']) for s in samples),
        'retainedP0Physical20x20BudgetStatus': 'not_measured',
        'limitations': 'Host software rendering and JS heap cannot certify physical device timing or whole-tab memory. No physical timing budget is certified.',
    }
    performance = json.dumps(artifact, indent=2) + '\n'
    (out / 'performance.json').write_text(performance)
    packet = {
        'source': source, 'publication': 'not_assessed',
        'performance': {'path': 'performance.json', 'sha256': hashlib.sha256(performance.encode()).hexdigest()},
        'gates': [],
        'published': False,
    }
    (out / 'release-packet.json').write_text(json.dumps(packet, indent=2) + '\n')
    return artifact
