#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$#" = 2 ] || { echo 'Usage: smoke-local.sh ARCHIVE EVIDENCE_DIR' >&2; exit 2; }
archive=$(realpath "$1"); mkdir -p "$2"; evidence=$(realpath "$2")
tmp=$(mktemp -d "${TMPDIR:-/tmp}/cube-smoke.XXXXXXXX")
trap 'if [ -n "${server:-}" ]; then kill "$server" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
tar -xzf "$archive" -C "$tmp"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$tmp" > "$tmp/server.log" 2>&1 & server=$!
python3 - "$port" <<'PYREADY'
import sys, time, urllib.request
for attempt in range(100):
    try:
        urllib.request.urlopen('http://127.0.0.1:'+sys.argv[1]+'/', timeout=1).close()
        break
    except OSError:
        time.sleep(.05)
else:
    raise SystemExit('Local preview did not start')
PYREADY
node web/test/smoke-local.mjs "$port" "$evidence" "$archive"
