package recon

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

const data = "../../testdata/recon/"

func readLines[T any](t *testing.T, name string) (out []T) {
	t.Helper()
	file, err := os.Open(data + name)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	lines := bufio.NewScanner(file)
	lines.Buffer(nil, 1<<20)
	for lines.Scan() {
		var one T
		in := json.NewDecoder(bytes.NewReader(lines.Bytes()))
		in.DisallowUnknownFields()
		if err := in.Decode(&one); err != nil {
			t.Fatalf("%s line %d: %v", name, len(out)+1, err)
		}
		out = append(out, one)
	}
	if err := lines.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

var parsed sync.Map // the tests parse the same short texts many thousands of times

func parse(t *testing.T, text string) []cube.Move {
	t.Helper()
	if moves, ok := parsed.Load(text); ok {
		return slices.Clone(moves.([]cube.Move))
	}
	moves, err := ParseSolve(text)
	if err != nil {
		t.Fatalf("%q: %v", text, err)
	}
	parsed.Store(text, slices.Clone(moves))
	return moves
}

// after is the engine's cube, not this package's, after some turns.
func after(t *testing.T, moves ...[]cube.Move) *cube.Cube {
	t.Helper()
	c := cube.NewCube(3)
	for _, part := range moves {
		if err := c.ApplyMoves(part); err != nil {
			t.Fatal(err)
		}
	}
	return c
}

func copied(c *cube.Cube) *cube.Cube {
	out := cube.NewCube(3)
	for f := range out.Faces {
		for r := range out.Faces[f] {
			copy(out.Faces[f][r], c.Faces[f][r])
		}
	}
	return out
}

// uprightGrips has, for the faces that hold the yellow and blue centers, the
// rotation that brings them to the top and front.
var uprightGrips = sync.OnceValue(func() map[[2]cube.Face]string {
	home := cube.NewCube(3)
	source := func(colour cube.Color) cube.Face {
		for f := range home.Faces {
			if home.Faces[f][1][1] == colour {
				return cube.Face(f)
			}
		}
		return 0
	}
	out := map[[2]cube.Face]string{}
	for _, roll := range []string{"", "x", "x2", "x'", "z", "z'"} {
		for _, spin := range []string{"", "y", "y2", "y'"} {
			turned := cube.NewCube(3)
			moves, err := cube.ParseMoves(roll + " " + spin)
			if err != nil || turned.ApplyMoves(moves) != nil {
				panic("no such grip")
			}
			out[[2]cube.Face{source(turned.Faces[cube.Up][1][1]), source(turned.Faces[cube.Front][1][1])}] = roll + " " + spin
		}
	}
	return out
})

// upright turns a solver cube back to yellow top, blue front.
func upright(t *testing.T, c *cube.Cube) *cube.Cube {
	t.Helper()
	var faces [2]cube.Face
	for f := range c.Faces {
		switch c.Faces[f][1][1] {
		case cube.Yellow:
			faces[0] = cube.Face(f)
		case cube.Blue:
			faces[1] = cube.Face(f)
		}
	}
	held := copied(c)
	held.ApplyMoves(parse(t, uprightGrips()[faces]))
	if held.Faces[cube.Up][1][1] != cube.Yellow || held.Faces[cube.Front][1][1] != cube.Blue {
		t.Fatal("no such grip")
	}
	return held
}

// The truth is checked with the engine's own step tests: every solve ends
// solved, and every step's end really is that step's finish. That it is not finished sooner is checked
// through the reader, in TestReaderMatchesTruth.
func TestGeneratedCFOP(t *testing.T) {
	t.Parallel()
	records := readLines[Record](t, "cfop-2000.jsonl")
	if len(records) != 2000 {
		t.Fatalf("%d solves, want 2000", len(records))
	}
	names := [4]string{"blue-red", "blue-orange", "green-orange", "green-red"}
	for i, r := range records {
		if r.ID != i+1 || r.Method != "cfop" {
			t.Fatalf("line %d: id %d method %s", i+1, r.ID, r.Method)
		}
		scramble, solve := parse(t, r.Scramble), parse(t, r.Solve)
		if after(t, scramble).IsSolved() || !after(t, scramble, solve).IsSolved() {
			t.Fatalf("solve %d does not solve its scramble", r.ID)
		}
		var filled []string
		at := 0
		for n, s := range r.Steps {
			if s.Start != at || s.End < s.Start || s.Skip && s.Case != "" {
				t.Fatalf("solve %d step %d is out of order: %+v", r.ID, n, s)
			}
			at = s.End
			now := upright(t, after(t, scramble, solve[:s.End]))
			filled = append(filled, s.Pairs...)
			for slot, name := range names {
				if cube.F2LSlotSolved(now, slot) != slices.Contains(filled, name) {
					t.Fatalf("solve %d step %d: pair %s is not as recorded", r.ID, n, name)
				}
			}
			if !cube.WhiteCrossSolved(now) || (s.Step == OLL || s.Step == PLL) && !cube.OLLSolved(now) {
				t.Fatalf("solve %d: %s is not finished at %d", r.ID, s.Step, s.End)
			}
		}
		if at != len(solve) || len(filled) != 4 {
			t.Fatalf("solve %d: steps cover %d of %d turns and %d pairs", r.ID, at, len(solve), len(filled))
		}
	}
}

// rouxDone says how many of the six Roux steps stand finished, reading the
// engine's coloured cube in every grip. It shares no code or sticker list with
// the generator or the reader.
func rouxDone(t *testing.T, c *cube.Cube) int {
	t.Helper()
	if c.IsSolved() { // the last step alone leaves no top turn over
		return 6
	}
	best := 0
	for _, side := range []string{"", "y", "y2", "y'", "z", "z'"} {
		for _, roll := range []string{"", "x", "x2", "x'"} {
			// Only a grip that brings the orange center to the left can count.
			if c.Faces[leftFrom(t, side+" "+roll)][1][1] != cube.Orange {
				continue
			}
			held := copied(c)
			if err := held.ApplyMoves(parse(t, side+" "+roll)); err != nil {
				t.Fatal(err)
			}
			for range 4 { // the top turned to fit
				best = max(best, rouxDoneHeld(held))
				held.ApplyMoves(parse(t, "U"))
			}
		}
	}
	return best
}

// leftFrom is the face whose center a rotation brings to the left.
func leftFrom(t *testing.T, grip string) cube.Face {
	t.Helper()
	home := cube.NewCube(3)
	turned := after(t, parse(t, grip))
	for f := range home.Faces {
		if home.Faces[f][1][1] == turned.Faces[cube.Left][1][1] {
			return cube.Face(f)
		}
	}
	t.Fatalf("grip %q has no left center", grip)
	return 0
}

// rouxDoneHeld counts the steps with the orange block at the left, white down.
func rouxDoneHeld(c *cube.Cube) int {
	is := func(f cube.Face, want cube.Color, places ...[2]int) bool {
		for _, p := range places {
			if c.Faces[f][p[0]][p[1]] != want {
				return false
			}
		}
		return true
	}
	lower := [][2]int{{1, 0}, {1, 1}, {1, 2}, {2, 0}, {2, 1}, {2, 2}}
	left, right := [][2]int{{1, 0}, {2, 0}}, [][2]int{{1, 2}, {2, 2}}
	if !is(cube.Left, cube.Orange, lower...) || !is(cube.Front, cube.Blue, left...) || !is(cube.Back, cube.Green, right...) ||
		!is(cube.Down, cube.White, [2]int{0, 0}, [2]int{1, 0}, [2]int{2, 0}) {
		return 0
	}
	if !is(cube.Right, cube.Red, lower...) || !is(cube.Front, cube.Blue, right...) || !is(cube.Back, cube.Green, left...) ||
		!is(cube.Down, cube.White, [2]int{0, 2}, [2]int{1, 2}, [2]int{2, 2}) {
		return 1
	}
	top := [][2]int{{0, 0}, {0, 2}}
	if !is(cube.Up, cube.Yellow, [2]int{0, 0}, [2]int{0, 2}, [2]int{2, 0}, [2]int{2, 2}) || !is(cube.Left, cube.Orange, top...) ||
		!is(cube.Right, cube.Red, top...) || !is(cube.Front, cube.Blue, top...) || !is(cube.Back, cube.Green, top...) {
		return 2
	}
	for _, face := range []cube.Face{cube.Up, cube.Down} {
		for _, row := range c.Faces[face] {
			for _, colour := range row {
				if colour != cube.Yellow && colour != cube.White {
					return 3
				}
			}
		}
	}
	if !is(cube.Left, cube.Orange, [2]int{0, 1}) || !is(cube.Right, cube.Red, [2]int{0, 1}) ||
		!is(cube.Up, cube.Yellow, [2]int{1, 0}, [2]int{1, 2}) {
		return 4
	}
	return 5
}

// Every recorded Roux step is finished at its end, and not before its last
// turn, by the engine's colours.
func TestGeneratedRoux(t *testing.T) {
	t.Parallel()
	records := append(readLines[Record](t, "roux-200.jsonl"), readLines[Record](t, "roux-1000.jsonl")...)
	for _, r := range records {
		scramble, solve := parse(t, r.Scramble), parse(t, r.Solve)
		if !after(t, scramble, solve).IsSolved() {
			t.Fatalf("solve %d does not solve its scramble", r.ID)
		}
		if len(r.Steps) != 6 {
			t.Fatalf("solve %d has %d steps, want 6", r.ID, len(r.Steps))
		}
		at := 0
		now := after(t, scramble)
		for i, s := range r.Steps {
			if s.Start != at || s.Skip != (s.Start == s.End) {
				t.Fatalf("solve %d: %s is out of order at %d", r.ID, s.Step, at)
			}
			at = s.End
			for end := s.Start; end < s.End; end++ {
				if n := rouxDone(t, now); n > i {
					t.Fatalf("solve %d: %s is finished at %d, recorded at %d", r.ID, s.Step, end, s.End)
				}
				if err := now.ApplyMove(solve[end]); err != nil {
					t.Fatal(err)
				}
			}
			if n := rouxDone(t, now); n <= i {
				t.Fatalf("solve %d: %s is not finished at %d", r.ID, s.Step, s.End)
			}
		}
		if at != len(solve) {
			t.Fatalf("solve %d: steps cover %d of %d turns", r.ID, at, len(solve))
		}
	}
}

func TestGenerateIsRepeatable(t *testing.T) {
	t.Parallel()
	for method, file := range map[string]string{"cfop": "cfop-2000.jsonl", "roux": "roux-200.jsonl"} {
		want, err := os.ReadFile(data + file)
		if err != nil {
			t.Fatal(err)
		}
		var got bytes.Buffer
		if err := Generate(&got, method, 10, 1223); err != nil {
			t.Fatal(err)
		}
		if !bytes.HasPrefix(want, got.Bytes()) {
			t.Errorf("%s: the first 10 solves differ from %s", method, file)
		}
	}
	// The 1,000 Roux solves are on a seed of their own.
	want, err := os.ReadFile(data + "roux-1000.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	var got bytes.Buffer
	if err := Generate(&got, "roux", 10, 1224); err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(want, got.Bytes()) {
		t.Error("roux-1000.jsonl: the first 10 solves differ")
	}
	if Generate(&bytes.Buffer{}, "zz", 1, 1) == nil || Generate(&bytes.Buffer{}, "cfop", 0, 1) == nil {
		t.Error("accepted an unknown method or an empty count")
	}
}

// compare reports how a reading differs from the truth, or "". F2L names are
// left to pairNamesHold: the record names those cases after any set-up turns.
func compare(r Record, got Reading) string {
	if got.Method != r.Method || !got.Solved {
		return fmt.Sprintf("method %q solved %v", got.Method, got.Solved)
	}
	if len(got.Steps) != len(r.Steps) {
		return fmt.Sprintf("%d steps, want %d", len(got.Steps), len(r.Steps))
	}
	for i, want := range r.Steps {
		s := got.Steps[i]
		if s.Step != want.Step || s.Start != want.Start || s.End != want.End || s.Skip != want.Skip || s.Shared || s.Cancelled {
			return fmt.Sprintf("step %d is %+v, want %+v", i+1, s, want)
		}
		if want.Step == Cross || want.Step == Pair {
			pairs := s.Parts
			if s.Step == Cross {
				pairs = pairs[1:]
			}
			if strings.Join(pairs, " ") != strings.Join(want.Pairs, " ") {
				return fmt.Sprintf("step %d pairs %v, want %v", i+1, pairs, want.Pairs)
			}
		}
		if (want.Step == OLL || want.Step == PLL) && s.Case != want.Case {
			return fmt.Sprintf("step %d case %s, want %s", i+1, s.Case, want.Case)
		}
	}
	return ""
}

// pairNamesHold checks the F2L names in a reading with the engine: from where
// the step starts, the algorithm that fixes that number (TestPairNumbers) must
// put the pair in and keep the cross and the pairs already done. A pair with a
// piece in another slot is named where it first had a case, so there it must
// do so from some later point of the step. It returns the names checked, and
// how many differ from the record, which names the case after any set-up.
func pairNamesHold(t *testing.T, r Record, got Reading) (checked, differ int) {
	t.Helper()
	slots := []string{"blue-red", "blue-orange", "green-orange", "green-red"}
	scramble, solve := parse(t, r.Scramble), parse(t, r.Solve)
	var filled []int
	for i, s := range got.Steps {
		if s.Step == Cross {
			for _, name := range s.Parts[1:] {
				filled = append(filled, slices.Index(slots, name))
			}
		}
		if s.Step != Pair {
			continue
		}
		for _, name := range s.Parts {
			filled = append(filled, slices.Index(slots, name))
		}
		if len(s.Parts) != 1 {
			continue
		}
		differ += btoi(s.Case != r.Steps[i].Case)
		if s.Case == "" {
			continue // no name, so nothing to be wrong
		}
		var number int
		if _, err := fmt.Sscanf(s.Case, "F2L-%d", &number); err != nil {
			t.Fatal(err)
		}
		fits := func(c *cube.Cube) bool {
			for _, spin := range []string{"", "y", "y2", "y'"} {
				for _, top := range []string{"", "U", "U2", "U'"} {
					try := copied(c)
					try.ApplyMoves(parse(t, spin+" "+top+" "+pairAlgorithms[number-1]))
					try = upright(t, try)
					good := cube.WhiteCrossSolved(try)
					for _, slot := range filled {
						good = good && cube.F2LSlotSolved(try, slot)
					}
					if good {
						return true
					}
				}
			}
			return false
		}
		late := s.Start
		if strings.Contains(strings.Join(s.Notes, " "), "another slot") {
			late = s.End - 1
		}
		held := false
		for from := s.Start; from <= late && !held; from++ {
			held = fits(upright(t, after(t, scramble, solve[:from])))
		}
		if !held {
			t.Errorf("solve %d: %s does not start %s", r.ID, s.Case, cube.FormatMoves(solve[s.Start:s.End]))
		}
		checked++
	}
	return checked, differ
}

// The reader never sees the truth; it must find the same steps from the turns.
func TestReaderMatchesTruth(t *testing.T) {
	t.Parallel()
	for _, file := range []string{"cfop-2000.jsonl", "roux-200.jsonl"} {
		records := readLines[Record](t, file)
		wrong, names, differ := 0, 0, 0
		for _, r := range records {
			got, err := ReadText("", r.Scramble, r.Solve)
			if err != nil {
				t.Fatal(err)
			}
			if diff := compare(r, got); diff != "" {
				if wrong++; wrong <= 5 {
					t.Errorf("%s solve %d: %s", file, r.ID, diff)
				}
				continue
			}
			n, other := pairNamesHold(t, r, got)
			names, differ = names+n, differ+other
		}
		t.Logf("%s: %d of %d read as made; %d F2L names agree with the engine, %d pairs are recorded under the name after set-up", file, len(records)-wrong, len(records), names, differ)
	}
}

// Where the solver began its pair algorithm, the pair stands in the case the
// solver looked up.
func TestPairCasesMatchTruth(t *testing.T) {
	t.Parallel()
	names := []string{"blue-red", "blue-orange", "green-orange", "green-red"}
	checked := 0
	for _, r := range readLines[Record](t, "cfop-2000.jsonl") {
		all, err := moments(parse(t, r.Scramble), parse(t, r.Solve))
		if err != nil {
			t.Fatal(err)
		}
		for _, s := range r.Steps {
			if s.Step != Pair || len(s.Pairs) != 1 {
				continue
			}
			for _, m := range all {
				if m.inside || m.token != s.CaseAt {
					continue
				}
				c, ok := pairCase(m.state, slices.Index(names, s.Pairs[0]))
				if !ok || c.ID != s.Case {
					t.Fatalf("solve %d at %d: %v, want %s", r.ID, s.CaseAt, c, s.Case)
				}
				checked++
			}
		}
	}
	t.Logf("%d pair cases agree", checked)
}

func TestPairNumbers(t *testing.T) {
	for i, text := range pairAlgorithms {
		id := fmt.Sprintf("F2L-%d", i+1)
		if err := cube.VerifyStandardCase(cube.Algorithm{Moves: text}, id); err != nil {
			t.Errorf("%s: %v", id, err)
		}
	}
	if n := len(tables().f2l); n != 36*4+5 {
		t.Errorf("%d pair states, want 36 cases at 4 top turns and 5 wholly in the slot", n)
	}
}

// Every last-layer state must have exactly one name: 216 orientations and 288
// placements, less the finished ones.
func TestLastLayerNamesAreComplete(t *testing.T) {
	if n := len(tables().oll); n != 215 {
		t.Errorf("%d OLL states, want 215", n)
	}
	if n := len(tables().pll); n != 288-4 {
		t.Errorf("%d PLL states, want 284", n)
	}
	if n := len(tables().cmll); n != 27 {
		t.Errorf("%d CMLL corner patterns, want 27", n)
	}
}

// The same solve held, written and merged differently must read the same.
func TestReadingIgnoresGripAndSpelling(t *testing.T) {
	t.Parallel()
	spelling := strings.NewReplacer("Rw", "r", "Lw", "l", "Uw", "u", "Dw", "d", "Fw", "f", "Bw", "b")
	for _, file := range []string{"cfop-2000.jsonl", "roux-200.jsonl"} {
		for _, r := range readLines[Record](t, file)[:200] {
			random := rand.New(rand.NewPCG(7, uint64(r.ID)))
			solve := parse(t, r.Solve)
			plain, err := Read(parse(t, r.Scramble), solve)
			if err != nil {
				t.Fatal(err)
			}
			held, places := regrip(random, solve)
			got, err := ReadText("", r.Scramble, "("+spelling.Replace(cube.FormatMoves(held))+") // done")
			if err != nil {
				t.Fatal(err)
			}
			if len(got.Steps) != len(plain.Steps) {
				t.Fatalf("%s solve %d regripped: %d steps, want %d", file, r.ID, len(got.Steps), len(plain.Steps))
			}
			for i, s := range got.Steps {
				want := plain.Steps[i]
				last := i == len(got.Steps)-1
				if s.Step != want.Step || s.Case != want.Case || strings.Join(s.Parts, " ") != strings.Join(want.Parts, " ") || !last && !want.Skip && s.End != places[want.End] {
					t.Fatalf("%s solve %d regripped: %+v, want %+v", file, r.ID, s, want)
				}
			}
		}
	}
}

// spell writes a turn as one token.
func spell(turn state) cube.Move {
	for _, word := range strings.Fields("U D L R F B Uw Dw Lw Rw Fw Bw M E S x y z") {
		for _, suffix := range []string{"", "2", "'"} {
			if mustTurn(word+suffix) == turn {
				m, _ := cube.ParseMove(word + suffix)
				return m
			}
		}
	}
	panic("no spelling")
}

// regrip slips in random rotations and respells every later turn to suit, so
// the same layers move. places maps old token counts to new ones, before any
// rotation slipped in there.
func regrip(random *rand.Rand, solve []cube.Move) (out []cube.Move, places []int) {
	grip := identity()
	places = append(places, 0)
	for _, m := range solve {
		if random.IntN(5) == 0 {
			word := []string{"x", "y", "z", "x'", "y2", "z2"}[random.IntN(6)]
			grip = mul(grip, mustTurn(word))
			move, _ := cube.ParseMove(word)
			out = append(out, move)
		}
		turn, err := turnState(m)
		if err != nil {
			panic(err)
		}
		out = append(out, spell(view(turn, grip)))
		places = append(places, len(out))
	}
	return out, places
}

// sameSteps compares names, pairs, skips and last-layer cases, not places.
func sameSteps(r Record, got Reading) bool {
	if got.Method != r.Method || len(got.Steps) != len(r.Steps) {
		return false
	}
	for i, want := range r.Steps {
		s := got.Steps[i]
		if s.Step != want.Step || s.Skip != want.Skip || s.Step == Pair && !slices.Equal(s.Parts, want.Pairs) ||
			(s.Step == OLL || s.Step == PLL) && s.Case != want.Case {
			return false
		}
	}
	return true
}

// Merging turns across steps hides a step's end inside a turn, or removes the
// turns around it altogether. The same steps must still be found in nearly
// every solve. The rest lost several turns in a row, so the true end is out of
// sight and the turns that are left allow another reading.
func TestMergedTurns(t *testing.T) {
	t.Parallel()
	doc, err := os.ReadFile("../../docs/RECON.md")
	if err != nil {
		t.Fatal(err)
	}
	same, hidden, touched, elsewhere, quiet := 0, 0, 0, 0, 0
	// The PLL is lost in these two; the reading must say where it may be.
	lost := map[int]string{4: "PLL-Jb", 21: "PLL-Gd"}
	for _, r := range readLines[Record](t, "cfop-2000.jsonl") {
		merged := cube.OptimizeMoves(parse(t, r.Solve))
		got, err := Read(parse(t, r.Scramble), merged)
		if err != nil {
			t.Fatal(err)
		}
		if !got.Solved || got.Method != "cfop" {
			t.Fatalf("solve %d merged: %q", r.ID, got.Method)
		}
		if len(merged) < len(parse(t, r.Solve)) {
			touched++
		}
		last := got.Steps[len(got.Steps)-1]
		if want := lost[r.ID]; want != "" && (!last.Skip || !strings.Contains(last.Caution, want) || !strings.Contains(got.Text(merged), "CAUTION: "+last.Caution)) {
			t.Errorf("solve %d merged hides %s without saying so:\n%s", r.ID, want, got.Text(merged))
		}
		if r.ID == 21 {
			if lines := strings.SplitAfterN(got.Text(merged), "\n", 6); !strings.Contains(string(doc), lines[5]) {
				t.Errorf("docs/RECON.md does not show solve 21 merged as it reads:\n%s", lines[5])
			}
		}
		joined := false
		for i, s := range got.Steps {
			several := s.Skip || (s.Step == Pair || s.Step == Cross) && len(s.Parts) > 1
			followed := i+1 < len(got.Steps) && got.Steps[i+1].Skip // then the caution may stand there
			if several && !followed && s.Caution == "" {
				t.Errorf("solve %d merged: %s finished several things at once without a caution", r.ID, s.Step)
			}
			joined = joined || several
		}
		if !joined && !sameSteps(r, got) {
			elsewhere++ // the same steps, one of them ended at another state
			quiet += btoi(got.Caution == "")
		}
		if sameSteps(r, got) {
			same++
			if slices.ContainsFunc(got.Steps, func(s Step) bool { return s.Shared || s.Cancelled }) {
				hidden++
			}
		}
	}
	t.Logf("2000 solves, %d shortened by merging: %d read with the same steps, %d of them with an end merging had hidden; %d end a step elsewhere, %d of those without a caution", touched, same, hidden, elsewhere, quiet)
	if same < 1950 || hidden < 100 || elsewhere > 13 || quiet > 1 {
		t.Errorf("merged solves read correctly: %d of 2000, %d with hidden ends, %d elsewhere, %d of those without a caution", same, hidden, elsewhere, quiet)
	}
}

// Solves by other means must not be dressed up as CFOP or Roux: a two-phase
// computer solve, and a scramble simply undone.
func TestOtherMethodsAreRefused(t *testing.T) {
	t.Parallel()
	solver, err := cube.GetSolver("kociemba")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 540; i++ {
		scramble := parse(t, randomScramble(rand.New(rand.NewPCG(99, uint64(i)))))
		var solve []cube.Move
		if i < 40 {
			result, err := solver.Solve(after(t, scramble))
			if err != nil {
				t.Fatal(err)
			}
			solve = result.Solution
		} else {
			for _, m := range slices.Backward(scramble) {
				if !m.Double {
					m.Clockwise = !m.Clockwise
				}
				solve = append(solve, m)
			}
		}
		got, err := Read(scramble, solve)
		if err != nil {
			t.Fatal(err)
		}
		if got.Method != "" || !got.Solved || len(got.Steps) != 1 || got.Steps[0].Step != Unread {
			t.Errorf("%s | %s\n%s", cube.FormatMoves(scramble), cube.FormatMoves(solve), got.Text(solve))
		}
	}
}

// One wrong turn must not cost the steps finished before it. Each solve here
// gets one token turned the other way, swapped for another face, or dropped.
// The reader must keep every earlier step, find the place, and warn on every
// step it names after it.
func TestWrongTurnKeepsEarlierSteps(t *testing.T) {
	t.Parallel()
	broken, kept, refused := 0, 0, 0
	twice, twiceKept := 0, 0 // with a second wrong turn no single change helps
	for _, file := range []string{"cfop-2000.jsonl", "roux-200.jsonl"} {
		for _, r := range readLines[Record](t, file)[:200] {
			for kind := 0; kind < 4; kind++ {
				random := rand.New(rand.NewPCG(11, uint64(r.ID*3+kind)))
				scramble, solve := parse(t, r.Scramble), parse(t, r.Solve)
				n := random.IntN(len(solve))
				for solve[n].Double || strings.ContainsAny(solve[n].String(), "xyz") {
					n = random.IntN(len(solve))
				}
				switch kind {
				case 0:
					solve[n].Clockwise = !solve[n].Clockwise
				case 1:
					solve[n] = parse(t, []string{"U", "R", "F", "L", "B", "D"}[random.IntN(6)])[0]
				case 2:
					solve = slices.Delete(solve, n, n+1)
				case 3:
					other := n + 1 + random.IntN(len(solve)-n)
					if other == len(solve) || solve[other].Double {
						continue
					}
					solve[n].Clockwise, solve[other].Clockwise = !solve[n].Clockwise, !solve[other].Clockwise
				}
				if after(t, scramble, solve).IsSolved() {
					continue // the same turn again
				}
				if kind < 3 {
					broken++
				}
				got, err := Read(scramble, solve)
				if err != nil {
					t.Fatal(err)
				}
				short := slices.Contains(got.Steps[len(got.Steps)-1].Notes, shortNote)
				if kind < 3 && !short && !strings.Contains(got.Caution, "the solve would end solved") && n < len(solve) { // a turn dropped off the end is only an unfinished solve
					t.Errorf("%s solve %d, turn %d: the place is not found: %q", file, r.ID, n+1, got.Caution)
				}
				if kind == 0 && !short && !strings.Contains(got.Caution, fmt.Sprintf("turn %d (", n+1)) {
					t.Errorf("%s solve %d: turn %d reversed, reader says %s", file, r.ID, n+1, got.Caution)
				}
				good, done := true, 0
				for i, want := range r.Steps {
					if want.End > n {
						break
					}
					done++
					if i >= len(got.Steps) {
						good = false
						break
					}
					s := got.Steps[i]
					good = good && got.Method == r.Method && s.Step == want.Step && s.Start == want.Start && s.End == want.End && s.Skip == want.Skip
				}
				if kind == 3 {
					twice += btoi(done > 0)
					twiceKept += btoi(done > 0 && good)
					if got.Method != "" && got.Caution == "" && !short {
						t.Errorf("%s solve %d, two wrong turns: no caution", file, r.ID)
					}
					continue
				}
				if done == 0 {
					refused += btoi(got.Method == "")
				} else if good {
					kept++
				} else {
					t.Errorf("%s solve %d, turn %d, kind %d:\n%s", file, r.ID, n+1, kind, got.Text(solve))
				}
				for i, s := range got.Steps {
					if i >= done && s.Step != Unread && s.End > n+1 && s.Caution == "" && !short {
						t.Errorf("%s solve %d, turn %d: %s at %d has no caution", file, r.ID, n+1, s.Step, s.End)
					}
				}
			}
		}
	}
	t.Logf("%d solves with one wrong turn: %d keep every step before it, %d had none and are refused", broken, kept, refused)
	t.Logf("%d solves with two: %d keep every step before the first", twice, twiceKept)
	if kept+refused != broken || twiceKept*100 < twice*98 {
		t.Error("finished steps were lost to a later wrong turn")
	}
}

// Turns that close the solve belong to the PLL, whatever was made and taken
// back before them.
func TestClosingTurns(t *testing.T) {
	records := readLines[Record](t, "cfop-2000.jsonl")
	last := func(id int, change func([]cube.Move) []cube.Move) (Step, int) {
		solve := change(parse(t, records[id-1].Solve))
		got, err := Read(parse(t, records[id-1].Scramble), solve)
		if err != nil {
			t.Fatal(err)
		}
		return got.Steps[len(got.Steps)-1], len(solve)
	}
	for _, id := range []int{33, 871, 1591} {
		s, n := last(id, func(m []cube.Move) []cube.Move { return slices.Insert(m, len(m)-1, parse(t, "D D'")...) })
		if s.Step != PLL || s.End != n {
			t.Errorf("solve %d with D D' before its last turn ends in %+v", id, s)
		}
	}
	s, n := last(13, func(m []cube.Move) []cube.Move { return m[:len(m)-1] })
	if s.Step != PLL || s.End != n || !slices.Contains(s.Notes, shortNote) {
		t.Errorf("solve 13 without its last turn ends in %+v", s)
	}
	s, n = last(13, func(m []cube.Move) []cube.Move { return append(m, parse(t, "R R'")...) })
	if s.Step != Unread || s.End != n {
		t.Errorf("turns after the cube was solved are read as %+v", s)
	}
}

// notationRows reads the table of docs/RECON.md with the given header: every
// cell in backticks, so that a row cannot be skipped by being written another way.
func notationRows(t *testing.T, header string) (rows [][]string) {
	t.Helper()
	raw, err := os.ReadFile("../../docs/RECON.md")
	if err != nil {
		t.Fatal(err)
	}
	_, table, ok := strings.Cut(string(raw), "\n"+header+"\n")
	if !ok {
		t.Fatalf("docs/RECON.md has no table headed %s", header)
	}
	for i, line := range strings.Split(table, "\n") {
		if i == 0 {
			continue // the rule under the header
		}
		if !strings.HasPrefix(line, "|") {
			break
		}
		var row []string
		for _, cell := range strings.Split(strings.Trim(line, "|"), "|") {
			cell = strings.TrimSpace(cell)
			if len(cell) < 3 || cell[0] != '`' || cell[len(cell)-1] != '`' {
				t.Fatalf("a cell of the table is not in backticks: %s", line)
			}
			row = append(row, cell[1:len(cell)-1])
		}
		rows = append(rows, row)
	}
	return rows
}

// Every way of writing a solve that people paste is read as meant or refused.
func TestNotation(t *testing.T) {
	read := map[string]bool{}
	for _, row := range notationRows(t, "| Form | Written | Read as |") {
		form, text, want := row[0], row[1], row[2]
		read[form] = true
		if moves, err := ParseSolve(text); err != nil || cube.FormatMoves(moves) != want {
			t.Errorf("%s: %q is read as %s, %v; want %s", form, text, cube.FormatMoves(moves), err, want)
		}
	}
	// The forms the document must show.
	for _, form := range []string{"faces", "rotations", "wide with w", "wide in lower case", "slices", "doubles", "inverses", "double with a prime", "prime before the 2", "three quarters", "no spaces", "pauses", "round brackets", "square brackets", "repeat", "repeat after a space", "repeat with a star", "rotation after a bracket", "line comment", "block comment", "time stamp in seconds", "time stamp in minutes", "time stamp in hours", "time stamp without decimals", "time stamp with a penalty", "time stamp of a DNF", "time stamp in square brackets", "time stamp in round brackets", "time stamp with a colon or dash", "smart cube times", "typographic primes", "numbered layers"} {
		if !read[form] {
			t.Errorf("the table has no row for %s", form)
		}
	}
	refused := notationRows(t, "| Written | Refused with |")
	if len(refused) < 12 {
		t.Errorf("only %d refusals are listed", len(refused))
	}
	for _, row := range refused {
		if moves, err := ParseSolve(row[0]); err == nil || err.Error() != row[1] {
			t.Errorf("%q is read as %s with error %v, want %s", row[0], cube.FormatMoves(moves), err, row[1])
		}
	}
	// What no table cell can hold: line ends, and "|" after a time stamp.
	for text, want := range map[string]string{
		"R U\nF D":                "R U F D",
		"R // one\nU // two\r\nF": "R U F",
		"\ufeff12.34 R U\r\n1:02.34 | F\n  0:15 D": "R U F D",
		"R /* over\nlines */ U":                    "R U",
		"R U\n12.5 F":                              "", // one decimal is no time
	} {
		moves, err := ParseSolve(text)
		if want == "" && err == nil || want != "" && (err != nil || cube.FormatMoves(moves) != want) {
			t.Errorf("%q is read as %s, %v; want %q", text, cube.FormatMoves(moves), err, want)
		}
	}
	for text, want := range map[string]ParseError{
		"R U\n  F q":             {Turn: 4, Where: "line 2, column 5"},
		"R\r\nQ":                 {Turn: 2, Where: "line 2, column 1"},
		"R\rQ":                   {Turn: 2, Where: "line 2, column 1"},
		"12.34 R’ // ’’\n\tQ":    {Turn: 2, Where: "line 2, column 2"},
		"R /* a\n b */ Q":        {Turn: 2, Where: "line 2, column 7"},
		"(R U)3 Q":               {Turn: 3, Where: "line 1, column 8"},
		"R@120 U@ Q":             {Turn: 3, Where: "line 1, column 8"},
		"Q\n/* never closed":     {Turn: 1, Where: "line 1, column 1"},
		"R U // Q\nF /* closed?": {Turn: 4, Where: "line 2, column 3"},
	} {
		_, err := ParseSolve(text)
		var at *ParseError
		if !errors.As(err, &at) || at.Turn != want.Turn || at.Where != want.Where {
			t.Errorf("%q: %v, want turn %d, %s", text, err, want.Turn, want.Where)
		}
	}
	// A wide turn and a slice are the same turns as their spellings, on the
	// engine's cube and none of this package's.
	for _, same := range [][]string{{"r", "Rw", "L x"}, {"M", "R L' x'"}, {"u'", "Uw'", "D' y'"}, {"E2", "U2 D2 y2"}, {"S", "F' B z"}} {
		for _, other := range same[1:] {
			if !reflect.DeepEqual(after(t, parse(t, same[0])).Faces, after(t, parse(t, other)).Faces) {
				t.Errorf("%s and %s leave different cubes", same[0], other)
			}
		}
	}
	for text, want := range map[string]string{
		"RUR'U'":                "R U R' U'",
		"R3 U3' M2' f3":         "R' U M2 Fw'",
		"R . U, F.D":            "R U F D",
		"R\u00a0U (R)2\u00a0F":  "R U R R F",
		"R′ U’ F2′ // R U (F)2": "R' U' F2",
		"(R U R' U')2":          "R U R' U' R U R' U'",
		"[R U]3 F":              "R U R U R U F",
		"(R U)*2, (F)×3":        "R U R U F F F",
		"(R U) * 2":             "R U R U",
		"(R U) 2\nF":            "R U R U F",
		"((R U)2 F)2":           "R U R U F R U R U F",
		"(R U R' U') x2 (F)":    "R U R' U' x2 F",
		"(R) 2R r2":             "R 2R Rw2",
		"R U)":                  "R U",
	} {
		if got := cube.FormatMoves(parse(t, text)); got != want {
			t.Errorf("%q is read as %s, want %s", text, got, want)
		}
	}
	for _, text := range []string{"(R U R' U')x2", "[R, U]", "[(R U), D]", "[R: U]", "(R)2R", "(R)0", "R U)2", "2", "R4", "R22", "rw", "Q", "1. R", "R/U", "4R", "(((R U)99)99)99"} {
		if m, err := ParseSolve(text); err == nil {
			t.Errorf("%q is read as %s, want an error", text, cube.FormatMoves(m))
		}
	}
}

// A wrong hold may change the colours named and nothing else, also when turns
// were merged or one is wrong.
func TestWrongHoldChangesOnlyColours(t *testing.T) {
	t.Parallel()
	for _, file := range []string{"cfop-2000.jsonl", "roux-200.jsonl"} {
		for _, r := range readLines[Record](t, file)[:100] {
			solve := parse(t, r.Solve)
			for kind, turns := range [][]cube.Move{solve, cube.OptimizeMoves(solve), slices.Delete(slices.Clone(solve), len(solve)/2, len(solve)/2+1)} {
				var shapes [3]string
				for i, hold := range []string{DefaultHold, CompetitionHold, "red-white"} {
					got, err := ReadText(hold, r.Scramble, cube.FormatMoves(turns))
					if err != nil {
						t.Fatal(err)
					}
					shapes[i] = got.Method + got.Caution
					for _, s := range got.Steps {
						shapes[i] += fmt.Sprint(s.Step, s.Start, s.End, s.Shared, s.Cancelled, s.Skip, s.Case, s.Looks, len(s.Parts), len(s.Notes), s.Caution != "", ";")
					}
				}
				if shapes[0] != shapes[1] || shapes[0] != shapes[2] {
					t.Errorf("%s solve %d, kind %d:\n%s", file, r.ID, kind, strings.Join(shapes[:], "\n"))
				}
			}
		}
	}
}

// No input may crash the parser or grow past the limit.
func FuzzParseSolve(f *testing.F) {
	for _, text := range []string{"(R U)2 [F D']3 // x", "((R)9)9 r3' . 2R", "[R, U])x2 *3", "R′\u00a0U×2",
		"12.34 R U\n1:02.34+: (F)2", "DNF(12.34) R@1200 U'@1350", "R /* a\nb */ U /*", "[0:12] x2´ Mʼ // y"} {
		f.Add(text)
	}
	f.Fuzz(func(t *testing.T, text string) {
		moves, err := ParseSolve(text)
		if err != nil {
			return
		}
		if len(moves) > mostTurns {
			t.Fatalf("%d turns", len(moves))
		}
		again, err := ParseSolve(cube.FormatMoves(moves))
		if err != nil || !slices.Equal(again, moves) {
			t.Fatalf("%q is read as %s, which is read as %s, %v", text, cube.FormatMoves(moves), cube.FormatMoves(again), err)
		}
	})
}

// Colours come from how the cube was held for the scramble. Here the same
// physical solves are written by someone who scrambles in another hold and then
// turns the cube over to the solver's grip. Told the hold, the reader must find
// the recorded steps and colours; the engine says which colours a hold shows.
func TestScrambleHolds(t *testing.T) {
	t.Parallel()
	names := map[cube.Color]string{cube.White: "white", cube.Yellow: "yellow", cube.Red: "red", cube.Orange: "orange", cube.Blue: "blue", cube.Green: "green"}
	holds := map[string]string{}
	for _, roll := range []string{"", "x", "x2", "x'", "z", "z'"} {
		for _, spin := range []string{"", "y", "y2", "y'"} {
			c := after(t, parse(t, roll+" "+spin))
			holds[names[c.Faces[cube.Up][1][1]]+"-"+names[c.Faces[cube.Front][1][1]]] = roll + " " + spin
		}
	}
	if len(holds) != 24 || strings.TrimSpace(holds[CompetitionHold]) != "x2" {
		t.Fatalf("holds: %v", holds)
	}
	read := func(r Record, hold string) (Reading, Record) {
		turns := parse(t, holds[hold])
		scramble := make([]cube.Move, 0, 30)
		for _, m := range parse(t, r.Scramble) {
			turn, err := turnState(m)
			if err != nil {
				t.Fatal(err)
			}
			scramble = append(scramble, spell(view(turn, mustTurn(holds[hold]))))
		}
		var back []cube.Move
		for _, m := range slices.Backward(turns) {
			m.Clockwise = !m.Clockwise || m.Double
			back = append(back, m)
		}
		got, err := ReadText(hold, cube.FormatMoves(scramble), cube.FormatMoves(back)+" "+r.Solve)
		if err != nil {
			t.Fatal(err)
		}
		want := r
		want.Steps = slices.Clone(r.Steps)
		for i := range want.Steps { // the turning over opens the first step
			if i > 0 {
				want.Steps[i].Start += len(back)
			}
			want.Steps[i].End += len(back)
		}
		if got.Hold != hold {
			t.Fatalf("hold is %q, want %q", got.Hold, hold)
		}
		return got, want
	}
	for _, file := range []string{"cfop-2000.jsonl", "roux-200.jsonl"} {
		for i, r := range readLines[Record](t, file)[:200] {
			for hold := range holds {
				if hold != CompetitionHold && i >= 3 {
					continue
				}
				got, want := read(r, hold)
				if diff := compare(want, got); diff != "" {
					t.Errorf("%s solve %d scrambled %s: %s", file, r.ID, hold, diff)
				}
				first := map[string]string{"cfop": "white", "roux": "orange white"}[r.Method]
				if parts := strings.Join(got.Steps[0].Parts, " "); !strings.HasPrefix(parts, first) {
					t.Errorf("%s solve %d scrambled %s starts with %s", file, r.ID, hold, parts)
				}
			}
		}
	}
	for _, hold := range []string{"white", "white-yellow", "WG", "white-white"} {
		if _, err := ReadText(hold, "R", "R'"); err == nil {
			t.Errorf("hold %q is accepted", hold)
		}
	}
	if got, err := ReadText("", "R", "R'"); err != nil || got.Hold != DefaultHold {
		t.Errorf("no hold given is read as %q, %v", got.Hold, err)
	}
}

// A computer solution short of its last turns may stand with a block or a
// cross. That much is true and is named, but never as a method shown.
func TestUnfinishedComputerSolutions(t *testing.T) {
	t.Parallel()
	solver, err := cube.GetSolver("kociemba")
	if err != nil {
		t.Fatal(err)
	}
	named := [4]int{}
	for i := 0; i < 40; i++ {
		scramble := parse(t, randomScramble(rand.New(rand.NewPCG(98, uint64(i)))))
		result, err := solver.Solve(after(t, scramble))
		if err != nil {
			t.Fatal(err)
		}
		for less := 1; less <= 3; less++ {
			solve := result.Solution[:len(result.Solution)-less]
			got, err := Read(scramble, solve)
			if err != nil {
				t.Fatal(err)
			}
			if got.Method == "" {
				continue
			}
			named[less]++
			if len(got.Steps) > 1 && got.Steps[1].Step != Unread || !strings.Contains(got.Caution, "does not show the method") {
				t.Errorf("%s | %s\n%s%s", cube.FormatMoves(scramble), cube.FormatMoves(solve), got.Text(solve), got.Caution)
			}
		}
	}
	t.Logf("of 40, with 1, 2 or 3 turns left off, %v have one step named", named[1:])
}

// Hard is a solve built by hand to sit on an edge of the rule.
type Hard struct {
	ID       int      `json:"id"`
	Kind     string   `json:"kind"`
	Scramble string   `json:"scramble"`
	Solve    string   `json:"solve"`
	Hold     string   `json:"hold"` // top and front colours for the scramble, when not yellow-blue
	Answer   []Answer `json:"answer"`
	Why      string   `json:"why"`
}

// Answer is one step as written by hand. A turn shared by two steps is
// written in both.
type Answer struct {
	Turns     string   `json:"turns"`
	Step      string   `json:"step"`
	Parts     []string `json:"parts"`
	Case      string   `json:"case"`
	Skip      bool     `json:"skip"`
	Shared    bool     `json:"shared"`
	Cancelled bool     `json:"cancelled"`
	Looks     []string `json:"looks"`
	Notes     []string `json:"notes"`
	Caution   string   `json:"caution"`
}

func TestRuleExamples(t *testing.T) {
	examples := readLines[Hard](t, "hard.jsonl")
	kinds := map[string]int{}
	for _, h := range examples {
		kinds[h.Kind]++
		t.Run(fmt.Sprintf("%02d %s", h.ID, h.Kind), func(t *testing.T) {
			if strings.TrimSpace(h.Why) == "" || strings.Contains(h.Why, "\n") {
				t.Error("the why must be one line")
			}
			solve := parse(t, h.Solve)
			got, err := ReadText(h.Hold, h.Scramble, h.Solve)
			if err != nil {
				t.Fatal(err)
			}
			if got.Solved != after(t, parse(t, h.Scramble), solve).IsSolved() {
				t.Errorf("solved is %v", got.Solved)
			}
			if len(got.Steps) != len(h.Answer) {
				t.Fatalf("%d steps, want %d:\n%s", len(got.Steps), len(h.Answer), got.Text(solve))
			}
			at := 0
			for i, want := range h.Answer {
				s := got.Steps[i]
				if s.Start != at {
					t.Errorf("step %d starts at %d, want %d", i+1, s.Start, at)
				}
				at = s.End - btoi(s.Shared)
				have := Answer{cube.FormatMoves(solve[s.Start:s.End]), s.Step, s.Parts, s.Case, s.Skip, s.Shared, s.Cancelled, s.Looks, s.Notes, s.Caution}
				if a, b := fmt.Sprintf("%+v", have), fmt.Sprintf("%+v", want); a != b {
					t.Errorf("step %d\n got %s\nwant %s", i+1, a, b)
				}
			}
			if at != len(solve) {
				t.Errorf("steps end at %d of %d turns", at, len(solve))
			}
		})
	}
	if len(examples) < 40 {
		t.Errorf("%d examples, want at least 40", len(examples))
	}
	for _, kind := range []string{"x-cross", "keyhole pair", "pair built during the cross", "OLL skip", "PLL skip", "partial edge control", "cancelling turns", "rotations mid-solve", "competition scramble"} {
		if kinds[kind] < 2 {
			t.Errorf("only %d examples of %s", kinds[kind], kind)
		}
	}
}

// The hand answers are also checked without the reader: the engine's own
// fixtures must agree that the turns given for a numbered case solve it, and
// that a pair said to be joined drops in with one three-turn insertion.
func TestRuleAnswersAgainstEngine(t *testing.T) {
	names := []string{"blue-red", "blue-orange", "green-orange", "green-red"}
	inserts := [4][2]string{{"R U' R'", "F' U F"}, {"F U' F'", "L' U L"}, {"L U' L'", "B' U B"}, {"B U' B'", "R' U R"}}
	cases, joined := 0, 0
	for _, h := range readLines[Hard](t, "hard.jsonl") {
		grip := map[string]string{"": "", "white-green": "x2 "}[h.Hold]
		scramble, at := parse(t, grip+h.Scramble), 0
		solve := parse(t, h.Solve)
		sharedIn := false
		for _, a := range h.Answer {
			turns := parse(t, a.Turns)
			plain := !sharedIn && !a.Shared && !a.Cancelled
			keyhole := strings.Contains(strings.Join(a.Notes, " "), "keyhole") || strings.Contains(strings.Join(a.Notes, " "), "another slot")
			if a.Case != "" && !strings.HasPrefix(a.Case, "CMLL") && plain && !keyhole {
				if err := cube.VerifyStandardCase(cube.Algorithm{Moves: cube.FormatMoves(turns)}, a.Case); err != nil {
					t.Errorf("example %d: %s for %q: %v", h.ID, a.Case, a.Turns, err)
				}
				cases++
			}
			at += len(turns) - btoi(sharedIn)
			sharedIn = a.Shared
			if a.Step != Cross || a.Parts[0] != "white" {
				continue
			}
			for slot, name := range names {
				if slices.Contains(a.Parts, name) {
					continue
				}
				drops := false
				for _, insert := range inserts[slot] {
					for _, top := range []string{"", "U", "U2", "U'"} {
						c := upright(t, after(t, scramble, solve[:at]))
						if err := c.ApplyMoves(parse(t, top+" "+insert)); err != nil {
							t.Fatal(err)
						}
						drops = drops || cube.F2LSlotSolved(c, slot)
					}
				}
				if said := slices.Contains(a.Notes, name+" pair already joined"); said != drops {
					t.Errorf("example %d: %s joined is %v, answer says %v", h.ID, name, drops, said)
				}
				joined++
			}
		}
	}
	t.Logf("%d cases and %d pairs at the cross agree with the engine", cases, joined)
}

// Every worked example in the document must be what the reader says today
// about the generated solve it names.
func TestDocumentExamples(t *testing.T) {
	raw, err := os.ReadFile("../../docs/RECON.md")
	if err != nil {
		t.Fatal(err)
	}
	records := map[string][]Record{}
	count := map[string]int{}
	for _, block := range strings.Split(string(raw), "\n```recon ")[1:] {
		title, rest, _ := strings.Cut(block, "\n")
		shown, _, closed := strings.Cut(rest, "\n```")
		var file string
		var id int
		if _, err := fmt.Sscanf(title, "%s %d", &file, &id); err != nil || !closed {
			t.Fatalf("example %q: want a file and a solve number", title)
		}
		if records[file] == nil {
			records[file] = readLines[Record](t, file+".jsonl")
		}
		r := records[file][id-1]
		got, err := ReadText("", r.Scramble, r.Solve)
		if err != nil {
			t.Fatal(err)
		}
		if want := strings.TrimSpace(got.Text(parse(t, r.Solve))); strings.TrimSpace(shown) != want {
			t.Errorf("%s: the document shows\n%s\nthe reader says\n%s", title, shown, want)
		}
		count[r.Method]++
	}
	if count["cfop"]+count["roux"] < 12 || count["cfop"] < 6 || count["roux"] < 4 {
		t.Errorf("worked examples: %v", count)
	}
}

// Some listed algorithms are two shorter ones in a row and stand with every
// pair home in between. The document lists them, since they read as two looks.
func TestAlgorithmsReadAsTwoLooks(t *testing.T) {
	library, err := cube.LastLayerLibrary()
	if err != nil {
		t.Fatal(err)
	}
	var twice []string
	check := func(id, kind, moves string) {
		solve := parse(t, moves)
		s := byCenters(mustTurn(moves)).inverse()
		needs := allPairs
		if kind == "PLL" {
			needs |= oriented
		}
		looks, last := 0, state{}
		for i := range solve {
			at := byCenters(mul(s, mustTurn(cube.FormatMoves(solve[:i]))))
			for _, done := range cfopRest(at) {
				if done&needs == needs && done&cfopFinish != cfopFinish && (kind == "PLL" || done&oriented == 0) && (looks == 0 || !sameButTop(last, at, false)) {
					looks, last = looks+1, at
				}
			}
		}
		if looks > 1 {
			twice = append(twice, id)
		}
	}
	for _, entry := range library {
		check(entry.ID, entry.Kind, entry.Moves)
	}
	raw, err := os.ReadFile("../../docs/RECON.md")
	if err != nil {
		t.Fatal(err)
	}
	if line := strings.Join(twice, ", "); !strings.Contains(strings.Join(strings.Fields(string(raw)), " "), line) {
		t.Errorf("docs/RECON.md does not list the two-look algorithms: %s", line)
	}
}
