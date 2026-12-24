package recon

// Every option is judged here with the engine's cube and the engine's own step
// tests, counted again from its text, and looked up again in the site's files.
// Nothing uses the code that made it: not stands, not accept, not the table.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ehrlich-b/cube/internal/cube"
)

// The tests give searches so long that a loaded machine cannot change a result.
const patient = 10 * time.Minute

// generated makes solves no committed file holds.
func generated(t *testing.T, method string, count int, seed uint64) (out []Record) {
	t.Helper()
	var buffer bytes.Buffer
	if err := Generate(&buffer, method, count, seed); err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(strings.TrimSpace(buffer.String()), "\n") {
		var r Record
		if err := json.Unmarshal([]byte(line), &r); err != nil {
			t.Fatal(err)
		}
		out = append(out, r)
	}
	return out
}

func improved(t *testing.T, hold, scramble, solve string, limit time.Duration) Reading {
	t.Helper()
	r, err := ReadText(hold, scramble, solve)
	if err == nil {
		err = r.Improve(limit)
	}
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// counts is face turns and slice turns as TestGeneratedSteps counts them.
func counts(moves []cube.Move) (htm, stm int) {
	stm = cube.TurnCount(moves)
	htm = stm
	for _, m := range moves {
		if m.Slice != cube.NoSlice {
			htm++
		}
	}
	return htm, stm
}

func sameFaces(a, b *cube.Cube) bool {
	for f := range a.Faces {
		for r := range a.Faces[f] {
			if !slices.Equal(a.Faces[f][r], b.Faces[f][r]) {
				return false
			}
		}
	}
	return true
}

// keeps reports how got fails to be as good as want: the same cube, or one with
// everything want has finished.
func keeps(t *testing.T, method, cross string, want, got *cube.Cube) string {
	t.Helper()
	if method == "roux" {
		if sameFaces(upright(t, got), upright(t, want)) {
			return ""
		}
		if a, b := rouxDone(t, got), rouxDone(t, want); a < b {
			return fmt.Sprintf("%d Roux steps stand, want %d", a, b)
		}
		return ""
	}
	if cross != "white" && cross != "" {
		return keepsOn(t, cross, want, got)
	}
	a, b := upright(t, got), upright(t, want)
	switch {
	case sameFaces(a, b):
	case !cube.WhiteCrossSolved(a):
		return "the cross does not stand"
	case cube.OLLSolved(b) && allSlots(b) && !cube.OLLSolved(a):
		return "the top is not one colour"
	case b.IsSolved() && !a.IsSolved():
		return "the cube is not solved"
	}
	for slot := range 4 {
		if cube.F2LSlotSolved(b, slot) && !cube.F2LSlotSolved(a, slot) {
			return fmt.Sprintf("pair %d is gone", slot)
		}
	}
	return ""
}

// keepsOn is keeps for a cross of another colour, which the engine has no step
// tests for: the cube is rolled to put that colour underneath, and the front
// right pair is looked at from each side in turn.
func keepsOn(t *testing.T, cross string, want, got *cube.Cube) string {
	t.Helper()
	colour, ok := map[string]cube.Color{"white": cube.White, "yellow": cube.Yellow, "red": cube.Red, "orange": cube.Orange, "blue": cube.Blue, "green": cube.Green}[cross]
	if !ok {
		return "no such colour as " + cross
	}
	stand := func(c *cube.Cube) (edges bool, pairs [4]bool, top, solved bool) {
		for _, roll := range []string{"", "x", "x2", "x'", "z", "z'"} {
			held := copied(c)
			held.ApplyMoves(parse(t, roll))
			if held.Faces[cube.Down][1][1] != colour {
				continue
			}
			is := func(f cube.Face, row, col int) bool { return held.Faces[f][row][col] == held.Faces[f][1][1] }
			edges = is(cube.Down, 0, 1) && is(cube.Down, 1, 0) && is(cube.Down, 1, 2) && is(cube.Down, 2, 1) &&
				is(cube.Front, 2, 1) && is(cube.Right, 2, 1) && is(cube.Back, 2, 1) && is(cube.Left, 2, 1)
			top = true
			for row := range 3 {
				for col := range 3 {
					top = top && is(cube.Up, row, col)
				}
			}
			solved = held.IsSolved()
			// The front right slot, from each of the four sides, named by the
			// colour then in front.
			for range 4 {
				done := is(cube.Down, 0, 2) && is(cube.Front, 2, 2) && is(cube.Right, 2, 0) && is(cube.Front, 1, 2) && is(cube.Right, 1, 0)
				pairs[quarter(held, colour)] = done
				held.ApplyMoves(parse(t, "y"))
			}
			return
		}
		t.Fatalf("no roll puts %s underneath", cross)
		return
	}
	e1, p1, top1, s1 := stand(got)
	e2, p2, top2, s2 := stand(want)
	switch {
	case !e2:
		return "the cross does not stand in the solve itself"
	case !e1:
		return "the cross does not stand"
	case s2 && !s1:
		return "the cube is not solved"
	case top2 && p2 == [4]bool{true, true, true, true} && !top1:
		return "the top is not one colour"
	}
	for i := range p2 {
		if p2[i] && !p1[i] {
			return fmt.Sprintf("pair %d is gone", i)
		}
	}
	return ""
}

// quarter numbers the four slots by the colour in front, going round the
// colours that are not the cross's or its opposite's.
func quarter(held *cube.Cube, cross cube.Color) int {
	opposite := held.Faces[cube.Up][1][1]
	n := 0
	for _, c := range []cube.Color{cube.White, cube.Yellow, cube.Red, cube.Orange, cube.Blue, cube.Green} {
		if c == cross || c == opposite {
			continue
		}
		if c == held.Faces[cube.Front][1][1] {
			return n
		}
		n++
	}
	return 0
}

func allSlots(c *cube.Cube) bool {
	for slot := range 4 {
		if !cube.F2LSlotSolved(c, slot) {
			return false
		}
	}
	return true
}

// bare drops the rotations and top turns before, and the top turns after, which
// are all that may differ between a page's algorithm and one shown.
func bare(moves []cube.Move) string {
	top := func(m cube.Move) bool {
		return m.Rotation == cube.NoRotation && m.Slice == cube.NoSlice && m.Face == cube.Up && !m.Wide && m.Layer == 0
	}
	for len(moves) > 0 && (moves[0].Rotation != cube.NoRotation || top(moves[0])) {
		moves = moves[1:]
	}
	for len(moves) > 0 && top(moves[len(moves)-1]) {
		moves = moves[:len(moves)-1]
	}
	return cube.FormatMoves(moves)
}

// onPage reports whether the turns are an algorithm of the page, as the site's
// files have it, after any rotations and top turns.
func onPage(t *testing.T, page string, moves []cube.Move) bool {
	t.Helper()
	s, err := site()
	if err != nil {
		t.Fatal(err)
	}
	var ways []string
	if name, ok := strings.CutPrefix(page, "F2L-"); ok {
		var n int
		fmt.Sscanf(name, "%d", &n)
		slot := 0
		for i, suffix := range []string{"-FL", "-BL", "-BR"} {
			if strings.HasSuffix(name, suffix) {
				slot = i + 1
			}
		}
		for _, way := range s.pairs[n-1] {
			// The site's own rule for another slot: letters go round F, L, B, R.
			ways = append(ways, strings.NewReplacer(
				"F", string("FLBR"[slot%4]), "L", string("FLBR"[(1+slot)%4]),
				"B", string("FLBR"[(2+slot)%4]), "R", string("FLBR"[(3+slot)%4])).Replace(way))
		}
	} else {
		ways = []string{s.lead[page]}
		for _, way := range s.ways {
			if way.page == page {
				ways = append(ways, way.moves)
			}
		}
	}
	shown := bare(moves)
	return slices.ContainsFunc(ways, func(way string) bool { return bare(parse(t, way)) == shown })
}

// judged is one option with the step it is for.
type judged struct {
	record        Record
	reading       *Reading
	i             int
	o             Option
	published     bool // its turns must be on its page
	end           int  // the last step it replaces
	scramble, was []cube.Move
}

func options(b *Better) (out []*Option) {
	for _, o := range []*Option{b.Listed, b.Computer, b.Search, b.OneLook, b.OneLookComputer} {
		if o != nil {
			out = append(out, o)
		}
	}
	return out
}

// wrongOption says everything that is wrong with one option.
func wrongOption(t *testing.T, j judged) (wrong []string) {
	t.Helper()
	bad := func(format string, a ...any) { wrong = append(wrong, fmt.Sprintf(format, a...)) }
	s, last, o := j.reading.Steps[j.i], j.reading.Steps[j.end], j.o
	moves, err := ParseSolve(o.Moves)
	if err != nil {
		return []string{err.Error()}
	}
	first := parse(t, o.First)
	got := after(t, j.scramble, j.was[:s.Start], first, moves)
	want := after(t, j.scramble, j.was[:last.End])
	cross := ""
	if j.reading.Method == "cfop" {
		cross = j.reading.Steps[0].Parts[0]
	}
	if why := keeps(t, j.reading.Method, cross, want, got); why != "" {
		bad("%s", why)
	}
	htm, stm := counts(moves)
	joinH, joinS := counts(first)
	doneH, doneS := s.HTM, s.STM
	if j.end != j.i {
		doneH, doneS = s.HTM+last.HTM, s.STM+last.STM
	}
	if htm != o.HTM || stm != o.STM {
		bad("counted %d HTM %d STM, shown %d %d", htm, stm, o.HTM, o.STM)
	}
	if htm+joinH > doneH || stm+joinS > doneS || htm+joinH == doneH && stm+joinS == doneS {
		bad("%d HTM %d STM is not shorter than %d %d", htm+joinH, stm+joinS, doneH, doneS)
	}
	// A cancelled closing turn comes back and is counted against the option.
	endH, endS := closingTurns(t, j.scramble, j.was[:last.to.token], last)
	if h, s := closingTurns(t, j.scramble, j.was[:s.from.token], Step{Cancelled: s.from.inside || s.from.undone, to: s.from}); h != joinH || s != joinS {
		bad("%q to start counts %d HTM %d STM, the step began %d %d away", o.First, joinH, joinS, h, s)
	}
	savedH, savedS := doneH-htm-joinH-endH, doneS-stm-joinS-endS
	if o.SavedHTM != savedH || o.SavedSTM != savedS {
		bad("saves %d HTM %d STM, shown %d %d", savedH, savedS, o.SavedHTM, o.SavedSTM)
	}
	if o.Kind != KindSearch {
		shown := moves
		// Turns of the solver's own may lead up to the case.
		for k := s.Start; !onPage(t, o.Page, shown); k++ {
			prefix := cube.FormatMoves(parse(t, cube.FormatMoves(j.was[s.Start:min(k+1, s.End)])))
			rest, ok := strings.CutPrefix(cube.FormatMoves(moves), prefix+" ")
			if s.Step == Pair && (s.from.inside || s.from.undone) {
				// The turns that lead up to the case begin part-way through
				// a written turn; the replay above is what judges them.
				if !slices.ContainsFunc(moves, func(cube.Move) bool {
					moves = moves[1:]
					return onPage(t, o.Page, moves)
				}) {
					bad("%q does not end in an algorithm of page %s", o.Moves, o.Page)
				}
				break
			}
			if k >= s.End || s.Step != Pair {
				bad("%q is not on page %s", o.Moves, o.Page)
				break
			}
			if ok {
				shown = parse(t, rest)
			}
		}
	}
	return wrong
}

// closingTurns counts, without the reader's own counting, the fewest turns
// from where the written turns stand to the hidden state a step ended at: face
// turns, and turns of one axis. Only a step marked cancelled has any.
func closingTurns(t *testing.T, scramble, written []cube.Move, last Step) (htm, stm int) {
	t.Helper()
	if !last.Cancelled {
		return 0, 0
	}
	start := byCenters(stateAfter(t, scramble, written))
	var faces, axes []state
	for _, a := range strings.Fields("R U F") {
		b := map[string]string{"R": "L", "U": "D", "F": "B"}[a]
		for _, x := range []string{"", a, a + "2", a + "'"} {
			for _, y := range []string{"", b, b + "2", b + "'"} {
				if x == "" && y == "" {
					continue
				}
				turn := mustTurn(x + " " + y)
				axes = append(axes, turn)
				if x == "" || y == "" {
					faces = append(faces, turn)
				}
			}
		}
	}
	fewest := func(turns []state) int {
		reached := []state{start}
		for n := 0; n <= 4; n++ {
			if slices.Contains(reached, last.to.state) {
				return n
			}
			var next []state
			seen := map[state]bool{}
			for _, s := range reached {
				for _, turn := range turns {
					if to := mul(s, turn); !seen[to] {
						seen[to] = true
						next = append(next, to)
					}
				}
			}
			reached = next
		}
		t.Fatal("a hidden end more than four turns away")
		return 0
	}
	return fewest(faces), fewest(axes)
}

func stateAfter(t *testing.T, parts ...[]cube.Move) state {
	t.Helper()
	s := identity()
	for _, moves := range parts {
		for _, m := range moves {
			turn, err := turnState(m)
			if err != nil {
				t.Fatal(err)
			}
			s = mul(s, turn)
		}
	}
	return s
}

// unnamed says which steps with a case read do not name its page.
func unnamed(r *Reading) (out []string) {
	for _, s := range r.Steps {
		if s.Case == "" || s.Step != Pair && s.Step != OLL && s.Step != PLL || s.Step == Pair && len(s.Parts) != 1 {
			continue
		}
		p := s.Better.Published
		if p == nil || p.Page != s.Case && !(s.Step == Pair && strings.HasPrefix(p.Page, s.Case+"-")) {
			out = append(out, fmt.Sprintf("%s %s: the page is not named: %+v, %q", s.Step, s.Case, p, s.Better.Note))
		}
	}
	return out
}

// check judges every option of an improved reading and tallies them by kind.
func check(t *testing.T, r Record, scramble []cube.Move, got *Reading, tally map[string]int) (failures []string) {
	t.Helper()
	solve := parse(t, r.Solve)
	for _, why := range unnamed(got) {
		failures = append(failures, fmt.Sprintf("solve %d %s", r.ID, why))
	}
	for i, s := range got.Steps {
		b := s.Better
		if b == nil {
			return []string{fmt.Sprintf("solve %d: %s has no answer", r.ID, s.Step)}
		}
		if len(options(b)) == 0 && b.Note == "" {
			failures = append(failures, fmt.Sprintf("solve %d %s: nothing shown and nothing said", r.ID, s.Step))
		}
		if p := b.Published; p != nil {
			lead, err := site()
			if err != nil {
				t.Fatal(err)
			}
			id := strings.TrimSuffix(strings.TrimSuffix(strings.TrimSuffix(p.Page, "-FL"), "-BL"), "-BR")
			htm, stm := counts(parse(t, lead.lead[id]))
			if htm != p.HTM || stm != p.STM || s.Step != Pair && p.Page != s.Case {
				failures = append(failures, fmt.Sprintf("solve %d %s: published %+v, case %s, its lead is %d %d", r.ID, s.Step, p, s.Case, htm, stm))
			}
			tally[s.Step+" page named"]++
		}
		for _, o := range options(b) {
			end := i
			if o.Kind == KindOneLook {
				end = i + 1
			}
			j := judged{record: r, reading: got, i: i, o: *o, end: end, scramble: scramble, was: solve}
			for _, why := range wrongOption(t, j) {
				failures = append(failures, fmt.Sprintf("solve %d %s %s (%s): %s", r.ID, s.Step, kindOf(o), o.Moves, why))
			}
			tally[s.Step+" "+kindOf(o)]++
			tally["all"]++
			tally["longest"] = max(tally["longest"], o.HTM)
		}
	}
	return failures
}

func report(t *testing.T, tally map[string]int, failures []string, solves int) {
	t.Helper()
	var kinds []string
	for k := range tally {
		kinds = append(kinds, k)
	}
	sort.Strings(kinds)
	for _, k := range kinds {
		t.Logf("%6d %s", tally[k], k)
	}
	t.Logf("%d solves, %d options checked, %d failures", solves, tally["all"], len(failures))
	for i, f := range failures {
		if i == 20 {
			break
		}
		t.Error(f)
	}
	if len(failures) > 0 {
		t.Errorf("%d failures", len(failures))
	}
}

// Every option for 300 CFOP and 100 Roux solves, made for this test, does what
// the step did, in fewer turns.
func TestBetter(t *testing.T) {
	t.Parallel()
	tally, failures, solves := map[string]int{}, []string{}, 0
	for method, count := range map[string]int{"cfop": 300, "roux": 100} {
		for _, r := range generated(t, method, count, 5150) {
			got := improved(t, "", r.Scramble, r.Solve, patient)
			failures = append(failures, check(t, r, parse(t, r.Scramble), &got, tally)...)
			solves++
			for _, s := range got.Steps {
				if s.Better.SearchStopped {
					failures = append(failures, fmt.Sprintf("solve %d %s: a search ran past %s", r.ID, s.Step, patient))
				}
			}
		}
	}
	// A test that found nothing to check would pass for nothing.
	for _, kind := range []string{
		"pair published lead", "pair other known", "pair search", "pair page named",
		"oll published lead", "oll other known", "oll computer-found", "oll one-look known", "oll one-look computer", "oll page named",
		"pll published lead", "pll other known", "pll computer-found", "pll page named",
		"cmll published lead", "cmll other known", "cmll computer-found",
	} {
		if tally[kind] == 0 {
			failures = append(failures, "no option of the kind "+kind+" was checked")
		}
	}
	report(t, tally, failures, solves)
}

// The judge notices a turn changed, a turn dropped, a turn too many, a wrong
// count and a page that does not have the turns.
func TestBetterCheckCanFail(t *testing.T) {
	t.Parallel()
	records := readLines[Record](t, "cfop-2000.jsonl")[:12]
	tried := 0
	for _, r := range records {
		got := improved(t, "", r.Scramble, r.Solve, patient)
		for i, s := range got.Steps {
			for _, o := range options(s.Better) {
				end := i
				if o.Kind == KindOneLook {
					end = i + 1
				}
				j := judged{record: r, reading: &got, i: i, o: *o, end: end, scramble: parse(t, r.Scramble), was: parse(t, r.Solve)}
				if wrong := wrongOption(t, j); len(wrong) > 0 {
					t.Fatal(wrong)
				}
				words := strings.Fields(o.Moves)
				dropped := j
				dropped.o.Moves = strings.Join(words[:len(words)-1], " ")
				broken := j
				changed := slices.Clone(words)
				changed[len(changed)/2] = map[bool]string{true: "B2", false: "F2"}[changed[len(changed)/2] != "B2"]
				broken.o.Moves = strings.Join(changed, " ")
				longer := j
				longer.o.Moves = o.Moves + strings.Repeat(" D D'", s.HTM+20)
				miscounted := j
				miscounted.o.HTM--
				for name, bad := range map[string]judged{"a dropped turn": dropped, "a changed turn": broken, "too many turns": longer, "a wrong count": miscounted} {
					// Dropping a last top turn can leave the step still done.
					if name == "a dropped turn" && strings.HasPrefix(words[len(words)-1], "U") && s.Step != PLL && o.Kind != KindOneLook {
						continue
					}
					tried++
					if len(wrongOption(t, bad)) == 0 {
						t.Errorf("solve %d %s: %s is not noticed in %q", r.ID, s.Step, name, o.Moves)
					}
				}
				if o.Kind != KindSearch {
					moved := j
					moved.o.Page = map[bool]string{true: "OLL-1", false: "OLL-2"}[o.Page != "OLL-1"]
					if len(wrongOption(t, moved)) == 0 {
						t.Errorf("solve %d %s: a wrong page is not noticed for %q", r.ID, s.Step, o.Moves)
					}
				}
			}
		}
	}
	if tried < 300 {
		t.Errorf("only %d broken options were tried", tried)
	}
	t.Logf("%d broken options, all noticed", tried)
}

// savings is what the best options save at each step, for two writings of one
// solve to agree on.
func savings(r Reading) (out []string) {
	for _, s := range r.Steps {
		line := s.Step
		for _, o := range []*Option{s.Better.Best(), s.Better.OneLook, s.Better.OneLookComputer} {
			if o == nil {
				line += " -"
				continue
			}
			line += fmt.Sprintf(" %d/%d", o.SavedHTM, o.SavedSTM)
		}
		if p := s.Better.Published; p != nil {
			line += fmt.Sprintf(" %d", p.HTM)
		}
		out = append(out, line)
	}
	return out
}

// Written from another grip, with other rotations and wide turns, a solve saves
// the same, and every option still passes for the hand as it then is.
func TestBetterAnyGrip(t *testing.T) {
	t.Parallel()
	random := rand.New(rand.NewPCG(77, 1))
	tally := map[string]int{}
	var failures []string
	records := append(readLines[Record](t, "cfop-2000.jsonl")[300:340], readLines[Record](t, "roux-1000.jsonl")[:12]...)
	for _, r := range records {
		plain := improved(t, "", r.Scramble, r.Solve, patient)
		as := otherGrip(t, random, parse(t, r.Solve), plain.Steps, false)
		other := r
		other.Solve = cube.FormatMoves(as.moves)
		got := improved(t, "", r.Scramble, other.Solve, patient)
		failures = append(failures, check(t, other, parse(t, r.Scramble), &got, tally)...)
		if a, b := savings(plain), savings(got); !slices.Equal(a, b) {
			failures = append(failures, fmt.Sprintf("solve %d: %v, rewritten %v", r.ID, a, b))
		}
	}
	report(t, tally, failures, len(records))
}

// A step that also left a later one done, a skip, is only replaced by turns that
// leave it done too.
func TestBetterKeepsSkips(t *testing.T) {
	t.Parallel()
	tally := map[string]int{}
	var failures []string
	solves, held := 0, 0
	for _, r := range readLines[Record](t, "cfop-2000.jsonl") {
		if !slices.ContainsFunc(r.Steps, func(s TrueStep) bool { return (s.Step == OLL || s.Step == PLL) && s.Skip }) {
			continue
		}
		got := improved(t, "", r.Scramble, r.Solve, patient)
		failures = append(failures, check(t, r, parse(t, r.Scramble), &got, tally)...)
		solves++
		for i, s := range got.Steps {
			if i+1 < len(got.Steps) && got.Steps[i+1].Skip && s.Better.Best() != nil {
				held++
			}
		}
	}
	if solves < 10 || held == 0 {
		t.Errorf("%d solves with a skip, %d steps before one bettered", solves, held)
	}
	report(t, tally, failures, solves)
}

// Solves with turns merged across steps: the turn that comes back is counted,
// and the whole solve with the option put in is shorter by what was claimed.
func TestBetterMergedTurns(t *testing.T) {
	t.Parallel()
	tally := map[string]int{}
	var failures []string
	joined, spliced := 0, 0
	records := readLines[Record](t, "cfop-2000.jsonl")[:150]
	for _, r := range records {
		scramble := parse(t, r.Scramble)
		solve := cube.OptimizeMoves(parse(t, r.Solve))
		got := improved(t, "", r.Scramble, cube.FormatMoves(solve), patient)
		for _, why := range unnamed(&got) {
			failures = append(failures, fmt.Sprintf("solve %d %s", r.ID, why))
		}
		for _, s := range got.Steps {
			if strings.HasPrefix(s.Better.Note, "not searched") && s.Step != Unread {
				failures = append(failures, fmt.Sprintf("solve %d %s: %s", r.ID, s.Step, s.Better.Note))
			}
		}
		var parts []string
		for i, s := range got.Steps {
			parts = append(parts, s.Parts...)
			last := s
			for _, o := range options(s.Better) {
				last = s
				if o.Kind == KindOneLook {
					last = got.Steps[i+1]
				}
				moves, first := parse(t, o.Moves), parse(t, o.First)
				after1 := upright(t, after(t, scramble, solve[:s.Start], first, moves))
				tally[s.Step+" "+kindOf(o)]++
				tally["all"]++
				joined += btoi(o.First != "" || last.Cancelled)
				// The parts the reading names must all stand.
				for slot, name := range []string{"blue-red", "blue-orange", "green-orange", "green-red"} {
					if slices.Contains(parts, name) && !cube.F2LSlotSolved(after1, slot) {
						failures = append(failures, fmt.Sprintf("solve %d %s: %q loses %s", r.ID, s.Step, o.Moves, name))
					}
				}
				if !cube.WhiteCrossSolved(after1) || (s.Step == OLL || s.Step == PLL) && !cube.OLLSolved(after1) ||
					last.Step == PLL && got.Solved && last.End == len(solve) && !after1.IsSolved() {
					failures = append(failures, fmt.Sprintf("solve %d %s: %q does not finish the step", r.ID, s.Step, o.Moves))
				}
				htm, stm := counts(moves)
				joinH, joinS := counts(first)
				endH, endS := closingTurns(t, scramble, solve[:last.to.token], last)
				if o.SavedHTM != s.HTM+btoi(o.Kind == KindOneLook)*last.HTM-htm-joinH-endH || o.SavedSTM != s.STM+btoi(o.Kind == KindOneLook)*last.STM-stm-joinS-endS {
					failures = append(failures, fmt.Sprintf("solve %d %s: %q miscounts what it saves", r.ID, s.Step, o.Moves))
				}
				if !last.Shared && !last.Cancelled && sameFaces(upright(t, after(t, scramble, solve[:last.End])), after1) {
					spliced++
					whole := slices.Concat(solve[:s.Start], first, moves, solve[last.End:])
					a, b := counts(whole)
					c, d := counts(solve)
					if a > c-o.SavedHTM || b > d-o.SavedSTM {
						failures = append(failures, fmt.Sprintf("solve %d %s: the whole solve with %q is %d/%d against %d/%d, claimed %d/%d", r.ID, s.Step, o.Moves, a, b, c, d, o.SavedHTM, o.SavedSTM))
					}
				}
			}
		}
	}
	if joined == 0 || spliced == 0 {
		t.Errorf("%d options over a merged turn, %d spliced into the solve", joined, spliced)
	}
	t.Logf("%d options count a merged turn, %d spliced into their whole solves", joined, spliced)
	report(t, tally, failures, len(records))
}

// Read with another hold, the options are still for the hand.
func TestBetterCompetitionHold(t *testing.T) {
	t.Parallel()
	tally := map[string]int{}
	var failures []string
	records := readLines[Record](t, "cfop-2000.jsonl")[:30]
	for _, r := range records {
		scramble, solve := competition(t, r)
		turns := cube.FormatMoves(solve)
		got := improved(t, CompetitionHold, scramble, turns, patient)
		_, held, err := parseHold(CompetitionHold)
		if err != nil {
			t.Fatal(err)
		}
		other := r
		other.Solve = turns
		failures = append(failures, check(t, other, slices.Concat(held, parse(t, scramble)), &got, tally)...)
	}
	report(t, tally, failures, len(records))
}

// A search that runs out of time says so, and the published ways are still given.
func TestBetterStoppedSearch(t *testing.T) {
	t.Parallel()
	stopped, published, said := 0, 0, 0
	for _, r := range readLines[Record](t, "cfop-2000.jsonl")[:30] {
		got := improved(t, "", r.Scramble, r.Solve, time.Nanosecond)
		for _, s := range got.Steps {
			b := s.Better
			if !b.SearchStopped {
				continue
			}
			stopped++
			published += btoi(b.Listed != nil || b.Computer != nil)
			if b.Note != "" {
				said++
				if b.Note != NothingShorter+" in 1ns" {
					t.Errorf("solve %d %s: a stopped search says %q", r.ID, s.Step, b.Note)
				}
			}
			if !strings.Contains(b.text(s), "stopped") && !strings.Contains(b.text(s), "in 1ns") {
				t.Errorf("solve %d %s: the text does not say the search stopped:\n%s", r.ID, s.Step, b.text(s))
			}
		}
	}
	if stopped == 0 || published == 0 {
		t.Errorf("%d searches stopped, %d of those steps with a published way", stopped, published)
	}
	t.Logf("%d searches stopped, %d with a published way, %d with nothing", stopped, published, said)
}

// An H perm done with slices is 7 slice turns and 11 face turns: a face-turn way
// of 10 is no shorter.
func TestBetterNeedsBothCounts(t *testing.T) {
	var on plan
	for _, p := range plans("cfop") {
		if p.colour(d) == "white" {
			on = p
			break
		}
	}
	const slices = "M2 U M2 U2 M2 U M2"
	h := byCenters(mustTurn(slices)).inverse()
	a := &attempt{on: on, start: mul(mul(on.hold, h), on.hold.inverse()), grip: on.hold, done: cfopFinish, solved: true, htm: 11, stm: 7}
	if _, ok := a.accept(KindPublished, "", "", slices); ok {
		t.Error("the turns as done are taken as shorter")
	}
	var listed, computer *Option
	layerWays(a, KindPublished, &listed, &computer)
	refused := 0
	for _, o := range []*Option{listed, computer} {
		if o != nil && (o.HTM > 11 || o.STM > 7) {
			t.Errorf("%q: %d HTM %d STM is taken against 11 and 7", o.Moves, o.HTM, o.STM)
		}
	}
	for _, way := range published().layer {
		for _, w := range way {
			if w.page == "PLL-H" && w.htm < 11 && w.stm > 7 {
				for _, rotation := range gripWords {
					if _, ok := a.accept(KindPublished, "", "", compose(rotation, 0, w.moves, 0)); ok {
						t.Errorf("%q: fewer face turns and more slice turns is taken", w.moves)
					}
					refused++
				}
			}
		}
	}
	// The same way is taken against a solve that used more of both.
	a.htm, a.stm = 20, 20
	var better, found *Option
	layerWays(a, KindPublished, &better, &found)
	if better == nil {
		t.Error("no way for an H perm done in 20 turns")
	}
	t.Logf("%d shorter-in-one-count candidates refused", refused)
}

// Every step of an unread solve says it was not searched.
func TestBetterUnread(t *testing.T) {
	got := improved(t, "", "R U F D L B", "R R R", patient)
	for _, s := range got.Steps {
		if s.Step != Unread || s.Better.Note != NotSearched || len(options(s.Better)) != 0 {
			t.Errorf("%s: %+v", s.Step, s.Better)
		}
	}
}

// The generator's cross, blocks and last six edges are already shortest, so
// their searches are tried on solves with turns wasted in them: "U D D' U'"
// changes nothing and leaves every step where it was.
func TestBetterWastedTurns(t *testing.T) {
	t.Parallel()
	tally := map[string]int{}
	var failures []string
	records := append(readLines[Record](t, "roux-1000.jsonl")[:25], readLines[Record](t, "cfop-2000.jsonl")[:12]...)
	for _, r := range records {
		solve := parse(t, r.Solve)
		var wasted []cube.Move
		done := 0
		wastedKinds := map[string]bool{}
		for _, s := range r.Steps {
			if s.End-s.Start < 2 || s.Step == CMLL || s.Step == OLL || s.Step == PLL || s.Step == Pair {
				continue
			}
			// The original way must fit inside the block search's depth cap;
			// wasting turns cannot make an eleven-turn block searchable at ten.
			if (s.Step == FirstBlock || s.Step == NextBlock) && cube.TurnCount(solve[s.Start:s.End]) > SearchDepth {
				continue
			}
			wastedKinds[s.Step] = true
			mid := s.Start + 1
			wasted = append(wasted, solve[done:mid]...)
			wasted = append(wasted, parse(t, "D F B B' F' D'")...)
			done = mid
		}
		other := r
		other.Solve = cube.FormatMoves(append(wasted, solve[done:]...))
		got := improved(t, "", r.Scramble, other.Solve, patient)
		failures = append(failures, check(t, other, parse(t, r.Scramble), &got, tally)...)
		for _, s := range got.Steps {
			if !wastedKinds[s.Step] {
				continue
			}
			delete(wastedKinds, s.Step)
			if s.Better.SearchStopped {
				t.Logf("solve %d %s: search cut off", r.ID, s.Step)
			} else if s.Better.Best() == nil {
				failures = append(failures, fmt.Sprintf("solve %d %s: wasted turns but no shorter option (%s)", r.ID, s.Step, s.Better.Note))
			}
		}
		for kind := range wastedKinds {
			failures = append(failures, fmt.Sprintf("solve %d %s: wasted step was not read", r.ID, kind))
		}
	}
	for _, kind := range []string{"cross search", "first block search", "second block search", "eo search", "left-right search", "last four search"} {
		if tally[kind] == 0 {
			failures = append(failures, "no option of the kind "+kind+" was checked")
		}
	}
	report(t, tally, failures, len(records))
}

// Crosses of other colours, and solves written by hand: the hard examples, and
// generated solves read under other holds, which gives every colour a turn.
func TestBetterOtherCrosses(t *testing.T) {
	t.Parallel()
	tally, crosses := map[string]int{}, map[string]int{}
	var failures []string
	solves := 0
	one := func(r Record, hold string) {
		got := improved(t, hold, r.Scramble, r.Solve, patient)
		if hold == "" {
			hold = DefaultHold
		}
		_, turned, err := parseHold(hold)
		if err != nil {
			t.Fatal(err)
		}
		failures = append(failures, check(t, r, slices.Concat(turned, parse(t, r.Scramble)), &got, tally)...)
		solves++
		if got.Method == "cfop" && len(options(got.Steps[0].Better))+len(options(got.Steps[1].Better)) > 0 {
			crosses[got.Steps[0].Parts[0]]++
		}
	}
	for i, h := range readLines[Hard](t, "hard.jsonl") {
		one(Record{ID: i + 1, Scramble: h.Scramble, Solve: h.Solve}, h.Hold)
	}
	for _, hold := range []string{"white-green", "red-white", "green-red", "blue-white", "orange-yellow"} {
		for _, r := range readLines[Record](t, "cfop-2000.jsonl")[500:506] {
			one(r, hold)
		}
	}
	if len(crosses) != 6 {
		t.Errorf("options were judged on crosses of %v only", crosses)
	}
	t.Logf("cross colours: %v", crosses)
	report(t, tally, failures, solves)
}

// With cancelling turns merged, ends and starts are hidden inside the turns
// written. Every case read still names its page, and what is offered from a
// hidden moment passes the same judge. The searches are cut short, which the
// pages do not depend on.
func TestBetterMergedNamesPages(t *testing.T) {
	t.Parallel()
	tally := map[string]int{}
	var failures []string
	named, hidden, partWay, solves := 0, 0, 0, 0
	one := func(r Record, hold string, solve []cube.Move) {
		other := r
		other.Solve = cube.FormatMoves(solve)
		got := improved(t, hold, r.Scramble, other.Solve, time.Millisecond)
		if hold == "" {
			hold = DefaultHold
		}
		_, turned, err := parseHold(hold)
		if err != nil {
			t.Fatal(err)
		}
		failures = append(failures, check(t, other, slices.Concat(turned, parse(t, r.Scramble)), &got, tally)...)
		solves++
		for _, s := range got.Steps {
			b := s.Better
			if b.Published != nil {
				named++
				hidden += btoi(s.from.inside || s.from.undone)
				partWay += btoi(s.Step == Pair && (s.from.inside || s.from.undone) && b.Listed != nil && strings.Contains(strings.Join(s.Notes, " "), "another slot"))
			}
			if s.Step != Unread && strings.HasPrefix(b.Note, "not searched") {
				failures = append(failures, fmt.Sprintf("solve %d %s: %s", r.ID, s.Step, b.Note))
			}
		}
	}
	records := readLines[Record](t, "cfop-2000.jsonl")[:600]
	for _, r := range records {
		one(r, "", cube.OptimizeMoves(parse(t, r.Solve)))
	}
	for i, h := range readLines[Hard](t, "hard.jsonl") {
		one(Record{ID: 10000 + i + 1, Scramble: h.Scramble}, h.Hold, parse(t, h.Solve))
	}
	if named < 2000 || hidden == 0 {
		t.Errorf("%d pages named, %d for steps that began hidden", named, hidden)
	}
	t.Logf("%d pages named, %d for steps that began hidden, %d of those with a way for a piece got out first", named, hidden, partWay)
	report(t, tally, failures, solves)
}

// siteEffect is a way of the site's files with what it does and costs.
type siteEffect struct {
	page        string
	known       bool
	does        state // centers home
	htm, stm    int   // but for top turns at its ends
	first, last int   // those top turns, in quarters
}

var siteEffects = sync.OnceValues(func() ([]siteEffect, error) {
	s, err := site()
	if err != nil {
		return nil, err
	}
	ways := slices.Clone(s.ways)
	for page, moves := range s.lead {
		if !strings.HasPrefix(page, "F2L") {
			ways = append(ways, siteWay{page, moves, true})
		}
	}
	quarters := map[string]int{"U": 1, "U2": 2, "U'": 3}
	var out []siteEffect
	for _, way := range ways {
		words := strings.Fields(way.moves)
		e := siteEffect{page: way.page, known: way.mark || way.moves == s.lead[way.page], first: quarters[words[0]], last: quarters[words[len(words)-1]]}
		words = words[btoi(e.first > 0) : len(words)-btoi(e.last > 0)]
		moves, err := ParseSolve(strings.Join(words, " "))
		if err != nil {
			return nil, err
		}
		held := identity()
		for _, m := range moves {
			turn, err := turnState(m)
			if err != nil {
				return nil, err
			}
			held = mul(held, turn)
		}
		e.does = byCenters(held)
		e.htm, e.stm = counts(moves)
		out = append(out, e)
	}
	return out, nil
})

// mostSaved tries every way of the site's files, or of one page, in every grip
// with every top turn, and says what the best known one and the best one save.
// Top turns at a way's own ends are left off: every turn is tried there anyway.
func mostSaved(t *testing.T, r *Reading, first, last *Step, page string) (known, all [2]int) {
	t.Helper()
	effects, err := siteEffects()
	if err != nil {
		t.Fatal(err)
	}
	a, ok := r.attempt(first, last, rawHeld(t, r))
	if !ok {
		t.Fatal("no attempt")
	}
	now := view(a.start, a.on.hold)
	if r.Method == "roux" {
		now = squared(now)
	}
	var starts [4]state
	for before := range starts {
		starts[before] = mul(now, power(upTurn, before))
	}
	for _, e := range effects {
		if page != "" && e.page != page {
			continue
		}
		for grip := range 4 {
			does := view(e.does, power(yaw, grip))
			for before := range starts {
				end := mul(starts[before], does)
				for after := range 4 {
					htm := a.htm - a.joinHTM - e.htm - btoi(before > 0) - btoi(after > 0)
					stm := a.stm - a.joinSTM - e.stm - btoi(before > 0) - btoi(after > 0)
					got := [2]int{htm, stm}
					if htm < 0 || stm < 0 || htm+stm == 0 || slices.Compare(got[:], all[:]) <= 0 && (!e.known || slices.Compare(got[:], known[:]) <= 0) {
						continue
					}
					done := byCenters(mul(end, power(upTurn, after)))
					if a.solved && !done.solved() || !slices.ContainsFunc(a.on.rest(done), func(p parts) bool { return p&a.done == a.done }) {
						continue
					}
					if slices.Compare(got[:], all[:]) > 0 {
						all = got
					}
					if e.known && slices.Compare(got[:], known[:]) > 0 {
						known = got
					}
				}
			}
		}
	}
	return known, all
}

func rawHeld(t *testing.T, r *Reading) []state {
	t.Helper()
	held := []state{stateAfter(t, r.scramble)}
	for _, m := range r.solve {
		held = append(held, mul(held[len(held)-1], stateAfter(t, []cube.Move{m})))
	}
	return held
}

// Nothing listed is missed: for steps of every kind, above all those that also
// left a later step done, the options shown save what the best of all the
// site's ways does, tried one by one from its files and not from the table.
func TestBetterMissesNothing(t *testing.T) {
	t.Parallel()
	saved := func(options ...*Option) (out [2]int) {
		for _, o := range options {
			if o != nil {
				if s := [2]int{o.SavedHTM, o.SavedSTM}; slices.Compare(s[:], out[:]) > 0 {
					out = s
				}
			}
		}
		return out
	}
	tried, found := map[string]int{}, map[string]int{}
	one := func(r Record, solve []cube.Move) {
		got := improved(t, "", r.Scramble, cube.FormatMoves(solve), time.Nanosecond)
		for i := range got.Steps {
			s := &got.Steps[i]
			if s.Skip || s.HTM == 0 || s.Step != OLL && s.Step != PLL && s.Step != CMLL {
				continue
			}
			kind, page := s.Step, s.Case
			if s.Step == CMLL {
				page = "" // it has none, so all of them are tried
			} else if page == "" {
				continue
			}
			next := i+1 < len(got.Steps) && got.Steps[i+1].Skip
			if next {
				kind += " before a skip"
			}
			judge := func(kind string, last *Step, listed, computer *Option) {
				known, all := mostSaved(t, &got, s, last, page)
				tried[kind]++
				found[kind] += btoi(all != [2]int{})
				if saved(listed) != known || saved(listed, computer) != all {
					t.Errorf("solve %d %s %s: shown saves %v known, %v in all; the site's ways save %v and %v", r.ID, kind, s.Case, saved(listed), saved(listed, computer), known, all)
				}
			}
			judge(kind, s, s.Better.Listed, s.Better.Computer)
			if s.Step == OLL && i+1 < len(got.Steps) && got.Steps[i+1].Step == PLL && !next {
				judge("one look", &got.Steps[i+1], s.Better.OneLook, s.Better.OneLookComputer)
			}
		}
	}
	for i, r := range readLines[Record](t, "cfop-2000.jsonl") {
		solve := parse(t, r.Solve)
		if i < 150 || slices.ContainsFunc(r.Steps, func(s TrueStep) bool { return s.Skip }) {
			one(r, solve)
		}
		if i < 150 {
			one(r, cube.OptimizeMoves(solve))
		}
	}
	plain, skips := 0, 0
	for _, r := range readLines[Record](t, "roux-1000.jsonl") {
		if r.Steps[2].Skip {
			continue
		}
		if r.Steps[3].Skip && skips < 12 {
			skips++
		} else if plain < 8 {
			plain++
		} else {
			continue
		}
		one(r, parse(t, r.Solve))
	}
	for _, kind := range []string{"oll", "oll before a skip", "pll", "one look", "cmll", "cmll before a skip"} {
		t.Logf("%s: %d steps tried against every way, %d with a shorter one", kind, tried[kind], found[kind])
		if tried[kind] == 0 || found[kind] == 0 {
			t.Errorf("%s: nothing was compared", kind)
		}
	}
}

// Both possible standing sides, every offset from the centers, and another
// hand grip must use the same block-relative turns and write them for the hand.
func TestBetterBlockFrames(t *testing.T) {
	for _, side := range []string{"R", "L"} {
		for offset := range 4 {
			for _, grip := range []state{identity(), yaw} {
				start := byCenters(mustTurn(strings.Repeat("M ", offset) + side + " U"))
				a := &attempt{on: plan{method: "roux", hold: identity(), rest: rouxRest}, start: start, grip: grip, done: bothBlocks, htm: 8, stm: 8}
				var b Better
				if !blockSearch(a, &b, time.Second) || b.Search == nil {
					t.Errorf("side %s offset %d grip %v: no shorter block", side, offset, grip == yaw)
				} else if _, ok := a.accept(KindSearch, "", "", b.Search.Moves); !ok {
					t.Errorf("side %s offset %d: invalid moves %q", side, offset, b.Search.Moves)
				}
			}
		}
	}
}
