package cli

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ehrlich-b/cube/internal/cube"
	"github.com/ehrlich-b/cube/internal/recon"
)

func TestReconBetterLimits(t *testing.T) {
	b := betterRun{limit: time.Second}
	const cfop = "Fewer turns is not always faster in the hand, and a different ending changes what comes next, so what the steps save does not add up to a shorter solve. A search stops after 1s or 10 turns (14 for the last six edges of Roux)."
	if got := b.said(); got != cfop {
		t.Errorf("CFOP limit text changed: %q", got)
	}
	b.roux = true
	if got := b.said(); got != strings.Replace(cfop, "14 for the last", "14 for second blocks and the last", 1) {
		t.Errorf("Roux second-block limit is missing: %q", got)
	}
}

func TestReconBetterFlags(t *testing.T) {
	for _, c := range []struct {
		args []string
		want string
	}{
		{[]string{"--summary", "R", "R'"}, "--summary adds up a file"},
		{[]string{"--summary", "--better", "R", "R'"}, "--summary adds up a file"},
		{[]string{"--summary", "--file", "../../testdata/recon/solves.tsv"}, "--summary adds up a file"},
		{[]string{"--better-limit", "2s", "R", "R'"}, "--better-limit needs --better"},
		{[]string{"--better", "--better-limit", "0s", "R", "R'"}, "more than zero"},
		{[]string{"--better", "--better-limit", "soon", "R", "R'"}, "invalid argument"},
	} {
		if out, err := executeRecon(c.args...); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%v: %v, want %q\n%s", c.args, err, c.want, out)
		}
	}
}

// Text and JSON say the same, and --better only adds lines under the steps.
func TestReconBetter(t *testing.T) {
	r := record(t, "cfop-2000", 21)
	flags := []string{"--scramble", r.Scramble, "--solve", r.Solve, "--better-limit", "30s", "--better"}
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
	if !strings.HasPrefix(text, reading.Text(solve)) {
		t.Errorf("text and JSON differ:\n%s\n%s", text, raw)
	}
	for _, s := range reading.Steps {
		b := s.Better
		if b == nil {
			t.Fatalf("%s has no answer", s.Step)
		}
		if p := b.Published; p != nil && !strings.Contains(text, fmt.Sprintf("    published %s: %d HTM, %d STM", p.Page, p.HTM, p.STM)) {
			t.Errorf("%s: page %s is not named", s.Step, p.Page)
		}
		for _, o := range []*recon.Option{b.Listed, b.Computer, b.Search, b.OneLook, b.OneLookComputer} {
			if o != nil && !strings.Contains(text, fmt.Sprintf("saves %d HTM, %d STM: %s\n", o.SavedHTM, o.SavedSTM, o.Moves)) {
				t.Errorf("%s: %q is not in the text", s.Step, o.Moves)
			}
		}
		if b.Note != "" && !strings.Contains(text, "    "+b.Note+"\n") {
			t.Errorf("%s: the note %q is not in the text", s.Step, b.Note)
		}
	}
	if !strings.Contains(text, "nothing shorter found") || !strings.Contains(text, "not always faster in the hand") {
		t.Errorf("missing lines:\n%s", text)
	}
	plain, err := executeRecon(r.Scramble, r.Solve)
	if err != nil || strings.Contains(plain, "published") || strings.Contains(plain, "nothing shorter") {
		t.Errorf("--better is not asked for: %v\n%s", err, plain)
	}
}

// --file reads in order, and --summary adds up what --json shows one by one.
func TestReconBetterFile(t *testing.T) {
	var lines strings.Builder
	var ids []int
	for _, file := range []string{"cfop-2000", "roux-200"} {
		for id := 1; id <= 8; id++ {
			r := record(t, file, id)
			n := len(ids) + 1
			ids = append(ids, n)
			fmt.Fprintf(&lines, "{\"id\":%d,\"scramble\":%q,\"solve\":%q}\n", n, r.Scramble, r.Solve)
		}
	}
	path := filepath.Join(t.TempDir(), "solves.jsonl")
	if err := os.WriteFile(path, []byte(lines.String()), 0o644); err != nil {
		t.Fatal(err)
	}
	flags := []string{"--file", path, "--better", "--better-limit", "30s"}
	raw, err := executeRecon(append(flags, "--json")...)
	if err != nil {
		t.Fatal(err)
	}
	// Added up here from the lines, without the command's own adding.
	type sum struct{ count, htm, stm, best, bestSTM, improved int }
	want, kinds := map[string]*sum{}, map[string]int{}
	for i, line := range strings.Split(strings.TrimSpace(raw), "\n") {
		var got fileSolve
		if err := json.Unmarshal([]byte(line), &got); err != nil || got.Reading == nil || got.Solve != ids[i] {
			t.Fatalf("line %d: %v %s", i+1, err, line)
		}
		for _, s := range got.Reading.Steps {
			if want[s.Step] == nil {
				want[s.Step] = &sum{}
			}
			w, b := want[s.Step], s.Better
			w.count, w.htm, w.stm = w.count+1, w.htm+s.HTM, w.stm+s.STM
			htm, stm := 0, 0
			for _, o := range []*recon.Option{b.Listed, b.Computer, b.Search} {
				if o != nil && (o.SavedHTM > htm || o.SavedHTM == htm && o.SavedSTM > stm) {
					htm, stm = o.SavedHTM, o.SavedSTM
				}
			}
			w.best, w.bestSTM = w.best+s.HTM-htm, w.bestSTM+s.STM-stm
			if htm+stm > 0 {
				w.improved++
			}
			if b.Search != nil {
				kinds[s.Step+" search"]++
			}
			if b.OneLook != nil {
				kinds[s.Step+" one-look known"]++
			}
		}
	}
	added, err := executeRecon(append(flags, "--summary", "--json")...)
	if err != nil {
		t.Fatal(err)
	}
	var got recon.Summary
	if err := json.Unmarshal([]byte(strings.TrimSpace(added)), &got); err != nil {
		t.Fatalf("%v: %s", err, added)
	}
	if got.Solves != len(ids) || len(got.Steps) != len(want) {
		t.Fatalf("%d solves, %d kinds of step: %s", got.Solves, len(got.Steps), added)
	}
	text, err := executeRecon(append(flags, "--summary")...)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range got.Steps {
		w := want[s.Step]
		if s.Count != w.count || s.HTM != w.htm || s.STM != w.stm || s.BestHTM != w.best || s.BestSTM != w.bestSTM || s.Improved != w.improved ||
			s.Kinds["search"] != kinds[s.Step+" search"] || s.Kinds["one-look known"] != kinds[s.Step+" one-look known"] {
			t.Errorf("%s: %+v, want %+v", s.Step, *s, *w)
		}
		row := fmt.Sprintf("%-12s %6d  %6.2f %6.2f  %6.2f %6.2f  %7.1f%%\n", s.Step, w.count,
			float64(w.htm)/float64(w.count), float64(w.stm)/float64(w.count), float64(w.best)/float64(w.count), float64(w.bestSTM)/float64(w.count), 100*float64(w.improved)/float64(w.count))
		if !strings.Contains(text, row) {
			t.Errorf("no row %q in\n%s", row, text)
		}
	}
	for _, say := range []string{"16 solves added up", "not always faster in the hand", "does not add up", "16 solves: 16 read", "Searches stopped by the time limit: 0"} {
		if !strings.Contains(text, say) {
			t.Errorf("no %q in\n%s", say, text)
		}
	}
	if strings.Contains(text, "Total:") {
		t.Errorf("--summary prints the solves:\n%s", text)
	}
	whole, err := executeRecon(flags...)
	if err != nil || strings.Count(whole, "\nTotal: ") != len(ids) || !strings.Contains(whole, "not always faster") {
		t.Errorf("%v\n%s", err, whole)
	}
}
