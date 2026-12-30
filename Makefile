.PHONY: test-reduction-playback build clean test run install dev fmt vet lint e2e-test test-all build-tools test-first-layer test-beginner test-kociemba test-cfop test-nxn import-algorithms web web-pages test-pages test-web test-web-smoke test-docs bench-kociemba test-phase1-tables test-optimal bench-optimal export-reference-fixtures test-kociemba-cold generate-tables bench-compact-tail

# Build the binary
build:
	mkdir -p dist
	go build -p 2 -o dist/cube ./cmd/cube

# Build database tools
build-tools:
	mkdir -p dist/tools
	go build -p 2 -o dist/tools/verify-algorithm ./tools/verify-algorithm
	go build -p 2 -o dist/tools/verify-database ./tools/verify-database

# Build everything (main binary + tools)
build-all-local: build build-tools

# Clean build artifacts
clean:
	rm -rf dist/
	go clean

# Run the registered verification gates.
.PHONY: check
check: vet test test-nxn test-docs

# Measure the current committed source and exercise its product journeys.
.PHONY: scoreboard
SCOREBOARD_OUT ?= .scratch/scoreboard.json
scoreboard:
	+python3 scripts/scoreboard.py --output "$(SCOREBOARD_OUT)"

# Run tests
test:
	go test -p 2 ./...

# Run the CLI
run:
	go run -p 2 ./cmd/cube

# Static website with a locked, tree-shaken local renderer dependency.
web/node_modules/.cube-dependencies: web/package-lock.json web/package.json
	npm ci --prefix web
	touch $@

# Install the locked Playwright browser locally instead of relying on a user's cache.
# Run browser fixtures with PLAYWRIGHT_BROWSERS_PATH=0 to use this installation.
.PHONY: web-browser
web-browser: web/node_modules/.cube-dependencies
	PLAYWRIGHT_BROWSERS_PATH=0 node web/node_modules/playwright/cli.js install chromium

web: web/node_modules/.cube-dependencies
	node web/build-renderer.mjs
	cp web/node_modules/three/LICENSE web/THREE-LICENSE.txt
	mkdir -p .scratch
	GOOS=js GOARCH=wasm go build -p 2 -trimpath -gcflags='github.com/ehrlich-b/cube/...=-l' -gcflags=runtime=-l -gcflags=fmt=-l -ldflags="-s -w" -o web/cube.wasm ./cmd/cubewasm
	node web/optimize-wasm.mjs
	go run -p 2 ./tools/export-web-tables
	node web/build-solver-assets.mjs
	cp "$$(go env GOROOT)/lib/wasm/wasm_exec.js" web/wasm_exec.js

# Browser verification uses provisioned inputs and never installs dependencies
# or exports solver tables. Rebuild the engine and renderer from current source.
# WEB_COORDINATES can point at a previously exported, hash-checked coordinate asset.
.PHONY: web-browser-build web-browser-pages
web-browser-build:
	node web/prepare-browser-inputs.mjs
	node web/build-renderer.mjs
	mkdir -p .scratch
	GOOS=js GOARCH=wasm go build -p 2 -trimpath -ldflags="-s -w" -o web/cube.wasm ./cmd/cubewasm
	node web/optimize-wasm.mjs
	node web/build-solver-assets.mjs
	cp "$$(go env GOROOT)/lib/wasm/wasm_exec.js" web/wasm_exec.js

web-browser-pages: web-browser-build
	node web/build-pages.mjs

# Export only runtime assets; keep test packages out of GitHub Pages.
web-pages: web
	node web/build-pages.mjs

# Exercise the actual static export at /cube/ without binding a local server.
test-pages: web-pages
	node web/test/pages.mjs

# Complete owned-host artifact and local nginx/browser rollback rehearsal.
.PHONY: web-release test-explorer-release
web-release: web-pages
	node web/build-release.mjs

test-explorer-release: web-release
	node web/test/release.mjs

test-web: web
	node web/test/api.test.cjs

test-web-smoke: web-browser-build
	node web/test/smoke.mjs
	node web/test/cache-switch.mjs

# The solver's counter, receipt line and "Compare methods" button, as painted.
.PHONY: test-solver-playback
test-solver-playback: web-pages
	node web/test/solver-playback.mjs dist/web

# Run only the documented CLI examples, plus output assertions and workflows.
test-docs: build
	python3 -m unittest discover -s test -p 'docs_check_test.py'
	python3 -m unittest discover -s test -p 'reduction_metrics_test.py'
	python3 test/docs_check.py

# Install dependencies
install:
	go mod download
	go mod tidy

# Development mode with hot reload (requires air)
dev:
	air -c .air.toml

# Format code
fmt:
	go fmt ./...
	@if [ "$$(uname)" = "Darwin" ]; then \
		find . -name "*.go" -exec sed -i '' 's/[[:space:]]*$$//' {} \; ; \
		find . -name "*.go" -exec sh -c 'if [ $$(tail -c1 "$$1" | wc -l) -eq 0 ]; then echo >> "$$1"; fi' _ {} \; ; \
	else \
		find . -name "*.go" -exec sed -i 's/[[:space:]]*$$//' {} \; ; \
		find . -name "*.go" -exec sh -c 'if [ $$(tail -c1 "$$1" | wc -l) -eq 0 ]; then echo >> "$$1"; fi' _ {} \; ; \
	fi

# Vet code
vet:
	go vet -p 2 ./...

# Lint code (requires golangci-lint)
lint:
	golangci-lint run

# Install development tools
install-tools:
	go install github.com/cosmtrek/air@latest
	go install github.com/golangci/golangci-lint/cmd/golangci-lint@latest

# Build for multiple platforms
build-all:
	GOOS=linux GOARCH=amd64 go build -p 2 -o dist/cube-linux-amd64 ./cmd/cube
	GOOS=darwin GOARCH=amd64 go build -p 2 -o dist/cube-darwin-amd64 ./cmd/cube
	GOOS=windows GOARCH=amd64 go build -p 2 -o dist/cube-windows-amd64.exe ./cmd/cube

# Run end-to-end tests
e2e-test: build
	@echo "Running end-to-end tests..."
	@bash test/e2e_test.sh

# Run all tests (unit + e2e)
test-all: test e2e-test
	@echo "All tests completed!"

# Independent physical-cubie and interactive replay oracle (Python stdlib only)
test-first-layer: build
	python3 test/first_layer_oracle.py

# Independently replay full solutions, printed checkpoints and last-layer recovery
test-beginner: build
	python3 test/full_lesson_oracle.py

# Independent uniform physical-state and geometry replay oracle
test-kociemba: build
	python3 test/cold_start_test.py
	CUBE_BENCH=1 go test -p 2 ./internal/cube -run '^TestTwoPhaseBenchmark1000$$' -v -count=1 -timeout=20m
	python3 test/kociemba_oracle.py

# Fresh executable, empty cache, independent replay, 1s / 10MB hard budgets.
test-kociemba-cold: build
	python3 test/cold_start_test.py

# Reproducible engine-owned compact asset; exhaustive quotient/BFS comparison.
generate-tables:
	CUBE_GENERATE_TABLES=1 go test -p 2 ./internal/cube -run '^TestCompactTableGeneration$$' -v -count=1 -timeout=5m

# Loaded-table latency in one process over 1,000 uniform legal states.
bench-kociemba:
	CUBE_BENCH=1 go test -p 2 ./internal/cube -run '^TestTwoPhaseBenchmark1000$$' -v -count=1 -timeout=20m

test-phase1-tables:
	CUBE_PHASE1_TABLES=1 go test -p 2 ./internal/cube -run '^(TestPhaseOneLargeTableOracle|TestPhaseOneSymmetryCoordinates)$$' -v -count=1 -timeout=25m

test-optimal: build
	CUBE_OPTIMAL_TABLES=1 go test -p 2 ./internal/cube -run '^(TestOptimalLargeTableOracle|TestOptimalSortedTableOracle|TestOptimalInversePruningOracle|TestCertifiedSuperflip|TestOptimalSolverMissingSortedCacheDeadline)$$' -v -count=1 -timeout=25m
	python3 test/optimal_oracle.py

bench-optimal:
	CUBE_OPTIMAL_BENCH=1 go test -p 2 ./internal/cube -run '^TestOptimalUniformBenchmark$$' -v -count=1 -timeout=100m

export-reference-fixtures:
	CUBE_REFERENCE_FIXTURES=1 go test -p 2 ./internal/cube -run '^TestReferenceFixtureExport$$' -v -count=1

# Reproducible CSV import; rejected rows retain their original data and reason.
import-algorithms:
	go run -p 2 ./tools/import-algorithms

# Independent physical-state and CFOP checkpoint replay oracle.
test-cfop: build
	python3 test/cfop_oracle.py

# Fresh-process, independent geometry replay of uniform NxN states and scrambles.
NXN_CASES ?= 100
test-nxn: build
	python3 -m unittest discover -s test -p 'nxn_oracle_test.py'
	python3 test/nxn_oracle.py --cases $(NXN_CASES)

# Real Go/Wasm solutions plus independent 3D boundary and parity verification.
test-reduction-playback: test-web
	python3 test/reduction_playback_oracle.py

# Per-state JSON on the same 1,000 uniform fixtures, for interleaved comparisons.
bench-compact-tail:
	CUBE_TAIL=1 go test -p 2 ./internal/cube -run '^TestCompactTailDistribution$$' -v -count=1 -timeout=20m

# Same-run comparison; BASELINE_BINARY must be an untouched build.
.PHONY: test-paired-reduction
PAIRED_OUTPUT ?= .scratch/reduction-paired.json
test-paired-reduction: build
	@test -n "$(BASELINE_BINARY)" || (echo "Set BASELINE_BINARY to the untouched executable"; exit 1)
	python3 -m unittest discover -s test -p 'paired_reduction_gate_test.py'
	python3 test/paired_reduction_gate.py --baseline "$(BASELINE_BINARY)" --output "$(PAIRED_OUTPUT)"

# Warm length/time curves with independent physical replay of every incumbent.
.PHONY: bench-kociemba-shorter
CURVE_OUTPUT ?= .scratch/kociemba-curve
bench-kociemba-shorter:
	mkdir -p "$(CURVE_OUTPUT)"
	go test -p 2 -c -o "$(CURVE_OUTPUT)/cube-curve.test" ./internal/cube
	python3 test/kociemba_curve.py --test-binary "$(CURVE_OUTPUT)/cube-curve.test" --output "$(CURVE_OUTPUT)/19" --target 19
	python3 test/kociemba_curve.py --test-binary "$(CURVE_OUTPUT)/cube-curve.test" --output "$(CURVE_OUTPUT)/18" --target 18
# Independent known-state browser sessions, bounded imports and worker revisions.
.PHONY: test-explorer-p0-sessions
test-explorer-p0-sessions: build web
	python3 test/explorer_session_fixtures.py --check
	node web/test/explorer-p0-sessions.mjs

# Independent native/Wasm complete-state qualification; persistent output is explicit.
.PHONY: test-p0
test-p0: build web
	@test -n "$(P0_EVIDENCE)" || (echo "Set P0_EVIDENCE to an external output directory"; exit 1)
	python3 scripts/check_p0.py --evidence "$(P0_EVIDENCE)"

# Real browser input and the existing checked solver assets (export only).
.PHONY: test-explorer-input
test-explorer-input: web-browser-build
	node web/test/explorer-input.mjs $(EXPLORER_ARGS)

# Independent full-sticker native/Wasm oracle, public adapter and replay receipts.
# Receipts and tagged probe executables stay outside the source checkout.
.PHONY: test-explorer-bridge
BRIDGE_OUTPUT ?= ../evidence/explorer-bridge
test-explorer-bridge: web
	python3 test/explorer_bridge.py --output "$(BRIDGE_OUTPUT)"
	node web/test/bridge-browser.mjs "$(BRIDGE_OUTPUT)/browser"

# Exact coupled ND model, independent coordinates and pinned prior-art oracles.
.PHONY: test-hypercube test-hypercube-browser hypercube-wasm
HYPER_EVIDENCE ?= ../evidence/cube-explorer-p1
hypercube-wasm:
	GOOS=js GOARCH=wasm go build -p 2 -trimpath -ldflags="-s -w" -o web/cube.wasm ./cmd/cubewasm
	cp "$$(go env GOROOT)/lib/wasm/wasm_exec.js" web/wasm_exec.js

test-hypercube: hypercube-wasm
	python3 -m unittest discover -s test -p 'hypercube_full_test.py'
	go test -p 2 ./internal/hypercube -v -count=1
	python3 test/hypercube_oracle.py "$(HYPER_EVIDENCE)/oracle" --wasm

test-hypercube-browser: web-pages
	HYPER_EVIDENCE="$(HYPER_EVIDENCE)" node web/test/hypercube.mjs

# The retained DOM fixture exercises CSS fallback; GPU input has its own oracle.
.PHONY: test-web-smoke-css test-explorer-gpu
test-web-smoke-css: web-browser-build
	CUBE_CHROMIUM_EXE="$(CHROMIUM_PATH)" CHROMIUM_PATH="$(CURDIR)/scripts/chromium-css.sh" node web/test/smoke.mjs

test-explorer-gpu: web-browser-pages
	node web/test/explorer-gpu.mjs

# Exercise last-layer entry on the exported site, without a network server.
.PHONY: test-finder
test-finder: web-pages
	node web/test/finder.mjs
	node web/test/finder-browser.mjs

# Engine-verified algorithm catalog and its bounded browser fragment.
.PHONY: test-library
test-library: web-pages
	go test -p 2 ./internal/cube -run '^TestLibrary' -count=1 -v
	go run -p 2 ./tools/export-library --check
	PLAYWRIGHT_BROWSERS_PATH=/work/cache/ms-playwright node web/test/library.mjs
	PLAYWRIGHT_BROWSERS_PATH=/work/cache/ms-playwright node web/test/f2l.mjs dist/web
	PLAYWRIGHT_BROWSERS_PATH=/work/cache/ms-playwright node web/test/library-search.mjs dist/web
# Streamed solutions, independent physical replay and responsive browser controls.
.PHONY: test-web-progressive
test-web-progressive: web
	go test -p 2 ./internal/cube -run '^(TestProgressiveFixtures|TestKociembaProgressive|TestKociembaBudgetAndTarget)$$' -count=1
	python3 test/progressive_wasm.py --check docs/scoreboard-wasm.json
	node web/test/progressive-browser.mjs

# Prepare the shared four-edge pruning cache for fresh-process solver tests.
.PHONY: four-tables
four-tables:
	mkdir -p .scratch/cube-cache
	CUBE_FOUR_TABLES=1 CUBE_CACHE_DIR="$(CURDIR)/.scratch/cube-cache" go test -p 2 ./internal/cube -run '^TestPrepareFourEdgeTables$$' -count=1 -v
# Compare prepared browser serialization as well as the dimension-generic model.
.PHONY: test-hypercube-wasm
test-hypercube-wasm: hypercube-wasm
	python3 test/hypercube_oracle.py "$(HYPER_EVIDENCE)/wasm-oracle" --wasm
.PHONY: solver-scoreboard
solver-scoreboard:
	python3 scripts/solver_scoreboard.py

# web/last-pair.html is checked in. Only regeneration and tests need Node.
.PHONY: last-pair test-last-pair
last-pair:
	node lesson/build.mjs

test-last-pair:
	node lesson/build.mjs --check
	node lesson/check.mjs
