package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestImportWriteJSONErrorAndBytes(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "record.json")
	if err := writeJSON(path, map[string]int{"count": 2}); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(got, []byte("{\n  \"count\": 2\n}\n")) {
		t.Fatalf("serialized bytes %q error %v", got, err)
	}
	sentinel := []byte("preserve me\n")
	if err := os.WriteFile(path, sentinel, 0600); err != nil {
		t.Fatal(err)
	}
	if err := writeJSON(path, make(chan int)); err == nil {
		t.Fatal("unsupported value accepted")
	}
	got, err = os.ReadFile(path)
	if err != nil || !bytes.Equal(got, sentinel) {
		t.Fatalf("encoding failure clobbered file: %q %v", got, err)
	}
	if err := writeJSON(filepath.Join(dir, "missing", "record.json"), true); err == nil {
		t.Fatal("missing parent write succeeded")
	}
	if err := writeJSON(dir, true); err == nil {
		t.Fatal("directory write succeeded")
	}
}
