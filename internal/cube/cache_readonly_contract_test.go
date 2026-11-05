//go:build !js || !wasm

package cube

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestCacheReadOnlyContract(t *testing.T) {
	// A harmless out-of-domain entry identifies the decoded asset even if the
	// generated tables happen to contain identical normal coordinate values.
	asset := decodeCoordinateTables(embeddedCoordinates, time.Time{})
	if asset == nil {
		t.Fatal("embedded compact asset is invalid")
	}
	const marker = ^uint32(0)
	asset.NearPhase1Keys = append(asset.NearPhase1Keys, marker)
	asset.NearPhase1Distances = append(asset.NearPhase1Distances, 42)
	marked := encodeCoordinateTables(asset)
	if marked == nil {
		t.Fatal("encode marked asset")
	}
	oldAsset, oldTables := embeddedCoordinates, tables
	embeddedCoordinates = marked
	t.Cleanup(func() { embeddedCoordinates, tables = oldAsset, oldTables })
	t.Setenv("CUBE_SMALL_TABLES", "0")

	for _, scenario := range []string{"absent", "parent-is-file", "rename-to-directory"} {
		t.Run(scenario, func(t *testing.T) {
			root := t.TempDir()
			cache := filepath.Join(root, "cache")
			t.Setenv("CUBE_CACHE_DIR", cache)
			switch scenario {
			case "parent-is-file":
				if err := os.WriteFile(cache, []byte("block"), 0600); err != nil {
					t.Fatal(err)
				}
			case "rename-to-directory":
				if err := os.MkdirAll(coordinateCachePath(), 0700); err != nil {
					t.Fatal(err)
				}
			}
			tables = nil
			beforeLarge := phase1LargeDB.Load()
			got := solverTables()
			if got == nil || got.nearPhase1[marker] != 42 {
				t.Fatal("startup did not return the embedded asset")
			}
			if phase1LargeDB.Load() != beforeLarge {
				t.Fatal("startup initialized optional large tables")
			}
			scramble, err := ParseMoves("R U F")
			if err != nil {
				t.Fatal(err)
			}
			input, replay := NewCube(3), NewCube(3)
			if err := input.ApplyMoves(scramble); err != nil {
				t.Fatal(err)
			}
			if err := replay.ApplyMoves(scramble); err != nil {
				t.Fatal(err)
			}
			result, err := (&KociembaSolver{}).Solve(input)
			if err != nil || result == nil {
				t.Fatalf("solve: %v", err)
			}
			if err := replay.ApplyMoves(result.Solution); err != nil || !replay.IsSolved() {
				t.Fatalf("independent replay failed: %v", err)
			}
			if len(result.Solution) == 0 || len(result.Solution) > 20 {
				t.Fatalf("unexpected solution length: %d", len(result.Solution))
			}
			if phase1LargeDB.Load() != beforeLarge {
				t.Fatal("solve initialized optional large tables")
			}
			err = saveCoordinateBytes(marked)
			if scenario == "absent" {
				if err != nil {
					t.Fatalf("writable cache: %v", err)
				}
				data, err := os.ReadFile(coordinateCachePath())
				if err != nil || !bytes.Equal(data, encodeFlatCoordinates(asset)) {
					t.Fatalf("cache contents: %v", err)
				}
				loaded := loadCoordinateTables()
				if loaded == nil || loaded.NearPhase1Keys[len(loaded.NearPhase1Keys)-1] != marker || loaded.NearPhase1Distances[len(loaded.NearPhase1Distances)-1] != 42 {
					t.Fatal("cache lost the marked embedded asset")
				}
			} else {
				if err == nil {
					t.Fatal("cache write falsely reported success")
				}
				var pathErr *os.PathError
				if scenario == "parent-is-file" && !errors.As(err, &pathErr) {
					t.Fatalf("expected filesystem error, got %v", err)
				}
				if scenario == "rename-to-directory" && !errors.Is(err, os.ErrExist) {
					t.Fatalf("expected rename failure, got %v", err)
				}
				if scenario == "parent-is-file" {
					size, err := BuildLargePhase1Tables()
					if err == nil || size != 0 || !errors.As(err, &pathErr) {
						t.Fatalf("large cache failure lost: size=%d err=%v", size, err)
					}
					data, err := os.ReadFile(cache)
					if err != nil || string(data) != "block" {
						t.Fatalf("blocker changed: %v", err)
					}
				} else {
					entries, err := os.ReadDir(cache)
					if err != nil || len(entries) != 1 || entries[0].Name() != filepath.Base(coordinateCachePath()) {
						t.Fatalf("unexpected cache files: %v, %v", entries, err)
					}
				}
			}
		})
	}
}
