package recon

import (
	"fmt"
	"math/rand/v2"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

// This file puts pointless turns into generated solves and holds the reader to
// two things: it names the right steps or says which part it couldn't read, and
// it never names a case that is not on the cube. The second is judged by
// onCube, which uses the engine's coloured cube and none of the reader.
//
// By default 250 CFOP and 250 Roux solves, 500 in all, each get one kind of
// noise, the kinds taking turns. With RECON_NOISE=all every kind is put into
// 500 of each, which takes eight times as long.

const (
	noiseSolves = 500 // of each method
	noiseSeed   = 78
)

// The kinds of noise, each put in at one to three places.
const (
	undoneTurn = iota // X X'
	undoneTop         // U U'
	undonePair        // X Y Y' X'
	extraTop          // one U never taken back, so the cube ends unsolved
	noiseKinds
)

var noiseNames = [noiseKinds]string{"X X'", "U U'", "X Y Y' X'", "one extra U"}

// noisy puts noise into a solve. at[n] is how many tokens of the result stand
// for the first n of the solve, noise before token n+1 not included.
func noisy(t *testing.T, random *rand.Rand, solve []cube.Move, kind int) (out []cube.Move, at []int, extra int) {
	t.Helper()
	face := func() string { return []string{"U", "D", "L", "R", "F", "B"}[random.IntN(6)] }
	turn := func(f string) (string, string) {
		n := random.IntN(3)
		return f + []string{"", "'", "2"}[n], f + []string{"'", "", "2"}[n]
	}
	places := map[int][]cube.Move{}
	times := 1 + random.IntN(3)
	if kind == extraTop {
		times = 1
	}
	for range times {
		var text string
		switch kind {
		case undoneTurn:
			a, back := turn(face())
			text = a + " " + back
		case undoneTop:
			a, back := turn("U")
			text = a + " " + back
		case undonePair:
			first := face()
			second := first
			for second == first {
				second = face()
			}
			a, aBack := turn(first)
			b, bBack := turn(second)
			text = a + " " + b + " " + bBack + " " + aBack
		case extraTop:
			text = "U"
		}
		p := random.IntN(len(solve) + 1)
		places[p] = append(places[p], parse(t, text)...)
		extra = p
	}
	at = []int{0}
	for n := 0; n <= len(solve); n++ {
		out = append(out, places[n]...)
		if n < len(solve) {
			out = append(out, solve[n])
			at = append(at, len(out))
		}
	}
	return out, at, extra
}

// truthAfterNoise moves the true bounds onto the noisy solve. A step ends the
// first time its result stands, and noise can bring that about early, so each
// end is the first turn after the step before where the engine's cube shows
// the result, and at the latest the recorded turn. moved counts the ends that noise brought forward.
func truthAfterNoise(t *testing.T, r Record, out []cube.Move, at []int) (steps []TrueStep, moved int) {
	t.Helper()
	stood := []*cube.Cube{after(t, parse(t, r.Scramble))}
	for _, m := range out {
		c := copied(stood[len(stood)-1])
		if err := c.ApplyMove(m); err != nil {
			t.Fatal(err)
		}
		stood = append(stood, c)
	}
	steps = slices.Clone(r.Steps)
	last := 0
	var filled []int
	for i := range steps {
		s := &steps[i]
		for _, name := range s.Pairs {
			filled = append(filled, slices.Index(slotNames, name))
		}
		end := at[s.End]
		s.Start = last
		if s.Skip {
			s.End = last
			continue
		}
		done := func(c *cube.Cube) bool {
			switch s.Step {
			case Cross, Pair:
				return standing(upright(t, c), filled)
			case OLL:
				held := upright(t, c)
				return cube.OLLSolved(held) && standing(held, filled)
			case PLL:
				return c.IsSolved()
			}
			return rouxDone(t, c) > i
		}
		for k := last + 1; k < end; k++ {
			if done(stood[k]) {
				end, moved = k, moved+1
				break
			}
		}
		s.End, last = end, end
	}
	return steps, moved
}

var y = []string{"", "y", "y2", "y'"}

// pieceAt reports which colours the front-right corner and edge show, once the
// cube is turned by y.
func pieceAt(t *testing.T, c *cube.Cube, spin string) (corner, edge map[cube.Color]bool, front, right cube.Color) {
	t.Helper()
	held := copied(c)
	held.ApplyMoves(parse(t, spin))
	corner = map[cube.Color]bool{held.Faces[cube.Down][0][2]: true, held.Faces[cube.Front][2][2]: true, held.Faces[cube.Right][2][0]: true}
	edge = map[cube.Color]bool{held.Faces[cube.Front][1][2]: true, held.Faces[cube.Right][1][0]: true}
	return corner, edge, held.Faces[cube.Front][1][1], held.Faces[cube.Right][1][1]
}

// hasCase reports whether a pair is in the top layer or its own slot, which is
// where the standard cases have it.
func hasCase(t *testing.T, c *cube.Cube, slot int) bool {
	t.Helper()
	// The engine numbers slots front right, front left, back left, back right.
	_, _, a, b := pieceAt(t, c, []string{"", "y'", "y2", "y"}[slot])
	for _, spin := range y {
		corner, edge, front, right := pieceAt(t, c, spin)
		if (front == a && right == b) || (front == b && right == a) {
			continue
		}
		if corner[cube.White] && corner[a] && corner[b] || edge[a] && edge[b] {
			return false
		}
	}
	return true
}

var slotNames = []string{"blue-red", "blue-orange", "green-orange", "green-red"}

// engine judges names on the engine's cube.
type engine struct {
	t     *testing.T
	moves map[string]string // library algorithms by case
}

// pair reports whether F2L-n is on the cube: its algorithm puts that pair in
// and keeps the cross and the pairs done.
func (e engine) pair(c *cube.Cube, id string, filled []int) bool {
	var n int
	if _, err := fmt.Sscanf(id, "F2L-%d", &n); err != nil || n < 1 || n > 41 {
		return false
	}
	return anyHeld(e.t, c, pairAlgorithms[n-1], func(c *cube.Cube) bool { return standing(c, filled) })
}

func standing(c *cube.Cube, filled []int) bool {
	good := cube.WhiteCrossSolved(c)
	for _, slot := range filled {
		good = good && cube.F2LSlotSolved(c, slot)
	}
	return good
}

// layer reports whether an OLL, PLL or CMLL case is on the cube.
func (e engine) layer(c *cube.Cube, id string) bool {
	switch {
	case strings.HasPrefix(id, "OLL-"):
		return anyHeld(e.t, c, e.moves[id], func(c *cube.Cube) bool {
			return cube.OLLSolved(c) && standing(c, []int{0, 1, 2, 3})
		})
	case strings.HasPrefix(id, "PLL-"):
		return anyHeld(e.t, c, e.moves[id], func(c *cube.Cube) bool {
			for _, top := range []string{"", "U", "U2", "U'"} {
				done := copied(c)
				done.ApplyMoves(parse(e.t, top))
				if done.IsSolved() {
					return true
				}
			}
			return false
		})
	case strings.HasPrefix(id, "CMLL-"):
		return slices.Equal(cmllTruth(e.t, c, e.moves), []string{id})
	}
	return false
}

// onCube lists the names in a reading that were not on the cube when the
// reading says, and counts those that hold only inside a turn two steps share
// or one turn off where a turn was cancelled: there the true moment was never
// stood in.
func (e engine) onCube(scramble, solve []cube.Move, got Reading) (wrong []string, names, loose int) {
	t := e.t
	t.Helper()
	stood := []*cube.Cube{after(t, scramble)}
	for _, m := range solve {
		c := copied(stood[len(stood)-1])
		if err := c.ApplyMove(m); err != nil {
			t.Fatal(err)
		}
		stood = append(stood, c)
	}
	for i := range stood {
		stood[i] = upright(t, stood[i])
	}
	// seen looks for the first moment from k to end where hold succeeds. The
	// start of a step may be a moment the reading says merging hid.
	seen := func(k, end int, start int, hidden bool, hold func(*cube.Cube) (ok, stop bool)) (int, bool) {
		for ; k <= end; k++ {
			ok, stop := hold(stood[k])
			if ok {
				return k, true
			}
			if k == start && hidden {
				for _, turn := range strings.Fields("U U2 U' D D2 D' L L2 L' R R2 R' F F2 F' B B2 B' M M2 M' E E2 E' S S2 S'") {
					c := copied(stood[k])
					c.ApplyMoves(parse(t, turn))
					if ok, _ := hold(upright(t, c)); ok {
						loose++
						return k, true
					}
				}
			}
			if stop {
				break
			}
		}
		return k, false
	}
	var filled []int
	for i, s := range got.Steps {
		hidden := i > 0 && (got.Steps[i-1].Shared || got.Steps[i-1].Cancelled)
		if s.Skip && i > 0 {
			hidden = got.Steps[i-1].Shared || got.Steps[i-1].Cancelled
		}
		bad := func(name string) {
			wrong = append(wrong, fmt.Sprintf("%s %s at %d-%d", s.Step, name, s.Start, s.End))
		}
		if s.CaseName != "" && s.CaseName != caseName(s.Case) {
			bad(s.CaseName)
		}
		if s.Step == Cross {
			for _, name := range s.Parts[1:] {
				filled = append(filled, slices.Index(slotNames, name))
			}
		}
		if s.Step == Pair {
			before := slices.Clone(filled)
			for _, name := range s.Parts {
				filled = append(filled, slices.Index(slotNames, name))
			}
			if len(s.Parts) != 1 || s.Case == "" {
				continue
			}
			slot := filled[len(filled)-1]
			// The first moment at rest where the pair has any case.
			names++
			k, ok := seen(s.Start, s.End, s.Start, hidden, func(c *cube.Cube) (bool, bool) {
				if !standing(c, before) || !hasCase(t, c, slot) {
					return false, false
				}
				return e.pair(c, s.Case, filled), true
			})
			if !ok {
				bad(s.Case)
				continue
			}
			for _, id := range s.Cases {
				names++
				if k, ok = seen(k, s.End, s.Start, hidden, func(c *cube.Cube) (bool, bool) {
					return standing(c, before) && e.pair(c, id, filled), false
				}); !ok {
					bad(id)
					break
				}
			}
		}
		if (s.Step == OLL || s.Step == PLL || s.Step == CMLL) && s.Case != "" {
			names++
			if _, ok := seen(s.Start, s.Start, s.Start, hidden, func(c *cube.Cube) (bool, bool) { return e.layer(c, s.Case), true }); !ok {
				bad(s.Case)
				continue
			}
			k := s.Start
			for _, id := range s.Looks {
				if id == "no known case" {
					continue
				}
				names++
				var ok bool
				if k, ok = seen(k, s.End, s.Start, hidden, func(c *cube.Cube) (bool, bool) { return e.layer(c, id), false }); !ok {
					bad("look " + id)
					break
				}
			}
		}
	}
	return wrong, names, loose
}

// missed says which true steps the reading does not have, and which of those
// it says nothing about.
func missed(want []TrueStep, got Reading, method string, closing, turns int) (wrong, silent []string) {
	for i, w := range want {
		var s Step
		if i < len(got.Steps) {
			s = got.Steps[i]
		}
		right := got.Method == method && s.Step == w.Step && s.Start == w.Start && s.Skip == w.Skip &&
			(s.End == w.End || i == len(want)-1 && (s.End == closing || s.End == turns)) &&
			((w.Step != OLL && w.Step != PLL) || s.Case == w.Case) &&
			(w.Step != Pair || slices.Equal(s.Parts, w.Pairs)) &&
			(w.Step != Cross || len(s.Parts) > 0 && slices.Equal(s.Parts[1:], w.Pairs))
		if right {
			continue
		}
		text := fmt.Sprintf("%s %d-%d %s read as %s %d-%d %s", w.Step, w.Start, w.End, w.Case, s.Step, s.Start, s.End, s.Case)
		wrong = append(wrong, text)
		// The whole-solve note about merged turns names no part, so it does
		// not own up to anything; nor does a step's "right unless more turns
		// cancelled out here", which does not say the step may be misread.
		doubted := s.Caution != "" && !strings.HasPrefix(s.Caution, "right unless")
		if strings.TrimSuffix(got.Caution, mergedCaution) == "" && !doubted && !s.Shared && !s.Cancelled && s.Step != Unread {
			silent = append(silent, text)
		}
	}
	return wrong, silent
}

// Noise in, and still no wrong name: each step is right or flagged, and every
// case named is on the cube.
func TestNoiseNeverMisnames(t *testing.T) {
	all := os.Getenv("RECON_NOISE") == "all"
	e := engine{t, libraryMoves(t)}
	for _, file := range []string{"cfop-2000.jsonl", "roux-1000.jsonl"} {
		records := readLines[Record](t, file)[:noiseSolves]
		for kind := range noiseKinds {
			t.Run(fmt.Sprintf("%s/%s", file[:4], noiseNames[kind]), func(t *testing.T) {
				t.Parallel()
				e := engine{t, e.moves}
				exact, flagged, quiet, names, loose, moved := 0, 0, 0, 0, 0, 0
				// For one extra turn: solves that lost a step finished before
				// it, and that name a later one without saying to doubt it.
				lost, bare, placed := 0, 0, 0
				var report []string
				solves := 0
				for _, r := range records {
					if !all && (r.ID > noiseSolves/2 || r.ID%noiseKinds != kind) {
						continue
					}
					solves++
					random := rand.New(rand.NewPCG(noiseSeed, uint64(r.ID*noiseKinds+kind)))
					scramble, solve := parse(t, r.Scramble), parse(t, r.Solve)
					out, at, extra := noisy(t, random, solve, kind)
					got, err := Read(scramble, out)
					if err != nil {
						t.Fatal(err)
					}
					wrong, n, l := e.onCube(scramble, out, got)
					names, loose = names+n, loose+l
					for _, w := range wrong {
						t.Errorf("solve %d: names %s, not on the cube:\n%s\n%s", r.ID, w, r.Scramble, cube.FormatMoves(out))
					}
					if kind == extraTop {
						short := slices.Contains(got.Steps[len(got.Steps)-1].Notes, shortNote)
						if after(t, scramble, out).IsSolved() {
							continue // the U met another and they made a whole turn
						}
						kept, warned := true, true
						done := 0
						for i, want := range r.Steps {
							if want.End > extra {
								break
							}
							done++
							var s Step
							if i < len(got.Steps) {
								s = got.Steps[i]
							}
							kept = kept && got.Method == r.Method && s.Step == want.Step && s.Start == want.Start && s.End == want.End && s.Skip == want.Skip
						}
						for i, s := range got.Steps {
							if i >= done && s.Step != Unread && s.End > extra && s.Caution == "" && !short {
								warned = false
							}
						}
						placed += btoi(short || strings.Contains(got.Caution, "the solve would end solved"))
						if !kept {
							lost++
							report = append(report, fmt.Sprintf("solve %d lost a step before turn %d: %s", r.ID, extra+1, got.Caution))
						}
						if !warned {
							bare++
							report = append(report, fmt.Sprintf("solve %d names a step after turn %d without a caution: %q", r.ID, extra+1, got.Caution))
						}
						// Whatever is lost or unmarked, the reading as a whole
						// must say that a turn looks wrong.
						if (!kept || !warned) && got.Caution == "" && !short {
							t.Errorf("solve %d: an extra turn at %d and no word of it:\n%s", r.ID, extra+1, got.Text(out))
						}
						continue
					}
					if !after(t, scramble, out).IsSolved() {
						t.Fatalf("solve %d: the noise does not cancel", r.ID)
					}
					truth, early := truthAfterNoise(t, r, out, at)
					moved += early
					miss, silent := missed(truth, got, r.Method, at[len(solve)], len(out))
					switch {
					case len(miss) == 0:
						exact++
					case len(silent) == 0:
						flagged++
						report = append(report, fmt.Sprintf("solve %d flagged: %s", r.ID, strings.Join(miss, "; ")))
					default:
						quiet++
						report = append(report, fmt.Sprintf("solve %d SILENT: %s", r.ID, strings.Join(miss, "; ")))
					}
				}
				for _, line := range report {
					t.Log("miss: " + line)
				}
				t.Logf("%d names checked on the engine, %d of them inside a hidden moment", names, loose)
				if kind == extraTop {
					t.Logf("%d solves: place named or one turn short %d, lost an earlier step %d, a later step without a caution of its own %d", solves, placed, lost, bare)
					if placed*100 < solves*95 || lost*100 > solves || bare*100 > solves {
						t.Errorf("of %d: placed %d, lost %d, bare %d", solves, placed, lost, bare)
					}
					return
				}
				t.Logf("%d solves: %d fully right, %d wrong but flagged, %d wrong and silent; noise finished %d steps early", solves, exact, flagged, quiet, moved)
				// A wrong step the reading does not own up to is a failure.
				if quiet != 0 || exact*100 < solves*99 {
					t.Errorf("of %d: %d fully right, %d wrong and silent", solves, exact, quiet)
				}
			})
		}
	}
}

// The check above can fail: swapping one right name for a near one is caught.
func TestNoiseCheckCatchesWrongNames(t *testing.T) {
	e := engine{t, libraryMoves(t)}
	swaps := map[string]string{}
	for _, pair := range [][2]string{{"OLL-21", "OLL-22"}, {"PLL-Ua", "PLL-Ub"}, {"F2L-3", "F2L-4"}, {"CMLL-S", "CMLL-AS"}} {
		swaps[pair[0]], swaps[pair[1]] = pair[1], pair[0]
	}
	tried := map[string]int{}
	for _, file := range []string{"cfop-2000.jsonl", "roux-1000.jsonl"} {
		for i, r := range readLines[Record](t, file) {
			// Only solves that have a case still to be tried are read.
			wanted := i < 100 || slices.ContainsFunc(r.Steps, func(s TrueStep) bool { return swaps[s.Case] != "" && tried[s.Case] < 2 })
			if !wanted {
				continue
			}
			scramble, solve := parse(t, r.Scramble), parse(t, r.Solve)
			got, err := Read(scramble, solve)
			if err != nil {
				t.Fatal(err)
			}
			for i, s := range got.Steps {
				other := swaps[s.Case]
				if other == "" || tried[s.Case] >= 2 || s.Skip {
					continue
				}
				tried[s.Case]++
				changed := got
				changed.Steps = slices.Clone(got.Steps)
				changed.Steps[i].Case, changed.Steps[i].CaseName = other, caseName(other)
				changed.Steps[i].Cases, changed.Steps[i].Looks = nil, nil
				if wrong, _, _ := e.onCube(scramble, solve, changed); len(wrong) == 0 {
					t.Errorf("%s solve %d: %s passed for %s", file, r.ID, other, s.Case)
				}
			}
			if wrong, _, _ := e.onCube(scramble, solve, got); len(wrong) != 0 {
				t.Errorf("%s solve %d as made: %v", file, r.ID, wrong)
			}
		}
	}
	for id := range swaps {
		if tried[id] == 0 {
			t.Errorf("no %s was tried", id)
		}
	}
	t.Logf("swapped names tried: %v", tried)
}
