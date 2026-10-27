package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

type publicationOutput struct {
	name  string
	value any
}
type publicationOps struct {
	createTemp func(string, string) (jsonTempFile, error)
	rename     func(string, string) error
	link       func(string, string) error
	remove     func(string) error
}

func defaultPublicationOps() publicationOps {
	return publicationOps{defaultJSONTemp, os.Rename, os.Link, os.Remove}
}

type stagedOutput struct {
	name, staged, backup string
	existed, replaced    bool
}

// publishJSON stages the complete generation before changing any destination.
// Backups are hard links in the destination directory, so a failed rollback
// leaves the original inode available at the path included in the error.
func publishJSON(outputs []publicationOutput, ops publicationOps) (result error) {
	staged := make([]stagedOutput, 0, len(outputs))
	defer func() {
		for _, s := range staged {
			if s.staged != "" {
				_ = ops.remove(s.staged)
			}
			if s.backup != "" && !s.replaced {
				_ = ops.remove(s.backup)
			}
		}
	}()
	seen := map[string]bool{}
	for _, out := range outputs {
		// Split without cleaning: a .. after a symlink refers to the parent
		// of its target, not the parent of the symlink itself.
		dir, base := filepath.Split(out.name)
		if dir == "" {
			dir = "."
		}
		if !filepath.IsAbs(dir) {
			cwd, err := os.Getwd()
			if err != nil {
				return err
			}
			cwd, err = filepath.EvalSymlinks(cwd)
			if err != nil {
				return err
			}
			// Preserve the relative components until symlinks are resolved.
			dir = cwd + string(os.PathSeparator) + dir
		}
		parent, err := filepath.EvalSymlinks(dir)
		if err != nil {
			return err
		}
		parent, err = filepath.Abs(parent)
		if err != nil {
			return err
		}
		name := filepath.Join(parent, base)
		if seen[name] {
			return fmt.Errorf("duplicate output %s", name)
		}
		seen[name] = true
		data, err := json.MarshalIndent(out.value, "", "  ")
		if err != nil {
			return err
		}
		data = append(data, '\n')
		mode := os.FileMode(0644)
		info, err := os.Lstat(name)
		exists := err == nil
		if exists {
			if info.Mode()&os.ModeSymlink != 0 {
				return fmt.Errorf("refusing to replace symlink %s", name)
			}
			if !info.Mode().IsRegular() {
				return fmt.Errorf("refusing to replace non-regular file %s", name)
			}
			mode = info.Mode() & (os.ModePerm | os.ModeSetuid | os.ModeSetgid | os.ModeSticky)
		} else if !os.IsNotExist(err) {
			return err
		}
		f, err := ops.createTemp(filepath.Dir(name), "."+filepath.Base(name)+"-*")
		if err != nil {
			return err
		}
		staged = append(staged, stagedOutput{name: name, staged: f.Name(), existed: exists})
		n, err := f.Write(data)
		if err == nil && n != len(data) {
			err = io.ErrShortWrite
		}
		if err != nil {
			_ = f.Close()
			return err
		}
		if err = f.Chmod(mode); err != nil {
			_ = f.Close()
			return err
		}
		if err = f.Sync(); err != nil {
			_ = f.Close()
			return err
		}
		if err = f.Close(); err != nil {
			return err
		}
	}
	// Create all backup links before replacing any destination.
	for i := range staged {
		s := &staged[i]
		if !s.existed {
			continue
		}
		f, err := ops.createTemp(filepath.Dir(s.name), "."+filepath.Base(s.name)+"-backup-*")
		if err != nil {
			return err
		}
		temp := f.Name()
		s.backup = temp
		if err = f.Close(); err != nil {
			return err
		}
		if err = ops.remove(temp); err != nil {
			return err
		}
		if err = ops.link(s.name, temp); err != nil {
			return err
		}
	}
	for i := range staged {
		s := &staged[i]
		if err := ops.rename(s.staged, s.name); err != nil {
			result = err
			for j := i - 1; j >= 0; j-- {
				prior := &staged[j]
				var rollback error
				if prior.existed {
					rollback = ops.rename(prior.backup, prior.name)
				} else {
					rollback = ops.remove(prior.name)
				}
				if rollback != nil {
					result = errors.Join(result, fmt.Errorf("rollback %s (prior bytes at %s): %w", prior.name, prior.backup, rollback))
				} else {
					prior.replaced = false
					prior.backup = ""
				}
			}
			return result
		}
		s.staged = ""
		s.replaced = true
	}
	// Successful publication no longer needs the backups.
	for i := range staged {
		staged[i].replaced = false
	}
	return nil
}
