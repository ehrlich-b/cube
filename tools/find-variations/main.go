// Command find-variations finds every short algorithm for each PLL and OLL case,
// one set of layers at a time, and writes the easiest ones for the web pages.
//
// It meets in the middle: every half-length turn sequence is stored by where it
// puts the first two layers. Two halves that agree make a sequence that leaves
// those layers solved, which is exactly what a last-layer algorithm does.
//
// Run it from the repository root: go run ./tools/find-variations (five minutes).
// After changing only the well-known list, add -known: it keeps the ways already
// found and checks and marks the well-known ones again (one second).
package main

import (
	"bytes"
	"cmp"
	"encoding/json"
	"flag"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"

	"github.com/ehrlich-b/cube/internal/cube"
)

type vec [3]int8

type turn struct {
	name    string
	layer   byte // the letter, shared by the quarter and half turns
	axis    int
	quarter int
	corner  [24]uint8
	edge    [24]uint8
	center  [6]uint8
}

// A piece's state is its place and the direction one of its stickers faces.
var corners, edges [][2]vec
var normals = []vec{{0, 1, 0}, {0, -1, 0}, {1, 0, 0}, {-1, 0, 0}, {0, 0, 1}, {0, 0, -1}}

func init() {
	for _, p := range cells() {
		zeros := 0
		for _, c := range p {
			if c == 0 {
				zeros++
			}
		}
		for _, n := range normals {
			if dot(p, n) != 1 {
				continue
			}
			switch zeros {
			case 0:
				corners = append(corners, [2]vec{p, n})
			case 1:
				edges = append(edges, [2]vec{p, n})
			}
		}
	}
	solved = start()
}

func cells() (all []vec) {
	for x := int8(-1); x <= 1; x++ {
		for y := int8(-1); y <= 1; y++ {
			for z := int8(-1); z <= 1; z++ {
				all = append(all, vec{x, y, z})
			}
		}
	}
	return all
}

func dot(a, b vec) int { return int(a[0])*int(b[0]) + int(a[1])*int(b[1]) + int(a[2])*int(b[2]) }

// rotate turns a quarter clockwise as seen from the positive end of the axis.
func rotate(v vec, axis int) vec {
	a, b := (axis+1)%3, (axis+2)%3
	w := v
	w[a], w[b] = v[b], -v[a]
	return w
}

// layers gives each letter its axis, its direction and the slices it turns.
var layers = map[byte]struct {
	axis, sign int
	slices     []int8
}{
	'R': {0, 1, []int8{1}}, 'L': {0, -1, []int8{-1}}, 'M': {0, -1, []int8{0}}, 'r': {0, 1, []int8{0, 1}}, 'l': {0, -1, []int8{-1, 0}}, 'x': {0, 1, []int8{-1, 0, 1}},
	'U': {1, 1, []int8{1}}, 'D': {1, -1, []int8{-1}}, 'E': {1, -1, []int8{0}}, 'u': {1, 1, []int8{0, 1}}, 'd': {1, -1, []int8{-1, 0}}, 'y': {1, 1, []int8{-1, 0, 1}},
	'F': {2, 1, []int8{1}}, 'B': {2, -1, []int8{-1}}, 'S': {2, 1, []int8{0}}, 'f': {2, 1, []int8{0, 1}}, 'b': {2, -1, []int8{-1, 0}}, 'z': {2, 1, []int8{-1, 0, 1}},
}

func makeTurn(letter byte, quarter int) turn {
	l := layers[letter]
	t := turn{name: string(letter) + []string{"", "", "2", "'"}[quarter], layer: letter, axis: l.axis, quarter: quarter}
	times := quarter
	if l.sign < 0 {
		times = 4 - quarter
	}
	move := func(p, n vec) (vec, vec) {
		if slices.Contains(l.slices, p[l.axis]) {
			for range times {
				p, n = rotate(p, l.axis), rotate(n, l.axis)
			}
		}
		return p, n
	}
	for i, c := range corners {
		p, n := move(c[0], c[1])
		t.corner[i] = uint8(slices.Index(corners, [2]vec{p, n}))
	}
	for i, e := range edges {
		p, n := move(e[0], e[1])
		t.edge[i] = uint8(slices.Index(edges, [2]vec{p, n}))
	}
	for i, n := range normals {
		_, to := move(n, n)
		t.center[i] = uint8(slices.Index(normals, to))
	}
	return t
}

// state holds the first two layers and last layer: corners D then U, edges
// D and middle then U, and the centers that start up and in front.
type state struct {
	corner [8]uint8
	edge   [12]uint8
	center [2]uint8
}

var solved state

func start() (s state) {
	c, e := 0, 0
	for _, up := range []bool{false, true} {
		for i, piece := range corners {
			if piece[1][1] != 0 && (piece[0][1] == 1) == up {
				s.corner[c] = uint8(i)
				c++
			}
		}
		for i, piece := range edges {
			reference := piece[1][1] != 0 || piece[0][1] == 0 && piece[1][2] != 0
			if reference && (piece[0][1] == 1) == up {
				s.edge[e] = uint8(i)
				e++
			}
		}
	}
	s.center = [2]uint8{0, 4}
	return s
}

func (s state) apply(t *turn) state {
	for i, c := range s.corner {
		s.corner[i] = t.corner[c]
	}
	for i, e := range s.edge {
		s.edge[i] = t.edge[e]
	}
	s.center = [2]uint8{t.center[s.center[0]], t.center[s.center[1]]}
	return s
}

// key is exact: it says where the first two layers and the centers are.
func (s *state) key() (k uint64) {
	for _, c := range s.corner[:4] {
		k = k*24 + uint64(c)
	}
	for _, e := range s.edge[:8] {
		k = k*24 + uint64(e)
	}
	return k*36 + uint64(s.center[0])*6 + uint64(s.center[1])
}

func (s state) run(word []turn) state {
	for i := range word {
		s = s.apply(&word[i])
	}
	return s
}

func inverse(word []turn) []turn {
	back := make([]turn, 0, len(word))
	for i := len(word) - 1; i >= 0; i-- {
		back = append(back, makeTurn(word[i].layer, 4-word[i].quarter))
	}
	return back
}

func parse(moves string) (word []turn) {
	for _, token := range strings.Fields(moves) {
		letter, quarter := token[0], 1
		rest := token[1:]
		if strings.HasPrefix(rest, "w") {
			letter, rest = letter+'a'-'A', rest[1:]
		}
		switch rest {
		case "":
		case "2", "2'":
			quarter = 2
		case "'":
			quarter = 3
		default:
			panic("cannot read move " + token)
		}
		word = append(word, makeTurn(letter, quarter))
	}
	return word
}

// look describes the last layer as you see it: for each of its eight places,
// in order around the cube, which way yellow faces and which piece is there.
func look(s state) (yellow, piece [8]int) {
	ring := []vec{{-1, 1, 1}, {0, 1, 1}, {1, 1, 1}, {1, 1, 0}, {1, 1, -1}, {0, 1, -1}, {-1, 1, -1}, {-1, 1, 0}} // counterclockwise seen from above, from the front left
	facing := func(p, n vec) int {
		if n[1] != 0 {
			return 0
		}
		for k := 0; k < 4; k++ { // 1: toward the side this place belongs to, 2: the next side round
			if n == (vec{0, 0, 1}) {
				return k + 1
			}
			n = rotate(n, 1)
		}
		panic("direction")
	}
	for i := 0; i < 4; i++ {
		c, e := corners[s.corner[4+i]], edges[s.edge[8+i]]
		home, homeEdge := slices.Index(ring, corners[solved.corner[4+i]][0]), slices.Index(ring, edges[solved.edge[8+i]][0])
		at, atEdge := slices.Index(ring, c[0]), slices.Index(ring, e[0])
		yellow[at], piece[at] = facing(c[0], c[1]), home
		yellow[atEdge], piece[atEdge] = facing(e[0], e[1]), homeEdge
	}
	return yellow, piece
}

// name describes a state up to turning the whole cube by side quarter turns.
func name(s state, side int) (oll, pll string) {
	yellow, piece := look(s)
	var y, p [8]int
	for i := range 8 {
		from := (i + 2*side) % 8
		y[i], p[i] = yellow[from], piece[from]
		if y[i] > 0 { // A side direction turns with the cube.
			y[i] = (y[i]-1-side+4)%4 + 1
		}
	}
	best := p
	for shift := 1; shift < 4; shift++ { // Any final turn of the top is allowed.
		q := p
		for i := range q {
			q[i] = (q[i] + 2*shift) % 8
		}
		if slices.Compare(q[:], best[:]) < 0 {
			best = q
		}
	}
	return fmt.Sprint(y), fmt.Sprint(best)
}

type entry struct{ key, word uint64 } // five bits a turn, last turn lowest

type set struct {
	letters string
	half    int // longest half
	total   int // longest whole
}

// ease estimates effort. The weights are tuned so that the algorithms cubers use
// most rank near the top of their own case. A hand keeps its grip while the wrist
// stays within a quarter turn back and a half turn forward; leaving that costs a
// new grip.
func ease(word []turn) float64 {
	quarters := map[byte]float64{'R': 1.19, 'U': 1.96, 'F': 1.75, 'L': 1.55, 'D': 1.9, 'B': 3.35, 'M': 2.14, 'S': 3.14, 'E': 2.4, 'r': 1.93, 'l': 1.5, 'f': 2.21, 'u': 1.96, 'd': 2.02, 'x': 1, 'y': 1.5, 'z': 1.5}
	halves := map[byte]float64{'R': 2.16, 'U': 2.8, 'F': 3.14, 'L': 1.97, 'D': 2.24, 'B': 3.4, 'M': 1.63, 'S': 3.19, 'E': 3.48, 'r': 1.67, 'l': 2.17, 'f': 2.71, 'u': 2.49, 'd': 2.49, 'x': 1.5, 'y': 2, 'z': 2}
	total, right, left := 0., 0, 0
	turnWrist := func(wrist *int, quarter, sign int, grip float64) {
		step := []int{0, 1, 2, -1}[quarter] * sign
		if quarter == 2 {
			step = 2
			if *wrist > 0 {
				step = -2
			}
		}
		if *wrist+step > 2 || *wrist+step < -1 {
			total += grip
			*wrist = 0
		}
		*wrist += step
	}
	var last byte
	for _, t := range word {
		if t.quarter == 2 {
			total += halves[t.layer]
		} else {
			total += quarters[t.layer]
		}
		isRight, isLeft := t.layer == 'R' || t.layer == 'r', t.layer == 'L' || t.layer == 'l'
		if isRight {
			turnWrist(&right, t.quarter, 1, .7)
		}
		if isLeft {
			turnWrist(&left, t.quarter, -1, 1.61)
		}
		if isRight && last == 'U' || t.layer == 'U' && (last == 'R' || last == 'r') {
			total -= .61
		}
		if last != 0 && isLeft != (last == 'L' || last == 'l') && !strings.ContainsRune("UDFB", rune(t.layer)) {
			total += .27
		}
		last = t.layer
	}
	return total
}

// usual lists algorithms cubers already know, chosen by hand. The page shows them
// first. Each one is checked here: it must solve a case and keep the first two
// layers. They belong in the list even when they are too long to search for or the
// estimate ranks others first.
const usual = `
R U R' U' R' F R2 U' R' U' R U R' F'
F R U' R' U' R U R' F' R U R' U' R' F R F'
R' U' F' R U R' U' R' F R2 U' R' U' R U R' U R
R U R' F' R U R' U' R' F R2 U' R'
R' U L' U2 R U' R' U2 R L
R U' R' U' R U R D R' U' R D' R' U2 R'
R2 F R U R U' R' F' R U2 R' U2 R
R' U2 R U2 R' F R U R' U' R' F' R2
R2 U R' U R' U' R U' R2 D U' R' U R D'
R' U' R U D' R2 U R' U R U' R U' R2 D
R2 U' R U' R U R' U R2 D' U R U' R' D
R U R' U' D R2 U' R U' R' U R' U R2 D'
R U R' U R U R' F' R U R' U' R' F R2 U' R' U2 R U' R'
r' D' F r U' r' F' D r2 U r' U' r' F r F'
R' U R U' R' F' U' F R U R' F R' F' R U' R
R' U R' U' R D' R' D R' U D' R2 U' R2 D R2
R U' R U R' D R D' R U' D R2 U R2 D' R2
M2 U M2 U2 M2 U M2
M2 U M U2 M' U M2
M2 U' M U2 M' U' M2
R U' R U R U R U' R' U' R2
R2 U R U R' U' R' U' R' U R'
M' U M2 U M2 U M' U2 M2
R U R' U R U2 R'
R U2 R' U' R U' R'
R U2 R' U' R U R' U' R U' R'
R U2 R2 U' R2 U' R2 U2 R
R2 D' R U2 R' D R U2 R
r U R' U' r' F R F'
F' r U R' U' r' F R
R U R' U' R' F R F'
F R U R' U' F'
f R U R' U' f'
F R U R' U' F' f R U R' U' f'
r' U2 R U R' U r
r U2 R' U' R U' r'
r U R' U R U2 r'
r' U' R U' R' U2 r
F R U' R' U' R U R' F'
R U2 R2 F R F' R U2 R'
R U R' U' M' U R U' r'
F U R U' R' F'
R' U' F' U F R
R' U' R' F R F' U R
F R U R' U' R U R' U' F'
F' L' U' L U L' U' L U F
R U2 R2 F R F' U2 R' F R F'
M U R U R' U' M2 U R U' r'
R U R2 U' R' F R U R U' F'
F R U R' U' R F' r U R' U' r'
R U R' U R U' R' U' R' F R F'
r' U' r R' U' R U r' U r
r U r' R U R' U' r U' r'
r U r' U R U' R' U R U' R' r U' r'
r' U' r U' R' U R U' R' U R r' U r
r' U r2 U' r2 U' r2 U r'
r U' r2 U r2 U r2 U' r
R U R' U' R U' R' F' U' F R U R'
F U R U2 R' U' R U2 R' U' F'
R' F R U R' F' R F U' F'
F R' F' R U R U' R'
x R' U R' D2 R U' R' D2 R2 x'
l' U R' D2 R U' R' D2 R2 x'
R' F R' B2 R F' R' B2 R2
x L2 D2 L' U' L D2 L' U L' x'
x R2 D2 R U R' D2 R U' R x'
R2 B2 R F R' B2 R F' R
x R D' R U2 R' D R U2 R2 x'
x' R U' R D2 R' U R D2 R2 x
x' R2 D2 R' U' R D2 R' U R' x
x' R U' R' D R U R' D' R U R' D R U' R' D' x
x' L' U L D' L' U' L D L' U' L D' L' U L D x
R2 U R' U' y R U R' U' R U R' U' R U R' y' R U' R2
R' U R U' R2 F' U' F U R F R' F' R2
R' U2 R' U' y R' F' R2 U' R' U R' F R U' F y'
R2 u R' U R' U' R u' R2 F' U F
D' R2 U R' U R' U' R U' R2 U' D R' U R
F' U' F R2 u R' U R U' R u' R2
R2 F2 R U2 R U2 R' F R U R' U' R' F R2
R U R' y' R2 u' R U' R' U R' u R2 y
M2 U' M2 U2 M2 U' M2
R2 U2 R U2 R2 U2 R2 U2 R U2 R2
x R2 F R F' R U2 r' U r U2 x'
L' U' L F L' U' L U L F' L2 U L
R U' L' U R' U2 L U' L' U2 L
L' U R' U2 L U' L' U2 L R
F R U' R' U R U R2 F' R U R U' R'
R U2 R' U' R U2 L' U R' U' L
r' F R F' r U2 R' U R U2 R'
L' U R U' L U2 R' U R U2 R'
L U' R U2 L' U R' L U' R U2 L' U R'
R F U' R' U R U F' R2 F' R U R U' R' F
R' U L' U2 R U' L R' U L' U2 R U' L
R U R' F' R U2 R' U2 R' F R U R U2 R'
L U2 L' U2 L F' L' U' L U L F L2
R U2 R' U2 R B' R' U' R U R B R2
R' U2 R' D' R U' R' D R U R U' R' U' R
R2 U R2 U' R2 U' D R2 U' R2 U R2 D'
R2 U' R' U' R U R U R U' R
R U R' U R' U' R2 U' R' U R' U R
R' U R' U' R' U' R' U R U R2
R' U' R U' R U R2 U R U' R U' R'
R' U R' U' y R' F' R2 U' R' U R' F R F y'
R U2 R' D R U' R U' R U R2 D R' U' R D2
F R' F R2 U' R' U' R U R' F' R U R' U' F'
M2 U M2 U M' U2 M2 U2 M'
M2 U' M2 U' M' U2 M2 U2 M'
M U M2 U M2 U M U2 M2
R' U' R U' R U R U' R' U R U R2 U' R'
R U' R2 D' r U' r' D R2 U R'
r U r' U2 R U2 R' U2 r U' r'
F R U R' U' S R U R' U' f'
f R U R' U' f' U' F R U R' U' F'
M R U R' U r U2 r' U M'
r' R2 U R' U r U2 r' U M'
R' F2 R2 U2 R' F' R U2 R2 F2 R
f R U R' U' f' U F R U R' U' F'
M U' r U2 r' U' R U' R' M'
R' F2 R2 U2 R' F R U2 R2 F2 R
l' U2 L U L' U l
R' F2 r U r' F R
l U2 L' U' L U' l'
L' U2 L U2 L F' L' F
F R' F' R U2 R U2 R'
l' U' L U' L' U2 l
R U2 R' U2 R' F R F'
R U R' U' R' F R2 U R' U' F'
R U R' U R' F R F' R U2 R'
F U F' R' F R U' R' F' R
r U R' U R' F R F' R U2 r'
r' R2 U R' U R U2 R' U M'
M R U R' U R U2 R' U M'
F' L' U' L U F y F R U R' U' F' y'
M' R' U' R U' R' U2 R U' M
F R U R' U' F' U F R U R' U' F'
F U R U' R2 F' R U R U' R'
r U' r' U' r U r' F' U F
F U R U2 R' U' R U R' F'
F' U' L' U L2 F L' U' L' U L
F' U' r' F r2 U r' U' r' F r
l' U' l L' U' L U l' U l
r' U' M' U' R U r' U r
l U l' L U L' U' l U' l'
r U M U R' U' r U' r'
R U R' U R' F R F' U2 R' F R F'
F R' F' R2 r' U R U' R' U' M'
r U R' U R U2 r2 U' R U' R' U2 r
R U2 R2 F R F' U2 M' U R U' r'
M U R U R' U' M' R' F R F'
r' R U R U R' U' r R2 F R F'
r' U2 R U R' U r2 U2 R' U' R U' r'
S' R U R' S U' R' F R F'
r U R' U' M2 U R U' R' U' M'
S' R U R' S U' M' U R U' r'
R U R' U R U' R' U R U2 R'
F R U R' U' R U R' U' R U R' U' F'
R' U' R U' R' U R U' R' U2 R
R' U2 R U R' U' R U R' U R
f R U R' U' f' F R U R' U' F'
R' U2 R2 U R2 U R2 U2 R'
R2 D R' U2 R D' R' U2 R'
R U R' U' R U' R' U2 R U' R' U2 R U R'
R' F' r U R U' r' F
R' F' L F R F' L' F
l' U' L U R U' r' F
R' F R B' R' F' R B
F R' F' r U R U' r'
x R' U R D' R' U' R D x'
x' R U R' D R U' R' D' x
R' U' R U' R' U2 R
L' U' L U' L' U2 L
R' U2 R U R' U R
L' U2 L U L' U L
r U R' U' M U R U' R'
r U R' U' r' R U R U' R'
M' U M U2 M' U M
M' U' M U2 M' U' M
R' F R S R' F' R S'
M U R U R' U' R' F R F' M'
r2 D' r U r' D r2 U' r' U' r
F R' F R2 U' R' U' R U R' F2
r' D' r U' r' D r2 U' r' U r U r'
M U' L' U' L U L F' L' F M'
R' U' F U R U' R' F' R
S' L' U' L U L F' L' f
S R U R' U' R' F R f'
L U F' U' L' U L F L'
R U B' U' R' U R B R'
F R U' R' U R U R' F'
R U R' U' B' R' F R F' B
F R U R' U' R' F' r U R U' r'
f R U R' U' f' R U R' U R U2 R'
L' U' L U' L' U L U L F' L' F
R' U' R U' R' U R U l U' R' U x
R U R' F' R U R' U' R' F R U' R' F R F'
L F' L' U' L U F U' L'
R U R' F' U' F U R U2 R'
f' r U r' U' r' F r S
R' F R U R' U' F' U R
f R' F' R U R U' R' S'
R U R' U R U2 R' F R U R' U' F'
F U R2 D R' U' R D' R2 F'
R' U' R U' R' U2 R F R U R' U' F'
f' L' U' L U f
F' U' L' U L F
B' U' R' U R B
F' L' U' L U F
R' U' R' F R F' R' F R F' U R
F R' F' R U2 R U' R' U R U2 R'
R U2 R' U' R U R' U2 R' F R F'
R B' R2 F R2 B R2 F' R
R' F R2 B' R2 F' R2 B R'
f R U R' U' R U R' U' f'
F U R U' R' U R U' R' F'
R U R' U R U' B U' B' R'
R' F' U' F U' R U R' U R
R' U' R U' R' U F' U F R
r' U' R U' R' U R U' R' U2 r
l' U2 L U L' U' L U L' U l
r' U2 R U R' U' R U R' U r
r U R' U R U' R' U R U2 r'
r U2 R' U' R U R' U' R U' r'
R' F R U R U' R2 F' R2 U' R' U R U R'
R U2 R2 U' R U' R' U2 F R F'
r U2 R2 F R F' U2 r' F R F'
r U r' U R U' R' M' U R U2 r'
R U R' U' r R' U R U' r'
`

type Found struct {
	Moves  string
	Before int // quarter turns of the top before you start
	Layers string
	Length int
	Ease   float64
	Known  bool
}

func main() {
	pairs := flag.Bool("f2l", false, "generate the four slots from standard F2L placements")
	onlyKnown := flag.Bool("known", false, "keep the ways already found and only check the well-known ones")
	flag.Parse()
	if *pairs {
		writePairs()
		return
	}
	cases, err := cube.LastLayerLibrary()
	if err != nil {
		panic(err)
	}
	ollCase, pllCase := map[string]int{}, map[string]int{}
	for i, c := range cases {
		s := solved.run(inverse(parse(c.Moves)))
		if s.key() != solved.key() {
			// Some published moves end with the cube held another way.
			fmt.Fprintln(os.Stderr, "skipped: first two layers not solved by", c.ID, c.Moves)
			continue
		}
		for side := 3; side >= 0; side-- {
			oll, pll := name(s, side)
			if c.Kind == "PLL" {
				pllCase[pll] = i*4 + side
			} else {
				ollCase[oll] = i*4 + side
			}
		}
	}
	plain, _ := name(solved, 0)
	if len(pllCase) != 71 || len(ollCase) != 215 { // Every way the last layer can look, finished ones aside.
		panic(fmt.Sprint("looks: PLL ", len(pllCase), " OLL ", len(ollCase)))
	}

	// solves reports the case that a sequence solves, and how it is held.
	solves := func(word []turn) (at int, ok bool) {
		oll, pll := name(solved.run(inverse(word)), 0)
		if oll == plain {
			at, ok = pllCase[pll]
		} else {
			at, ok = ollCase[oll]
		}
		return at, ok
	}
	found := func(word []turn, at int) Found {
		names, used, length := make([]string, len(word)), "", 0
		for i, t := range word {
			names[i] = t.name
			if t.layer < 'x' { // Turning the whole cube isn't a turn.
				length++
			}
		}
		for _, l := range "RUFLDBMSErlfud" {
			if slices.ContainsFunc(word, func(t turn) bool { return rune(t.layer) == l }) {
				used += string(l)
			}
		}
		return Found{strings.Join(names, " "), at % 4, used, length, float64(int(ease(word)*10+.5)) / 10, false}
	}

	sets := []set{
		{"RU", 10, 20}, {"RUF", 9, 18}, {"RUD", 9, 18}, {"RUL", 8, 16}, {"RUB", 8, 15}, {"RFD", 8, 15}, {"RUM", 8, 16}, {"MU", 10, 18},
		{"RUr", 8, 15}, {"rU", 10, 18}, {"RUf", 8, 15}, {"RUS", 8, 15}, {"RUd", 8, 15}, {"RUu", 8, 15}, {"LUF", 8, 14}, {"LU", 10, 18},
		{"RUFD", 7, 14}, {"RUFL", 7, 14}, {"RUFB", 7, 14}, {"RUFr", 7, 14}, {"RUFM", 7, 14}, {"RUFS", 7, 13}, {"RUFf", 7, 13}, {"RUDL", 7, 14}, {"RFBD", 7, 13}, {"LUFr", 7, 13}, {"LUFB", 7, 13}, {"RUMD", 7, 13},
		{"RUFLDB", 6, 12},
	}
	best := make([]map[string]Found, len(cases))
	for i := range best {
		best[i] = map[string]Found{}
	}
	if *onlyKnown {
		sets = nil
		for i, c := range cases {
			data, err := os.ReadFile("web/ways/" + c.ID + ".json")
			if err != nil {
				panic(err)
			}
			var rows [][]any
			if err := json.Unmarshal(data, &rows); err != nil {
				panic(err)
			}
			for _, row := range rows {
				word := parse(row[0].(string))
				if f := found(word, int(row[1].(float64))); len(row) == 4 || f.Length <= 20 && !strings.ContainsAny(f.Moves, "xyz") {
					best[i][f.Moves] = f
				}
			}
		}
	}
	for _, set := range sets {
		var turns []turn
		for i := range set.letters {
			for quarter := 1; quarter < 4; quarter++ {
				turns = append(turns, makeTurn(set.letters[i], quarter))
			}
		}
		follows := func(a, b int) bool { // b may come straight after a
			if a/3 == b/3 {
				return false
			}
			return turns[a].axis != turns[b].axis || a < b
		}
		var table []entry
		var ends []int // where each length ends
		var grow func(s state, word uint64, last, left int)
		grow = func(s state, word uint64, last, left int) {
			if left == 0 {
				table = append(table, entry{s.key(), word})
				return
			}
			for i := range turns {
				if last < 0 || follows(last, i) {
					grow(s.apply(&turns[i]), word<<5|uint64(i+1), i, left-1)
				}
			}
		}
		for length := 0; length <= set.half; length++ {
			grow(solved, 0, -1, length)
			ends = append(ends, len(table))
		}
		full := slices.Clone(table[ends[set.half-1]:])
		byKey := func(a, b entry) int { return cmp.Compare(a.key, b.key) }
		slices.SortFunc(table, byKey)
		slices.SortFunc(full, byKey)
		unpack := func(word uint64) (w []int) {
			for ; word > 0; word >>= 5 {
				w = append(w, int(word&31)-1)
			}
			slices.Reverse(w)
			return w
		}
		count := 0
		keep := func(w []int) {
			if len(w) == 0 || len(w) > set.total || turns[w[0]].layer == 'U' || turns[w[len(w)-1]].layer == 'U' {
				return // A first or last turn of the top isn't part of the algorithm.
			}
			if a, b := turns[w[0]], turns[w[len(w)-1]]; a.layer == 'D' && b.layer == 'D' && a.quarter+b.quarter == 4 {
				return // Turning the bottom and back again adds nothing.
			}
			word := make([]turn, len(w))
			used := map[byte]bool{}
			for i, t := range w {
				word[i], used[turns[t].layer] = turns[t], true
			}
			if len(used) != len(set.letters) && set.letters != "RUFLDB" {
				return // A smaller set owns it.
			}
			at, ok := solves(word)
			if !ok {
				return
			}
			count++
			f := found(word, at)
			best[at/4][f.Moves] = f
		}
		home := solved.key()
		for _, e := range table {
			if e.key == home {
				keep(unpack(e.word))
			}
		}
		j := 0
		for i := 0; i < len(full); {
			key, end := full[i].key, i
			for end < len(full) && full[end].key == key {
				end++
			}
			for j < len(table) && table[j].key < key {
				j++
			}
			stop := j
			for stop < len(table) && table[stop].key == key {
				stop++
			}
			for _, a := range full[i:end] {
				first := unpack(a.word)
				for _, b := range table[j:stop] {
					if b.word == 0 {
						continue
					}
					second := unpack(b.word)
					for x, y := 0, len(second)-1; x < y; x, y = x+1, y-1 {
						second[x], second[y] = second[y], second[x]
					}
					for k, t := range second {
						second[k] = t/3*3 + 2 - t%3
					}
					// Undoing a half reverses parallel turns such as R L. Put them back in order.
					ok := true
					for k := 1; k < len(second); k++ {
						for m := k; m > 0 && turns[second[m]].axis == turns[second[m-1]].axis && second[m] < second[m-1]; m-- {
							second[m], second[m-1] = second[m-1], second[m]
						}
					}
					for k := 1; k < len(second); k++ {
						ok = ok && follows(second[k-1], second[k])
					}
					if ok && follows(first[len(first)-1], second[0]) {
						keep(append(slices.Clone(first), second...))
					}
				}
			}
			i = end
		}
		// Keep memory for what could still be shown.
		for i := range best {
			if len(best[i]) > 4000 {
				best[i] = trim(best[i], 400)
			}
		}
		fmt.Fprintln(os.Stderr, set.letters, "halves", len(table), "algorithms", count)
	}
	if !*onlyKnown {
		for i := range best {
			best[i] = trim(best[i], 24)
		}
	}
	bad := 0
	for _, moves := range strings.Split(strings.TrimSpace(usual), "\n") {
		word := parse(moves)
		if s := solved.run(word); s.key() != solved.key() {
			fmt.Fprintln(os.Stderr, "breaks the first two layers:", moves)
			bad++
			continue
		}
		at, ok := solves(word)
		if !ok {
			fmt.Fprintln(os.Stderr, "solves no case:", moves)
			bad++
			continue
		}
		f := found(word, at)
		f.Known = true
		best[at/4][f.Moves] = f
	}
	if bad > 0 {
		os.Exit(1)
	}
	var index bytes.Buffer
	index.WriteString("// Generated by go run ./tools/find-variations.\nexport const files = {\n")
	for i, c := range cases {
		list := slices.Collect(maps.Values(best[i]))
		slices.SortFunc(list, easiest)
		var out bytes.Buffer
		for i, f := range list {
			fields := []any{f.Moves, f.Before, f.Length, f.Ease}
			if f.Known {
				fields = append(fields, 1)
			}
			row, err := json.Marshal(fields)
			if err != nil {
				panic(err)
			}
			out.WriteString([]string{"[", ",\n"}[min(i, 1)])
			out.Write(row)
		}
		out.WriteString("]\n")
		if err := os.WriteFile("web/ways/"+c.ID+".json", out.Bytes(), 0o644); err != nil {
			panic(err)
		}
		fmt.Fprintf(&index, "  '%s': new URL('./ways/%s.json', import.meta.url),\n", c.ID, c.ID)
		fmt.Println(c.ID, len(list), "ways, easiest:", list[0].Moves)
	}
	index.WriteString("};\n")
	if err := os.WriteFile("web/library-ways.js", index.Bytes(), 0o644); err != nil {
		panic(err)
	}
}

func easiest(a, b Found) int {
	return cmp.Or(cmp.Compare(a.Ease, b.Ease), cmp.Compare(a.Length, b.Length), cmp.Compare(a.Moves, b.Moves))
}

// trim keeps the easiest few for every set of layers.
func trim(all map[string]Found, each int) map[string]Found {
	list := make([]Found, 0, len(all))
	for _, f := range all {
		list = append(list, f)
	}
	slices.SortFunc(list, easiest)
	count, kept := map[string]int{}, map[string]Found{}
	for _, f := range list {
		if count[f.Layers]++; count[f.Layers] <= each {
			kept[f.Moves] = f
		}
	}
	return kept
}
