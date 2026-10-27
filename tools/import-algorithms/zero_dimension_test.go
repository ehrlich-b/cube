package main

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestNonpositiveDimensionRejected(t *testing.T) {
	for _, dimension := range []int{0, -1} {
		a := cube.Algorithm{Dimension: dimension, Moves: "R"}
		if err := prepare(&a); err == nil || !strings.Contains(err.Error(), "unsupported dimension") {
			t.Fatalf("dimension %d: %v", dimension, err)
		}
	}
}

func TestZeroDimensionCSVQuarantine(t *testing.T) {
	dir := t.TempDir()
	control := t.TempDir()
	valid := "THREE,Three,CFOP-Trigger,R,desc,recognition,ref\nFOUR,Four,4x4-Test,R,desc,recognition,ref\nFIVE,Five,5x5-Test,R,desc,recognition,ref\nSIX,Six,6x6-Test,R,desc,recognition,ref\n"
	bad := "ZERO,Zero,0x0-Test,R,desc,recognition,ref\n"
	for path, data := range map[string]string{filepath.Join(dir, "raw.csv"): bad + valid, filepath.Join(control, "raw.csv"): valid} {
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	db, rejected, report, err := importFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	baseline, _, baseReport, err := importFiles(control)
	if err != nil {
		t.Fatal(err)
	}
	if len(rejected) != 1 || rejected[0].Source != "raw.csv:1" || !strings.Contains(rejected[0].Reason, "unsupported dimension 0") || len(rejected[0].Row) != 7 {
		t.Fatalf("quarantine: %+v", rejected)
	}
	if report.Files != 1 || report.Rows != 5 || report.Imported != 4 || report.Quarantined != 1 || baseReport.Rows != 4 || baseReport.Imported != 4 {
		t.Fatalf("accounting: %+v; control: %+v", report, baseReport)
	}
	// The source line numbers shift by one; every other output field stays unchanged.
	for i := range db {
		for j, source := range db[i].Sources {
			if strings.HasPrefix(source, "raw.csv:") {
				db[i].Sources[j] = baseline[i].Sources[j]
			}
		}
	}
	if !reflect.DeepEqual(db, baseline) {
		t.Fatal("zero row changed the control database")
	}
	if db[5].Category != "Trigger" || db[6].Dimension != 4 || db[7].Dimension != 5 || db[8].Dimension != 6 {
		t.Fatalf("control categories or dimensions changed: %+v", db[5:])
	}
}
