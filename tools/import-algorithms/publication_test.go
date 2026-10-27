package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestPublicationCLIResolvesParentBeforeDotDot(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "importer")
	if output, err := exec.Command("go", "build", "-p", "2", "-o", binary, ".").CombinedOutput(); err != nil {
		t.Fatalf("build importer: %v\n%s", err, output)
	}
	input := filepath.Join(dir, "input")
	real := filepath.Join(dir, "real")
	if err := os.MkdirAll(filepath.Join(real, "subdir"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(input, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(real, "subdir"), filepath.Join(dir, "alias")); err != nil {
		t.Fatal(err)
	}
	rootFile, realFile := filepath.Join(dir, "database.json"), filepath.Join(real, "database.json")
	if err := os.WriteFile(rootFile, []byte("root sentinel"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(realFile, []byte("real sentinel"), 0600); err != nil {
		t.Fatal(err)
	}
	// Do not use filepath.Join here: it would clean the path before the CLI sees it.
	output, err := exec.Command(binary, "-input", input, "-output", dir+"/alias/../database.json").CombinedOutput()
	if err != nil {
		t.Fatalf("importer: %v\n%s", err, output)
	}
	if b, err := os.ReadFile(rootFile); err != nil || string(b) != "root sentinel" {
		t.Fatalf("root destination: %q %v", b, err)
	}
	if b, err := os.ReadFile(realFile); err != nil || string(b) == "real sentinel" {
		t.Fatalf("resolved destination: %q %v", b, err)
	}
}

func TestPublicationCLIResolvesRelativePathFromSymlinkedWorkingDirectory(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "importer")
	if output, err := exec.Command("go", "build", "-p", "2", "-o", binary, ".").CombinedOutput(); err != nil {
		t.Fatalf("build importer: %v\n%s", err, output)
	}
	input, real, alias := filepath.Join(dir, "input"), filepath.Join(dir, "real"), filepath.Join(dir, "alias")
	if err := os.MkdirAll(filepath.Join(real, "subdir"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(input, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(real, "subdir"), alias); err != nil {
		t.Fatal(err)
	}
	rootFile, realFile := filepath.Join(dir, "database.json"), filepath.Join(real, "database.json")
	for name, sentinel := range map[string]string{rootFile: "root sentinel", realFile: "real sentinel"} {
		if err := os.WriteFile(name, []byte(sentinel), 0600); err != nil {
			t.Fatal(err)
		}
	}
	cmd := exec.Command(binary, "-input", input, "-output", "../database.json")
	cmd.Dir = alias
	cmd.Env = append(os.Environ(), "PWD="+alias)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("importer: %v\n%s", err, output)
	}
	if b, err := os.ReadFile(rootFile); err != nil || string(b) != "root sentinel" {
		t.Fatalf("root destination: %q %v", b, err)
	}
	if b, err := os.ReadFile(realFile); err != nil || string(b) == "real sentinel" {
		t.Fatalf("resolved destination: %q %v", b, err)
	}
}

func TestPublicationGeneration(t *testing.T) {
	injected := errors.New("injected")
	for _, existing := range []bool{false, true} {
		for _, kind := range []string{"success", "create", "write", "short", "close", "replace"} {
			for index := 0; index < 3; index++ {
				if kind == "success" && index > 0 {
					continue
				}
				t.Run(fmt.Sprintf("existing=%t/%s/%d", existing, kind, index), func(t *testing.T) {
					dir := t.TempDir()
					outputs := make([]publicationOutput, 3)
					for i := range outputs {
						outputs[i] = publicationOutput{filepath.Join(dir, fmt.Sprintf("%d.json", i)), map[string]int{"generation": i}}
						if existing {
							if err := os.WriteFile(outputs[i].name, []byte(fmt.Sprintf("old%d", i)), os.FileMode(0600)); err != nil {
								t.Fatal(err)
							}
						}
					}
					ops := defaultPublicationOps()
					creates, renames := 0, 0
					ops.createTemp = func(dir, pattern string) (jsonTempFile, error) {
						n := creates
						creates++
						if kind == "create" && n == index {
							return nil, injected
						}
						f, err := defaultJSONTemp(dir, pattern)
						if err != nil {
							return nil, err
						}
						w := &failingJSONFile{jsonTempFile: f}
						if n == index {
							switch kind {
							case "write":
								w.writeErr = injected
							case "short":
								w.short = true
							case "close":
								w.closeErr = injected
							}
						}
						return w, nil
					}
					ops.rename = func(a, b string) error {
						n := renames
						renames++
						if kind == "replace" && n == index {
							return injected
						}
						return os.Rename(a, b)
					}
					err := publishJSON(outputs, ops)
					if (err == nil) != (kind == "success") {
						t.Fatalf("error: %v", err)
					}
					for i, o := range outputs {
						b, e := os.ReadFile(o.name)
						if kind == "success" {
							want := fmt.Sprintf("{\n  \"generation\": %d\n}\n", i)
							if e != nil || string(b) != want {
								t.Fatalf("output %d: %q %v", i, b, e)
							}
						} else if existing {
							if e != nil || string(b) != fmt.Sprintf("old%d", i) {
								t.Fatalf("output %d: %q %v", i, b, e)
							}
						} else if !os.IsNotExist(e) {
							t.Fatalf("output %d exists: %v", i, e)
						}
						if existing {
							info, e := os.Stat(o.name)
							if e != nil || info.Mode().Perm() != os.FileMode(0600) {
								t.Fatalf("mode %d: %v %v", i, info, e)
							}
						}
					}
					entries, e := os.ReadDir(dir)
					if e != nil {
						t.Fatal(e)
					}
					want := 0
					if existing || kind == "success" {
						want = 3
					}
					if len(entries) != want {
						t.Fatalf("leftover files: %v", entries)
					}
				})
			}
		}
	}
}

func TestPublicationRollbackFailureRetainsBackup(t *testing.T) {
	dir := t.TempDir()
	outputs := make([]publicationOutput, 3)
	for i := range outputs {
		outputs[i] = publicationOutput{filepath.Join(dir, fmt.Sprintf("%d.json", i)), i}
		if err := os.WriteFile(outputs[i].name, []byte(fmt.Sprintf("old%d", i)), 0600); err != nil {
			t.Fatal(err)
		}
	}
	original := errors.New("replace failure")
	rollback := errors.New("rollback failure")
	ops := defaultPublicationOps()
	calls := 0
	ops.rename = func(a, b string) error {
		calls++
		if calls == 2 {
			return original
		}
		if calls == 3 {
			return rollback
		}
		return os.Rename(a, b)
	}
	err := publishJSON(outputs, ops)
	if !errors.Is(err, original) || !errors.Is(err, rollback) {
		t.Fatalf("missing errors: %v", err)
	}
	entries, e := os.ReadDir(dir)
	if e != nil {
		t.Fatal(e)
	}
	found := false
	for _, entry := range entries {
		if strings.Contains(entry.Name(), "-backup-") {
			b, e := os.ReadFile(filepath.Join(dir, entry.Name()))
			if e == nil && string(b) == "old0" {
				found = true
				if !strings.Contains(err.Error(), entry.Name()) {
					t.Fatalf("backup path missing: %v", err)
				}
			}
		}
	}
	if !found {
		t.Fatal("prior bytes not recoverable")
	}
}

type chmodFailureFile struct {
	jsonTempFile
	err error
}

func (f *chmodFailureFile) Chmod(mode os.FileMode) error {
	if f.err != nil {
		return f.err
	}
	return f.jsonTempFile.Chmod(mode)
}

func TestPublicationBackupStagingFailures(t *testing.T) {
	injected := errors.New("injected backup staging failure")
	for _, kind := range []string{"chmod", "backup-create", "backup-close", "backup-remove", "backup-link"} {
		for index := 0; index < 3; index++ {
			t.Run(fmt.Sprintf("%s/%d", kind, index), func(t *testing.T) {
				dir := t.TempDir()
				outputs := make([]publicationOutput, 3)
				for i := range outputs {
					outputs[i] = publicationOutput{filepath.Join(dir, fmt.Sprintf("%d.json", i)), i}
					if err := os.WriteFile(outputs[i].name, []byte(fmt.Sprintf("old%d", i)), 0600); err != nil {
						t.Fatal(err)
					}
				}
				ops := defaultPublicationOps()
				creates, removes, links := 0, 0, 0
				ops.createTemp = func(dir, pattern string) (jsonTempFile, error) {
					n := creates
					creates++
					if kind == "backup-create" && n == index+3 {
						return nil, injected
					}
					f, err := defaultJSONTemp(dir, pattern)
					if err != nil {
						return nil, err
					}
					if kind == "backup-close" && n == index+3 {
						return &failingJSONFile{jsonTempFile: f, closeErr: injected}, nil
					}
					if kind == "chmod" && n == index {
						return &chmodFailureFile{jsonTempFile: f, err: injected}, nil
					}
					return f, nil
				}
				ops.remove = func(name string) error {
					n := removes
					removes++
					if kind == "backup-remove" && n == index {
						return injected
					}
					return os.Remove(name)
				}
				ops.link = func(a, b string) error {
					n := links
					links++
					if kind == "backup-link" && n == index {
						return injected
					}
					return os.Link(a, b)
				}
				if err := publishJSON(outputs, ops); !errors.Is(err, injected) {
					t.Fatalf("expected injected error, got %v", err)
				}
				for i, output := range outputs {
					b, err := os.ReadFile(output.name)
					if err != nil || string(b) != fmt.Sprintf("old%d", i) {
						t.Fatalf("output %d: %q %v", i, b, err)
					}
					info, err := os.Stat(output.name)
					if err != nil || info.Mode().Perm() != 0600 {
						t.Fatalf("mode %d: %v %v", i, info, err)
					}
				}
				entries, err := os.ReadDir(dir)
				if err != nil || len(entries) != 3 {
					t.Fatalf("leftover files: %v %v", entries, err)
				}
				if err := publishJSON(outputs, defaultPublicationOps()); err != nil {
					t.Fatalf("retry: %v", err)
				}
				for i, output := range outputs {
					b, err := os.ReadFile(output.name)
					if err != nil || string(b) != fmt.Sprintf("%d\n", i) {
						t.Fatalf("retry output %d: %q %v", i, b, err)
					}
					info, err := os.Stat(output.name)
					if err != nil || info.Mode().Perm() != 0600 {
						t.Fatalf("retry mode %d: %v %v", i, info, err)
					}
				}
				entries, err = os.ReadDir(dir)
				if err != nil || len(entries) != 3 {
					t.Fatalf("retry leftover files: %v %v", entries, err)
				}
			})
		}
	}
}

func TestPublicationRejectsSymlinkedParentAlias(t *testing.T) {
	dir := t.TempDir()
	realDir := filepath.Join(dir, "real")
	if err := os.Mkdir(realDir, 0700); err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(dir, "alias")
	if err := os.Symlink(realDir, alias); err != nil {
		t.Fatal(err)
	}
	name := filepath.Join(realDir, "output.json")
	if err := os.WriteFile(name, []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	outputs := []publicationOutput{{name, 1}, {filepath.Join(alias, "output.json"), 2}}
	if err := publishJSON(outputs, defaultPublicationOps()); err == nil {
		t.Fatal("expected duplicate destination error")
	}
	b, err := os.ReadFile(name)
	if err != nil || string(b) != "old" {
		t.Fatalf("original output: %q %v", b, err)
	}
	entries, err := os.ReadDir(realDir)
	if err != nil || len(entries) != 1 {
		t.Fatalf("leftover files: %v %v", entries, err)
	}
}
