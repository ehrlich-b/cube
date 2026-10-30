# Ship Cube

On the Mac, prepare and apply the static app and DNS:

```sh
cd ~/repos/infra && bin/new-app.sh cube 0 --static && git diff
git add -A && git commit -m "Add Cube static app."
bin/apply.sh
bin/cf-dns.sh add cube.ehrlich.dev
```

Copy the reviewed archive from forge to the Cube checkout on the Mac, replacing
`<id>` with the release ID, then ship it:

```sh
cd ~/repos/cube
mkdir -p release
scp forge:<path-to-archive>/cube-<id>.tar.gz release/
bash scripts/deploy.sh ship release/cube-<id>.tar.gz
```

Verify `curl -sS -o /dev/null -w '%{http_code}\n' https://cube.ehrlich.dev/`
returns 200. Open the site, load the 3×3, scramble it and solve the scramble.
To return to the preceding release:

```sh
bash scripts/deploy.sh rollback
```
