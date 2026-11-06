#!/usr/bin/env python3
"""Validate a flat static release before extracting any member."""
import hashlib
import pathlib
import re
import sys
import tarfile

archive, destination, release_id = sys.argv[1:]
with tarfile.open(archive, 'r:gz') as bundle:
    files = {}
    total = 0
    for member in bundle.getmembers():
        name = member.name.removeprefix('./')
        if name in ('', '.') and member.isdir():
            continue
        if not member.isfile() or not re.fullmatch(r'[A-Za-z0-9_.-]+', name) or name in ('.', '..'):
            sys.exit('Unsupported archive entry')
        if name in files:
            sys.exit('Duplicate archive entry')
        total += member.size
        if total > 100 * 1024 * 1024:
            sys.exit('Release exceeds 100 MiB expanded limit')
        files[name] = bundle.extractfile(member).read()
    manifest = files.get('MANIFEST', b'')
    if not manifest or hashlib.sha256(manifest).hexdigest() != release_id:
        sys.exit('Manifest identity mismatch')
    records = {}
    for line in manifest.decode('ascii').splitlines():
        match = re.fullmatch(r'([0-9a-f]{64}) [ *]([A-Za-z0-9_.-]+)', line)
        if not match or match[2] in records or match[2] in ('.', '..', 'MANIFEST'):
            sys.exit('Malformed MANIFEST')
        records[match[2]] = match[1]
    if set(records) != set(files) - {'MANIFEST'}:
        sys.exit('Manifest inventory mismatch')
    for name, digest in records.items():
        if hashlib.sha256(files[name]).hexdigest() != digest:
            sys.exit('Checksum mismatch: ' + name)
    # No archive-controlled path is used until the entire inventory is verified.
    for name, data in files.items():
        pathlib.Path(destination, name).write_bytes(data)
print('PASS archive identity, inventory and checksums')
