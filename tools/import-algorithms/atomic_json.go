package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
)

type jsonTempFile interface {
	Write([]byte) (int, error)
	Sync() error
	Close() error
	Chmod(os.FileMode) error
	Name() string
}

type jsonFileOps struct {
	createTemp func(string, string) (jsonTempFile, error)
	rename     func(string, string) error
}

func defaultJSONTemp(dir, pattern string) (jsonTempFile, error) {
	return os.CreateTemp(dir, pattern)
}

func replaceJSON(name string, data []byte, ops jsonFileOps) error {
	mode := os.FileMode(0644)
	info, err := os.Lstat(name)
	if err == nil {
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
	renamed := false
	defer func() {
		if !renamed {
			os.Remove(f.Name())
		}
	}()
	n, err := f.Write(data)
	if err == nil && n != len(data) {
		err = io.ErrShortWrite
	}
	if err != nil {
		f.Close()
		return err
	}
	if err = f.Chmod(mode); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = ops.rename(f.Name(), name); err != nil {
		return err
	}
	renamed = true
	return nil
}
