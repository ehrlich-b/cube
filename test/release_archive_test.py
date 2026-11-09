#!/usr/bin/env python3
"""Exercise the supported local package and verification path."""
import hashlib
import os
import pathlib
import subprocess
import tarfile
import tempfile

root = pathlib.Path(__file__).resolve().parent.parent
with tempfile.TemporaryDirectory(prefix='cube-archive-', dir=os.environ.get('TMPDIR')) as tmp:
    tmp = pathlib.Path(tmp)
    env = dict(os.environ, RELEASE_DIR=str(tmp / 'release'))
    subprocess.run(['node', 'web/release.mjs'], cwd=root, env=env, check=True)
    subprocess.run(['bash', 'scripts/deploy.sh', 'package'], cwd=root, env=env, check=True)
    archives = list((tmp / 'release').glob('cube-*.tar.gz'))
    assert len(archives) == 1
    archive = archives[0]
    release_id = archive.name.removeprefix('cube-').removesuffix('.tar.gz')
    destination = tmp / 'verified'
    destination.mkdir()
    subprocess.run(['python3', 'scripts/verify-release.py', str(archive), str(destination), release_id], cwd=root, check=True)
    with tarfile.open(archive, 'r:gz') as bundle:
        body = bundle.extractfile('./library/index.html').read()
        manifest = bundle.extractfile('./MANIFEST').read().decode('ascii')
        sums = bundle.extractfile('./SHA256SUMS').read().decode('ascii')
    record = hashlib.sha256(body).hexdigest() + '  library/index.html'
    assert record in manifest.splitlines() and record in sums.splitlines()
    assert (destination / 'library/index.html').read_bytes() == body
    assert (destination / 'library/index.html.gz').is_file()
    print('PASS archive contains and checksums library/index.html and its gzip companion')
