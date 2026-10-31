#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d /tmp/cube-deploy-test.XXXXXXXX)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/server" "$tmp/payload"
export CUBE_TEST_ROOT="$tmp/server" PATH="$tmp/bin:$PATH"
cat > "$tmp/bin/ssh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
shift
if [ "${CUBE_CUT:-0}" = 1 ]; then
  head -c 40 > "$CUBE_TEST_ROOT/input" || true
  input="$CUBE_TEST_ROOT/input"
else input=/dev/stdin; fi
if [ "$1" = bash ]; then
  script=$(cat)
  script=${script//\/var\/www/$CUBE_TEST_ROOT}
  shift; bash "$@" <<< "$script"
else
  command=${1//\/var\/www/$CUBE_TEST_ROOT}
  if [ "${CUBE_INTERRUPT_SWITCH:-0}" = 1 ]; then
    switch="mv -Tf $CUBE_TEST_ROOT/cube.new $CUBE_TEST_ROOT/cube"
    [[ $command == *"$switch"* ]]
    command=${command/"$switch"/"exit 77"}
  fi
  bash -c "$command" < "$input"
fi
SH
chmod +x "$tmp/bin/ssh"
printf 'one\n' > "$tmp/payload/file"
(cd "$tmp/payload"; sha256sum file > MANIFEST)
id=$(sha256sum "$tmp/payload/MANIFEST" | cut -d ' ' -f 1)
archive="$tmp/cube-$id.tar.gz"
tar -C "$tmp/payload" -czf "$archive" .
assert_clean() { [ ! -e "$tmp/server/cube-releases/$id" ]; [ -z "$(compgen -G "$tmp/server/cube-releases/.stage-*" || true)" ]; }
rm "$tmp/payload/file"; tar -C "$tmp/payload" -czf "$archive" .
if bash scripts/deploy.sh ship "$archive"; then exit 1; fi; assert_clean
printf 'bad\n' > "$tmp/payload/file"; tar -C "$tmp/payload" -czf "$archive" .
if bash scripts/deploy.sh ship "$archive"; then exit 1; fi; assert_clean
printf 'one\n' > "$tmp/payload/file"; tar -C "$tmp/payload" -czf "$archive" .
if CUBE_CUT=1 bash scripts/deploy.sh ship "$archive"; then exit 1; fi; assert_clean
ln -s file "$tmp/payload/extra"; tar -C "$tmp/payload" -czf "$archive" .
if bash scripts/deploy.sh ship "$archive"; then exit 1; fi; assert_clean
rm "$tmp/payload/extra"; tar -C "$tmp/payload" -czf "$archive" .
bash scripts/deploy.sh ship "$archive"
ln -s file "$tmp/server/cube-releases/$id/extra"
if bash scripts/deploy.sh ship "$archive"; then exit 1; fi
[ -z "$(compgen -G "$tmp/server/cube-releases/.stage-*" || true)" ]
rm "$tmp/server/cube-releases/$id/extra"
[ "$(readlink "$tmp/server/cube")" = "$tmp/server/cube-releases/$id" ]
bash scripts/deploy.sh ship "$archive"
mkdir "$tmp/server/old"; ln -sfn "$tmp/server/old" "$tmp/server/cube-previous"
# Interrupt after creating cube.new and before switching the live site.
if CUBE_INTERRUPT_SWITCH=1 bash scripts/deploy.sh ship "$archive"; then exit 1; else [ "$?" -eq 77 ]; fi
[ "$(readlink "$tmp/server/cube.new")" = "$tmp/server/cube-releases/$id" ]
bash scripts/deploy.sh rollback
[ "$(readlink "$tmp/server/cube")" = "$tmp/server/old" ]
[ ! -e "$tmp/server/cube-releases/$id/old" ]
[ ! -L "$tmp/server/cube.new" ]
# A malformed line alongside a valid one must fail before any remote upload.
printf 'unchecked\n' > "$tmp/payload/unchecked.js"
printf '0 unchecked.js\n' >> "$tmp/payload/MANIFEST"
bad_id=$(sha256sum "$tmp/payload/MANIFEST" | cut -d ' ' -f 1)
bad_archive="$tmp/cube-$bad_id.tar.gz"
tar -C "$tmp/payload" -czf "$bad_archive" .
if bash scripts/deploy.sh ship "$bad_archive"; then exit 1; fi
[ ! -e "$tmp/server/cube-releases/$bad_id" ]
# An existing release with malformed records must also be rejected remotely.
printf '0 unchecked.js\n' >> "$tmp/server/cube-releases/$id/MANIFEST"
if bash scripts/deploy.sh ship "$archive" > "$tmp/reship.log" 2>&1; then exit 1; fi
grep -q 'Malformed MANIFEST' "$tmp/reship.log"
[ -z "$(compgen -G "$tmp/server/cube-releases/.stage-*" || true)" ]
echo 'PASS malformed manifests locally and remotely'
echo 'PASS missing, corrupt, interrupted, symlink, retry, reship and rollback'
