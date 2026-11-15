package cube

import (
	"os"
	"reflect"
	"testing"
	"time"
)

// TestPrepareFourEdgeTables prepares and validates the native four-edge cache.
func TestPrepareFourEdgeTables(t *testing.T) {
	if os.Getenv("CUBE_FOUR_TABLES") != "1" {
		t.Skip("run make four-tables to prepare the cache")
	}
	want := searchEdgePatterns()
	if want == nil {
		t.Fatal("four-edge table generation failed")
	}
	if err := saveEdgePatterns(want); err != nil {
		t.Fatal(err)
	}
	if got := loadEdgePatterns(time.Time{}); !reflect.DeepEqual(got, want) {
		t.Fatal("four-edge cache does not match generated tables")
	}
}
