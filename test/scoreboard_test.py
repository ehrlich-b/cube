import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import scoreboard


def report():
    return {
        "version": 1,
        "commit": "a" * 40,
        "toolchain": {**dict.fromkeys(scoreboard.TOOL_VERSIONS, "version"), "wasm_optimized": True},
        "kociemba_3x3_warm_p99_ms": 12.0,
        "kociemba_3x3": scoreboard.WARM_EVIDENCE.copy(),
        "nxn_5x5_mean_moves": 315.25,
        "web_initial_gzip_bytes": 1500000,
        "constitution_journey_checks_passed": 6,
        "constitution_journey_checks": {
            name: {"status": "passed", "detail": "test command"} for name in scoreboard.JOURNEYS
        },
    }


class ScoreboardTest(unittest.TestCase):
    def cli(self, *argv):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return scoreboard.main(list(argv))

    def test_schema_accepts_report_and_rejects_invalid_fields(self):
        scoreboard.validate(report())
        invalid_fields = {
            "version": True,
            "commit": "HEAD",
            "toolchain": {},
            "kociemba_3x3_warm_p99_ms": float("inf"),
            "kociemba_3x3": {**scoreboard.WARM_EVIDENCE, "states_at_most_20_turns": 999},
            "nxn_5x5_mean_moves": 0,
            "web_initial_gzip_bytes": 12.5,
            "constitution_journey_checks": {},
            "constitution_journey_checks_passed": 5,
        }
        for key, value in invalid_fields.items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                scoreboard.validate({**report(), key: value})
        invalid = report()
        invalid["constitution_journey_checks"]["explorer_2_to_20"]["status"] = "unavailable"
        with self.assertRaisesRegex(ValueError, "invalid status"):
            scoreboard.validate(invalid)

    def test_check_cli_rejects_duplicate_fields_and_failed_report(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "score.json"
            output.write_text(json.dumps(report()))
            self.assertEqual(self.cli("--check", str(output)), 0)
            output.write_text('{"version":1,"version":1}')
            self.assertEqual(self.cli("--check", str(output)), 1)
            failed = report()
            failed["constitution_journey_checks"]["pages_export"]["status"] = "failed"
            failed["constitution_journey_checks_passed"] = 5
            output.write_text(json.dumps(failed))
            self.assertEqual(self.cli("--check", str(output)), 1)

    def test_every_journey_failure_is_recorded_and_exits_nonzero(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "score.json"
            for failed_name, commands in scoreboard.JOURNEYS.items():
                def run(command, _env):
                    if command == commands[-1]:
                        raise ValueError("fixture exited 1")

                with self.subTest(journey=failed_name), patch.object(scoreboard, "run", side_effect=run):
                    with contextlib.redirect_stdout(io.StringIO()):
                        checks = scoreboard.run_journeys({})
                    self.assertEqual(checks[failed_name], {"status": "failed", "detail": "fixture exited 1"})
                    self.assertEqual(scoreboard.count_passed(checks), 5)
                    failed = {**report(), "constitution_journey_checks": checks,
                              "constitution_journey_checks_passed": 5}
                    with patch.object(scoreboard, "collect", return_value=failed):
                        self.assertEqual(self.cli("--output", str(output)), 1)
                    self.assertEqual(json.loads(output.read_text()), failed)

    def test_warm_benchmark_requires_every_sample_and_recomputes_p99(self):
        samples = [{"index": i, "turns": 20, "ms": scoreboard.STATES - i} for i in range(scoreboard.STATES)]
        data = {"seed": scoreboard.SEED, "samples": samples, "p99_ms": 990}
        self.assertEqual(scoreboard.warm_metric(data), 990)
        for invalid in ({**data, "seed": 0}, {**data, "samples": samples[:-1]}, {**data, "p99_ms": 989}):
            with self.assertRaises(ValueError):
                scoreboard.warm_metric(invalid)
        samples[0]["turns"] = 21
        with self.assertRaisesRegex(ValueError, "state 0"):
            scoreboard.warm_metric(data)

    def test_nxn_and_web_metrics_require_valid_measurements(self):
        summary = "5x5: 200 cases; moves mean 315.25, max 340; process ms mean 4.00"
        self.assertEqual(scoreboard.nxn_metric(summary), 315.25)
        self.assertEqual(scoreboard.gzip_metric({"bytes": {"initialGzip": 1500000}}), 1500000)
        for bad in ("", summary + "\n" + summary, summary.replace("200 cases", "100 cases"),
                    summary.replace("max 340", "max 300")):
            with self.assertRaises(ValueError):
                scoreboard.nxn_metric(bad)
        for bad in ({}, {"bytes": {}}, {"bytes": {"initialGzip": True}}):
            with self.assertRaises(ValueError):
                scoreboard.gzip_metric(bad)

    def test_failed_metric_producer_and_malformed_report_exit_without_output(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "score.json"
            with patch.object(scoreboard, "collect", side_effect=ValueError("metric command exited 1")):
                self.assertEqual(self.cli("--output", str(output)), 1)
                self.assertFalse(output.exists())
            with patch.object(scoreboard, "collect", return_value={**report(), "nxn_5x5_mean_moves": "bad"}):
                self.assertEqual(self.cli("--output", str(output)), 1)
                self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
