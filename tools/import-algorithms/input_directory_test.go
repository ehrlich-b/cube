package main

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"syscall"
	"testing"
)

func TestInputDirectoryValidation(t *testing.T) {
	root := t.TempDir()
	missing := filepath.Join(root, "missing")
	file := filepath.Join(root, "input.csv")
	if err := os.WriteFile(file, []byte("unchanged"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, path string
		want       error
	}{{"missing", missing, os.ErrNotExist}, {"file", file, syscall.ENOTDIR}} {
		t.Run(tc.name, func(t *testing.T) {
			db, rejected, report, err := importFiles(tc.path)
			var pathErr *os.PathError
			if !errors.Is(err, tc.want) || !errors.As(err, &pathErr) || pathErr.Path != tc.path {
				t.Fatalf("expected wrapped path error for %q: %v", tc.path, err)
			}
			if db != nil || rejected != nil || !reflect.DeepEqual(report, summary{}) {
				t.Fatalf("invalid input produced results: %v %v %+v", db, rejected, report)
			}
		})
	}
	if got, err := os.ReadFile(file); err != nil || string(got) != "unchanged" {
		t.Fatalf("input file changed: %q, %v", got, err)
	}
}

func TestInputDirectoryEmptyAndCSV(t *testing.T) {
	empty := t.TempDir()
	builtins, rejected, report, err := importFiles(empty)
	if err != nil || len(builtins) != 5 || len(rejected) != 0 || report.Files != 0 || report.Rows != 0 {
		t.Fatalf("empty directory: %d builtins, %v, %+v, %v", len(builtins), rejected, report, err)
	}
	for _, a := range builtins {
		if !reflect.DeepEqual(a.Sources, []string{"builtin"}) {
			t.Fatalf("unexpected builtin source: %+v", a)
		}
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "valid.csv"), []byte("TEST-1,Test,Trigger,R U,description,recognition,reference\n"), 0600); err != nil {
		t.Fatal(err)
	}
	db, rejected, report, err := importFiles(dir)
	if err != nil || len(db) != 6 || len(rejected) != 0 || report.Files != 1 || report.Rows != 1 || report.Imported != 1 || db[5].CaseID != "TEST-1" {
		t.Fatalf("CSV directory: %d algorithms, %v, %+v, %v", len(db), rejected, report, err)
	}
	if !reflect.DeepEqual(db[:5], builtins) {
		t.Fatal("CSV import changed builtins")
	}
}

func TestCLIInvalidInputPreservesOutput(t *testing.T) {
	root := t.TempDir()
	binary := filepath.Join(root, "import-algorithms")
	if output, err := exec.Command("go", "build", "-p", "2", "-o", binary, ".").CombinedOutput(); err != nil {
		t.Fatalf("build importer: %v\n%s", err, output)
	}
	inputFile := filepath.Join(root, "input")
	if err := os.WriteFile(inputFile, []byte("input bytes"), 0600); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(root, "output.json")
	original := []byte("existing output bytes\n")
	for _, input := range []string{filepath.Join(root, "missing"), inputFile} {
		if err := os.WriteFile(out, original, 0600); err != nil {
			t.Fatal(err)
		}
		var stdout, stderr bytes.Buffer
		cmd := exec.Command(binary, "-input", input, "-output", out)
		cmd.Stdout, cmd.Stderr = &stdout, &stderr
		if err := cmd.Run(); err == nil || !strings.Contains(stderr.String(), input) || stdout.Len() != 0 {
			t.Fatalf("invalid input %q: err=%v stdout=%q stderr=%q", input, err, stdout.String(), stderr.String())
		}
		if got, err := os.ReadFile(out); err != nil || !bytes.Equal(got, original) {
			t.Fatalf("output changed: %q, %v", got, err)
		}
	}
	if got, err := os.ReadFile(inputFile); err != nil || string(got) != "input bytes" {
		t.Fatalf("input changed: %q, %v", got, err)
	}
}
