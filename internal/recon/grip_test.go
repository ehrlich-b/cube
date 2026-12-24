package recon

import (
	"fmt"
	"math/rand/v2"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

// The nine whole-cube rotations a solve can be written with.
var nineRotations = strings.Fields("x x2 x' y y2 y' z z2 z'")

// plainSpellings has, for every wide turn, the face turn and rotation that do
// the same, in both orders, and for every slice the two face turns and rotation.
var plainSpellings = sync.OnceValue(func() map[state][]string {
	var faces []string
	for _, w := range strings.Fields("U D L R F B") {
		faces = append(faces, w, w+"2", w+"'")
	}
	wide, slice := map[state]bool{}, map[state]bool{}
	for _, w := range strings.Fields("Uw Dw Lw Rw Fw Bw") {
		for _, suffix := range []string{"", "2", "'"} {
			wide[mustTurn(w+suffix)] = true
		}
	}
	for _, w := range strings.Fields("M E S") {
		for _, suffix := range []string{"", "2", "'"} {
			slice[mustTurn(w+suffix)] = true
		}
	}
	out := map[state][]string{}
	for _, r := range nineRotations {
		turned := mustTurn(r)
		for _, a := range faces {
			if s := mul(mustTurn(a), turned); wide[s] {
				out[s] = append(out[s], a+" "+r)
			}
			if s := mul(turned, mustTurn(a)); wide[s] {
				out[s] = append(out[s], r+" "+a)
			}
			for _, b := range faces {
				if a[0] < b[0] {
					if s := mul(mul(mustTurn(a), mustTurn(b)), turned); slice[s] {
						out[s] = append(out[s], a+" "+b+" "+r)
					}
				}
			}
		}
	}
	return out
})

// rewritten is a solve as someone else might write it.
type rewritten struct {
	moves []cube.Move
	// ends maps a token count of the old solve to the count at which the same
	// step ends in the new one: after the last turn that is no rotation,
	// since rotations between two steps belong to the step that follows.
	ends  []int
	wides int // wide turns written as a face turn and a rotation
}

// otherGrip puts one of the nine rotations at the start and, often, one before
// each later step, respells every turn for the new grip, and writes every wide
// turn as a face turn and a rotation, in either order. With slices set, slices
// too are written as two face turns and a rotation.
func otherGrip(t *testing.T, random *rand.Rand, solve []cube.Move, steps []Step, slicesToo bool) (out rewritten) {
	t.Helper()
	grip, last := identity(), 0
	put := func(word string) {
		moves := parse(t, word)
		out.moves = append(out.moves, moves...)
		for i, m := range moves {
			if m.Rotation == cube.NoRotation {
				last = len(out.moves) - len(moves) + i + 1
			}
		}
	}
	starts := map[int]bool{}
	for _, s := range steps {
		starts[s.Start] = true
	}
	out.ends = []int{0}
	for i, m := range solve {
		if i == 0 || starts[i] && random.IntN(5) != 0 {
			word := nineRotations[random.IntN(len(nineRotations))]
			grip = mul(grip, mustTurn(word))
			put(word)
		}
		turn, err := turnState(m)
		if err != nil {
			t.Fatal(err)
		}
		v := spell(view(turn, grip))
		if v.Wide || slicesToo && v.Slice != cube.NoSlice {
			choices := plainSpellings()[view(turn, grip)]
			if len(choices) == 0 {
				t.Fatalf("no other spelling of %s", v)
			}
			put(choices[random.IntN(len(choices))])
			if v.Wide {
				out.wides++
			}
		} else {
			put(v.String())
		}
		out.ends = append(out.ends, last)
	}
	return out
}

var afterTurn = regexp.MustCompile(`after turn ([0-9]+)`)

// regripped is a caution as it should read for the rewritten solve: the same
// words, with the turn it names counted in the new solve.
func regripped(caution string, as rewritten) string {
	return afterTurn.ReplaceAllStringFunc(caution, func(m string) string {
		n, err := strconv.Atoi(afterTurn.FindStringSubmatch(m)[1])
		if err != nil || n >= len(as.ends) {
			return m
		}
		return fmt.Sprintf("after turn %d", as.ends[n])
	})
}

// gripDiff says how a reading of a rewritten solve differs from the reading of
// the solve as it was, or "" if only the grip and spelling do. With faces set,
// slices were written as face turns, so STM differs by design.
func gripDiff(want, got Reading, as rewritten, faces bool) string {
	if faces {
		want.STM, got.STM = 0, 0
	}
	var diffs []string
	compare := func(what string, a, b any) {
		if x, y := fmt.Sprint(a), fmt.Sprint(b); x != y {
			diffs = append(diffs, fmt.Sprintf("%s: %s, not %s", what, y, x))
		}
	}
	compare("method", want.Method, got.Method)
	compare("solved", want.Solved, got.Solved)
	compare("HTM", want.HTM, got.HTM)
	compare("STM", want.STM, got.STM)
	compare("caution", regripped(want.Caution, as), got.Caution)
	compare("steps", len(want.Steps), len(got.Steps))
	shared := false // the last step with turns shares its last one
	for i := range min(len(want.Steps), len(got.Steps)) {
		w, g := want.Steps[i], got.Steps[i]
		if faces {
			w.STM, g.STM = 0, 0
		}
		end := as.ends[w.End]
		// A skip after a shared turn stands just before that turn, and so
		// after any rotation written in front of it.
		if w.Skip && shared {
			end = as.ends[w.End+1] - 1
		}
		if !w.Skip {
			shared = w.Shared
		}
		if i == len(want.Steps)-1 {
			end = len(as.moves)
		}
		name := fmt.Sprintf("step %d %s ", i+1, w.Step)
		compare(name+"name", w.Step, g.Step)
		compare(name+"end", end, g.End)
		compare(name+"parts", w.Parts, g.Parts)
		compare(name+"case", w.Case, g.Case)
		compare(name+"case name", w.CaseName, g.CaseName)
		compare(name+"looks", w.Looks, g.Looks)
		compare(name+"cases", w.Cases, g.Cases)
		compare(name+"notes", w.Notes, g.Notes)
		compare(name+"link", w.Link, g.Link)
		compare(name+"HTM", w.HTM, g.HTM)
		compare(name+"STM", w.STM, g.STM)
		compare(name+"caution", regripped(w.Caution, as), g.Caution)
		compare(name+"flags", []bool{w.Skip, w.Shared, w.Cancelled}, []bool{g.Skip, g.Shared, g.Cancelled})
	}
	return strings.Join(diffs, "; ")
}

// gripRun reads solves as they are and rewritten, and returns how many differ.
func gripRun(t *testing.T, records []Record, seed uint64, merged, slicesToo bool) (differ, wide int, examples []string) {
	t.Helper()
	for _, r := range records {
		scramble, solve := parse(t, r.Scramble), parse(t, r.Solve)
		if merged {
			solve = cube.OptimizeMoves(solve)
		}
		plain, err := Read(scramble, solve)
		if err != nil {
			t.Fatal(err)
		}
		as := otherGrip(t, rand.New(rand.NewPCG(seed, uint64(r.ID))), solve, plain.Steps, slicesToo)
		if !after(t, scramble, as.moves).IsSolved() {
			t.Fatalf("solve %d: the rewritten solve does not solve the cube: %s", r.ID, cube.FormatMoves(as.moves))
		}
		if slices.ContainsFunc(as.moves, func(m cube.Move) bool { return m.Wide }) {
			t.Fatalf("solve %d: a wide turn was left in %s", r.ID, cube.FormatMoves(as.moves))
		}
		// Read through the text, as a paste would be.
		got, err := ReadText("", r.Scramble, cube.FormatMoves(as.moves))
		if err != nil {
			t.Fatal(err)
		}
		got.Hold = plain.Hold
		if as.wides > 0 {
			wide++
		}
		if diff := gripDiff(plain, got, as, slicesToo); diff != "" {
			differ++
			if len(examples) < 3 {
				examples = append(examples, fmt.Sprintf("solve %d: %s", r.ID, diff))
			}
		}
	}
	return differ, wide, examples
}

// The same solve, held any way and with wide turns spelled out, reads the same:
// steps, turn counts in both metrics, and case names.
func TestSameSolveAnyGrip(t *testing.T) {
	t.Parallel()
	for _, file := range []string{"cfop-2000.jsonl", "roux-1000.jsonl"} {
		records := readLines[Record](t, file)[:500]
		differ, wide, examples := gripRun(t, records, 3, false, false)
		t.Logf("%s: %d of %d solves read the same after a rotation at the start and between steps; %d of them had a wide turn respelled", file, len(records)-differ, len(records), wide)
		if differ > 0 || len(records) != 500 || wide < 400 {
			t.Errorf("%s: %d of %d differ, %d with wide turns:\n%s", file, differ, len(records), wide, strings.Join(examples, "\n"))
		}
		differ, wide, examples = gripRun(t, records, 4, true, false)
		t.Logf("%s merged: %d of %d the same; %d had a wide turn", file, len(records)-differ, len(records), wide)
		if differ > 0 {
			t.Errorf("%s merged: %d differ:\n%s", file, differ, strings.Join(examples, "\n"))
		}
		// Not part of the rule: a slice written as two face turns leaves a new
		// moment between them, where a step may end. The rate is for the
		// document.
		differ, _, _ = gripRun(t, records, 5, false, true)
		t.Logf("%s with slices written as face turns too: %d of %d differ", file, differ, len(records))
	}
}

// The comparison above can fail.
func TestSameSolveComparisonCanFail(t *testing.T) {
	r := readLines[Record](t, "cfop-2000.jsonl")[47]
	scramble, solve := parse(t, r.Scramble), parse(t, r.Solve)
	plain, err := Read(scramble, solve)
	if err != nil {
		t.Fatal(err)
	}
	as := otherGrip(t, rand.New(rand.NewPCG(1, 1)), solve, plain.Steps, false)
	got, err := Read(scramble, as.moves)
	if err != nil {
		t.Fatal(err)
	}
	if diff := gripDiff(plain, got, as, false); diff != "" {
		t.Fatal(diff)
	}
	for what, spoil := range map[string]func(s []Step){
		"two case names swapped": func(s []Step) { s[1].CaseName, s[5].CaseName = s[5].CaseName, s[1].CaseName },
		"two cases swapped":      func(s []Step) { s[1].Case, s[2].Case = s[2].Case, s[1].Case },
		"an end moved":           func(s []Step) { s[0].End++ },
		"a turn count changed":   func(s []Step) { s[0].STM++ },
	} {
		spoilt := got
		spoilt.Steps = slices.Clone(got.Steps)
		spoil(spoilt.Steps)
		if gripDiff(plain, spoilt, as, false) == "" {
			t.Errorf("%s: not noticed", what)
		}
	}
	// A caution that is there in both but says something else.
	one, other := plain, got
	one.Steps, other.Steps = slices.Clone(plain.Steps), slices.Clone(got.Steps)
	one.Steps[0].Caution, other.Steps[0].Caution = "with 2 cancelled turns", "with 3 cancelled turns"
	if gripDiff(one, other, as, false) == "" {
		t.Error("a different caution: not noticed")
	}
}
