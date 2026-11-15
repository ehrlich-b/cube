package main

import (
	"bytes"
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func makeFIFO(path string) error {
	return exec.Command("mkfifo", "-m", "600", path).Run()
}

// Run the replacement in a subprocess: an accidentally blocking open must not
// hang the parent test, even when there is no FIFO writer.
func TestOpenedCSVReplacement(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("FIFOs are not supported on Windows")
	}
	if os.Getenv("CSV_REPLACEMENT_CHILD") == "1" {
		dir := t.TempDir()
		path := filepath.Join(dir, "input.csv")
		if err := os.WriteFile(path, []byte("valid"), 0600); err != nil {
			t.Fatal(err)
		}
		file, err := openCSV(path, func() error {
			if err := os.Remove(path); err != nil {
				return err
			}
			return makeFIFO(path)
		})
		if err == nil || file != nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("replacement: file=%v err=%v", file, err)
		}
		// The only live reference to the FIFO should have been closed on rejection.
		// Linux exposes descriptor targets through procfs. Other platforms need
		// not mount procfs, so the rejection test remains portable without it.
		if runtime.GOOS == "linux" {
			entries, err := os.ReadDir("/proc/self/fd")
			if err != nil {
				t.Fatal(err)
			}
			for _, entry := range entries {
				target, err := os.Readlink(filepath.Join("/proc/self/fd", entry.Name()))
				if err == nil && target == path {
					t.Fatal("rejected descriptor remains open")
				}
			}
		}

		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestOpenedCSVReplacement$")
	cmd.Env = append(os.Environ(), "CSV_REPLACEMENT_CHILD=1")
	output, err := cmd.CombinedOutput()
	if ctx.Err() != nil || err != nil {
		t.Fatalf("replacement child: %v, context %v\n%s", err, ctx.Err(), output)
	}
}

func TestCSVSpecialInputsAndRetry(t *testing.T) {
	root := t.TempDir()
	binary := filepath.Join(root, "importer")
	if output, err := exec.Command("go", "build", "-p", "2", "-o", binary, ".").CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, output)
	}
	valid := []byte("TEST-1,Test,Trigger,R U,description,recognition,reference\nBAD,Bad,OLL,R,description,recognition,reference\n")
	run := func(dir string, wantSuccess bool) {
		t.Helper()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		output, err := exec.CommandContext(ctx, binary, "-input", dir, "-output", filepath.Join(dir, "database.json")).CombinedOutput()
		if ctx.Err() != nil || (err == nil) != wantSuccess {
			t.Fatalf("run %s: %v context=%v output=%s", dir, err, ctx.Err(), output)
		}
	}
	names := []string{"database.json", "quarantine.json", "import-report.json"}
	sentinel := []byte("unchanged sentinel\n")
	for _, kind := range []string{"fifo", "symlink-fifo", "directory", "socket"} {
		t.Run(kind, func(t *testing.T) {
			if runtime.GOOS == "windows" && kind != "directory" {
				t.Skip("Unix special files are not supported on Windows")
			}
			dir := t.TempDir()
			path := filepath.Join(dir, "input.csv")
			var listener net.Listener
			switch kind {
			case "fifo":
				if err := makeFIFO(path); err != nil {
					t.Fatal(err)
				}
			case "symlink-fifo":
				target := filepath.Join(dir, "pipe")
				if err := makeFIFO(target); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(target, path); err != nil {
					t.Fatal(err)
				}
			case "directory":
				if err := os.Mkdir(path, 0700); err != nil {
					t.Fatal(err)
				}
			case "socket":
				var err error
				// Unix socket addresses have a small platform-specific length limit.
				// Bind relative to the fixture directory, then restore the cwd.
				cwd, err := os.Getwd()
				if err != nil {
					t.Fatal(err)
				}
				if err := os.Chdir(dir); err != nil {
					t.Fatal(err)
				}
				listener, err = net.Listen("unix", "input.csv")
				if restoreErr := os.Chdir(cwd); restoreErr != nil {
					t.Fatal(restoreErr)
				}
				if err != nil {
					t.Fatal(err)
				}
				listener.(*net.UnixListener).SetUnlinkOnClose(false)
				defer listener.Close()
			}
			for _, name := range names {
				if err := os.WriteFile(filepath.Join(dir, name), sentinel, 0600); err != nil {
					t.Fatal(err)
				}
			}
			run(dir, false)
			for _, name := range names {
				got, err := os.ReadFile(filepath.Join(dir, name))
				if err != nil || !bytes.Equal(got, sentinel) {
					t.Fatalf("%s changed: %q, %v", name, got, err)
				}
			}
			if kind == "socket" {
				listener.Close()
			}
			if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, valid, 0600); err != nil {
				t.Fatal(err)
			}
			run(dir, true)
		})
	}
	// Identical basenames preserve provenance while comparing all published bytes.
	outputs := make([][][]byte, 2)
	for i, linked := range []bool{false, true} {
		dir := filepath.Join(root, fmt.Sprintf("valid%d", i))
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(dir, "input.csv")
		if linked {
			target := filepath.Join(root, "target")
			if err := os.WriteFile(target, valid, 0600); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(target, path); err != nil {
				if runtime.GOOS == "windows" {
					t.Skipf("creating symlinks requires Windows privileges: %v", err)
				}
				t.Fatal(err)
			}
		} else if err := os.WriteFile(path, valid, 0600); err != nil {
			t.Fatal(err)
		}
		run(dir, true)
		for _, name := range names {
			b, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				t.Fatal(err)
			}
			outputs[i] = append(outputs[i], b)
		}
	}
	for i, name := range names {
		if !bytes.Equal(outputs[0][i], outputs[1][i]) {
			t.Fatalf("regular and symlink %s differ", name)
		}
	}
}
