# Ship Cube from a release archive

You need the reviewed `cube-<id>.tar.gz`, its independently supplied SHA256,
Python 3, Bash, tar, an SSH client and the infrastructure checkout. No Cube
checkout or build tools are needed. Run these commands in the archive directory,
replacing the archive name, expected digest, infra directory and SSH target.

```sh
archive="$PWD/cube-<id>.tar.gz"
expected='<archive-sha256>'
python3 - "$archive" "$expected" <<'PY'
import hashlib, sys
assert hashlib.sha256(open(sys.argv[1], 'rb').read()).hexdigest() == sys.argv[2]
PY
mkdir cube-release
tar -xzf "$archive" -C cube-release
export CUBE_DEPLOY_TARGET='<user>@<server>'
bash cube-release/deploy.sh ship --dry-run "$archive"
```

The dry run validates the target syntax, archive identity, inventory and every
manifest checksum without contacting SSH or changing the server. It cannot
verify credentials, server permissions, DNS or live health.

For a first deployment, prepare the static app from the infrastructure checkout.
Inspect its diff before committing and applying; these steps change production.

```sh
cd '<infra-directory>'
bin/new-app.sh cube 0 --static
git diff
git add -A
git commit -m "Add Cube static app."
bin/apply.sh
bin/cf-dns.sh add cube.ehrlich.dev
cd -
```

Ship using the script extracted from the archive:

```sh
bash cube-release/deploy.sh ship "$archive"
curl --fail --silent --show-error --output /dev/null --write-out '%{http_code}\n' https://cube.ehrlich.dev/
```

Open the explorer, turn and undo, solve a supported cube, visit its checkpoints,
share and reopen the link, then select 3⁴ and twist once. An interrupted upload
can be retried with the same ship command; the live link switches only after
verification. To return to the preceding release, using the same extracted tools:

```sh
bash cube-release/deploy.sh rollback
```

Keep the archive, expected checksum and extracted shipping tools for recovery.
