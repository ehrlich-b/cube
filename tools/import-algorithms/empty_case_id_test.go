package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestEmptyCaseIDSerializedImport(t *testing.T) {
	dir := t.TempDir()
	raw := ",unique,Trigger,R,,,ref\n   ,builtin,Trigger,R U R' U',,,ref\n\t,other,Trigger,U,,,ref\n  VALID  ,valid,Trigger,F,,,ref\nVALID,collision,Trigger,F',,,ref\nMERGE,merge,Advanced,F,,,ref\n"
	if err := os.WriteFile(filepath.Join(dir, "input.csv"), []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "database.json")
	cmd := exec.Command("go", "run", "-p", "2", ".", "-input", dir, "-output", out)
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("import: %v\n%s", err, b)
	}
	read := func(name string, v any) {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(b, v); err != nil {
			t.Fatal(err)
		}
	}
	var db []cube.Algorithm
	var rejected []rejected
	var report summary
	read("database.json", &db)
	read("quarantine.json", &rejected)
	read("import-report.json", &report)
	if report.Rows != 6 || report.Imported != 3 || report.Merged != 1 || report.Quarantined != 3 {
		t.Fatalf("report: %+v", report)
	}
	if len(rejected) != 3 {
		t.Fatalf("rejections: %+v", rejected)
	}
	for i, r := range rejected {
		if r.Source != []string{"input.csv:1", "input.csv:2", "input.csv:3"}[i] || !strings.Contains(r.Reason, "empty case ID") || r.Row[0] != []string{"", "   ", "\t"}[i] {
			t.Errorf("rejection: %+v", r)
		}
	}
	byID := map[string]cube.Algorithm{}
	for _, a := range db {
		if strings.TrimSpace(a.CaseID) == "" {
			t.Errorf("empty ID: %+v", a)
		}
		for _, alias := range a.Aliases {
			if strings.TrimSpace(alias) == "" {
				t.Errorf("empty alias: %+v", a)
			}
		}
		byID[a.CaseID] = a
	}
	if len(db) != 7 || byID["VALID"].Moves != "F" || byID["VALID-CSV"].Moves != "F'" || !matches(byID["VALID-CSV"].Aliases, "VALID") || !matches(byID["VALID"].Aliases, "MERGE") || !reflect.DeepEqual(byID["VALID"].Sources, []string{"input.csv:4", "input.csv:6"}) {
		t.Fatalf("unexpected database: %+v", db)
	}
	if !reflect.DeepEqual(byID["TRIG-1"].Sources, []string{"builtin"}) {
		t.Fatalf("rejected row merged into builtin: %+v", byID["TRIG-1"])
	}
}
