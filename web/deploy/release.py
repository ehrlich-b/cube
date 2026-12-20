#!/usr/bin/env python3
"""Local filesystem release transactions; no SSH, DNS or network operations."""
import argparse
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil

RELEASE = re.compile(r"[0-9a-f]{12}-[0-9a-f]{16}")
DOCUMENTS = {"library/index.html", "library/index.html.gz", "solver.html", "solver.html.gz", "index.html", "version.json", "release.json", "SHA256SUMS", ".nojekyll",
             "index.html.gz", "version.json.gz", "release.json.gz"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def runtime_files(stage):
    files = {}
    for p in stage.rglob('*'):
        name = p.relative_to(stage).as_posix()
        assert not p.is_symlink(), 'Symlink: ' + name
        if p.is_dir():
            assert name == 'library', 'Unexpected directory: ' + name
        else:
            assert p.is_file(), 'Nonregular file: ' + name
            files[name] = p
    return files


def verify(stage):
    meta = json.loads((stage / "release.json").read_text())
    version = json.loads((stage / "version.json").read_text())["version"]
    assert re.fullmatch(r"[0-9a-f]{40}", meta["source"])
    assert re.fullmatch(r"[0-9a-f]{16}", version)
    assert meta["version"] == version
    assert meta["release"] == meta["source"][:12] + "-" + version
    rows = (stage / "SHA256SUMS").read_text().splitlines()
    manifest = {}
    for row in rows:
        checksum, name = row.split("  ")
        assert re.fullmatch(r"[0-9a-f]{64}", checksum) and name not in manifest
        assert (re.fullmatch(r"[A-Za-z0-9_.-]+", name) or name in DOCUMENTS) and name != "SHA256SUMS"
        manifest[name] = checksum
    files = runtime_files(stage)
    assert set(manifest) == set(files) - {"SHA256SUMS"}
    asset = re.compile(r"[A-Za-z0-9_.-]+\." + version + r"\.(?:html|js|css|svg|wasm|gz|png|webp|json|txt)(?:\.gz)?")
    for name, p in files.items():
        assert name in DOCUMENTS or asset.fullmatch(name), "Unexpected asset: " + name
        if name != "SHA256SUMS":
            assert digest(p.read_bytes()) == manifest[name], "Checksum: " + name
    for name, receipt in meta["files"].items():
        data = (stage / name).read_bytes()
        assert len(data) == receipt["bytes"] and digest(data) == receipt["sha256"]
        if "gzipBytes" in receipt:
            compressed = (stage / (name + ".gz")).read_bytes()
            assert len(compressed) == receipt["gzipBytes"] and gzip.decompress(compressed) == data
    assert gzip.decompress((stage / "release.json.gz").read_bytes()) == (stage / "release.json").read_bytes()
    return meta


def previous(root):
    target = os.readlink(root / "current")
    assert re.fullmatch(r"releases/(?:maintenance|[0-9a-f]{12}-[0-9a-f]{16})", target)
    assert (root / target / "index.html").is_file()
    return target


def switch(root, target):
    # Same-filesystem rename is the only live-document mutation.
    temporary = root / ("current.next." + str(os.getpid()))
    temporary.symlink_to(target)
    os.replace(temporary, root / "current")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["verify", "init", "stage", "activate", "rollback"])
    parser.add_argument("root", type=Path)
    parser.add_argument("value", nargs="?")
    args = parser.parse_args()
    root = args.root.resolve()
    if args.action == "verify":
        print(json.dumps(verify(root), sort_keys=True))
        return
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.action == "init":
            for name in ["assets", "staging", "releases", "releases/maintenance"]:
                (root / name).mkdir(parents=True, exist_ok=True)
                (root / name).chmod(0o755)
            maintenance = root / "releases/maintenance/index.html"
            if not maintenance.exists():
                maintenance.write_text('<!doctype html><title>Cube</title><p>Cube is getting ready.</p>\n')
                maintenance.chmod(0o644)
            if not (root / "current").is_symlink() and not (root / "current").exists():
                (root / "current").symlink_to("releases/maintenance")
        elif args.action == "stage":
            artifact = Path(args.value).resolve()
            meta = verify(artifact)
            shutil.copytree(artifact, root / "staging" / meta["release"])
            print(meta["release"])
        else:
            assert RELEASE.fullmatch(args.value), "Invalid release ID"
            release = args.value
            old = previous(root)
            if args.action == "activate":
                stage = root / "staging" / release
                meta = verify(stage)
                assert meta["release"] == release
                destination = root / "releases" / release
                assert not destination.exists(), "Release already exists"
                assets = [p for name, p in runtime_files(stage).items() if name not in DOCUMENTS]
                # Check every collision before installing any assets.
                for p in assets:
                    target = root / "assets" / p.name
                    if target.exists() or target.is_symlink():
                        assert target.is_file() and not target.is_symlink() and target.read_bytes() == p.read_bytes(), "Immutable collision: " + p.name
                for p in assets:
                    target = root / "assets" / p.name
                    if not target.exists():
                        with target.open("xb") as output:
                            output.write(p.read_bytes())
                        target.chmod(0o644)
                stage.chmod(0o755)
                for p in runtime_files(stage).values():
                    p.chmod(0o644)
                if (stage / 'library').is_dir():
                    (stage / 'library').chmod(0o755)
                (stage / "PREVIOUS").write_text(old + "\n")
                (stage / "PREVIOUS").chmod(0o644)
                os.rename(stage, destination)
                switch(root, "releases/" + release)
                print("Activated " + release + "; previous " + old)
            else:
                assert old == "releases/" + release, "Current release changed"
                target = (root / "releases" / release / "PREVIOUS").read_text().strip()
                assert re.fullmatch(r"releases/(?:maintenance|[0-9a-f]{12}-[0-9a-f]{16})", target)
                assert (root / target / "index.html").is_file()
                switch(root, target)
                print("Restored " + target)


if __name__ == "__main__":
    main()
