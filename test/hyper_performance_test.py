"""Guard the distinction between host diagnostics and physical qualification."""
import copy
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'scripts'))
from hyper_performance import summarize


class PerformanceReceiptTests(unittest.TestCase):
    def setUp(self):
        self.sample = {
            'source': 'candidate', 'viewport': {'width': 390, 'height': 844},
            'dimension': 4, 'size': 3, 'measurement': 'headless-browser-emulation',
            'qualification': False, 'platform': 'linux', 'osVersion': 'test',
            'browser': 'test', 'userAgent': 'test',
            'machine': {'cores': 4, 'memoryBytes': 8589934592},
            'frameMs': list(range(1, 121)), 'inputMs': [0] * 120,
            'colorCalls': 1, 'lazy4DResources': [{'decodedBodySize': 100}],
        }

    def test_nearest_rank_and_no_hardware_claim(self):
        report = summarize(self.sample, 'candidate', 390, 844)
        self.assertEqual((report['frameP95'], report['frameP99']), (114, 119))
        self.assertFalse(report['qualification'])
        self.assertIsNone(report['wholeTabMiB'])
        self.assertEqual(report['machine'], self.sample['machine'])

    def test_reject_invalid_receipts(self):
        edits = [
            ('source', 'stale'), ('viewport', {'width': 1440, 'height': 900}),
            ('dimension', 3), ('size', 2), ('measurement', 'physical'),
            ('qualification', True), ('machine', None), ('machine', {}),
            ('machine', {'cores': 0, 'memoryBytes': 1024}),
            ('machine', {'cores': 2, 'memoryBytes': -1}),
            ('machine', {'cores': True, 'memoryBytes': 1024}),
            ('machine', {'cores': 2, 'memoryBytes': '1024'}), ('frameMs', []),
            ('frameMs', [float('nan')] * 120), ('frameMs', [float('inf')] * 120),
            ('frameMs', [0] * 120), ('inputMs', [-1] * 120),
            ('colorCalls', 0), ('lazy4DResources', []),
        ]
        for key, value in edits:
            with self.subTest(key=key, value=str(value)[:30]):
                sample = copy.deepcopy(self.sample)
                sample[key] = value
                with self.assertRaises(AssertionError):
                    summarize(sample, 'candidate', 390, 844)


if __name__ == '__main__':
    unittest.main()
