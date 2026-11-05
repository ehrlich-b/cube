//go:build !js || !wasm

package cube

import (
	"context"
	"math/rand"
	"os"
	"os/exec"
	"testing"
	"time"
)

func TestFlatCacheAcrossProcesses(t *testing.T) {
	if mode := os.Getenv("CUBE_TEST_FLAT_CACHE_PROCESS"); mode != "" {
		if mode == "write" {
			if solverTables() == nil {
				t.Fatal("initialize coordinate tables")
			}
			if _, err := os.Stat(coordinateCachePath()); err != nil {
				t.Fatal(err)
			}
			return
		}
		loaded := loadCoordinateTables()
		if loaded == nil {
			t.Fatal("reload coordinate cache")
		}
		tables = loaded
		// A history-free state exercises the expanded phase-one pair bounds.
		state := cubeFromCoordinates(uniformCubie(rand.New(rand.NewSource(2026100709))))
		result, err := (&KociembaSolver{}).Solve(state)
		if err != nil {
			t.Fatal(err)
		}
		if err := state.ApplyMoves(result.Solution); err != nil || !state.IsSolved() {
			t.Fatalf("reloaded-cache solution failed replay: %v", err)
		}
		return
	}

	t.Setenv("CUBE_CACHE_DIR", t.TempDir())
	t.Setenv("CUBE_SMALL_TABLES", "0")
	for _, mode := range []string{"write", "solve"} {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestFlatCacheAcrossProcesses$", "-test.v")
		cmd.Env = append(os.Environ(), "CUBE_TEST_FLAT_CACHE_PROCESS="+mode)
		out, err := cmd.CombinedOutput()
		cancel()
		t.Logf("%s process:\n%s", mode, out)
		if err != nil {
			t.Fatalf("%s process failed: %v", mode, err)
		}
	}
}
