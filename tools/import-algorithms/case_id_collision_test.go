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
