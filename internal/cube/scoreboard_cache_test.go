package cube

import (
	"os"
	"testing"
	"time"
)

// Exercise the same validators as the solver, without ever constructing tables.
func TestScoreboardOptimalCaches(t *testing.T) {
	if os.Getenv("CUBE_CACHE_ONLY") != "1" {
		t.Skip("cache probe")
	}
	tables := solverTables()
	if searchEdgePatternsLimit(time.Time{}) == nil || optimalPatternTables(tables, time.Time{}) == nil || optimalPhase1Tables(tables, time.Time{}) == nil {
		t.Fatal("optimal caches missing or invalid")
	}
}

func TestScoreboardCacheOnlyRejectsEmpty(t *testing.T) {
	t.Setenv("CUBE_CACHE_DIR", t.TempDir())
	t.Setenv("CUBE_CACHE_ONLY", "1")
	for _, name := range []string{"edges-v1.bin", "optimal-v1.bin", "optimal-phase1-sorted-sym16-cap11-v1.bin"} {
		if err := os.WriteFile(tableCachePath(name), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	oldEdges, oldOptimal, oldPhase1 := edgeDB, optimalDB, optimalPhase1DB.Load()
	defer func() { edgeDB = oldEdges; optimalDB = oldOptimal; optimalPhase1DB.Store(oldPhase1) }()
	edgeDB = nil
	optimalDB = nil
	optimalPhase1DB.Store(nil)
	tables := solverTables()
	if searchEdgePatternsLimit(time.Time{}) != nil || optimalPatternTables(tables, time.Time{}) != nil || optimalPhase1Tables(tables, time.Time{}) != nil {
		t.Fatal("accepted invalid cache")
	}
}
