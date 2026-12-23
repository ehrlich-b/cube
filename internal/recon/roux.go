package recon

import (
	"fmt"
	"slices"
	"strings"
	"sync"

	"github.com/ehrlich-b/cube/internal/cube"
)

// This file makes Roux solves to test the rule on. The repo has no Roux
// solver, so each step is a small search of its own: shortest blocks, one or
// two known last-layer algorithms for the corners, shortest M and U turns for
// the last six edges. The orange block on white is always first.

type rouxMove struct {
	word string
	turn state
}

type rouxTables struct {
	face, inner []rouxMove // all face turns; turns that keep the first block
	first, next []uint8
	corners     map[string][]string // corner state to the algorithm that ends it
}

var rouxOnce = sync.OnceValue(func() rouxTables {
	var t rouxTables
	list := func(words string) (out []rouxMove) {
		for _, word := range strings.Fields(words) {
			for _, suffix := range []string{"", "2", "'"} {
				out = append(out, rouxMove{word + suffix, mustTurn(word + suffix)})
			}
		}
		return out
	}
	t.face, t.inner = list("U D L R F B"), list("U R Rw M")
	library, err := cube.LastLayerLibrary()
	if err != nil {
		panic(err)
	}
	t.corners = cornerFixes(library)
	t.first = distances(t.face, firstOfTwo, slides[:]...)
	t.next = distances(t.inner, secondOfTwo, identity())
	return t
})

// A block is followed by one sticker of each of its five pieces, which is
// enough since a piece is rigid: three edges, then two corners.
type block [5]int

var (
	firstOfTwo  = block{at(d, 1, 0), at(l, 1, 0), at(l, 1, 2), at(d, 0, 0), at(d, 2, 0)}
	secondOfTwo = block{at(d, 1, 2), at(r, 1, 0), at(r, 1, 2), at(d, 0, 2), at(d, 2, 2)}
)

// A sticker is one of 24 on its kind of piece, so five make a number below
// 24^5 and the tables are plain arrays.
const blockStates = 24 * 24 * 24 * 24 * 24

var kindIndex, kindPlace = func() (index [stickers]int, place [2][24]int) {
	var n [2]int
	for p := 0; p < stickers; p++ {
		if p%9 == 4 {
			continue
		}
		kind := btoi(p%9%2 == 0) // edges sit at odd places on a face
		index[p] = n[kind]
		place[kind][n[kind]] = p
		n[kind]++
	}
	return index, place
}()

func (want block) key(s state) int {
	where := s.inverse()
	key := 0
	for _, w := range want {
		key = key*24 + kindIndex[where[w]]
	}
	return key
}

const unseen = 255

// distances walks outward from the finished block, in any of the goal places. A block's stickers move
// the same way whatever the other pieces do, so its key alone is a node.
func distances(moves []rouxMove, want block, goals ...state) []uint8 {
	out := make([]uint8, blockStates)
	for i := range out {
		out[i] = unseen
	}
	goes := make([][2][24]int, len(moves))
	for i, m := range moves {
		where := m.turn.inverse()
		for kind := range kindPlace {
			for n, p := range kindPlace[kind] {
				goes[i][kind][n] = kindIndex[where[p]]
			}
		}
	}
	var queue []int32
	for _, goal := range goals {
		out[want.key(goal)] = 0
		queue = append(queue, int32(want.key(goal)))
	}
	for head := 0; head < len(queue); head++ {
		here := int(queue[head])
		var part [5]int
		for i, rest := 4, here; i >= 0; i, rest = i-1, rest/24 {
			part[i] = rest % 24
		}
		for i := range goes {
			next := 0
			for j, n := range part {
				next = next*24 + goes[i][btoi(j >= 3)][n]
			}
			if out[next] == unseen {
				out[next] = out[here] + 1
				queue = append(queue, int32(next))
			}
		}
	}
	return out
}

// descend follows the table down to the finished block.
func descend(s state, moves []rouxMove, table []uint8, want block) ([]string, state, error) {
	var words []string
	for left := table[want.key(s)]; left > 0; left-- {
		if left == unseen {
			return nil, s, fmt.Errorf("block cannot be built with these turns")
		}
		for _, m := range moves {
			if after := mul(s, m.turn); table[want.key(after)] == left-1 {
				words, s = append(words, m.word), after
				break
			}
		}
	}
	return words, s, nil
}

// shortest finds the fewest M and U turns to a goal.
func shortest(s state, goal func(state) bool) ([]string, state, error) {
	moves := []rouxMove{}
	for _, m := range rouxOnce().inner {
		if m.word[0] == 'U' || m.word[0] == 'M' {
			moves = append(moves, m)
		}
	}
	var words []string
	var end state
	var search func(state, int, byte) bool
	search = func(now state, left int, last byte) bool {
		if left == 0 {
			end = now
			return goal(now)
		}
		for _, m := range moves {
			if m.word[0] == last {
				continue
			}
			words = append(words, m.word)
			if search(mul(now, m.turn), left-1, m.word[0]) {
				return true
			}
			words = words[:len(words)-1]
		}
		return false
	}
	for depth := 0; depth <= 14; depth++ {
		if search(s, depth, 0) {
			return words, end, nil
		}
	}
	return nil, s, fmt.Errorf("no M and U turns reach the goal")
}

// The generator checks its goals on plain stickers in the grip it solves in,
// apart from the reader's own tests.
func uniform(s state, positions ...int) bool {
	for _, p := range positions {
		if faceOf(int(s[p])) != faceOf(int(s[positions[0]])) {
			return false
		}
	}
	return true
}

func cornersAgree(s state) bool {
	if !uniform(s, at(u, 0, 0), at(u, 0, 2), at(u, 2, 0), at(u, 2, 2)) || faceOf(int(s[at(u, 0, 0)])) != u {
		return false
	}
	for _, side := range []cube.Face{f, r, b, l} {
		if !uniform(s, at(side, 0, 0), at(side, 0, 2)) {
			return false
		}
	}
	return true
}

func flatEdges(s state) bool {
	for _, p := range append([]int{at(u, 1, 1), at(d, 1, 1)}, sixFlat...) {
		if side := faceOf(int(s[p])); side != u && side != d {
			return false
		}
	}
	return true
}

func sidesAgree(s state) bool {
	// Orange-yellow and red-yellow belong between their own corners.
	for _, side := range []cube.Face{f, r, b, l} {
		label := int(s[at(side, 0, 1)])
		if faceOf(label) == l || faceOf(label) == r {
			if !uniform(s, at(side, 0, 0), at(side, 0, 1)) {
				return false
			}
		}
	}
	found := 0
	for _, side := range []cube.Face{f, r, b, l} {
		up := map[cube.Face]int{f: at(u, 2, 1), r: at(u, 1, 2), b: at(u, 0, 1), l: at(u, 1, 0)}[side]
		label := int(s[at(side, 0, 1)])
		if (faceOf(label) == l || faceOf(label) == r) && faceOf(int(s[up])) == u {
			found++
		}
	}
	return found == 2
}

func rouxRecord(scramble string) (Record, error) {
	t := rouxOnce()
	record := Record{Method: "roux", Scramble: scramble}
	s := mustTurn(scramble)
	var words []string
	add := func(name string, turns []string) {
		step := TrueStep{Step: name, Start: len(words), End: len(words) + len(turns), Skip: len(turns) == 0}
		words = append(words, turns...)
		record.Steps = append(record.Steps, step)
	}
	turns, s, err := descend(s, t.face, t.first, firstOfTwo)
	if err != nil {
		return record, err
	}
	add(FirstBlock, turns)
	// The block may stand turned about its own side: roll the cube so it is
	// at the bottom left. The roll is the second block's first token.
	var roll []string
	for i, text := range []string{"", "x'", "x2", "x"} {
		if placedAs(s, slides[i], leftSet) && i > 0 {
			roll = []string{text}
			s = mul(s, mustTurn(text))
			break
		}
	}
	turns, s, err = descend(s, t.inner, t.next, secondOfTwo)
	if err != nil {
		return record, err
	}
	add(NextBlock, append(roll, turns...))
	turns, s, err = solveCorners(s)
	if err != nil {
		return record, err
	}
	add(CMLL, turns)
	for _, goal := range []struct {
		name string
		done func(state) bool
	}{
		{EO, func(s state) bool { return flatEdges(s) }},
		{Sides, func(s state) bool { return flatEdges(s) && sidesAgree(s) }},
		{LastFour, func(s state) bool { return s.solved() }},
	} {
		turns, s, err = shortest(s, goal.done)
		if err != nil {
			return record, fmt.Errorf("%s: %w", goal.name, err)
		}
		add(goal.name, turns)
	}
	record.Solve = strings.Join(words, " ")
	solution, err := cube.ParseMoves(record.Solve)
	if err != nil {
		return record, err
	}
	// Searched steps are shortest, so only the corner algorithm can end on a
	// turn that did no work.
	handOver(record.Steps[2:], solution)
	return record, nil
}

// cornersKey is where the top corners' stickers sit, held by the blocks.
func cornersKey(s state) string {
	var key []byte
	for p := range topCorners {
		if topCorners[p] {
			key = append(key, s[p])
		}
	}
	return string(key)
}

// cornerFixes maps each corner state one known algorithm finishes to the
// shortest such algorithm, with its top turn first.
func cornerFixes(library []cube.LibraryCase) map[string][]string {
	out := map[string][]string{}
	for _, entry := range library {
		alg := mustTurn(entry.Moves)
		for before, word := range []string{"", "U", "U2", "U'"} {
			words := append(strings.Fields(word), strings.Fields(entry.Moves)...)
			for _, left := range tops {
				start := mul(left, mul(tops[before], alg).inverse())
				key := cornersKey(start)
				if old, ok := out[key]; !ok || len(words) < len(old) {
					out[key] = words
				}
			}
		}
	}
	return out
}

// solveCorners uses one known algorithm when one does it, otherwise two.
func solveCorners(s state) ([]string, state, error) {
	if cornersAgree(s) {
		return nil, s, nil
	}
	fixes := rouxOnce().corners
	best, ok := fixes[cornersKey(s)]
	if !ok {
		var firsts []string
		for key := range fixes {
			firsts = append(firsts, strings.Join(fixes[key], " "))
		}
		slices.Sort(firsts)
		for _, first := range slices.Compact(firsts) {
			second, found := fixes[cornersKey(mul(s, mustTurn(first)))]
			if words := append(strings.Fields(first), second...); found && (best == nil || len(words) < len(best)) {
				best = words
			}
		}
	}
	if best == nil {
		return nil, s, fmt.Errorf("no corner algorithms found")
	}
	return best, mul(s, mustTurn(strings.Join(best, " "))), nil
}
