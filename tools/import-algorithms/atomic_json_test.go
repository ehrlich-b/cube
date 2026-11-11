package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

type failingJSONFile struct {
	jsonTempFile
	writeErr, closeErr error
	short              bool
}

func (f *failingJSONFile) Write(p []byte) (int, error) {
	if f.writeErr != nil {
		return 0, f.writeErr
	}
	if f.short {
		return len(p) - 1, nil
	}
	return f.jsonTempFile.Write(p)
}
func (f *failingJSONFile) Close() error {
	err := f.jsonTempFile.Close()
	if f.closeErr != nil {
		return f.closeErr
	}
	return err
}

func TestAtomicJSONReplacement(t *testing.T) {
	for _, existing := range []bool{true, false} {
		t.Run(map[bool]string{true: "existing", false: "new"}[existing], func(t *testing.T) {
			dir := t.TempDir()
			dest := filepath.Join(dir, "artifact.json")
			if existing {
				if err := os.WriteFile(dest, []byte("sentinel"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			if err := writeJSON(dest, map[string]int{"a": 1}); err != nil {
				t.Fatal(err)
			}
			b, err := os.ReadFile(dest)
			if err != nil || string(b) != "{\n  \"a\": 1\n}\n" {
				t.Fatalf("content %q: %v", b, err)
			}
			info, err := os.Stat(dest)
			if err != nil {
				t.Fatal(err)
			}
			mode := os.FileMode(0644)
			if existing {
				mode = 0600
			}
			if info.Mode().Perm() != mode {
				t.Fatalf("mode %v", info.Mode())
			}
		})
	}
}

func TestAtomicJSONFailures(t *testing.T) {
	injected := errors.New("injected failure")
	for _, failure := range []string{"marshal", "write", "short write", "close", "rename", "symlink"} {
		t.Run(failure, func(t *testing.T) {
			dir := t.TempDir()
			dest := filepath.Join(dir, "artifact.json")
			other := filepath.Join(dir, "unrelated")
			if err := os.WriteFile(dest, []byte("sentinel"), 0600); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(other, []byte("untouched"), 0640); err != nil {
				t.Fatal(err)
			}
			if err := os.Chmod(other, 0640); err != nil {
				t.Fatal(err)
			}
			initial, err := os.Stat(other)
			if err != nil || initial.Mode().Perm() != 0640 {
				t.Fatalf("initial other mode: %v %v", initial, err)
			}
			if failure == "symlink" {
				if err := os.Remove(dest); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(other, dest); err != nil {
					t.Fatal(err)
				}
			}
			before, err := os.ReadDir(dir)
			if err != nil {
				t.Fatal(err)
			}
			var got error
			if failure == "marshal" {
				got = writeJSON(dest, make(chan int))
			} else if failure == "symlink" {
				got = writeJSON(dest, 1)
			} else {
				ops := jsonFileOps{createTemp: func(dir, pattern string) (jsonTempFile, error) {
					f, err := defaultJSONTemp(dir, pattern)
					if err != nil {
						return nil, err
					}
					wrapper := &failingJSONFile{jsonTempFile: f}
					switch failure {
					case "write":
						wrapper.writeErr = injected
					case "short write":
						wrapper.short = true
					case "close":
						wrapper.closeErr = injected
					}
					return wrapper, nil
				}, rename: os.Rename}
				if failure == "rename" {
					ops.rename = func(string, string) error { return injected }
				}
				got = replaceJSON(dest, []byte("new"), ops)
			}
			if got == nil {
				t.Fatal("expected failure")
			}
			if failure == "write" || failure == "close" || failure == "rename" {
				if got != injected {
					t.Fatalf("error = %v", got)
				}
			}
			if failure == "short write" && got != io.ErrShortWrite {
				t.Fatalf("error = %v", got)
			}
			if failure != "symlink" {
				b, err := os.ReadFile(dest)
				if err != nil || string(b) != "sentinel" {
					t.Fatalf("destination %q: %v", b, err)
				}
				info, err := os.Stat(dest)
				if err != nil || info.Mode().Perm() != 0600 {
					t.Fatalf("destination mode: %v %v", info, err)
				}
			} else {
				info, err := os.Lstat(dest)
				if err != nil || info.Mode()&os.ModeSymlink == 0 {
					t.Fatalf("symlink: %v %v", info, err)
				}
			}
			b, err := os.ReadFile(other)
			if err != nil || string(b) != "untouched" {
				t.Fatalf("other %q: %v", b, err)
			}
			info, err := os.Stat(other)
			if err != nil || info.Mode().Perm() != 0640 {
				t.Fatalf("other mode: %v %v", info, err)
			}
			after, err := os.ReadDir(dir)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(before, after) {
				t.Fatalf("directory changed: %v -> %v", before, after)
			}
		})
	}
}
