package main

import (
	"encoding/csv"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestImportCaseIDCollisions(t *testing.T) {
	dir := t.TempDir()
	files := []struct {
		name string
		rows [][]string
	}{
		{"a.csv", [][]string{
			{"CASE-CSV", "reserved", "Trigger", "F", "", "", "first"},
			{"CASE", "first", "Trigger", "R", "", "", "first"},
			{"CASE", "second", "Trigger", "R'", "", "", "second"},
			{"CASE", "third", "Trigger", "U", "", "", "third"},
		}},
		{"b.csv", [][]string{
			{"CASE-CSV", "fourth", "Trigger", "U'", "", "", "fourth"},
			{"OLL-27", "builtin collision", "Trigger", "F'", "", "", "builtin collision"},
			{"MERGE", "same moves", "Advanced", "(R)", "", "", "merge"},
		}},
	}
	for _, f := range files {
		file, err := os.Create(filepath.Join(dir, f.name))
		if err != nil {
			t.Fatal(err)
		}
		w := csv.NewWriter(file)
		w.WriteAll(f.rows)
		if err := w.Error(); err != nil {
			t.Fatal(err)
		}
		if err := file.Close(); err != nil {
			t.Fatal(err)
		}
	}
	db, rejected, report, err := importFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(rejected) != 0 || report.Imported != 7 || report.Merged != 1 {
		t.Fatalf("unexpected accounting: %+v, rejected: %+v", report, rejected)
	}
	byID := map[string]cube.Algorithm{}
	for _, a := range db {
		if _, exists := byID[a.CaseID]; exists {
			t.Fatalf("duplicate ID %q", a.CaseID)
		}
		byID[a.CaseID] = a
	}
	for _, want := range []struct{ id, moves, alias, source string }{
		{"CASE-CSV", "F", "", "a.csv:1"}, {"CASE", "R", "MERGE", "a.csv:2"},
		{"CASE-CSV-CSV", "R'", "CASE", "a.csv:3"}, {"CASE-CSV-CSV-CSV", "U", "CASE", "a.csv:4"},
		{"CASE-CSV-CSV-CSV-CSV", "U'", "CASE-CSV", "b.csv:1"}, {"OLL-27-CSV", "F'", "OLL-27", "b.csv:2"},
	} {
		a, ok := byID[want.id]
		if !ok || a.Moves != want.moves || (want.alias != "" && !matches(a.Aliases, want.alias)) || !matches(a.Sources, want.source) {
			t.Errorf("%s: got %+v", want.id, a)
		}
	}
	merged := byID["CASE"]
	if !reflect.DeepEqual(merged.Sources, []string{"a.csv:2", "b.csv:3"}) || !matches(merged.Aliases, "same moves") || !matches(merged.References, "merge") || !merged.HasCategory("Advanced") {
		t.Errorf("merge lost metadata: %+v", merged)
	}
	for _, a := range db {
		moves, _ := cube.ParseMoves(a.Moves)
		for _, rel := range []struct {
			id    string
			moves []cube.Move
		}{{a.InverseID, inverse(moves)}, {a.Mirror, mirror(moves)}} {
			if rel.id == "" {
				continue
			}
			other, ok := byID[rel.id]
			if !ok {
				t.Fatalf("%s references missing %s", a.CaseID, rel.id)
			}
			otherMoves, _ := cube.ParseMoves(other.Moves)
			if signature(a.Dimension, rel.moves) != signature(other.Dimension, otherMoves) {
				t.Fatalf("%s has incorrect relationship %s", a.CaseID, rel.id)
			}
		}
	}
	again, rejectedAgain, reportAgain, err := importFiles(dir)
	if err != nil || !reflect.DeepEqual(db, again) || !reflect.DeepEqual(rejected, rejectedAgain) || !reflect.DeepEqual(report, reportAgain) {
		t.Fatalf("nondeterministic rerun: %v", err)
	}
}

func TestImportPhysicalCaseIDCollisions(t *testing.T) {
	dir := t.TempDir()
	file, err := os.Create(filepath.Join(dir, "physical.csv"))
	if err != nil {
		t.Fatal(err)
	}
	w := csv.NewWriter(file)
	rows := [][]string{}
	for _, tc := range []struct{ id, category, moves string }{
		{"OLL-27", "OLL", "R U R' U R U2 R'"},
		{"PLL-T", "PLL", "R U R' U' R' F R2 U' R' U' R U R' F'"},
		{"F2L-1", "F2L", "U R U' R'"},
	} {
		for i, suffix := range []string{"", " U", " U2", " U'"} {
			id := tc.id
			if i == 3 {
				id += "-CSV"
			}
			rows = append(rows, []string{id, "alternative", tc.category, tc.moves + suffix, "", "", ""})
		}
	}
	w.WriteAll(rows)
	if err := w.Error(); err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	db, rejected, report, err := importFiles(dir)
	if err != nil || len(rejected) != 0 {
		t.Fatalf("import: %v; rejected: %+v", err, rejected)
	}
	if report.Imported != len(rows) || report.Merged != 2 {
		t.Fatalf("accounting: %+v", report)
	}
	ids := map[string]bool{}
	for _, a := range db {
		if ids[a.CaseID] {
			t.Fatalf("duplicate ID %s", a.CaseID)
		}
		ids[a.CaseID] = true
	}
	for _, id := range []string{"OLL-27-CSV-CSV", "PLL-T-CSV-CSV", "F2L-1-CSV-CSV"} {
		if !ids[id] {
			t.Errorf("missing %s", id)
		}
	}
	for _, a := range db {
		if a.InverseID != "" && !ids[a.InverseID] || a.Mirror != "" && !ids[a.Mirror] {
			t.Errorf("invalid relationship: %+v", a)
		}
		if a.CaseID == "OLL-27-CSV-CSV-CSV" && !matches(a.Aliases, "OLL-27-CSV") {
			t.Errorf("missing requested alias: %+v", a)
		}
	}
	again, rejectedAgain, reportAgain, err := importFiles(dir)
	if err != nil || !reflect.DeepEqual(db, again) || !reflect.DeepEqual(rejected, rejectedAgain) || !reflect.DeepEqual(report, reportAgain) {
		t.Fatalf("nondeterministic rerun: %v", err)
	}
}

func TestImportRejectsInvalidSuffixedPhysicalCases(t *testing.T) {
	dir := t.TempDir()
	file, err := os.Create(filepath.Join(dir, "invalid.csv"))
	if err != nil {
		t.Fatal(err)
	}
	w := csv.NewWriter(file)
	w.WriteAll([][]string{
		{"OLL-27-CSV-CSV", "wrong case", "OLL", "R U2 R' U' R U' R'", "", "", ""},
		{"PLL-T-CSV-CSV", "wrong case", "PLL", "U", "", "", ""},
		{"F2L-99-CSV-CSV", "unknown case", "F2L", "U R U' R'", "", "", ""},
	})
	if err := w.Error(); err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	_, rejected, report, err := importFiles(dir)
	if err != nil || len(rejected) != 3 || report.Imported != 0 {
		t.Fatalf("invalid cases accepted: report=%+v rejected=%+v err=%v", report, rejected, err)
	}
}
