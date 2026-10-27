package main

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestInvalidUTF8CSVQuarantinedBeforeImport(t *testing.T) {
	dir := t.TempDir()
	var input bytes.Buffer
	writer := csv.NewWriter(&input)
	fields := []string{"case ID", "name", "category", "moves", "description", "recognition", "reference"}
	for i := range fields {
		row := []string{fmt.Sprintf("BAD-%d", i), fmt.Sprintf("Bad name %d", i), "Trigger", "R U", "description", "recognition", "reference"}
		row[i] += string([]byte{0xff})
		if err := writer.Write(row); err != nil {
			t.Fatal(err)
		}
	}
	good := []string{"GOOD", "Unicode", "Trigger", "F U", "combining e\u0301", "astral 🚀", "référence"}
	if err := writer.Write(good); err != nil {
		t.Fatal(err)
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "utf8.csv"), input.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}

	db, quarantine, report, err := importFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	if report.Rows != 8 || report.Imported != 1 || report.Quarantined != 7 || report.Merged != 0 {
		t.Fatalf("unexpected report: %+v", report)
	}
	if len(quarantine) != len(fields) {
		t.Fatalf("quarantine: %+v", quarantine)
	}
	for i, q := range quarantine {
		if q.Source != fmt.Sprintf("utf8.csv:%d", i+1) || !strings.Contains(q.Reason, fmt.Sprintf("field %d (%s)", i+1, fields[i])) || !strings.Contains(q.Row[i], string([]byte{0xff})) {
			t.Errorf("quarantine %d: %+v", i, q)
		}
	}
	out := filepath.Join(dir, "database.json")
	if err := writeJSON(out, db); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	var decoded []cube.Algorithm
	if err := json.Unmarshal(data, &decoded); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(data, []byte(`\ufffd`)) || bytes.Contains(data, []byte("�")) || bytes.Contains(data, []byte("BAD-")) || bytes.Contains(data, []byte("Bad name")) {
		t.Fatalf("malformed row reached serialized database: %s", data)
	}
	var found bool
	for _, a := range decoded {
		if a.CaseID == "GOOD" {
			found = true
			if a.Description != good[4] || a.Recognition != good[5] || len(a.References) != 1 || a.References[0] != good[6] {
				t.Errorf("valid Unicode changed: %+v", a)
			}
		}
	}
	if !found {
		t.Fatal("valid row missing")
	}
	// Diagnostics retain the raw invalid byte in memory, but JSON may replace it.
	qdata, err := json.Marshal(quarantine)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(qdata, []byte(`\ufffd`)) && !bytes.Contains(qdata, []byte("�")) {
		t.Fatal("expected JSON replacement in quarantine diagnostics")
	}
}
