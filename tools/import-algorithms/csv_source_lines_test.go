package main

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestCSVPhysicalSourceLines(t *testing.T) {
	// Physical lines, including blank lines and CRLF: records start at 1, 4,
	// 5, 7, 9 and 10. The first and fourth records span two lines.
	input := "A,Alpha,Trigger,R U,\"first\r\nsecond\",recognition,ref\r\n\r\n" +
		"B,Beta,Trigger,R U',description,recognition,ref\r\n" +
		"bad,too,few,fields\r\n\r\n" +
		"C,Gamma,Trigger,F U,description,\"first\r\nsecond\",ref\r\n" +
		"D,Delta,Trigger,F U',description,recognition,ref\r\n" +
		"E,Invalid,Trigger,not-a-move,description,recognition,ref\r\n"
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "lines.csv"), []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	db, quarantine, report, err := importFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	if report.Rows != 6 || report.Imported != 4 || report.Quarantined != 2 {
		t.Fatalf("report: %+v", report)
	}
	// Round-trip through the serialized database as independent consumers do.
	data, err := json.Marshal(db)
	if err != nil {
		t.Fatal(err)
	}
	var decoded []cube.Algorithm
	if err := json.Unmarshal(data, &decoded); err != nil {
		t.Fatal(err)
	}
	wants := map[string]struct{ source, moves, description, recognition string }{
		"A": {"lines.csv:1", "R U", "first\nsecond", "recognition"},
		"B": {"lines.csv:4", "R U'", "description", "recognition"},
		"C": {"lines.csv:7", "F U", "description", "first\nsecond"},
		"D": {"lines.csv:9", "F U'", "description", "recognition"},
	}
	for _, a := range decoded {
		if want, ok := wants[a.CaseID]; ok {
			if !reflect.DeepEqual(a.Sources, []string{want.source}) || a.Moves != want.moves || a.Description != want.description || a.Recognition != want.recognition {
				t.Errorf("%s: %+v", a.CaseID, a)
			}
			delete(wants, a.CaseID)
		}
	}
	if len(wants) != 0 {
		t.Errorf("missing records: %v", wants)
	}
	if len(quarantine) != 2 || quarantine[0].Source != "lines.csv:5" || quarantine[1].Source != "lines.csv:10" {
		t.Fatalf("quarantine: %+v", quarantine)
	}
}

func TestCSVParseErrorPhysicalLocation(t *testing.T) {
	dir := t.TempDir()
	input := "A,Alpha,Trigger,R U,\"one\ntwo\",recognition,ref\n\nB,Beta,Trigger,R U,\"unterminated\nfield"
	if err := os.WriteFile(filepath.Join(dir, "bad.csv"), []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	_, _, _, err := importFiles(dir)
	var parseErr *csv.ParseError
	if !errors.As(err, &parseErr) {
		t.Fatalf("expected ParseError, got %v", err)
	}
	if parseErr.StartLine != 4 || parseErr.Line != 5 || !strings.Contains(err.Error(), "bad.csv") {
		t.Fatalf("location: %+v; error: %v", parseErr, err)
	}
}
