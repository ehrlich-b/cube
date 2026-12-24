package recon

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

// cmllAlgorithms are the seven OLL cases that only twist corners once the
// blocks stand, under the names Roux solvers use for them.
var cmllAlgorithms = []struct{ name, oll string }{
	{"H", "OLL-21"}, {"Pi", "OLL-22"}, {"U", "OLL-23"}, {"T", "OLL-24"}, {"L", "OLL-25"}, {"AS", "OLL-26"}, {"S", "OLL-27"},
}

func libraryMoves(t *testing.T) map[string]string {
	t.Helper()
	library, err := cube.LastLayerLibrary()
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, c := range library {
		out[c.ID] = c.Moves
	}
	return out
}

// anyHeld reports whether some y grip and top turn of c, followed by the
// algorithm, passes. The result is stood upright first. Nothing here uses the
// reader.
func anyHeld(t *testing.T, c *cube.Cube, moves string, pass func(*cube.Cube) bool) bool {
	t.Helper()
	for _, spin := range []string{"", "y", "y2", "y'"} {
		for _, top := range []string{"", "U", "U2", "U'"} {
			try := copied(c)
			if err := try.ApplyMoves(parse(t, spin+" "+top+" "+moves)); err != nil {
				t.Fatal(err)
			}
			if pass(upright(t, try)) {
				return true
			}
		}
	}
	return false
}

// cornersYellow reports whether the four top corners of an upright cube show
// yellow on top.
func cornersYellow(c *cube.Cube) bool {
	for _, p := range [][2]int{{0, 0}, {0, 2}, {2, 0}, {2, 2}} {
		if c.Faces[cube.Up][p[0]][p[1]] != cube.Yellow {
			return false
		}
	}
	return true
}

// cmllTruth names the corner twist on the engine's cube, held orange at the
// left and white down, by which algorithm would untwist it. It is how the
// generated Roux solves get a true CMLL case: the generator records none.
func cmllTruth(t *testing.T, c *cube.Cube, moves map[string]string) []string {
	t.Helper()
	var found []string
	for _, roll := range []string{"", "x", "x2", "x'"} {
		for _, spin := range []string{"", "y", "y2", "y'", "z", "z'"} {
			held := copied(c)
			held.ApplyMoves(parse(t, spin+" "+roll))
			if held.Faces[cube.Left][2][1] != cube.Orange || held.Faces[cube.Left][1][1] != cube.Orange || held.Faces[cube.Down][1][0] != cube.White {
				continue
			}
			// The blocks stand; put the middle slice's centers right.
			for _, slide := range []string{"", "M", "M2", "M'"} {
				level := copied(held)
				level.ApplyMoves(parse(t, slide))
				if level.Faces[cube.Up][1][1] != cube.Yellow || level.Faces[cube.Front][1][1] != cube.Blue {
					continue
				}
				if anyHeld(t, level, "", cornersYellow) {
					return []string{"CMLL-O"}
				}
				for _, one := range cmllAlgorithms {
					if anyHeld(t, level, moves[one.oll], cornersYellow) {
						found = append(found, "CMLL-"+one.name)
					}
				}
				return found
			}
		}
	}
	return nil
}

// kindCount tallies one kind of step.
type kindCount struct{ all, start, end, pairs, skip, name, right int }

// The reader, which never sees the truth, finds the true boundary and the true
// case name of nearly every step of the generated solves.
func TestGeneratedSteps(t *testing.T) {
	t.Parallel()
	moves := libraryMoves(t)
	for _, file := range []string{"cfop-2000.jsonl", "roux-1000.jsonl"} {
		records := readLines[Record](t, file)
		counts := map[string]*kindCount{}
		steps, right, recorded, among, confirmed, afterSetUp := 0, 0, 0, 0, 0, 0
		var misses []string
		for _, r := range records {
			got, err := ReadText("", r.Scramble, r.Solve)
			if err != nil {
				t.Fatal(err)
			}
			scramble, solve := parse(t, r.Scramble), parse(t, r.Solve)
			if len(got.Steps) == len(r.Steps) {
				// Every F2L name must put its pair in from where the step
				// starts, on the engine's cube.
				_, other := pairNamesHold(t, r, got)
				afterSetUp += other
			}
			htm, stm := 0, 0
			for _, s := range got.Steps {
				htm, stm = htm+s.HTM, stm+s.STM
				if s.Moves != cube.FormatMoves(solve[s.Start:s.End]) {
					t.Errorf("%s solve %d: %s shows %q", file, r.ID, s.Step, s.Moves)
				}
			}
			// Counted again from the spelling: every turn that is no rotation
			// is one slice turn, and a slice is one face turn more.
			want := cube.TurnCount(solve)
			for _, m := range solve {
				if m.Slice != cube.NoSlice {
					want++
				}
			}
			if stm != cube.TurnCount(solve) || htm != want || got.STM != stm || got.HTM != htm {
				t.Errorf("%s solve %d: steps count %d HTM and %d STM, the reading %d and %d, want %d and %d", file, r.ID, htm, stm, got.HTM, got.STM, want, cube.TurnCount(solve))
			}
			side := map[string][]string{FirstBlock: {"orange", "white"}, NextBlock: {"red", "white"}}
			for i, want := range r.Steps {
				steps++
				k := counts[want.Step]
				if k == nil {
					k = &kindCount{}
					counts[want.Step] = k
				}
				k.all++
				var s Step
				if j := slices.IndexFunc(got.Steps, func(s Step) bool { return s.Step == want.Step && s.End == want.End }); want.Step == Pair && j >= 0 {
					s = got.Steps[j]
				} else if i < len(got.Steps) && got.Steps[i].Step == want.Step {
					s = got.Steps[i]
				}
				found := s.Step == want.Step && got.Method == r.Method
				start := found && s.Start == want.Start
				end := found && s.End == want.End && !s.Shared && !s.Cancelled
				skip := found && s.Skip == want.Skip
				pairs, name := found, found
				switch want.Step {
				case Cross:
					pairs = found && len(s.Parts) > 0 && s.Parts[0] == "white" && slices.Equal(s.Parts[1:], want.Pairs)
				case Pair:
					pairs = found && slices.Equal(s.Parts, want.Pairs)
					if found && len(want.Pairs) == 1 {
						recorded += btoi(s.Case == want.Case)
						among += btoi(slices.Contains(s.Cases, want.Case))
						confirmed += btoi(s.Case != "")
						// The record names the case after any set-up turns, so
						// the step's own case may differ from it.
						name = s.Case != "" && slices.Contains(s.Cases, want.Case)
					}
				case OLL, PLL:
					name = found && s.Case == want.Case
				case FirstBlock, NextBlock:
					pairs = found && slices.Equal(s.Parts, side[want.Step])
				case CMLL:
					if !want.Skip && found {
						truth := cmllTruth(t, after(t, scramble, solve[:want.Start]), moves)
						if len(truth) != 1 {
							t.Fatalf("%s solve %d: corners at %d match %v", file, r.ID, want.Start, truth)
						}
						name = s.Case == truth[0]
					}
				}
				k.start += btoi(start)
				k.end += btoi(end)
				k.pairs += btoi(pairs)
				k.skip += btoi(skip)
				k.name += btoi(name)
				if start && end && pairs && skip && name {
					k.right++
					right++
				} else {
					misses = append(misses, fmt.Sprintf("solve %d %s %d-%d %s: read %d-%d %s %v", r.ID, want.Step, want.Start, want.End, want.Case, s.Start, s.End, s.Case, s.Parts))
				}
			}
		}
		for _, kind := range []string{Cross, Pair, OLL, PLL, FirstBlock, NextBlock, CMLL, EO, Sides, LastFour} {
			if k := counts[kind]; k != nil {
				t.Logf("%s %-12s %5d steps: start %5d, end %5d, colours %5d, skip %5d, case name %5d, all %5d", file, kind, k.all, k.start, k.end, k.pairs, k.skip, k.name, k.right)
			}
		}
		t.Logf("%s: %d of %d steps have the true boundary and case name (%.2f%%), %d missed", file, right, steps, 100*float64(right)/float64(steps), len(misses))
		if confirmed > 0 {
			t.Logf("%s F2L: %d single pairs named; %d equal the record's case, %d more began in the case named (engine-checked) and reached the record's after set-up turns; the record's case is among those met for %d", file, confirmed, recorded, afterSetUp, among)
		}
		for _, miss := range misses {
			t.Log("miss: " + miss)
		}
		if right*100 < steps*99 {
			t.Errorf("%s: only %d of %d steps are right", file, right, steps)
		}
	}
}

// Every case name the reader can give is one the site, or the engine's standard
// cases, knows, read from their own files.
func TestCaseIdentifiers(t *testing.T) {
	raw, err := os.ReadFile("../cube/algorithms_data.json")
	if err != nil {
		t.Fatal(err)
	}
	var data []struct{ CaseID, Category string }
	if err := json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	inData := map[string]bool{}
	for _, a := range data {
		inData[a.CaseID] = true
	}
	files, err := filepath.Glob("../../web/ways/*.json")
	if err != nil {
		t.Fatal(err)
	}
	pages := map[string]bool{}
	for _, f := range files {
		pages[strings.TrimSuffix(filepath.Base(f), ".json")] = true
	}
	if len(pages) != 78 {
		t.Fatalf("web/ways has %d cases, want 21 PLL and 57 OLL", len(pages))
	}
	named := map[string]bool{}
	for _, table := range []map[string]Case{tables().oll, tables().pll} {
		for _, c := range table {
			named[c.ID] = true
		}
	}
	for id := range named {
		if !inData[id] || !pages[id] {
			t.Errorf("%s: in the data file %v, on the site %v", id, inData[id], pages[id])
		}
	}
	for id := range pages {
		if !named[id] {
			t.Errorf("the site has %s, which the reader never names", id)
		}
	}
	for id := range inData {
		if (strings.HasPrefix(id, "OLL-") || strings.HasPrefix(id, "PLL-")) && !named[id] {
			t.Errorf("the data file has %s, which the reader never names", id)
		}
	}
	// The data file stops at F2L-23; the other standard cases are held to the
	// engine's own definition of each number.
	for _, c := range tables().f2l {
		var n int
		if _, err := fmt.Sscanf(c.ID, "F2L-%d", &n); err != nil || n < 1 || n > 41 {
			t.Errorf("unknown pair case %s", c.ID)
			continue
		}
		if inData[c.ID] != (n <= listedCases) {
			t.Errorf("%s: in the data file %v", c.ID, inData[c.ID])
		}
	}
	for n := 1; n <= listedCases; n++ {
		if id := fmt.Sprintf("F2L-%d", n); !inData[id] {
			t.Errorf("the data file lost %s", id)
		}
	}
	for i := listedCases; i < len(pairAlgorithms); i++ {
		if err := cube.VerifyStandardCase(cube.Algorithm{Moves: pairAlgorithms[i]}, fmt.Sprintf("F2L-%d", i+1)); err != nil {
			t.Error(err)
		}
	}
	// The site's F2L pages number the cases as the reader does: every algorithm
	// they show for a number solves the pair the reader calls by it.
	raw, err = os.ReadFile("../../web/library-pairs.js")
	if err != nil {
		t.Fatal(err)
	}
	_, pairList, found := strings.Cut(string(raw), "export const pairs = ")
	var sitePairs [][]string
	pairList = strings.Replace(pairList, "],\n];", "]\n];", 1) // a trailing comma is no JSON
	if !found || json.NewDecoder(strings.NewReader(pairList)).Decode(&sitePairs) != nil || len(sitePairs) != len(pairAlgorithms) {
		t.Fatal("web/library-pairs.js has no list of 41 cases")
	}
	for n, ways := range sitePairs {
		id := fmt.Sprintf("F2L-%d", n+1)
		for _, way := range ways {
			if c, ok := pairCase(byCenters(mustTurn(way)).inverse(), 0); !ok || c.ID != id {
				t.Errorf("the site's %s %q solves %q", id, way, c.ID)
			}
		}
	}
	// Names as the site titles them, and links only where there is a page.
	raw, err = os.ReadFile("../../web/library-data.js")
	if err != nil {
		t.Fatal(err)
	}
	_, list, ok := strings.Cut(string(raw), "export const cases = ")
	var cases []struct{ ID, Name, Kind string }
	if !ok || json.NewDecoder(strings.NewReader(list)).Decode(&cases) != nil || len(cases) != 78 {
		t.Fatal("web/library-data.js has no list of 78 cases")
	}
	for _, c := range cases {
		want := c.Name
		if c.Kind == "PLL" {
			want = strings.TrimPrefix(c.ID, "PLL-") + " perm"
		}
		if got := caseName(c.ID); got != want {
			t.Errorf("%s is called %q, the site says %q", c.ID, got, want)
		}
	}
	for _, r := range readLines[Record](t, "cfop-2000.jsonl")[:200] {
		got, err := ReadText("", r.Scramble, r.Solve)
		if err != nil {
			t.Fatal(err)
		}
		for _, s := range got.Steps {
			want := ""
			if (s.Step == OLL || s.Step == PLL) && s.Case != "" {
				want = Site + "#" + s.Case
				if !pages[s.Case] {
					t.Errorf("%s has no page", s.Case)
				}
			}
			if s.Step == Pair && s.Case != "" {
				// The site's slots run front right, front left, back left, back right.
				suffix := []string{"", "-FL", "-BL", "-BR"}[slices.Index(slotNames, s.Parts[0])]
				want = Site + "#" + s.Case + suffix
			}
			if s.Link != want {
				t.Errorf("solve %d: %s %s links to %q", r.ID, s.Step, s.Case, s.Link)
			}
		}
	}
}

// Merged turns can make another block look like the first. Wherever the named
// first block is not the one the solve was built on, the reading says so.
func TestGeneratedMergedFirstBlock(t *testing.T) {
	t.Parallel()
	warned := func(got Reading) bool {
		return strings.Contains(got.Steps[0].Caution, "block already stood after turn")
	}
	if !orangeBlockStands(t, cube.NewCube(3)) || orangeBlockStands(t, after(t, parse(t, "L U"))) || orangeBlockStands(t, after(t, parse(t, "F"))) || !orangeBlockStands(t, after(t, parse(t, "M U R x y"))) {
		t.Fatal("the engine's block check is wrong")
	}
	wrong, clean := 0, 0
	for _, r := range readLines[Record](t, "roux-1000.jsonl") {
		solve := parse(t, r.Solve)
		got, err := Read(parse(t, r.Scramble), solve)
		if err != nil {
			t.Fatal(err)
		}
		clean += btoi(warned(got))
		if got, err = Read(parse(t, r.Scramble), cube.OptimizeMoves(solve)); err != nil {
			t.Fatal(err)
		}
		if got.Method == "roux" && got.Steps[0].Parts[0] != "orange" {
			wrong++
			// The warning must name the block the solver built first, at a
			// turn where the engine's cube shows it standing.
			var turn int
			_, text, _ := strings.Cut(got.Steps[0].Caution, "the orange-white block already stood after turn ")
			merged := cube.OptimizeMoves(solve)
			if _, err := fmt.Sscanf(text, "%d,", &turn); err != nil || turn > r.Steps[0].End || turn > len(merged) {
				t.Errorf("solve %d merged: the %v block is named first; no warning that orange-white stood by turn %d: %q", r.ID, got.Steps[0].Parts, r.Steps[0].End, got.Steps[0].Caution)
			} else if !orangeBlockStands(t, after(t, parse(t, r.Scramble), merged[:turn])) {
				t.Errorf("solve %d merged: the orange-white block is not standing after turn %d", r.ID, turn)
			}
		}
	}
	t.Logf("merged: %d name another block first, all warned; as written: %d of 1000 warned", wrong, clean)
	if wrong == 0 || clean > 10 {
		t.Errorf("%d wrong first blocks, %d warnings on solves as written", wrong, clean)
	}
}

// orangeBlockStands reports whether the orange-white block stands in the
// engine's cube, held any way: its two corners, three edges and side center.
// The middle layer's centers may be anywhere.
func orangeBlockStands(t *testing.T, c *cube.Cube) bool {
	t.Helper()
	for _, roll := range []string{"", "x", "x2", "x'", "z", "z'"} {
		for _, spin := range []string{"", "y", "y2", "y'"} {
			held := copied(c)
			if err := held.ApplyMoves(parse(t, roll+" "+spin)); err != nil {
				t.Fatal(err)
			}
			home := cube.NewCube(3)
			stands := true
			for face, places := range map[cube.Face][][2]int{
				cube.Left:  {{1, 0}, {1, 1}, {1, 2}, {2, 0}, {2, 1}, {2, 2}},
				cube.Down:  {{0, 0}, {1, 0}, {2, 0}},
				cube.Front: {{1, 0}, {2, 0}},
				cube.Back:  {{1, 2}, {2, 2}},
			} {
				for _, p := range places {
					stands = stands && held.Faces[face][p[0]][p[1]] == home.Faces[face][p[0]][p[1]]
				}
			}
			if stands {
				return true
			}
		}
	}
	return false
}
