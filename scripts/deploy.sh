#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
remote=root@104.131.94.68
releases=/var/www/cube-releases
site=/var/www/cube
hash_file() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }
case "${1:-plan}" in
  plan)
    echo "Package dist/web with: bash scripts/deploy.sh package"
    echo "Ship: bash scripts/deploy.sh ship release/cube-<id>.tar.gz"
    echo "Upload to $remote:$releases/<id>, verify hashes, and switch $site atomically."
    echo "Rollback: bash scripts/deploy.sh rollback"
    ;;
  package)
    [ "$#" -eq 1 ] || { echo 'Usage: deploy.sh package' >&2; exit 2; }
    node web/release.mjs --check
    output=${RELEASE_DIR:-release}; mkdir -p "$output"
    tmp=$(mktemp -d "${TMPDIR:-/tmp}/cube-package.XXXXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    mkdir -m 755 "$tmp/payload"
    cp -R dist/web/. "$tmp/payload/"
    (cd "$tmp/payload"; LC_ALL=C; export LC_ALL; for f in * .nojekyll; do [ -f "$f" ] || continue; hash_file "$f"; done | sort -k2 > "$tmp/MANIFEST")
    id=$(hash_file "$tmp/MANIFEST" | cut -d ' ' -f 1)
    mv "$tmp/MANIFEST" "$tmp/payload/MANIFEST"
    tar -C "$tmp/payload" -czf "$output/cube-$id.tar.gz" .
    echo "$output/cube-$id.tar.gz"
    ;;
  ship)
    [ "$#" -eq 2 ] || { echo 'Usage: deploy.sh ship ARCHIVE' >&2; exit 2; }
    archive=$2
    name=${archive##*/}; id=${name#cube-}; id=${id%.tar.gz}
    [[ $name == "cube-$id.tar.gz" && $id =~ ^[0-9a-f]{64}$ ]] || { echo 'Invalid archive name' >&2; exit 1; }
    tmp=$(mktemp -d "${TMPDIR:-/tmp}/cube-verify.XXXXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    tar -xzf "$archive" -C "$tmp"
    [ "$(hash_file "$tmp/MANIFEST" | cut -d ' ' -f 1)" = "$id" ]
    [ -z "$(find "$tmp" ! -type f ! -type d -print -quit)" ] || { echo "Unsupported archive entry" >&2; exit 1; }
    [ -s "$tmp/MANIFEST" ] && ! LC_ALL=C grep -aEqv '^[0-9a-f]{64} [ *].+$' "$tmp/MANIFEST" || { echo 'Malformed MANIFEST' >&2; exit 1; }
    (cd "$tmp"; diff -u <(sed 's/^[0-9a-f]* [ *]//' MANIFEST | LC_ALL=C sort) <(find . -type f ! -path ./MANIFEST | sed 's|^./||' | LC_ALL=C sort))
    (cd "$tmp"; if command -v sha256sum >/dev/null; then sha256sum -c MANIFEST; else shasum -a 256 -c MANIFEST; fi)
    ssh "$remote" "bash -c '$(cat <<'REMOTE'
set -euo pipefail
id=$1; releases=/var/www/cube-releases; target="$releases/$id"
mkdir -p "$releases"
stage=$(mktemp -d "$releases/.stage-$id.XXXXXXXX")
trap "rm -rf \"$stage\"" EXIT
# Consume the stream even for an existing release, so upload errors are visible.
tar -xzf - -C "$stage"
verify() { (cd "$1"; [ -s MANIFEST ] && ! LC_ALL=C grep -aEqv "^[0-9a-f]{64} [ *].+$" MANIFEST || { echo "Malformed MANIFEST" >&2; exit 1; }; [ -z "$(find . ! -type f ! -type d -print -quit)" ] || { echo "Unsupported release entry" >&2; exit 1; }; [ "$(sha256sum MANIFEST | cut -d " " -f 1)" = "$id" ]; diff -u <(sed "s/^[0-9a-f]* [ *]//" MANIFEST | LC_ALL=C sort) <(find . -type f ! -path ./MANIFEST -printf "%P\n" | LC_ALL=C sort); sha256sum -c MANIFEST); }
verify "$stage"
if [ -e "$target" ]; then
  verify "$target"
else
  mv -T "$stage" "$target"
fi
old=$(readlink /var/www/cube || true)
if [ -n "$old" ] && [ "$old" != "$target" ]; then ln -sfn "$old" /var/www/cube-previous.new; mv -Tf /var/www/cube-previous.new /var/www/cube-previous; fi
ln -sfn "$target" /var/www/cube.new
mv -Tf /var/www/cube.new /var/www/cube
REMOTE
)' _ '$id'" < "$archive"
    ;;
  rollback)
    [ "$#" -eq 1 ] || { echo 'Usage: deploy.sh rollback' >&2; exit 2; }
    ssh "$remote" bash -s <<'REMOTE'
set -euo pipefail
previous=$(readlink /var/www/cube-previous)
[ -d "$previous" ]
current=$(readlink /var/www/cube || true)
ln -sfn "$previous" /var/www/cube.new
mv -Tf /var/www/cube.new /var/www/cube
if [ -n "$current" ]; then ln -sfn "$current" /var/www/cube-previous.new; mv -Tf /var/www/cube-previous.new /var/www/cube-previous; fi
REMOTE
    ;;
  *) echo 'Usage: deploy.sh [plan|package|ship ARCHIVE|rollback]' >&2; exit 2 ;;
esac
