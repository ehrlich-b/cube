package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

type syncTestFile struct {
	*os.File
	index int
	fail  int
	trace *[]string
}

func (f *syncTestFile) Sync() error {
	*f.trace = append(*f.trace, fmt.Sprintf("sync%d", f.index))
	if f.index == f.fail {
		return errSyncTest
	}
	return f.File.Sync()
}

var errSyncTest = errors.New("injected sync failure")

func TestPublicationSyncFailureAndRetry(t *testing.T) {
	for _, existing := range []bool{false, true} {
		for failure := 0; failure < 3; failure++ {
			t.Run(fmt.Sprintf("existing=%t/failure=%d", existing, failure), func(t *testing.T) {
				dir := t.TempDir()
				outputs := make([]publicationOutput, 3)
				for i := range outputs {
					outputs[i] = publicationOutput{filepath.Join(dir, fmt.Sprintf("%d.json", i)), i}
					if existing {
						if err := os.WriteFile(outputs[i].name, []byte(fmt.Sprintf("old%d", i)), 0600); err != nil {
							t.Fatal(err)
						}
					}
				}
				sentinel := filepath.Join(dir, ".unowned-temp")
				if err := os.WriteFile(sentinel, []byte("keep"), 0600); err != nil {
					t.Fatal(err)
				}
				ops := defaultPublicationOps()
				var files []*syncTestFile
				var trace []string
				ops.createTemp = func(dir, pattern string) (jsonTempFile, error) {
					f, err := os.CreateTemp(dir, pattern)
					if err != nil {
						return nil, err
					}
					w := &syncTestFile{File: f, index: len(files), fail: failure, trace: &trace}
					files = append(files, w)
					return w, nil
				}
				ops.rename = func(a, b string) error { trace = append(trace, "rename"); return os.Rename(a, b) }
				ops.link = func(a, b string) error { trace = append(trace, "link"); return os.Link(a, b) }
				if err := publishJSON(outputs, ops); !errors.Is(err, errSyncTest) {
					t.Fatalf("sync error: %v", err)
				}
				for _, event := range trace {
					if event == "rename" || event == "link" {
						t.Fatalf("publication before sync failure: %v", trace)
					}
				}
				for _, f := range files {
					if _, err := f.Write([]byte("x")); !errors.Is(err, os.ErrClosed) {
						t.Fatalf("descriptor still open: %v", err)
					}
					if _, err := os.Stat(f.Name()); !os.IsNotExist(err) {
						t.Fatalf("owned temp remains: %s: %v", f.Name(), err)
					}
				}
				for i, out := range outputs {
					b, err := os.ReadFile(out.name)
					if existing {
						if err != nil || string(b) != fmt.Sprintf("old%d", i) {
							t.Fatalf("original %d: %q %v", i, b, err)
						}
						info, err := os.Stat(out.name)
						if err != nil || info.Mode().Perm() != 0600 {
							t.Fatalf("mode %d: %v %v", i, info, err)
						}
					} else if !os.IsNotExist(err) {
						t.Fatalf("unexpected output %d: %v", i, err)
					}
				}
				if b, err := os.ReadFile(sentinel); err != nil || string(b) != "keep" {
					t.Fatalf("unowned temp: %q %v", b, err)
				}
				if err := publishJSON(outputs, defaultPublicationOps()); err != nil {
					t.Fatalf("retry: %v", err)
				}
				for i, out := range outputs {
					b, err := os.ReadFile(out.name)
					if err != nil || string(b) != fmt.Sprintf("%d\n", i) {
						t.Fatalf("retry %d: %q %v", i, b, err)
					}
					info, err := os.Stat(out.name)
					want := os.FileMode(0644)
					if existing {
						want = 0600
					}
					if err != nil || info.Mode().Perm() != want {
						t.Fatalf("retry mode %d: %v %v", i, info, err)
					}
				}
				entries, err := os.ReadDir(dir)
				if err != nil || len(entries) != 4 {
					t.Fatalf("retry cleanup: %v %v", entries, err)
				}
			})
		}
	}
}

func TestPublicationSyncBeforeRename(t *testing.T) {
	dir := t.TempDir()
	outputs := make([]publicationOutput, 3)
	for i := range outputs {
		outputs[i] = publicationOutput{filepath.Join(dir, fmt.Sprintf("%d.json", i)), i}
		if err := os.WriteFile(outputs[i].name, []byte("old"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	ops := defaultPublicationOps()
	var trace []string
	count := 0
	ops.createTemp = func(dir, pattern string) (jsonTempFile, error) {
		f, err := os.CreateTemp(dir, pattern)
		if err != nil {
			return nil, err
		}
		n := count
		count++
		return &syncTestFile{File: f, index: n, fail: -1, trace: &trace}, nil
	}
	ops.rename = func(a, b string) error { trace = append(trace, "rename"); return os.Rename(a, b) }
	if err := publishJSON(outputs, ops); err != nil {
		t.Fatal(err)
	}
	want := []string{"sync0", "sync1", "sync2", "rename", "rename", "rename"}
	if !reflect.DeepEqual(trace, want) {
		t.Fatalf("trace: %v, want %v", trace, want)
	}
}

func TestReplaceJSONSyncFailureAndRetry(t *testing.T) {
	for _, existing := range []bool{false, true} {
		t.Run(fmt.Sprintf("existing=%t", existing), func(t *testing.T) {
			dir := t.TempDir()
			dest := filepath.Join(dir, "output.json")
			sentinel := filepath.Join(dir, ".unowned-temp")
			if existing {
				if err := os.WriteFile(dest, []byte("old"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.WriteFile(sentinel, []byte("keep"), 0600); err != nil {
				t.Fatal(err)
			}
			var file *syncTestFile
			var trace []string
			ops := jsonFileOps{createTemp: func(dir, pattern string) (jsonTempFile, error) {
				f, err := os.CreateTemp(dir, pattern)
				if err != nil {
					return nil, err
				}
				file = &syncTestFile{File: f, index: 0, fail: 0, trace: &trace}
				return file, nil
			}, rename: func(a, b string) error { trace = append(trace, "rename"); return os.Rename(a, b) }}
			if err := replaceJSON(dest, []byte("new"), ops); !errors.Is(err, errSyncTest) {
				t.Fatalf("sync error: %v", err)
			}
			if !reflect.DeepEqual(trace, []string{"sync0"}) {
				t.Fatalf("trace: %v", trace)
			}
			if _, err := file.Write([]byte("x")); !errors.Is(err, os.ErrClosed) {
				t.Fatalf("descriptor still open: %v", err)
			}
			if _, err := os.Stat(file.Name()); !os.IsNotExist(err) {
				t.Fatalf("owned temp remains: %v", err)
			}
			b, err := os.ReadFile(dest)
			if existing {
				if err != nil || string(b) != "old" {
					t.Fatalf("original: %q %v", b, err)
				}
				info, err := os.Stat(dest)
				if err != nil || info.Mode().Perm() != 0600 {
					t.Fatalf("mode: %v %v", info, err)
				}
			} else if !os.IsNotExist(err) {
				t.Fatalf("unexpected destination: %v", err)
			}
			if b, err := os.ReadFile(sentinel); err != nil || string(b) != "keep" {
				t.Fatalf("unowned temp: %q %v", b, err)
			}
			if err := replaceJSON(dest, []byte("new"), jsonFileOps{defaultJSONTemp, os.Rename}); err != nil {
				t.Fatalf("retry: %v", err)
			}
			b, err = os.ReadFile(dest)
			if err != nil || string(b) != "new" {
				t.Fatalf("retry: %q %v", b, err)
			}
			info, err := os.Stat(dest)
			want := os.FileMode(0644)
			if existing {
				want = 0600
			}
			if err != nil || info.Mode().Perm() != want {
				t.Fatalf("retry mode: %v %v", info, err)
			}
			entries, err := os.ReadDir(dir)
			if err != nil || len(entries) != 2 {
				t.Fatalf("retry cleanup: %v %v", entries, err)
			}
		})
	}
}
