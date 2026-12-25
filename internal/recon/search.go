package recon

// The searches. Cross and pairs go to cube.FindPattern, the solver behind cube
// find. It has only single-piece bounds for a block and no slices, so Roux steps
// have searches of their own.

import (
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/ehrlich-b/cube/internal/cube"
)

// cubeOf draws a state with centers home as a cube.
func cubeOf(s state) *cube.Cube {
	home, c := cube.NewCube(3), cube.NewCube(3)
	for p, label := range s {
		c.Faces[p/9][p/3%3][p%3] = home.Faces[label/9][label/3%3][label%3]
	}
	return c
}

// targetOf is the pattern a CFOP goal asks for: the pieces that must stand, and
// grey, which is any colour, everywhere else.
func targetOf(done parts, solved bool) *cube.Cube {
	c, home := cube.NewCube(3), cube.NewCube(3)
	if solved {
		return home
	}
	for p := 0; p < stickers; p++ {
		c.Faces[p/9][p/3%3][p%3] = cube.Grey
	}
	want := func(positions ...int) {
		for _, p := range positions {
			c.Faces[p/9][p/3%3][p%3] = home.Faces[p/9][p/3%3][p%3]
		}
	}
	want(crossStickers...)
	for i := range pairCorner {
		if done&(1<<i) != 0 {
			want(pairCorner[i]...)
			want(pairEdge[i]...)
		}
	}
	if done&oriented != 0 {
		for p := at(u, 0, 0); p <= at(u, 2, 2); p++ {
			want(p)
		}
	}
	return c
}

// FindPattern builds its tables on first use; that is not part of a search's time.
var warmSearch = sync.OnceFunc(func() {
	cube.FindPattern(cubeOf(mustTurn("R U F")), targetOf(1, false), nil, 3)
})

// named writes a turn of the plan's frame as the hand makes it.
var turnWords = sync.OnceValue(func() map[state]string {
	out := map[state]string{}
	for _, letter := range strings.Fields("U D L R F B Uw Dw Lw Rw Fw Bw M E S") {
		for _, suffix := range []string{"", "2", "'"} {
			out[mustTurn(letter+suffix)] = letter + suffix
		}
	}
	return out
})

// written translates turns of the plan's frame into the hand's letters.
func (a *attempt) written(words []string) string {
	k := mul(a.on.hold.inverse(), a.grip)
	out := make([]string, len(words))
	for i, w := range words {
		out[i] = turnWords()[mul(mul(k.inverse(), mustTurn(w)), k)]
	}
	return strings.Join(out, " ")
}

// search asks cube find for the fewest face turns to everything the step got,
// looking only below the turns that were made.
func (r *Reading) search(a *attempt, b *Better, limit time.Duration) {
	deepest := min(SearchDepth, a.htm-a.joinHTM-1, a.stm-a.joinSTM)
	if deepest < 0 {
		return
	}
	warmSearch()
	start, target := cubeOf(view(a.start, a.on.hold)), targetOf(a.done, a.solved)
	type answer struct {
		moves []cube.Move
		ok    bool
	}
	// FindPattern cannot be stopped: past the limit its answer is left unread.
	done := make(chan answer, 1)
	go func() {
		moves, ok := cube.FindPattern(start, target, nil, deepest)
		done <- answer{moves, ok}
	}()
	timer := time.NewTimer(limit)
	defer timer.Stop()
	select {
	case found := <-done:
		if found.ok {
			a.offer(&b.Search, KindSearch, "", "", a.written(strings.Fields(cube.FormatMoves(found.moves))))
		}
	case <-timer.C:
		b.SearchStopped = true
	}
}

// walk is a depth-first search over turns of the plan's frame, deepening one
// turn at a time, for the first that gets the step's goal in fewer turns.
type walk struct {
	a        *attempt
	moves    []rouxMove
	bound    func(state) int // fewest turns still needed, or nil
	deadline time.Time
	nodes    int
	stopped  bool
	words    []string
	found    *Option
}

func (w *walk) run(s state, left int, last byte) bool {
	if w.nodes++; w.nodes&1023 == 0 && time.Now().After(w.deadline) {
		w.stopped = true
	}
	if w.stopped {
		return false
	}
	if w.bound != nil && w.bound(s) > left {
		return false
	}
	if left == 0 {
		end := byCenters(s)
		if !slices.ContainsFunc(w.a.on.rest(end), func(p parts) bool { return p&w.a.done == w.a.done }) || w.a.solved && !end.solved() {
			return false
		}
		if o, ok := w.a.accept(KindSearch, "", "", w.a.written(w.words)); ok {
			w.found = &o
			return true
		}
		return false
	}
	for _, m := range w.moves {
		face := m.word[0]
		// One letter twice in a row is one turn; opposite faces go one way only.
		if face == last && !strings.Contains(m.word, "w") || face == 'R' && last == 'L' || face == 'F' && last == 'B' || face == 'U' && last == 'D' {
			continue
		}
		w.words = append(w.words, m.word)
		key := face
		if strings.Contains(m.word, "w") {
			key = 0
		}
		if w.run(mul(s, m.turn), left-1, key) {
			return true
		}
		w.words = w.words[:len(w.words)-1]
	}
	return false
}

// deepen runs the search and puts what it finds on the step.
func (w *walk) deepen(b *Better, start state, deepest int, limit time.Duration) {
	w.deadline = time.Now().Add(limit)
	for depth := 0; depth <= deepest && !w.stopped; depth++ {
		if w.run(start, depth, 0) {
			b.Search = w.found
			return
		}
	}
	b.SearchStopped = w.stopped
}

func turnList(letters string) (out []rouxMove) {
	for _, letter := range strings.Fields(letters) {
		for _, suffix := range []string{"", "2", "'"} {
			out = append(out, rouxMove{letter + suffix, mustTurn(letter + suffix)})
		}
	}
	return out
}

// endSearch is for the last six edges, which take only the top and the middle
// slice.
func endSearch(a *attempt, b *Better, limit time.Duration) {
	start := view(a.start, a.on.hold)
	frame := identity()
	for _, slide := range slides {
		if placedAs(start, slide, leftSet) && placedAs(start, slide, rightSet) {
			frame = slide
			break
		}
	}
	w := &walk{a: a, moves: blockTurns("U M", frame)}
	w.deepen(b, start, min(EndDepth, a.stm-a.joinSTM), limit)
}

// blockTurns writes and applies turns in the standing block's frame. The
// search state stays in the plan's frame so its goals and accept still agree.
func blockTurns(letters string, frame state) []rouxMove {
	moves := turnList(letters)
	for i := range moves {
		moves[i].turn = view(moves[i].turn, frame)
		moves[i].word = turnWords()[moves[i].turn]
	}
	return moves
}

// blockBounds says, for four of a block's five pieces, how many turns are still
// needed to bring them where the block stands.
type blockBounds struct {
	stickers [4]int
	table    []uint8
}

const fourStates = 24 * 24 * 24 * 24

func (b *blockBounds) key(s state) int {
	where := s.inverse()
	key := 0
	for _, p := range b.stickers {
		key = key*24 + kindIndex[where[p]]
	}
	return key
}

func buildBounds(pieces block, drop int, moves []rouxMove, goals []state) *blockBounds {
	b := &blockBounds{table: make([]uint8, fourStates)}
	var kind [4]int
	n := 0
	for i, p := range pieces {
		if i != drop {
			b.stickers[n], kind[n] = p, btoi(i >= 3)
			n++
		}
	}
	for i := range b.table {
		b.table[i] = unseen
	}
	goes := make([][2][24]int, len(moves))
	for i, m := range moves {
		where := m.turn.inverse()
		for k := range kindPlace {
			for n, p := range kindPlace[k] {
				goes[i][k][n] = kindIndex[where[p]]
			}
		}
	}
	queue := make([]int32, 0, fourStates)
	for _, goal := range goals {
		if key := b.key(goal); b.table[key] == unseen {
			b.table[key] = 0
			queue = append(queue, int32(key))
		}
	}
	for head := 0; head < len(queue); head++ {
		here := int(queue[head])
		part := [4]int{here / (24 * 24 * 24), here / (24 * 24) % 24, here / 24 % 24, here % 24}
		for i := range goes {
			next := 0
			for j, p := range part {
				next = next*24 + goes[i][kind[j]][p]
			}
			if b.table[next] == unseen {
				b.table[next] = b.table[here] + 1
				queue = append(queue, int32(next))
			}
		}
	}
	return b
}

// blockSearch finds the first block with face turns, and the second with the
// turns that keep the first: U, the other side, its wide turn and M. It reports
// false for a step it cannot search: two blocks finished by the same turns.
func blockSearch(a *attempt, b *Better, limit time.Duration) (searched bool) {
	start := view(a.start, a.on.hold)
	pieces, letters, goals := firstOfTwo, "U D L R F B", slides[:]
	deepest := SearchDepth
	frame := identity()
	sets := map[parts]*[stickers]bool{leftBlock: leftSet, rightBlock: rightSet}
	want := a.done & bothBlocks
	switch {
	case a.done&bothBlocks == bothBlocks:
		deepest = EndDepth
		// The block that stands already stays where it is.
		standing := parts(0)
		for side, set := range sets {
			for _, slide := range slides {
				if placedAs(start, slide, set) && (standing == 0 || side < standing) {
					standing, goals, frame = side, []state{slide}, slide
				}
			}
		}
		switch standing {
		case leftBlock:
			pieces, letters, want = secondOfTwo, "U R Rw M", rightBlock
		case rightBlock:
			letters, want = "U L Lw M", leftBlock
		default:
			return false // neither stood: not one block's work
		}
	case want == rightBlock:
		pieces = secondOfTwo
	}
	if want == 0 {
		return false
	}
	moves := blockTurns(letters, frame)
	first := buildBounds(pieces, 0, moves, goals)
	second := buildBounds(pieces, 4, moves, goals)
	w := &walk{a: a, moves: moves, bound: func(s state) int {
		return max(int(first.table[first.key(s)]), int(second.table[second.key(s)]))
	}}
	w.deepen(b, start, min(deepest, a.stm-a.joinSTM), limit)
	return true
}
