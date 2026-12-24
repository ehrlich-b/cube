package cli

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"os"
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
