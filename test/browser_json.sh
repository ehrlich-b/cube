#!/usr/bin/env bash
set -euo pipefail
# Native cache tests reference filesystem APIs absent from the browser build.
# Compile the production browser files and its database parity test explicitly.
mapfile -t names < <(GOOS=js GOARCH=wasm go list -f '{{range .GoFiles}}{{println .}}{{end}}' ./internal/cube)
files=()
for name in "${names[@]}"; do
  if [ -n "$name" ]; then files+=("internal/cube/$name"); fi
done
executor="$(go env GOROOT)/lib/wasm/go_js_wasm_exec"
GOOS=js GOARCH=wasm GOMAXPROCS=1 go test -p 2 -exec="$executor" "${files[@]}" internal/cube/algorithms_json_js_wasm_test.go -run '^TestBrowserAlgorithmDatabaseParity$' -count=1
GOOS=js GOARCH=wasm GOMAXPROCS=1 go test -p 2 -exec="$executor" ./cmd/cubewasm -run '^TestBrowserJSON' -count=1
