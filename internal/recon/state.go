// Package recon reads a finished solve: which step each turn belongs to, where
// the step starts and ends, and which known case it began from. The rule is
// written out in docs/RECON.md. It looks at cube states only; it never counts
// turns and never matches a turn sequence against a list.
package recon

import (
	"fmt"
	"regexp"
	"strings"
	"sync"

	"github.com/ehrlich-b/cube/internal/cube"
)

const stickers = 54

// state holds, for every sticker position, the home position of the sticker
// now there. A product mul(a, b) is "a, then b".
type state [stickers]uint8

func at(f cube.Face, row, col int) int { return int(f)*9 + row*3 + col }
func faceOf(sticker int) cube.Face     { return cube.Face(sticker / 9) }

func identity() state {
	var s state
	for i := range s {
		s[i] = uint8(i)
	}
	return s
}

func mul(a, b state) state {
	var out state
	for i, from := range b {
		out[i] = a[from]
	}
	return out
}

func (s state) inverse() state {
	var out state
	for i, from := range s {
		out[from] = uint8(i)
	}
	return out
}

func power(s state, n int) state {
	out := identity()
	for ; n > 0; n-- {
		out = mul(out, s)
	}
	return out
}

var turnCache sync.Map // cube.Move to state

// The move engine permutes whatever values the stickers hold, so numbering the
// stickers 0..53 turns it into the single source of every permutation here.
func turnState(m cube.Move) (state, error) {
	if s, ok := turnCache.Load(m); ok {
		return s.(state), nil
	}
	c := cube.NewCube(3)
	for i := 0; i < stickers; i++ {
		c.Faces[i/9][i/3%3][i%3] = cube.Color(i)
	}
	if err := c.ApplyMove(m); err != nil {
		return state{}, err
	}
	var s state
	for i := range s {
		s[i] = uint8(c.Faces[i/9][i/3%3][i%3])
	}
	turnCache.Store(m, s)
	return s, nil
}

func mustTurn(text string) state {
	s := identity()
	moves, err := cube.ParseMoves(text)
	if err != nil {
		panic(err)
	}
	for _, m := range moves {
		t, err := turnState(m)
		if err != nil {
			panic(err)
		}
		s = mul(s, t)
	}
	return s
}

var (
	rotations    [24]state          // every way to hold the cube
	faceTurns    [6]state           // one clockwise quarter turn, by face
	facePowers   [6][4]state        // each face turned 0-3 quarters
	layerPairs   = [3][2]int{}      // opposite faces: R/L, U/D, F/B
	axisTurns    map[state]axisTurn // outer-layer turns on one axis, by effect
	yaw, pitch   state              // y and x
	upTurn       state
	slides, tops [4]state // the middle layer or the top turned 0-3 quarters
)

// axisTurn is a turn of either or both outer layers on one axis, in clockwise
// quarters. Every token is one of these once the centers are held still.
type axisTurn struct{ axis, a, b int }

func init() {
	yaw, pitch, upTurn = mustTurn("y"), mustTurn("x"), mustTurn("U")
	for n := range tops {
		slides[n], tops[n] = power(pitch, n), power(upTurn, n)
	}
	seen := map[state]bool{identity(): true}
	queue := []state{identity()}
	for i := 0; i < len(queue); i++ {
		rotations[i] = queue[i]
		for _, r := range []state{pitch, yaw} {
			if next := mul(queue[i], r); !seen[next] {
				seen[next] = true
				queue = append(queue, next)
			}
		}
	}
	for f := cube.Front; f <= cube.Down; f++ {
		faceTurns[f] = mustTurn(f.String())
		for n := range facePowers[f] {
			facePowers[f][n] = power(faceTurns[f], n)
		}
	}
	layerPairs = [3][2]int{{int(cube.Right), int(cube.Left)}, {int(cube.Up), int(cube.Down)}, {int(cube.Front), int(cube.Back)}}
	axisTurns = map[state]axisTurn{}
	for axis := range layerPairs {
		for a := 0; a < 4; a++ {
			for b := 0; b < 4; b++ {
				if a+b > 0 {
					axisTurns[axisState(axis, a, b)] = axisTurn{axis, a, b}
				}
			}
		}
	}
}

func axisState(axis, a, b int) state {
	return mul(power(faceTurns[layerPairs[axis][0]], a), power(faceTurns[layerPairs[axis][1]], b))
}

// byCenters re-holds the cube so every center is home. Rotations disappear, a
// wide turn becomes the opposite face's turn, and a slice becomes two turns.
func byCenters(s state) state {
	for _, r := range rotations {
		home := true
		for f := 0; f < 6 && home; f++ {
			home = s[r[f*9+4]] == uint8(f*9+4)
		}
		if home {
			return mul(s, r)
		}
	}
	panic("recon: centers are not a rigid rotation")
}

func (s state) solved() bool { return s == identity() }

var brackets = strings.NewReplacer("(", " ", ")", " ", "[", " ", "]", " ", "’", "'", "′", "'", "‘", "'", "`", "'", ",", " ")
var lowerWide = regexp.MustCompile(`^([0-9]*)([rludfb])(['0-9]*)$`)
var repeat = regexp.MustCompile(`[)\]](x?[0-9]+)(\s|$)`)
var comment = regexp.MustCompile(`//[^\n]*`)

// ParseSolve accepts the notation people write solves in: Rw or r, brackets
// around triggers, and // comments. Comments are dropped, never believed.
func ParseSolve(text string) ([]cube.Move, error) {
	var words []string
	text = comment.ReplaceAllString(text, " ")
	if m := repeat.FindStringSubmatch(text); m != nil {
		return nil, fmt.Errorf("%q after a bracket: write repeated turns out in full, or put a space before a rotation", m[1])
	}
	for _, word := range strings.Fields(brackets.Replace(text)) {
		if m := lowerWide.FindStringSubmatch(word); m != nil {
			word = m[1] + strings.ToUpper(m[2]) + "w" + m[3]
		}
		words = append(words, word)
	}
	moves, err := cube.ParseMoves(strings.Join(words, " "))
	if err != nil {
		return nil, err
	}
	if err := cube.ValidateMoves(moves, 3); err != nil {
		return nil, err
	}
	return moves, nil
}

// moment is one place in the solve where the cube can be inspected: after a
// token, or part-way through one when a turn was merged across two steps.
type moment struct {
	token  int  // tokens fully done; for a part-turn, the token being turned
	inside bool // part-way through the next token
	undone bool // one turn off the written path: a turn made and taken straight back
	state  state
	beside [6]bool // faces turned by the runs of turns just before and after; for a part-turn, by its own
}

// moments returns the states the solve really stood in, and the states hidden
// inside its turns, in written order.
func moments(scramble, solve []cube.Move) ([]moment, error) {
	s := identity()
	apply := func(m cube.Move) error {
		t, err := turnState(m)
		if err == nil {
			s = mul(s, t)
		}
		return err
	}
	for _, m := range scramble {
		if err := apply(m); err != nil {
			return nil, err
		}
	}
	// First every token as a turn of outer layers, grouped into runs: turns in
	// a row on one axis. They commute, so "L R2" and "R2 L" hide the same
	// states. Rotations neither turn nor end a run.
	held := []state{byCenters(s)}
	runs := make([]int, len(solve)) // each token's run, or -1 for a rotation
	var turned [][6]bool            // faces turned in each run
	axis := -1
	for i, m := range solve {
		if err := apply(m); err != nil {
			return nil, err
		}
		now := byCenters(s)
		runs[i] = -1
		if now != held[i] {
			turn, ok := axisTurns[mul(held[i].inverse(), now)]
			if !ok {
				return nil, fmt.Errorf("recon: token %d (%s) is not a turn on one axis", i+1, m)
			}
			if turn.axis != axis {
				axis = turn.axis
				turned = append(turned, [6]bool{})
			}
			runs[i] = len(turned) - 1
			faces := &turned[runs[i]]
			faces[layerPairs[axis][0]] = faces[layerPairs[axis][0]] || turn.a > 0
			faces[layerPairs[axis][1]] = faces[layerPairs[axis][1]] || turn.b > 0
		}
		held = append(held, now)
	}
	// beside collects the faces of the runs on both sides of token count i.
	beside := func(i int) (out [6]bool) {
		add := func(run int) {
			for f, yes := range turned[run] {
				out[f] = out[f] || yes
			}
		}
		for j := i - 1; j >= 0; j-- {
			if runs[j] >= 0 {
				add(runs[j])
				break
			}
		}
		for j := i; j < len(runs); j++ {
			if runs[j] >= 0 {
				add(runs[j])
				break
			}
		}
		return out
	}

	out := []moment{{state: held[0], beside: beside(0)}}
	start := held[0] // where the current run began
	var a, b int     // its two faces
	var layers [6]bool
	run := -1
	for i := range solve {
		if runs[i] >= 0 {
			turn := axisTurns[mul(held[i].inverse(), held[i+1])]
			if runs[i] != run {
				run, start, layers = runs[i], held[i], [6]bool{}
			}
			a, b = layerPairs[turn.axis][0], layerPairs[turn.axis][1]
			layers[a], layers[b] = layers[a] || turn.a > 0, layers[b] || turn.b > 0
			seen := map[state]bool{held[i]: true, held[i+1]: true, start: true}
			for n := 0; n < 4; n++ {
				for k := 0; k < 4; k++ {
					if n > 0 && !layers[a] || k > 0 && !layers[b] {
						continue
					}
					if hidden := mul(start, axisState(turn.axis, n, k)); !seen[hidden] {
						seen[hidden] = true
						out = append(out, moment{token: i, inside: true, state: hidden, beside: turned[run]})
					}
				}
			}
		}
		out = append(out, moment{token: i + 1, state: held[i+1], beside: beside(i + 1)})
	}
	return out, nil
}
