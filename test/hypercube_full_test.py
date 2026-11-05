"""Receipt lifecycle checks using synthetic traces and benchmark samples only."""
import contextlib
import datetime
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import hypercube_full as full


TRACES = "10000 seeded move/reverse traces passed\n" * 16
SOURCE = "a" * 40


def samples(count=5, latency=1000000):
    return "".join(f"BenchmarkTwist/{name}-8 10 {latency} ns/op\n"
                   for name in ("9^4", "3^7") for _ in range(count))


def completed(output, code=0):
    return subprocess.CompletedProcess(["go"], code, stdout=output)


class QualificationReceipts(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="hypercube-full-")
        self.addCleanup(temporary.cleanup)
        self.out = Path(temporary.name)
        self.commands = []

    def report(self):
        return json.loads((self.out/"full-run.json").read_text())

    def invoke(self, results=(), *, now=None, status=False, source_error=None):
        (self.out/"full-run.json").write_text(json.dumps({
            "source": "old", "full_run": "PASS", "benchmark_ns": {"old": [1]},
        }))
        (self.out/"bench.txt").write_text("old benchmark PASS\n")
        responses = iter(results)

        def source(*args, **kwargs):
            self.assertEqual(self.report()["full_run"], "RUNNING")
            self.assertNotIn("old", (self.out/"bench.txt").read_text())
            if source_error:
                raise source_error
            return SOURCE + "\n"

        def execute(command, **kwargs):
            self.assertEqual(self.report()["full_run"], "RUNNING")
            self.commands.append(command)
            result = next(responses)
            if isinstance(result, BaseException):
                raise result
            return result

        clock = mock.Mock(wraps=datetime.datetime)
        clock.now.return_value = now or full.NOT_BEFORE + datetime.timedelta(seconds=1)
        argv = ["hypercube_full.py", str(self.out)] + (["--status"] if status else [])
        with mock.patch.object(sys, "argv", argv), \
                mock.patch.object(full.datetime, "datetime", clock), \
                mock.patch.object(full.subprocess, "check_output", side_effect=source), \
                mock.patch.object(full.subprocess, "run", side_effect=execute), \
                contextlib.redirect_stdout(io.StringIO()):
            full.main()

    def test_deferred_replaces_pass_without_running_qualification(self):
        for options in ({"now": full.NOT_BEFORE - datetime.timedelta(seconds=1)},
                        {"status": True}):
            with self.subTest(options=options):
                self.invoke(**options)
                self.assertEqual(self.report()["full_run"], "DEFERRED")
                self.assertEqual(self.report()["source"], SOURCE)
                self.assertIn("DEFERRED", (self.out/"bench.txt").read_text())
                self.assertEqual(self.commands, [])

    def test_complete_run_at_latency_boundary_passes(self):
        self.invoke([completed(TRACES), completed(samples())])
        report = self.report()
        self.assertEqual(report["full_run"], "PASS")
        self.assertEqual(report["source"], SOURCE)
        self.assertEqual(report["benchmark_ns"], {name: [1000000]*5 for name in ("9^4", "3^7")})
        self.assertEqual((self.out/"full-traces.txt").read_text(), TRACES)
        self.assertIn(samples(), (self.out/"bench.txt").read_text())
        self.assertEqual(len(self.commands), 2)

    def test_trace_failure_or_incomplete_output_replaces_pass(self):
        for trace in (completed("trace failed\n", 1), completed(TRACES, 1),
                      completed(TRACES.split("\n", 1)[1])):
            with self.subTest(trace=trace):
                self.commands.clear()
                with self.assertRaisesRegex(AssertionError, "full trace qualification failed"):
                    self.invoke([trace])
                report = self.report()
                self.assertEqual(report["full_run"], "FAIL")
                self.assertEqual(report["error"], "full trace qualification failed")
                self.assertNotIn("benchmark_ns", report)
                self.assertEqual((self.out/"full-traces.txt").read_text(), trace.stdout)
                self.assertIn("UNMEASURED", (self.out/"bench.txt").read_text())
                self.assertEqual(len(self.commands), 1)

    def test_benchmark_execution_samples_and_latency_failures_persist(self):
        for bench in (completed("benchmark failed\n", 1), completed(samples(4)),
                      completed(samples(latency=1000001))):
            with self.subTest(bench=bench):
                with self.assertRaises(AssertionError):
                    self.invoke([completed(TRACES), bench])
                report = self.report()
                self.assertEqual(report["full_run"], "FAIL")
                self.assertIn("error", report)
                self.assertIn(bench.stdout, (self.out/"bench.txt").read_text())
                self.assertEqual((self.out/"full-traces.txt").read_text(), TRACES)

    def test_subprocess_errors_and_interruptions_persist_failure(self):
        for results, source_error in (([], OSError("source unavailable")),
                                      ([OSError("trace unavailable")], None),
                                      ([completed(TRACES), OSError("benchmark unavailable")], None),
                                      ([KeyboardInterrupt()], None)):
            with self.subTest(results=results, source_error=source_error):
                error = source_error or results[-1]
                with self.assertRaises(type(error)):
                    self.invoke(results, source_error=source_error)
                report = self.report()
                self.assertEqual(report["full_run"], "FAIL")
                self.assertEqual(report["error"], str(error) or type(error).__name__)
                self.assertNotIn("benchmark_ns", report)


if __name__ == "__main__":
    unittest.main()
