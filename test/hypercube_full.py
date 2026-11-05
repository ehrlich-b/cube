"""Run the scheduled complete trace and twist-latency qualification."""
import argparse
import datetime
import json
import os
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
NOT_BEFORE = datetime.datetime(2026, 11, 6, 23, 27, tzinfo=datetime.timezone.utc)


def write_report(out, report):
    pending = out/"full-run.json.tmp"
    pending.write_text(json.dumps(report, indent=2)+"\n")
    pending.replace(out/"full-run.json")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=pathlib.Path)
    parser.add_argument("--status", action="store_true", help="record the pending qualification without executing it")
    args = parser.parse_args()
    out = args.output.resolve()
    assert out != ROOT and not out.is_relative_to(ROOT)
    out.mkdir(parents=True, exist_ok=True)
    report = {"source": None, "full_run": "RUNNING", "not_before": NOT_BEFORE.isoformat(), "seed": 0x4c0be, "pairs": 16, "traces_per_pair": 10000, "trace_length": [8, 24], "twist_budget_ns": 1000000}
    write_report(out, report)
    try:
        (out/"bench.txt").write_text("UNMEASURED: qualification in progress.\n")
        source = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
        report["source"] = source
        if args.status or datetime.datetime.now(datetime.timezone.utc) < NOT_BEFORE:
            report["full_run"] = "DEFERRED"
            write_report(out, report)
            (out/"bench.txt").write_text("DEFERRED: twist latency is unmeasured; full qualification not before 2026-11-06T23:27:00Z.\n")
            print("DEFERRED: full traces and <=1ms twist benchmark; see", out/"full-run.json")
            return
        trace = subprocess.run(["go", "test", "-p", "2", "./internal/hypercube", "-run", "^TestTenThousandSeededTracesPerPair$", "-v", "-count=1", "-timeout=60m"], cwd=ROOT, env=dict(os.environ, HYPERCUBE_FULL="1"), text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        (out/"full-traces.txt").write_text(trace.stdout)
        assert trace.returncode == 0 and trace.stdout.count("10000 seeded move/reverse traces passed") == 16, "full trace qualification failed"
        bench = subprocess.run(["go", "test", "-p", "2", "./internal/hypercube", "-run", "^$", "-bench", "^BenchmarkTwist$", "-benchtime=1s", "-count=5"], cwd=ROOT, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        hardware = f"logical cores: {os.cpu_count()}; memory bytes: {os.sysconf('SC_PHYS_PAGES')*os.sysconf('SC_PAGE_SIZE')}\nsource: {source}\n"
        (out/"bench.txt").write_text(hardware+bench.stdout)
        assert bench.returncode == 0, "benchmark execution failed"
        samples = {name: [float(x) for x in re.findall(r"BenchmarkTwist/"+re.escape(name)+r"-\d+\s+\d+\s+([0-9.]+) ns/op", bench.stdout)] for name in ("9^4", "3^7")}
        report["benchmark_ns"] = samples
        assert all(len(v) == 5 and max(v) <= 1000000 for v in samples.values()), "one or more twist samples missing or exceeded 1ms"
        report["full_run"] = "PASS"
        write_report(out, report)
        print("PASS: 160000 seeded traces and all ten twist samples <=1ms")
    except BaseException as error:
        report.update(full_run="FAIL", error=str(error) or type(error).__name__)
        write_report(out, report)
        raise


if __name__ == "__main__":
    main()
