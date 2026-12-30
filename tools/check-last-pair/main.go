// Command check-last-pair audits the browser's moves with the Go engine.
// It generates its own last layers, independently of the example setups.
package main

import (
	"encoding/json"
	"fmt"
	"math/bits"
	"os"
	"strings"

	"github.com/ehrlich-b/cube/internal/cube"
)

type lesson struct {
	Spot     string
	Routes   [2]string
	Setups   []string
	Examples [][3][]string
}

type state [54]byte
type permutation [54]byte // source of each output sticker

var home state

func init() {
	for i := range home {
		home[i] = "FBLRUD"[i/9]
	}
}

func turn(word string) (p permutation) {
	c := cube.NewCube(3)
	for i := range home {
		c.Faces[i/9][i%9/3][i%3] = cube.Color(i)
	}
	moves, err := cube.ParseMoves(word)
	if err != nil {
		panic(err)
	}
	if err = c.ApplyMoves(moves); err != nil {
		panic(err)
	}
	for i := range home {
		p[i] = byte(c.Faces[i/9][i%9/3][i%3])
	}
	return
}

func (p permutation) inverse() (q permutation) {
	for i, j := range p {
		q[j] = byte(i)
	}
	return
}

func (p permutation) apply(s state) (r state) {
	for i, j := range p {
		r[i] = s[j]
	}
	return
}

func layers(s state) bool {
	for i, c := range s {
		if (i >= 45 || i < 36 && i%9 >= 3) && c != home[i] {
			return false
		}
	}
	return true
}

func edgeMask(s state) (mask int) {
	for i, k := range []int{37, 39, 41, 43} {
		if s[k] == 'U' {
			mask |= 1 << i
		}
	}
	return
}

// Traverse the orbit under four algorithms that keep the bottom layers.
// At most 4! * 4!/2 permutations, 3^3 twists and 2^3 flips are legal.
// Reaching the product proves that the traversal covers the layer.
func lastLayers() []state {
	generators := []permutation{
		turn("U"), turn("R U R' U R U2 R'"), turn("F R U R' U' F'"),
		turn("R U R' U' R' F R2 U' R' U' R U R' F'"),
	}
	seen := map[state]bool{home: true}
	queue := []state{home}
	for i := 0; i < len(queue); i++ {
		for _, p := range generators {
			x := p.apply(queue[i])
			if !layers(x) {
				panic("generator changed a lower layer")
			}
			if !seen[x] {
				seen[x] = true
				queue = append(queue, x)
			}
		}
	}
	if len(queue) != 24*12*27*8 {
		panic("incomplete last layer orbit")
	}
	return queue
}

func replay(s state, word string, frames []string) state {
	moves := strings.Fields(word)
	if len(frames) != len(moves) {
		panic("wrong frame count")
	}
	for i, m := range moves {
		s = turn(m).apply(s)
		if string(s[:]) != frames[i] {
			panic(fmt.Sprintf("%s at %d: Go %s, JS %s", word, i+1, s[:], frames[i]))
		}
	}
	return s
}

// A legal insertion leaves every lower sticker outside FR exactly in place.
// Trace which incoming edge stickers each route puts on top.
func checkEdge(a, b permutation, spot int) {
	for i := range home {
		if (i >= 45 || i < 36 && i%9 >= 3) && i != 5 && i != 30 && i != 8 && i != 33 && i != 47 {
			if int(a[i]) != i || int(b[i]) != i {
				panic("cross or earlier pair moved")
			}
		}
	}
	// Top and side addresses at UB, UL, UR, UF and FR, respectively.
	differences := 0
	for _, edge := range [][2]int{{37, 10}, {39, 19}, {41, 28}, {43, 1}, {5, 30}} {
		which := func(p permutation) int {
			for _, out := range []int{37, 39, 41, 43} {
				v := int(p[out])
				if v == edge[0] || v == edge[1] {
					return v
				}
			}
			return -1 // this is the pair edge
		}
		x, y := which(a), which(b)
		if (x < 0) != (y < 0) {
			panic("different pairs")
		}
		if x != y {
			differences++
		}
		if edge[0] == spot && (x != spot || y != edge[1]) {
			panic("cue does not follow the indicated edge")
		}
	}
	if differences != 2 {
		panic("expected two differences in orientation")
	}
}

func main() {
	var rows []lesson
	if err := json.NewDecoder(os.Stdin).Decode(&rows); err != nil {
		panic(err)
	}
	if len(rows) != 41 {
		panic("incomplete case list")
	}
	all := lastLayers()
	pairs := map[[5]byte]bool{}
	seen, frames, checks, ties, crosses := 0, 0, 0, 0, 0
	for index, row := range rows {
		a, b := turn(row.Routes[0]), turn(row.Routes[1])
		// The edge and corner that end up in the front-right slot.
		pair := [5]byte{a[5], a[30], a[8], a[33], a[47]}
		if pairs[pair] || pair == [5]byte{5, 30, 8, 33, 47} {
			panic("duplicate or empty case")
		}
		pairs[pair] = true
		if len(row.Setups) != 8 || len(row.Examples) != 8 {
			panic("expected eight examples per case")
		}
		masks := map[int]bool{}
		for i, word := range row.Setups {
			ex := row.Examples[i]
			s := replay(home, word, ex[0])
			for j, r := range row.Routes {
				end := replay(s, r, ex[j+1])
				if !layers(end) {
					panic("insert disturbed a lower layer")
				}
				if turn(r).inverse().apply(end) != s {
					panic("undo failed")
				}
				if j == 0 {
					masks[edgeMask(end)] = true
				}
				if index == 0 && i == 0 {
					fmt.Printf("Setup %s | %s | top %s %s %s\n", word, r, end[36:39], end[39:42], end[42:45])
				}
				seen++
			}
			for _, trace := range ex {
				frames += len(trace)
			}
		}
		if len(masks) != 8 {
			panic("missing edge pattern")
		}
		undo := a.inverse()
		spot, ok := map[string]int{"front": 43, "right": 41}[row.Spot]
		if !ok {
			panic("unknown sticker")
		}
		checkEdge(a, b, spot)
		for _, finish := range all {
			start := undo.apply(finish)
			left, right := a.apply(start), b.apply(start)
			if left != finish || !layers(right) {
				panic("routes do not insert the same pair")
			}
			good, other := bits.OnesCount(uint(edgeMask(left))), bits.OnesCount(uint(edgeMask(right)))
			if start[spot] != 'U' {
				good, other = other, good
			}
			if good < 2 || good < other {
				panic(fmt.Sprintf("bad cue in case %d", index+1))
			}
			if good == other {
				ties++
			}
			if good == 4 {
				crosses++
			}
			checks++
		}
	}
	if 2*ties != checks {
		panic("tie fraction changed")
	}
	fmt.Printf("Go and JS agree on %d frames across %d choices.\n", frames, seen)
	fmt.Printf("%d pairs x %d last layers = %d positions. Dots 0, worse choices 0, ties %d, crosses %d.\n", len(rows), len(all), checks, ties, crosses)
}
