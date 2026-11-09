#!/usr/bin/env bash
set -euo pipefail
script_dir=$(cd "$(dirname "$0")" && pwd)
remote=${CUBE_DEPLOY_TARGET:-}
releases=/var/www/cube-releases
site=/var/www/cube
hash_file() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }
validate_target() {
  [[ $remote =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] || { echo 'Set --target USER@HOST or CUBE_DEPLOY_TARGET' >&2; exit 2; }
}
case "${1:-plan}" in
  plan)
    echo "Package dist/web with: bash scripts/deploy.sh package"
    echo "Ship: bash scripts/deploy.sh ship --dry-run --target USER@HOST release/cube-<id>.tar.gz"
    echo "Upload to $remote:$releases/<id>, verify hashes, and switch $site atomically."
    echo "Rollback: bash scripts/deploy.sh rollback"
    ;;
  package)
    [ "$#" -eq 1 ] || { echo 'Usage: deploy.sh package' >&2; exit 2; }
    cd "$script_dir/.."
    node web/release.mjs --check
    output=${RELEASE_DIR:-release}; mkdir -p "$output"
    tmp=$(mktemp -d "${TMPDIR:-/tmp}/cube-package.XXXXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    mkdir -m 755 "$tmp/payload"
    cp -R dist/web/. "$tmp/payload/"
    (cd "$tmp/payload"; LC_ALL=C; export LC_ALL; find . -type f -printf '%P\n' | sort | while IFS= read -r f; do hash_file "$f"; done > "$tmp/MANIFEST")
    id=$(hash_file "$tmp/MANIFEST" | cut -d ' ' -f 1)
    mv "$tmp/MANIFEST" "$tmp/payload/MANIFEST"
    tar -C "$tmp/payload" -czf "$output/cube-$id.tar.gz" .
    echo "$output/cube-$id.tar.gz"
    ;;
  ship)
    shift
    dry_run=0; archive=
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --dry-run) dry_run=1; shift ;;
        --target) [ "$#" -ge 2 ] || exit 2; remote=$2; shift 2 ;;
        --*) echo "Unknown option: $1" >&2; exit 2 ;;
        *) [ -z "$archive" ] || exit 2; archive=$1; shift ;;
      esac
    done
    [ -f "$archive" ] || { echo 'Usage: deploy.sh ship [--dry-run] --target USER@HOST ARCHIVE' >&2; exit 2; }
    validate_target
    name=${archive##*/}; id=${name#cube-}; id=${id%.tar.gz}
    [[ $name == "cube-$id.tar.gz" && $id =~ ^[0-9a-f]{64}$ ]] || { echo 'Invalid archive name' >&2; exit 1; }
    tmp=$(mktemp -d "${TMPDIR:-/tmp}/cube-verify.XXXXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    python3 "$script_dir/verify-release.py" "$archive" "$tmp" "$id"
    if [ "$dry_run" -eq 1 ]; then
      echo "PASS dry run: $archive -> $remote:$releases/$id; switch $site; no remote contact"
      exit 0
    fi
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
    shift
    if [ "$#" -eq 2 ] && [ "$1" = --target ]; then remote=$2; shift 2; fi
    [ "$#" -eq 0 ] || { echo 'Usage: deploy.sh rollback --target USER@HOST' >&2; exit 2; }
    validate_target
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
