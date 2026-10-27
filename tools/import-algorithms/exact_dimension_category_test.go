package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// Both inputs are raw seven-field CSV. The reference uses the already-supported
// suffix form; changing only the category back makes the complete outputs comparable.
const exactDimensionCSV = "TWO,Two,2x2,Rw U,desc,recognition,ref\nFOUR,Four,4x4,3Rw U,desc,recognition,ref\nSUFFIX,Suffix,4x4 OLL,3Rw F,desc,recognition,ref\nTHREE,Three,3x3,R U,desc,recognition,ref\nOTHER,Other,Other,F U,desc,recognition,ref\n"
const suffixDimensionCSV = "TWO,Two,2x2!,Rw U,desc,recognition,ref\nFOUR,Four,4x4!,3Rw U,desc,recognition,ref\nSUFFIX,Suffix,4x4 OLL,3Rw F,desc,recognition,ref\nTHREE,Three,3x3,R U,desc,recognition,ref\nOTHER,Other,Other,F U,desc,recognition,ref\n"

func TestExactDimensionCategoryWholeImport(t *testing.T) {
	importCSV := func(data string) (result struct {
		db     []byte
		report []byte
	}) {
		t.Helper()
		dir := t.TempDir()
		path := filepath.Join(dir, "input.csv")
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		db, rejected, report, err := importFiles(dir)
		if err != nil {
			t.Fatal(err)
		}
		if len(rejected) != 0 {
			t.Fatalf("unexpected rejected rows: %+v", rejected)
		}
		if len(db) != 10 {
			t.Fatalf("got %d algorithms, want 10", len(db))
		}
		for i, want := range []int{2, 4, 4, 3, 3} {
			if db[5+i].Dimension != want {
				t.Errorf("%s dimension = %d, want %d", db[5+i].CaseID, db[5+i].Dimension, want)
			}
		}
		// Use the existing suffix import as an oracle for every field, including
		// the five builtins, relationships, normalized moves, and summary.
		for i := range db {
			db[i].Category = strings.TrimSuffix(db[i].Category, "!")
		}
		if n := report.Categories["2x2!"]; n != 0 {
			delete(report.Categories, "2x2!")
			report.Categories["2x2"] = n
		}
		if n := report.Categories["4x4!"]; n != 0 {
			delete(report.Categories, "4x4!")
			report.Categories["4x4"] = n
		}
		result.db = mustJSON(t, db)
		result.report = mustJSON(t, report)
		again, rejectedAgain, reportAgain, err := importFiles(dir)
		if err != nil || !reflect.DeepEqual(rejected, rejectedAgain) {
			t.Fatalf("repeat import: %v, %+v", err, rejectedAgain)
		}
		for i := range again {
			again[i].Category = strings.TrimSuffix(again[i].Category, "!")
		}
		if n := reportAgain.Categories["2x2!"]; n != 0 {
			delete(reportAgain.Categories, "2x2!")
			reportAgain.Categories["2x2"] = n
		}
		if n := reportAgain.Categories["4x4!"]; n != 0 {
			delete(reportAgain.Categories, "4x4!")
			reportAgain.Categories["4x4"] = n
		}
		if !reflect.DeepEqual(result.db, mustJSON(t, again)) || !reflect.DeepEqual(result.report, mustJSON(t, reportAgain)) {
			t.Fatal("import is not deterministic")
		}
		return
	}
	got, want := importCSV(exactDimensionCSV), importCSV(suffixDimensionCSV)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("exact and suffix imports differ:\ngot %s\nwant %s\ngot report %s\nwant report %s", got.db, want.db, got.report, want.report)
	}
}

func mustJSON(t *testing.T, value any) []byte {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestDimensionCategoryBoundaries(t *testing.T) {
	for _, tc := range []struct {
		category string
		want     int
	}{
		{"1x1", 1}, {"5x5", 5}, {"9x9", 9},
		{"CFOP-4x4", 4}, {" 4x4 ", 4},
		{"4x4!", 4}, {"4x4a", 4}, {"4x4 OLL", 4},
		{"0x0", 3}, {"10x10", 3}, {"2x4", 3}, {"4X4", 3}, {"Other", 3},
	} {
		t.Run(tc.category, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, "input.csv"), []byte("CASE,Name,"+tc.category+",R,desc,recognition,ref\n"), 0600); err != nil {
				t.Fatal(err)
			}
			db, rejected, _, err := importFiles(dir)
			if err != nil || len(rejected) != 0 || len(db) != 6 {
				t.Fatalf("import: %v, rejected %+v, %d algorithms", err, rejected, len(db))
			}
			if got := db[5].Dimension; got != tc.want {
				t.Errorf("dimension = %d, want %d", got, tc.want)
			}
		})
	}
}
