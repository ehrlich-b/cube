package cli

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
	"github.com/ehrlich-b/cube/internal/recon"
)

func executeRecon(args ...string) (string, error) {
	cmd := newReconCommand()
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs(args)
	err := cmd.Execute()
	return out.String(), err
}

// firstRecord is the first generated CFOP solve.
func firstRecord(t *testing.T) recon.Record {
	t.Helper()
	file, err := os.Open("../../testdata/recon/cfop-2000.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	var r recon.Record
	lines := bufio.NewScanner(file)
	if !lines.Scan() || json.Unmarshal(lines.Bytes(), &r) != nil {
		t.Fatal("no first record")
	}
	return r
}

func TestReconTextAndJSONAgree(t *testing.T) {
	r := firstRecord(t)
	flags := []string{"--scramble", r.Scramble, "--solve", r.Solve}
	text, err := executeRecon(flags...)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := executeRecon(append(flags, "--json")...)
	if err != nil {
		t.Fatal(err)
	}
	var reading recon.Reading
	if err := json.Unmarshal([]byte(raw), &reading); err != nil {
		t.Fatal(err)
	}
	solve, err := cube.ParseMoves(r.Solve)
	if err != nil {
		t.Fatal(err)
	}
	if len(reading.Steps) != len(r.Steps) || !strings.HasPrefix(text, reading.Text(solve)) {
		t.Fatalf("text and JSON differ:\n%s\n%s", text, raw)
	}
	htm, stm, links := 0, 0, 0
	for _, s := range reading.Steps {
		htm, stm = htm+s.HTM, stm+s.STM
		if s.Link != "" {
			links++
			if !strings.Contains(text, s.Case+": "+s.Link+"\n") {
				t.Errorf("no link line for %s", s.Case)
			}
		}
	}
	// Four pairs, one OLL and one PLL.
	slices := 0
	for _, m := range solve {
		if m.Slice != cube.NoSlice {
			slices++
		}
	}
	want := cube.TurnCount(solve)
	if stm != want || htm != want+slices || reading.STM != stm || reading.HTM != htm || links != 6 {
		t.Errorf("%d HTM, %d STM and %d links", htm, stm, links)
	}
	if !strings.Contains(text, fmt.Sprintf("Total: %d HTM, %d STM\n", want+slices, want)) {
		t.Errorf("no total:\n%s", text)
	}
	if !strings.Contains(text, "yellow on top and blue in front") || !strings.Contains(text, "--hold white-green") {
		t.Errorf("the hold is not said:\n%s", text)
	}
	held, err := executeRecon(append(flags, "--hold", "white-green")...)
	if err != nil || !strings.Contains(held, "white on top and green in front") {
		t.Errorf("--hold is not used: %v\n%s", err, held)
	}
	positional, err := executeRecon(r.Scramble, r.Solve)
	if err != nil || positional != text {
		t.Errorf("arguments read differently from flags: %v\n%s", err, positional)
	}
}

func TestReconRefusesBadInput(t *testing.T) {
	for _, args := range [][]string{{"R"}, {"--solve", "R"}, {"--scramble", "R"}, {"--scramble", "R", "--solve", "R'", "R"}} {
		if out, err := executeRecon(args...); err == nil {
			t.Errorf("%v is accepted:\n%s", args, out)
		}
	}
	out, err := executeRecon("--scramble", "R", "--solve", "hello")
	if err == nil || out != "" {
		t.Errorf("a typo should give one error and no usage: %v\n%s", err, out)
	}
}

// fileRecords are the generated solves each committed export was made from, in
// order; 0 marks a solve that records no turns. internal/recon's TestReadExport
// writes the files and checks every step.
var fileRecords = map[string][]struct {
	file string
	id   int
}{
	"cstimer.txt":        {{"cfop-2000", 48}, {"cfop-2000", 21}, {"cfop-2000", 154}, {"cfop-2000", 3}, {"roux-200", 5}, {}},
	"cstimer.csv":        {{"cfop-2000", 164}, {"cfop-2000", 191}, {"cfop-2000", 595}, {"roux-200", 1}, {"cfop-2000", 7}, {}},
	"cstimer-backup.txt": {{"cfop-2000", 1034}, {"roux-200", 62}, {}, {"cfop-2000", 12}, {"cfop-2000", 13}, {"roux-200", 140}},
	"solves.tsv":         {{"cfop-2000", 48}, {"cfop-2000", 91}, {"cfop-2000", 1034}, {"roux-200", 120}, {"cfop-2000", 595}, {}},
}

func record(t *testing.T, file string, id int) (r recon.Record) {
	t.Helper()
	raw, err := os.ReadFile("../../testdata/recon/" + file + ".jsonl")
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(string(raw), "\n")
	if err := json.Unmarshal([]byte(lines[id-1]), &r); err != nil || r.ID != id {
		t.Fatal(file, id, err)
	}
	return r
}

// steps names what a reading or a record must agree on.
func stepNames[S any](steps []S, one func(S) (step, oll string)) (out []string) {
	for _, s := range steps {
		name, id := one(s)
		if name != recon.OLL && name != recon.PLL {
			id = ""
		}
		out = append(out, name+" "+id)
	}
	return out
}

// cube recon --file reads every solve of every committed export.
func TestReconFile(t *testing.T) {
	for name, want := range fileRecords {
		path := "../../testdata/recon/" + name
		text, err := executeRecon("--file", path)
		if err != nil {
			t.Fatalf("%s: %v\n%s", name, err, text)
		}
		raw, err := executeRecon("--file", path, "--json")
		if err != nil {
			t.Fatalf("%s: %v\n%s", name, err, raw)
		}
		lines := strings.Split(strings.TrimSpace(raw), "\n")
		if len(lines) != len(want) {
			t.Fatalf("%s: %d lines of JSON, want %d", name, len(lines), len(want))
		}
		read := 0
		for i, line := range lines {
			var got fileSolve
			if err := json.Unmarshal([]byte(line), &got); err != nil || got.Error != "" {
				t.Fatalf("%s solve %d: %v %s", name, i+1, err, got.Error)
			}
			if want[i].id == 0 {
				if got.Reading != nil {
					t.Errorf("%s solve %d is read, but has no turns", name, i+1)
				}
				continue
			}
			read++
			r := record(t, want[i].file, want[i].id)
			if got.Reading == nil {
				t.Errorf("%s solve %d has no reading", name, i+1)
				continue
			}
			a := stepNames(r.Steps, func(s recon.TrueStep) (string, string) { return s.Step, s.Case })
			b := stepNames(got.Reading.Steps, func(s recon.Step) (string, string) { return s.Step, s.Case })
			if !slices.Equal(a, b) || got.Reading.Method != r.Method || !got.Reading.Solved {
				t.Errorf("%s solve %d: %v, want %v", name, i+1, b, a)
			}
		}
		summary := fmt.Sprintf("%d solves: %d read, %d with no turns recorded\n", len(want), read, len(want)-read)
		if !strings.HasSuffix(text, summary) || strings.Count(text, "\nTotal: ") != read || strings.Count(text, "No turns recorded.") != len(want)-read {
			t.Errorf("%s: want %s in\n%s", name, summary, text)
		}
		hold := "white on top and green in front"
		if name == "solves.tsv" {
			hold = "yellow on top and blue in front"
		}
		if !strings.Contains(text, hold) {
			t.Errorf("%s: the hold is not said", name)
		}
		held, err := executeRecon("--file", path, "--hold", "red-white")
		if err != nil || !strings.Contains(held, "red on top and white in front") || held == text {
			t.Errorf("%s: --hold is not used: %v", name, err)
		}
	}
}

func TestReconFileErrors(t *testing.T) {
	path := func(text string) string {
		p := filepath.Join(t.TempDir(), "solves.tsv")
		if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	// A bad solve is named, the others are read, and the command fails.
	mixed := path("R\tR'\nR\tR' Q\nR U\nF\tF'\n")
	out, err := executeRecon("--file", mixed)
	if err == nil || !strings.Contains(out, `cannot read "Q" as a turn (turn 2, line 1, column 4)`) || !strings.Contains(out, "line 3 has 0 tabs") || !strings.Contains(out, "4 solves: 2 read, 0 with no turns recorded, 2 could not be read") {
		t.Errorf("%v\n%s", err, out)
	}
	raw, err := executeRecon("--file", mixed, "--json")
	if err == nil || strings.Count(raw, `"error"`) != 2 || strings.Count(raw, `"reading"`) != 2 {
		t.Errorf("%v\n%s", err, raw)
	}
	for _, c := range []struct {
		args []string
		want string
	}{
		{[]string{"--file", path("R\t\n")}, "0 read"},
		{[]string{"--file", path("")}, "empty"},
		{[]string{"--file", path("{")}, "broken JSON"},
		{[]string{"--file", path("hello")}, "not a list"},
		{[]string{"--file", path("R\tR'"), "--hold", "pink"}, "unknown hold"},
		{[]string{"--file", path("R\tR'"), "--solve", "R"}, "--file alone"},
		{[]string{"--file", path("R\tR'"), "R", "R'"}, "--file alone"},
		{[]string{"--file", "no/such/file"}, "no such file"},
	} {
		if out, err := executeRecon(c.args...); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%v: %v, want %q\n%s", c.args, err, c.want, out)
		}
	}
}
