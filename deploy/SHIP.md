# Publish Cube to the owned host

Cube is already served at https://cube.ehrlich.dev. Its `/release.json` identifies
the installed source and assets. Use the existing archive route for updates;
DNS and first-deployment bootstrap are separate infrastructure operations.
GitHub Pages is an optional, separate hosting mode described in the README.

## Prepare a source-bound package

From the repository root, qualify the candidate with the registered native and
documentation gates (`make check`) and the scoped browser gates (`make test-web`,
`make test-pages`, `make test-explorer-input`). Keep their receipts. In particular,
the capacity-sensitive 5×5 gate must pass without changing its limits.

Build and seal only clean, committed, reviewed source:

```sh
make web-pages
node web/release.mjs
node web/release.mjs --check
bash scripts/deploy.sh package
bash scripts/deploy.sh plan
```

`release/cube-<id>.tar.gz` contains the runtime, source/toolchain identity in
`release.json`, per-file `SHA256SUMS`, `MANIFEST`, and shipping/recovery tools.
The archive ID is the SHA-256 of `MANIFEST`; it differs from the source/runtime
release ID in `release.json`. Record both, plus the archive's own SHA-256.
For the printed archive path, record receipts with:

```sh
sha256sum "$archive"
tar -xOf "$archive" ./MANIFEST | sha256sum
tar -xOf "$archive" ./release.json
```

Retain the archive and independently supplied digests with the qualification
results. Compute the archive digest after the final packaging run, copy that
receipt into the owner handoff, and run the handoff's checksum command against
the retained archive before sharing it. Repackaging can change archive bytes
without changing the MANIFEST ID; replace the archive digest and handoff together
if you repackage. A sealed package is prepared, not installed, landed or live. Packaging
and `plan` do not contact the host. `bash scripts/test-deploy.sh` rehearses upload,
interruption, retry, corrupt-input rejection and rollback against fake SSH;
`test@localhost` is only that fixture's stand-in, never a production target.
Set `TMPDIR` to a private scratch directory for the rehearsal.

## Owner shipping and recovery

After reviewed landing and successful qualification, the owner supplies the
existing configured target and runner. You need the archive, its independent
SHA-256, Python 3, Bash, tar and an SSH client. No build tools are needed to ship.
Set `archive` to the reviewed archive path and `expected` to its supplied digest:

```sh
python3 - "$archive" "$expected" <<'PY'
import hashlib, sys
assert hashlib.sha256(open(sys.argv[1], 'rb').read()).hexdigest() == sys.argv[2]
PY
mkdir cube-release
tar -xzf "$archive" -C cube-release
: "${CUBE_DEPLOY_TARGET:?Owner must supply the existing configured target}"
bash cube-release/deploy.sh ship --dry-run "$archive"
```

The dry run validates target syntax, archive identity, inventory and every
manifest checksum without SSH contact. It cannot verify credentials, server
permissions, DNS or live health. The owner then publishes with the same tools:

```sh
bash cube-release/deploy.sh ship "$archive"
```

Check the installed `/release.json` against the prepared source/release identity.
Open the fingerprinted explorer link from the homepage, turn and undo, solve a
supported cube, inspect its checkpoints, share and reopen a session, then select
3⁴ and twist once. These checks do not close physical-device timing or full
explorer acceptance. An interrupted upload can be retried with the same command;
the live symlink switches only after verification. To restore the preceding
release with the same configured target:

```sh
bash cube-release/deploy.sh rollback
```

Keep the archive, digests and extracted tools for recovery.

## One-click publication prerequisites

Current Land is non-deploying. Actual one-click publication remains blocked until
the forge owner supplies the current Cube command-registry entries, configured
target/runner, and the exact `cube.json`, each with hashes. These inputs are not
present in the public source. The separate desk patch/INSTALL and production
registration remain blocked; this procedure does not create a production button
or make that missing-input work a ready follow-up.
