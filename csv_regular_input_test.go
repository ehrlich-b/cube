//go:build darwin || linux

package cube_test

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// Exercise the executable independently: the parent never opens the FIFO.
func TestCSVRegularInputCLI(t *testing.T) {
	root := t.TempDir()
	binary := filepath.Join(root, "importer")
	if output, err := exec.Command("go", "build", "-p", "2", "-o", binary, "./tools/import-algorithms").CombinedOutput(); err != nil {
		t.Fatalf("build importer: %v\n%s", err, output)
	}
	for _, kind := range []string{"fifo", "directory", "regular", "symlink", "empty"} {
		t.Run(kind, func(t *testing.T) {
			dir := t.TempDir()
			input := filepath.Join(dir, "input")
			if err := os.Mkdir(input, 0700); err != nil {
				t.Fatal(err)
			}
			csvPath := filepath.Join(input, "selected.csv")
			csvData := []byte("TEST-1,Test,Trigger,R U,description,recognition,reference\n")
			switch kind {
			case "fifo":
				if err := syscall.Mkfifo(csvPath, 0600); err != nil {
					t.Fatal(err)
				}
			case "directory":
				if err := os.Mkdir(csvPath, 0700); err != nil {
					t.Fatal(err)
				}
			case "regular":
				if err := os.WriteFile(csvPath, csvData, 0600); err != nil {
					t.Fatal(err)
				}
			case "symlink":
				target := filepath.Join(dir, "target")
				if err := os.WriteFile(target, csvData, 0600); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(target, csvPath); err != nil {
					t.Fatal(err)
				}
			}
			out := filepath.Join(dir, "output.json")
			outputs := []string{out, filepath.Join(input, "quarantine.json"), filepath.Join(input, "import-report.json")}
			sentinel := []byte("existing output sentinel\n")
			for _, path := range outputs {
				if err := os.WriteFile(path, sentinel, 0600); err != nil {
					t.Fatal(err)
				}
			}
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, binary, "-input", input, "-output", out)
			var stdout, stderr bytes.Buffer
			cmd.Stdout, cmd.Stderr = &stdout, &stderr
			err := cmd.Run()
			if ctx.Err() != nil {
				t.Fatalf("importer exceeded deadline: %v", ctx.Err())
			}
			if kind == "fifo" || kind == "directory" {
				if err == nil || !strings.Contains(stderr.String(), csvPath) || !strings.Contains(stderr.String(), "not a regular file") || stdout.Len() != 0 {
					t.Fatalf("expected contextual refusal: err=%v stdout=%q stderr=%q", err, stdout.String(), stderr.String())
				}
				for _, path := range outputs {
					got, readErr := os.ReadFile(path)
					if readErr != nil || !bytes.Equal(got, sentinel) {
						t.Fatalf("output %s changed: %q, %v", path, got, readErr)
					}
				}
				return
			}
			if err != nil {
				t.Fatalf("import failed: %v stderr=%s", err, stderr.String())
			}
			var report struct{ Files, Rows, Imported int }
			data, err := os.ReadFile(outputs[2])
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(data, &report); err != nil {
				t.Fatal(err)
			}
			want := 1
			if kind == "empty" {
				want = 0
			}
			if report.Files != want || report.Rows != want || report.Imported != want {
				t.Fatalf("unexpected report: %+v", report)
			}
			if kind != "empty" {
				data, err := os.ReadFile(out)
				if err != nil {
					t.Fatal(err)
				}
				if !bytes.Contains(data, []byte("TEST-1")) || !bytes.Contains(data, []byte("selected.csv:1")) {
					t.Fatalf("missing imported record or source: %s", data)
				}
			}
		})
	}
}
