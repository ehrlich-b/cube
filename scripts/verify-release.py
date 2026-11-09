#!/usr/bin/env python3
"""Validate a static release before extracting any member."""
import hashlib
import pathlib
import re
import sys
import tarfile

archive, destination, release_id = sys.argv[1:]
with tarfile.open(archive, 'r:gz') as bundle:
    files = {}
    total = 0
    entries = set()
    def valid_path(name):
        return bool(re.fullmatch(r"[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*", name)) and all(part not in (".", "..") for part in name.split("/"))
    for member in bundle.getmembers():
        name = member.name.removeprefix('./')
        if name in ('', '.') and member.isdir():
            continue
        if not valid_path(name) or not (member.isfile() or member.isdir()):
            sys.exit('Unsupported archive entry')
        if name in entries:
            sys.exit('Duplicate archive entry')
        entries.add(name)
        if member.isdir():
            continue
        total += member.size
        if total > 100 * 1024 * 1024:
            sys.exit('Release exceeds 100 MiB expanded limit')
        files[name] = bundle.extractfile(member).read()
    manifest = files.get('MANIFEST', b'')
    if not manifest or hashlib.sha256(manifest).hexdigest() != release_id:
        sys.exit('Manifest identity mismatch')
    records = {}
    for line in manifest.decode('ascii').splitlines():
        match = re.fullmatch(r'([0-9a-f]{64}) [ *]([A-Za-z0-9_./-]+)', line)
        if not match or match[2] in records or (not valid_path(match[2]) or match[2] == 'MANIFEST'):
            sys.exit('Malformed MANIFEST')
        records[match[2]] = match[1]
    if set(records) != set(files) - {'MANIFEST'}:
        sys.exit('Manifest inventory mismatch')
    for name, digest in records.items():
        if hashlib.sha256(files[name]).hexdigest() != digest:
            sys.exit('Checksum mismatch: ' + name)
    # No archive-controlled path is used until the entire inventory is verified.
    for name, data in files.items():
        target = pathlib.Path(destination, name)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
print('PASS archive identity, inventory and checksums')
