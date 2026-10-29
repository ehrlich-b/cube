package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestReplaceJSONSpecialTargets(t *testing.T) {
	for _, kind := range []string{"fifo", "directory", "dangling symlink", "valid symlink"} {
		t.Run(kind, func(t *testing.T) {
			dir := t.TempDir()
			dest := filepath.Join(dir, "output.json")
			target := filepath.Join(dir, "target")
			switch kind {
			case "fifo":
				if runtime.GOOS == "windows" {
					t.Skip("FIFOs are not supported on Windows")
				}
				if err := makeFIFO(dest); err != nil {
					t.Fatal(err)
				}
			case "directory":
				if err := os.Mkdir(dest, 0700); err != nil {
					t.Fatal(err)
				}
			case "valid symlink":
				if err := os.WriteFile(target, []byte("target"), 0600); err != nil {
					t.Fatal(err)
				}
				fallthrough
			case "dangling symlink":
				if err := os.Symlink(target, dest); err != nil {
					if runtime.GOOS == "windows" {
						t.Skipf("creating symlinks requires Windows privileges: %v", err)
					}
					t.Fatal(err)
				}
			}
			before, err := os.Lstat(dest)
			if err != nil {
				t.Fatal(err)
			}
			created := 0
			ops := jsonFileOps{createTemp: func(dir, pattern string) (jsonTempFile, error) { created++; return defaultJSONTemp(dir, pattern) }, rename: os.Rename}
			err = replaceJSON(dest, []byte("new"), ops)
			if err == nil {
				t.Errorf("expected refusal for %s", kind)
			}
			if strings.Contains(kind, "symlink") && (err == nil || !strings.Contains(err.Error(), "refusing to replace symlink")) {
				t.Errorf("symlink error: %v", err)
			}
			if created != 0 {
				t.Errorf("created %d scratch files before refusal", created)
			}
			after, err := os.Lstat(dest)
			if err != nil {
				t.Fatal(err)
			}
			if !os.SameFile(before, after) || before.Mode() != after.Mode() {
				t.Errorf("destination changed: %v -> %v", before.Mode(), after.Mode())
			}
			entries, err := os.ReadDir(dir)
			if err != nil {
				t.Fatal(err)
			}
			expected := 1
			if kind == "valid symlink" {
				expected++
			}
			if len(entries) != expected {
				t.Errorf("unexpected directory entries: %v", entries)
			}
			if kind == "valid symlink" {
				b, err := os.ReadFile(target)
				if err != nil || string(b) != "target" {
					t.Errorf("target = %q, %v", b, err)
				}
			}
			if err := os.Remove(dest); err != nil {
				t.Fatal(err)
			}
			if err := replaceJSON(dest, []byte("retry"), ops); err != nil {
				t.Fatal(err)
			}
			b, err := os.ReadFile(dest)
			if err != nil || string(b) != "retry" {
				t.Fatalf("retry = %q, %v", b, err)
			}
		})
	}
}

func TestReplaceJSONRegularAndMissing(t *testing.T) {
	for _, existing := range []bool{false, true} {
		t.Run(map[bool]string{false: "missing", true: "regular"}[existing], func(t *testing.T) {
			dest := filepath.Join(t.TempDir(), "output.json")
			if existing {
				if err := os.WriteFile(dest, []byte("old"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			if err := replaceJSON(dest, []byte("new"), jsonFileOps{createTemp: defaultJSONTemp, rename: os.Rename}); err != nil {
				t.Fatal(err)
			}
			b, err := os.ReadFile(dest)
			if err != nil || string(b) != "new" {
				t.Fatalf("content = %q, %v", b, err)
			}
			info, err := os.Stat(dest)
			if err != nil {
				t.Fatal(err)
			}
			mode := os.FileMode(0644)
			if existing {
				mode = 0600
			}
			if info.Mode() != mode {
				t.Errorf("mode = %v, want %v", info.Mode(), mode)
			}
		})
	}
}
