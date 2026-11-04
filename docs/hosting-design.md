# Owned static release: Bryan's publication procedure

This procedure implements the supplied 2026-10-17 explorer HOSTING design
(SHA-256 `83a7e5cec8278fcc107c111717f579ccc962460fddbd709b9deec3f9506362da`). Set `CUBE_ORIGIN` and `CUBE_HOST` for the target server, using nginx behind Cloudflare.
All commands below are instructions for Bryan; the automated gate uses only
loopback HTTP and a local filesystem. No remote command runs during packaging.

The artifact is the complete current product (renderer, worker, Wasm and all
lazy solver data); explore sizes 2–20 and 2⁴ and 3⁴ hypercubes; solve supports 2–7.
Physical-device timing is not measured and does not gate this release.
The shared **dl-cube** hosting migration remains blocked on its infrastructure
and DNS prerequisites. This artifact does not complete that migration. There is
no runtime CDN, solver endpoint, Go service, Node server or table generation.

Replace the `@NAME@` placeholders in `web/deploy/cube.conf` with the target server name, certificate, root, MIME types, and immutable configuration paths before use.

## Build once, retain the exact candidate

Use a clean checkout of the full candidate SHA, with provisioned Go, Node,
Playwright Chromium and nginx with `--with-http_gzip_static_module`.
`NGINX_BIN` and `CHROMIUM_PATH` may select existing local executables. Use the
source/tool versions in release.json when reproducing this particular build.

```bash
set -euo pipefail
export CUBE_EXPECTED_SHA='FULL_CANDIDATE_SHA_FROM_RELEASE_RECEIPT'
test "$(git rev-parse HEAD)" = "$CUBE_EXPECTED_SHA"
test -z "$(git status --porcelain)"
export RELEASE_EVIDENCE="$(dirname "$PWD")/release-evidence"
nice -n 10 npm ci --prefix web
nice -n 10 make test-explorer-release
(cd dist/web && nice -n 10 sha256sum -c SHA256SUMS)
export CUBE_RELEASE="$(python3 -c 'import json; print(json.load(open("dist/web/release.json"))["release"])')"
export CUBE_SSH="$CUBE_SSH_TARGET"
```

Keep `dist/web`, SHA256SUMS, release.json and the external gate output together.
Never rebuild on the droplet. The receipt includes source/tree SHA, all source
input hashes, Go/Node/npm versions, optimizer status, byte totals and per-file
SHA-256. Gzip companions are deterministic. `.bin.<fingerprint>.gz` files are
engine-owned containers and must retain their exact bytes. Test fixtures are
explicitly marked `fixture: true`; publish only `fixture: false` artifacts.
A build is not evidence of real-device performance or explorer completion.

## First publication preflight and TLS

Use an existing administrative identity,
with no SSH-policy changes or privilege escalation. Confirm disk space (reserve
at least 2 GB), memory (target at least 256 MiB available), firewall, existing
existing service health, nginx includes, module availability and certificate inventory.
Compare any existing files before installing these new paths. Do not replace
the global nginx config. These facts require an authenticated host inspection;
they were not measured by this implementation.

```bash
nice -n 10 ssh "$CUBE_SSH" 'nice -n 10 nginx -t'
nice -n 10 ssh "$CUBE_SSH" 'nice -n 10 nginx -V' 2>&1
```

Confirm `$CUBE_CONFIG_DIR/*.conf` is included inside `http {}` and
`--with-http_gzip_static_module` is present. Do not install another server or
silently omit compression: unsupported compression requires a new measured
configuration before publication.

In Cloudflare SSL/TLS → Origin Server → Create Certificate, request an RSA PEM
certificate for **$CUBE_HOST only**, record expiry, and use the existing
secure transfer process. Alternatively retain an existing covering managed
certificate and renewal mechanism. Keep the private key outside source and the
artifact. Install certificate `$CUBE_CERT` (644) and key
`$CUBE_KEY` (600); directory mode 700. Save the Cloudflare
Origin RSA PEM root from its documentation as `cube-origin-ca.pem` locally.
Do not use `curl -k`. Origin CA requires a proxied hostname and Full (strict).

```bash
nice -n 10 ssh "$CUBE_SSH" "install -d -m 755 $CUBE_ROOT $CUBE_SNIPPET_DIR; install -d -m 700 $CUBE_CERT_DIR"
# Transfer private certificate material using the established secure workflow.
# Install the local-filesystem transaction tool independently of runtime files.
nice -n 10 scp web/deploy/release.py "$CUBE_SSH:$CUBE_ROOT/release.py"
nice -n 10 ssh "$CUBE_SSH" "nice -n 10 python3 $CUBE_ROOT/release.py init $CUBE_ROOT"
nice -n 10 scp web/deploy/cube-immutable.conf "$CUBE_SSH:$CUBE_IMMUTABLE_CONFIG"
nice -n 10 scp web/deploy/cube.conf "$CUBE_SSH:$CUBE_SERVER_CONFIG"
nice -n 10 ssh "$CUBE_SSH" 'nice -n 10 nginx -t && nice -n 10 nginx -s reload'
```

Inspect the literal files before transfer; change only include/certificate paths
when the established host layout requires it, then repeat local validation.
The fixture consumes this same vhost, replacing TLS/listen and filesystem paths
for loopback. It tests HTTP file delivery; production TLS/Cloudflare behavior
requires the origin checks below. Maintenance is the first rollback target.

## Upload and atomic activation

The helper is a local filesystem tool, also exercised by the loopback fixture.
It verifies the exact manifest, metadata and gzip companions; uses an exclusive
`flock`; refuses immutable collisions; installs assets additively; records
PREVIOUS; and atomically renames the current symlink on the same filesystem.
Concurrent activations serialize. Failed uploads remain inactive for diagnosis.

```bash
[[ "$CUBE_RELEASE" =~ ^[0-9a-f]{12}-[0-9a-f]{16}$ ]]
nice -n 10 ssh "$CUBE_SSH" "nice -n 10 mkdir $CUBE_ROOT/staging/$CUBE_RELEASE"
nice -n 10 rsync -a --checksum --rsync-path='nice -n 10 rsync' \
  dist/web/ "$CUBE_SSH:$CUBE_ROOT/staging/$CUBE_RELEASE/"
nice -n 10 ssh "$CUBE_SSH" "nice -n 10 python3 $CUBE_ROOT/release.py verify $CUBE_ROOT/staging/$CUBE_RELEASE"
nice -n 10 ssh "$CUBE_SSH" 'nice -n 10 nginx -t'
nice -n 10 ssh "$CUBE_SSH" "nice -n 10 python3 $CUBE_ROOT/release.py activate $CUBE_ROOT $CUBE_RELEASE"
```

Do not reuse a partial staging directory as a verified upload. Diagnose the
failure and start a fresh transfer transaction through the existing admin
workflow. Never use `rsync --delete` against assets. Content switches need no
nginx reload. Retain full releases and their fingerprinted assets at least
**30 days**, plus the current and immediate predecessor regardless of age.
Garbage collection is a separate operation under the deployment lock, tracing
retained manifests with a grace period. Activation and rollback delete nothing.

## Verify origin, then add DNS

Before first DNS publication, check SNI, chain and content. For a firewall
restricted to Cloudflare, run the equivalent origin check on the droplet using
`--resolve $CUBE_HOST:443:127.0.0.1`; do not open its firewall. For a
publicly trusted certificate omit `--cacert`.

```bash
nice -n 10 curl --fail --show-error --cacert cube-origin-ca.pem \
  --resolve $CUBE_HOST:443:$CUBE_ORIGIN https://$CUBE_HOST/release.json
nice -n 10 curl --fail --head --cacert cube-origin-ca.pem \
  --resolve $CUBE_HOST:443:$CUBE_ORIGIN https://$CUBE_HOST/
```

Require the exact source, graph version and release ID in the retained receipt.
In Cloudflare DNS records for the selected domain, add **A**, name **cube**, IPv4
**$CUBE_ORIGIN**, **Proxied** (orange cloud), TTL **Auto**. If cube already
exists, inspect/edit it rather than adding conflicting A/CNAME records. Add no
AAAA until origin IPv6 is configured and tested. Proxied public DNS returns
Cloudflare edge IPs. Wait for a valid edge certificate covering this hostname.
Require **Full (strict)** for cube; use a hostname-specific SSL rule if needed
without weakening other hosts. Keep origin firewall and other sites unchanged.

Bypass edge cache for host $CUBE_HOST at `/`, `/index.html`,
`/version.json`, `/release.json`; respect immutable asset caching and do not
cache errors. Disable Rocket Loader/HTML/JS transformations only for cube.
Do not enable blanket Cache Everything.

```bash
nice -n 10 curl --fail --show-error https://$CUBE_HOST/release.json
nice -n 10 curl --head http://$CUBE_HOST/
nice -n 10 curl --head https://$CUBE_HOST/
nice -n 10 curl --head https://$CUBE_HOST/index.html
nice -n 10 curl --head https://$CUBE_HOST/version.json
nice -n 10 curl --head https://$CUBE_HOST/does-not-exist.js
```

Expect HTTP→HTTPS 308, documents 200/no-cache and absent assets 404 without an
immutable TTL. Pick concrete fingerprinted JS, Wasm and table filenames from
release.json and check identity/gzip requests; decompress JS/Wasm and compare
original SHA-256. Wasm is application/wasm, JS text/javascript; table containers
are application/octet-stream with **no Content-Encoding**. JS/Wasm gzip responses
have Content-Encoding gzip and Vary Accept-Encoding. Fetch a retained old lazy
table and compare its original bytes. In a fresh phone browser, test supported
solve/cancel, face turns, playback and a saved link. Record hostname, time,
release, headers and actual browser results. Apply future explorer feature
smokes and device gates when that product is integrated.

## Guarded rollback

A failed public smoke triggers rollback to the failed release's PREVIOUS under
the same lock; stale rollback requests refuse to overwrite a later activation.

```bash
nice -n 10 ssh "$CUBE_SSH" "nice -n 10 python3 $CUBE_ROOT/release.py rollback $CUBE_ROOT $CUBE_RELEASE"
nice -n 10 curl --fail https://$CUBE_HOST/release.json
nice -n 10 curl --head https://$CUBE_HOST/
nice -n 10 curl --head https://$CUBE_HOST/version.json
```

Recheck old and failed-release lazy assets and their hashes. First-publication
rollback restores maintenance (which has only index.html). Rollback needs no
DNS change or asset purge. If an incorrect edge rule cached documents, fix it
and purge only the four document URLs, never immutable assets. To abandon a
first launch, Bryan removes only the new cube DNS/vhost after maintenance,
validates nginx and reloads through the existing admin workflow.
