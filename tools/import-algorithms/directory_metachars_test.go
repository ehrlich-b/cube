package main

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestImportDirectoryMetacharacters(t *testing.T) {
	root := t.TempDir()
	const row = "TEST-1,Test,Trigger,R U,description,recognition,reference\n"
	var wantDB interface{}
	var wantReport interface{}
	for _, name := range []string{"ordinary", "bracket[1]", "star*", "question?"} {
		dir := filepath.Join(root, name)
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
		for _, file := range []string{"b.csv", "a.csv"} {
			if err := os.WriteFile(filepath.Join(dir, file), []byte(row), 0600); err != nil {
				t.Fatal(err)
			}
		}
		if err := os.WriteFile(filepath.Join(dir, "ignored.CSV"), []byte("invalid"), 0600); err != nil {
			t.Fatal(err)
		}
		// Each sibling matches the old glob pattern but is not the requested directory.
		sibling := map[string]string{"bracket[1]": "bracket1", "star*": "star-other", "question?": "questionX"}[name]
		if sibling != "" {
			other := filepath.Join(root, sibling)
			if err := os.Mkdir(other, 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(other, "wrong.csv"), []byte("WRONG,Wrong,Trigger,F U,wrong,wrong,wrong\n"), 0600); err != nil {
				t.Fatal(err)
			}
		}
		db, rejected, report, err := importFiles(dir)
		if err != nil || len(rejected) != 0 || report.Files != 2 || report.Rows != 2 || report.Imported != 2 || len(db) != 6 {
			t.Errorf("%s: algorithms=%d rejected=%v report=%+v err=%v", name, len(db), rejected, report, err)
			continue
		}
		if db[5].CaseID != "TEST-1" || !reflect.DeepEqual(db[5].Sources, []string{"a.csv:1", "b.csv:1"}) {
			t.Errorf("%s: unexpected record: %+v", name, db[5])
		}
		if wantDB == nil {
			wantDB, wantReport = db, report
		} else if !reflect.DeepEqual(wantDB, db) || !reflect.DeepEqual(wantReport, report) {
			t.Errorf("%s: import differs from ordinary directory", name)
		}
	}
}
