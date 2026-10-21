"""Keep historical reduction measurements distinct from current playback output."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "7d64b34"


def check_comparison(readme, guide):
    header = re.search(r"^\| Size \| Combined moves,.*$", readme, re.M)
    assert header, "missing historical reduction comparison"
    assert header[0].count("reference → " + SOURCE) == 3, "comparison must name the measured source, not current"
    assert "historical source measurements, not measurements of the current" in readme, "historical scope missing"
    assert "current 4×4/5×5 playback packs within each stage" in readme, "emitted metric missing"
    assert "source `" + SOURCE + "`" in guide, "guide must identify historical source"
    assert "turns\ncannot cancel across checkpoint boundaries" in guide, "guide must explain emitted metric"


class ReductionMeasurementContract(unittest.TestCase):
    def setUp(self):
        self.readme = (ROOT / "README.md").read_text()
        self.guide = (ROOT / "examples/solving.md").read_text()

    def test_documented_source_and_emitted_metric(self):
        check_comparison(self.readme, self.guide)

    def test_current_label_is_rejected(self):
        with self.assertRaisesRegex(AssertionError, "measured source"):
            check_comparison(self.readme.replace("reference → " + SOURCE, "reference → current"), self.guide)

    def test_missing_scope_is_rejected(self):
        with self.assertRaisesRegex(AssertionError, "historical scope"):
            check_comparison(self.readme.replace("historical source measurements", "measurements"), self.guide)

    def test_missing_stage_metric_is_rejected(self):
        with self.assertRaisesRegex(AssertionError, "emitted metric"):
            check_comparison(self.readme.replace("packs within each stage", "packs all moves"), self.guide)

    def test_guide_drift_is_rejected(self):
        with self.assertRaisesRegex(AssertionError, "historical source"):
            check_comparison(self.readme, self.guide.replace(SOURCE, "current"))


if __name__ == "__main__":
    unittest.main()
