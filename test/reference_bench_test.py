"""Failures that would invalidate a paired result must be detected independently."""
from datetime import timedelta
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('reference_bench', Path(__file__).resolve().parents[1] / 'scripts/reference_bench.py')
bench = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bench)


class ReferenceBenchTest(unittest.TestCase):
    def test_future_run_is_rejected_without_override(self):
        with self.assertRaisesRegex(ValueError, 'DEFERRED'):
            bench.require_full_time(bench.NOT_BEFORE - timedelta(microseconds=1))
        bench.require_full_time(bench.NOT_BEFORE)

    def test_replay_rejects_wrong_and_malformed_answers(self):
        state = bench.physical.physical_sequence(bench.physical.fresh(), 'R U')
        self.assertEqual(bench.replay(state, "U' R'"), 2)
        for answer in ('R U', "U'", "U' R' error", "U' R3"):
            with self.assertRaises(ValueError):
                bench.replay(state, answer)
        self.assertEqual(bench.physical.physical_sequence(bench.physical.fresh(),
                         bench.inverse("U' R'")), state)

    def test_facelet_mapping_preserves_all_stickers(self):
        for case in bench.json.loads((bench.FIXTURES / 'shallow-10.json').read_text()):
            state = bench.physical.physical_sequence(bench.physical.fresh(), case['scramble'])
            self.assertEqual(bench.state_from_facelets(case['facelets']), state)
            self.assertEqual(bench.facelets(state), case['facelets'])
        for wrong in ('', 'U' * 54):
            with self.assertRaises(ValueError):
                bench.state_from_facelets(wrong)

    def test_original_thresholds_and_population_are_required(self):
        rows = [{'solve_ms': 1, 'length': 20} for _ in range(1000)]
        self.assertEqual(bench.two_phase_verdict(rows[:-1]), 'INCOMPLETE')
        self.assertEqual(bench.two_phase_verdict(rows), 'PASS')
        rows[0]['length'] = 21
        self.assertEqual(bench.two_phase_verdict(rows), 'FAIL')
        rows[0]['length'] = 20
        for row in rows:
            row['solve_ms'] = 50
        self.assertEqual(bench.two_phase_verdict(rows), 'FAIL')
        for row in rows:
            row['solve_ms'] = 1
        for row in rows[-11:]:
            row['solve_ms'] = 250
        self.assertEqual(bench.statistics_row(rows)['p99_ms'], 250)
        self.assertEqual(bench.two_phase_verdict(rows), 'FAIL')

    def test_optimal_verdict_includes_timeouts_and_original_limits(self):
        rows = [{'process_ms': 10, 'length': 18} for _ in range(10)]
        self.assertEqual(bench.optimal_summary(rows)['verdict'], 'PASS')
        self.assertEqual(bench.optimal_summary(rows[:-1])['verdict'], 'INCOMPLETE')
        rows[-1] = {'error': 'timeout'}
        self.assertEqual(bench.optimal_summary(rows)['verdict'], 'INCOMPLETE')
        rows[-1] = {'process_ms': 600000, 'length': 18}
        self.assertEqual(bench.optimal_summary(rows)['verdict'], 'FAIL')
        for row in rows:
            row['process_ms'] = 60000
        self.assertEqual(bench.optimal_summary(rows)['verdict'], 'FAIL')

    def test_native_output_parsing_rejects_truncation_and_wrong_lengths(self):
        self.assertEqual(bench.parse_reference('vcube', "0 1.25 2 U' R'\n"), "U' R'")
        self.assertEqual(bench.parse_reference('nissy-classic', "U' R' (2)\n"), "U' R'")
        for name, text in [('vcube', '0 1.25 3 R U'), ('vcube', '1 1.25 2 R U'),
                           ('nissy-classic', 'no answer'), ('nissy-classic', 'R U (3)')]:
            with self.assertRaises(ValueError):
                bench.parse_reference(name, text)

    def test_seeded_exports_are_pinned(self):
        for name, count in [('reference-uniform-1000.txt', 1000), ('reference-optimal-10.txt', 10)]:
            self.assertEqual(len(bench.read_population(name, count)), count)

    def test_process_output_and_metadata_survive_success_exit_and_timeout(self):
        with tempfile.TemporaryDirectory(dir=bench.ROOT.parent) as directory:
            output = Path(directory)
            cache = output / 'cube-cache'
            cache.mkdir()
            for label, ending in [('success', ''), ('exit', 'raise SystemExit(7)'),
                                  ('deadline', 'time.sleep(10)')]:
                with self.subTest(label=label):
                    metadata = {}
                    code = ("import sys, time; from pathlib import Path; "
                            "Path(sys.argv[1]).write_bytes(b'table'); "
                            "sys.stdout.write('partial stdout'); sys.stdout.flush(); "
                            "print('diagnostic', file=sys.stderr, flush=True); " + ending)
                    command = ['python3', '-c', code, cache / 'tiny-test-table']
                    if label == 'success':
                        stdout, elapsed, started = bench.run(command, output, label, output,
                                                             timeout=5, metadata=metadata)
                        self.assertEqual(stdout, 'partial stdout')
                        self.assertEqual(elapsed, metadata['process_ms'])
                        self.assertEqual(started, metadata['process_started_at'])
                    else:
                        with self.assertRaises((TimeoutError, RuntimeError)):
                            bench.run(command, output, label, output,
                                      timeout=.5 if label == 'deadline' else 5, metadata=metadata)
                    self.assertEqual((output / (label + '.stdout.log')).read_text(), 'partial stdout')
                    self.assertEqual((output / (label + '.stderr.log')).read_text(), 'diagnostic\n')
                    self.assertEqual(bench.json.loads((output / (label + '.process.json')).read_text()), metadata)
                    self.assertGreater(metadata['process_ms'], 0)
                    self.assertIsNotNone(bench.datetime.fromisoformat(metadata['process_started_at']).tzinfo)
                    self.assertEqual(metadata['table_bytes'], {'cube-cache/tiny-test-table': 5})
                    self.assertEqual(metadata['returncode'], {'success': 0, 'exit': 7, 'deadline': -9}[label])
                    if label == 'deadline':
                        self.assertIn('time', metadata['stopped'])

    def test_failed_optimal_rows_keep_process_evidence(self):
        # Exercise result assembly with tiny stand-ins, without running full populations.
        original_run = bench.run
        builds = {name: {'build': 'failed'} for name in bench.SOURCES}
        solved = bench.facelets(bench.physical.fresh())
        with tempfile.TemporaryDirectory(dir=bench.ROOT.parent) as directory:
            output = Path(directory)
            (output / 'cube-cache').mkdir()
            (output / 'cube-cache/tiny-test-table').write_bytes(b'table')
            for ending in ('raise SystemExit(7)', "print('R', flush=True)", 'import time; time.sleep(10)'):
                with self.subTest(ending=ending):
                    def stand_in(command, *args, **kwargs):
                        kwargs['timeout'] = .5
                        return original_run(['python3', '-c', ending], *args, **kwargs)
                    with patch.object(bench, 'require_full_time'), \
                            patch.object(bench, 'read_population', return_value=[solved] * 10), \
                            patch.object(bench, 'run', side_effect=stand_in):
                        bench.full(output, output, builds)
                    result = bench.json.loads((output / 'full.json').read_text())
                    self.assertEqual(result['full_run'], 'INCOMPLETE')
                    rows = result['optimal']['cube']['rows']
                    self.assertEqual(len(rows), 10)
                    for i, row in enumerate(rows):
                        self.assertEqual(row['status'], 'not_measured')
                        self.assertIn('error', row)
                        self.assertNotIn('length', row)
                        metadata = bench.json.loads((output / f'optimal-cube-{i}.process.json').read_text())
                        for key, value in metadata.items():
                            self.assertEqual(row[key], value)
                        self.assertGreater(row['process_ms'], 0)
                        self.assertEqual(row['table_bytes'], {'cube-cache/tiny-test-table': 5})


if __name__ == '__main__':
    unittest.main()
