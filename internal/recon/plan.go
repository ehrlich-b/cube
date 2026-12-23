package recon

import (
	"sync"

	"github.com/ehrlich-b/cube/internal/cube"
)

// A plan is one way a solve could be going: a method and the colours it is
// built on. For a plan, a cube state is either "at rest" with a set of parts
// finished, or mid-algorithm and says nothing. Parts are bits.
type plan struct {
	method string
	hold   state // re-holds the cube so the plan's bottom (and Roux's left side) is in place
	rest   func(state) []parts
	// shapes are the sticker placements of which at least one must hold for
	// the cube to be at rest: a cheap test on the unheld state.
	shapes [][][2]uint8
}

// parts says which parts are finished, or nothing when the cube is not at rest.
func (p plan) parts(s state) []parts {
	still := identity()
	return p.partsAfter(&s, &still)
}

// partsAfter is parts for the state one more turn on. Nearly every state fails
// the shapes, so they are tested before that state is worked out.
func (p plan) partsAfter(s, turn *state) []parts {
	for _, shape := range p.shapes {
		fits := true
		for _, want := range shape {
			if s[turn[want[0]]] != want[1] {
				fits = false
				break
			}
		}
		if fits {
			return p.rest(view(mul(*s, *turn), p.hold))
		}
	}
	return nil
}

// shape restates "target puts these stickers here" for an unheld state.
func (p plan) shape(target state, listed *[stickers]bool) (out [][2]uint8) {
	for q, label := range target {
		if listed[label] {
			out = append(out, [2]uint8{p.hold[q], p.hold[label]})
		}
	}
	return out
}

type parts uint8

// CFOP parts. At rest means the cross is home; pairs are bits 0-3 in the slot
// order front-right, front-left, back-left, back-right.
const (
	allPairs   parts = 15
	oriented   parts = 16
	placed     parts = 32
	cfopFinish       = allPairs | oriented | placed
)

// Roux parts. At rest means at least one block stands.
const (
	leftBlock  parts = 1
	rightBlock parts = 2
	corners    parts = 4
	edgeFlips  parts = 8
	sideEdges  parts = 16
	everything parts = 32
	bothBlocks       = leftBlock | rightBlock
	rouxFinish parts = 63
)

func (p parts) count() int {
	n := 0
	for ; p > 0; p &= p - 1 {
		n++
	}
	return n
}

// view restates a centers-home state as if the plan's hold were the home grip.
func view(s, hold state) state { return mul(mul(hold.inverse(), s), hold) }

func home(s state, positions []int) bool {
	for _, p := range positions {
		if s[p] != uint8(p) {
			return false
		}
	}
	return true
}

// placedAs reports whether every listed sticker is where target has it.
func placedAs(s, target state, listed *[stickers]bool) bool {
	for p, label := range target {
		if listed[label] && s[p] != label {
			return false
		}
	}
	return true
}

func set(lists ...[]int) *[stickers]bool {
	var out [stickers]bool
	for _, list := range lists {
		for _, p := range list {
			out[p] = true
		}
	}
	return &out
}

var (
	f, b, l, r, u, d = cube.Front, cube.Back, cube.Left, cube.Right, cube.Up, cube.Down

	crossStickers = []int{at(d, 0, 1), at(f, 2, 1), at(d, 1, 2), at(r, 2, 1), at(d, 2, 1), at(b, 2, 1), at(d, 1, 0), at(l, 2, 1)}
	pairCorner    = [4][]int{
		{at(d, 0, 2), at(f, 2, 2), at(r, 2, 0)}, {at(d, 0, 0), at(l, 2, 2), at(f, 2, 0)},
		{at(d, 2, 0), at(b, 2, 2), at(l, 2, 0)}, {at(d, 2, 2), at(r, 2, 2), at(b, 2, 0)},
	}
	pairEdge = [4][]int{
		{at(f, 1, 2), at(r, 1, 0)}, {at(f, 1, 0), at(l, 1, 2)},
		{at(b, 1, 2), at(l, 1, 0)}, {at(b, 1, 0), at(r, 1, 2)},
	}
	pairSides = [4][2]cube.Face{{f, r}, {f, l}, {b, l}, {b, r}}

	bottomLeft  = []int{at(d, 1, 0), at(l, 2, 1)}
	bottomRight = []int{at(d, 1, 2), at(r, 2, 1)}
	leftSet     = set(bottomLeft, pairCorner[1], pairCorner[2], pairEdge[1], pairEdge[2])
	rightSet    = set(bottomRight, pairCorner[0], pairCorner[3], pairEdge[0], pairEdge[3])
	topCorners  = set([]int{
		at(u, 0, 0), at(u, 0, 2), at(u, 2, 0), at(u, 2, 2), at(f, 0, 0), at(f, 0, 2),
		at(b, 0, 0), at(b, 0, 2), at(l, 0, 0), at(l, 0, 2), at(r, 0, 0), at(r, 0, 2),
	})
	topSides = set([]int{at(u, 1, 0), at(l, 0, 1), at(u, 1, 2), at(r, 0, 1)})
	// Where the six Roux end-game edges show their top-or-bottom sticker.
	sixFlat = []int{at(u, 0, 1), at(u, 1, 0), at(u, 1, 2), at(u, 2, 1), at(d, 0, 1), at(d, 2, 1)}
)

func cfopRest(s state) []parts {
	if !home(s, crossStickers) {
		return nil
	}
	var done parts
	for i := range pairCorner {
		if home(s, pairCorner[i]) && home(s, pairEdge[i]) {
			done |= 1 << i
		}
	}
	if done != allPairs {
		return []parts{done}
	}
	for p := at(u, 0, 0); p <= at(u, 2, 2); p++ {
		if faceOf(int(s[p])) != u {
			return []parts{done}
		}
	}
	done |= oriented
	if solvedButTop(s) {
		done |= placed
	}
	return []parts{done}
}

// solvedButTop allows one leftover turn of the last layer.
func solvedButTop(s state) bool {
	for n := 0; n < 4; n++ {
		if s.solved() {
			return true
		}
		s = mul(s, upTurn)
	}
	return false
}

func rouxRest(s state) []parts {
	leftAt, rightAt := -1, -1
	for n := range slides {
		if placedAs(s, slides[n], leftSet) {
			leftAt = n
		}
		if placedAs(s, slides[n], rightSet) {
			rightAt = n
		}
	}
	switch {
	case leftAt < 0 && rightAt < 0:
		return nil
	case leftAt < 0:
		return []parts{rightBlock}
	case rightAt < 0:
		return []parts{leftBlock}
	case leftAt != rightAt: // both built, not lined up: either may be the first
		return []parts{leftBlock, rightBlock}
	}
	done := bothBlocks
	blocks := mul(s, slides[(4-leftAt)%4]) // hold by the blocks, centers may be off
	for _, turned := range tops {
		if !placedAs(blocks, turned, topCorners) {
			continue
		}
		done |= corners
		flips := leftAt%2 == 0
		for _, p := range sixFlat {
			side := faceOf(int(blocks[p]))
			flips = flips && (side == u || side == d)
		}
		if flips {
			done |= edgeFlips
			if placedAs(blocks, turned, topSides) {
				done |= sideEdges
			}
		}
		if s.solved() {
			done |= everything
		}
		break
	}
	return []parts{done}
}

// plans lists six crosses, or the twelve ways to pick a pair of opposite
// blocks and the colour under them.
func plans(method string) []plan { return allPlans()[method] }

var allPlans = sync.OnceValue(func() map[string][]plan {
	return map[string][]plan{"cfop": buildPlans("cfop"), "roux": buildPlans("roux")}
})

func buildPlans(method string) []plan {
	var out []plan
	seen := map[[2]int]bool{}
	for _, hold := range rotations {
		bottom, side := faceOf(int(hold[at(d, 1, 1)])), faceOf(int(hold[at(l, 1, 1)]))
		p := plan{method: method, hold: hold, rest: cfopRest}
		key := [2]int{int(bottom), 0}
		if method == "roux" {
			p.rest = rouxRest
			key[1] = min(int(side), int(faceOf(int(hold[at(r, 1, 1)]))))
			for _, slide := range slides {
				p.shapes = append(p.shapes, p.shape(slide, leftSet), p.shape(slide, rightSet))
			}
		} else {
			p.shapes = append(p.shapes, p.shape(identity(), set(crossStickers)))
		}
		if !seen[key] {
			seen[key] = true
			out = append(out, p)
		}
	}
	return out
}
