package hypercube

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

// Stage checkpoints are independently replayable; no move history is consulted.
type Stage struct {
	Name  string   `json:"name"`
	Moves []string `json:"moves"`
	Turns int      `json:"turns"`
	Cases []string `json:"cases"`
	After State    `json:"after"`
}
type Solution struct {
	State   State    `json:"state"`
	Moves   []string `json:"moves"`
	Stages  []Stage  `json:"stages"`
	Method  string   `json:"method"`
	SolveMS float64  `json:"solveMs"`
}

func (m Move) String() string {
	suffix := ""
	if m.Turns == 2 {
		suffix = "2"
	}
	if m.Turns == 3 {
		suffix = "'"
	}
	sign := "+"
	if m.Sign < 0 {
		sign = "-"
	}
	return string("XYZW"[m.Axis]) + sign + ":" + string("XYZW"[m.A]) + string("XYZW"[m.B]) + suffix
}
func inverse(seq []Move) []Move {
	out := make([]Move, len(seq))
	for i, m := range seq {
		m.Turns = 4 - m.Turns
		out[len(seq)-1-i] = m
	}
	return out
}
func joined(parts ...[]Move) []Move {
	var out []Move
	for _, part := range parts {
		for _, m := range part {
			if len(out) > 0 {
				last := &out[len(out)-1]
				if last.Axis == m.Axis && last.Sign == m.Sign && last.A == m.A && last.B == m.B {
					last.Turns = (last.Turns + m.Turns) % 4
					if last.Turns == 0 {
						out = out[:len(out)-1]
					}
					continue
				}
			}
			out = append(out, m)
		}
	}
	return out
}
func commutator(a, b []Move) []Move { return joined(a, b, inverse(a), inverse(b)) }
func word(text string) []Move {
	var out []Move
	for _, token := range strings.Fields(text) {
		m, e := ParseMove(token)
		if e != nil {
			panic(e)
		}
		out = append(out, m)
	}
	return out
}

// Each template is a three-piece cycle, verified on the complete sticker model
// at initialization. Conjugating it by a setup changes its support and transport
// without disturbing any other piece type. There are no serialized solve tables.
func cycleTemplate(k int) []Move {
	switch k {
	case 4:
		return commutator(commutator(word("X-:YZ"), word("Y-:XZ")), commutator(word("X+:YZ"), word("Y+:XW")))
	case 3:
		a := commutator(word("X-:YZ"), joined(word("Y-:XW X+:YZ"), word("Y-:XW'")))
		return joined(a, a)
	default:
		a := commutator(word("W+:XY"), word("X-:ZW"))
		b := commutator(a, word("Y+:ZW'"))
		c := commutator(b, word("Z+:XY"))
		return commutator(c, word("Z-:XY'"))
	}
}

type frame [4]uint8
type cycleSet struct {
	k          int
	positions  []Vec
	slots      [][]int
	slotPiece  []int
	frames     []frame
	frameIndex map[frame]int
	home       []int
	next       [][72]uint8
	pieceNext  [][72]uint8
	moves      []Move
	perms      [][]int
	macro      []Move
	start      [3]int // two complete frames and the third piece position
	parent     []int32
	via        []uint8
	depth      []uint8
}

func (t *cycleSet) key(a, b, c int) int { return (a*len(t.frames)+b)*len(t.positions) + c }
func (t *cycleSet) decode(key int) (int, int, int) {
	c := key % len(t.positions)
	key /= len(t.positions)
	return key / len(t.frames), key % len(t.frames), c
}
func (t *cycleSet) piece(f int) int { return t.slotPiece[t.frames[f][0]] }
func (t *cycleSet) moved(f frame, perm []int) frame {
	for i := 0; i < t.k; i++ {
		f[i] = uint8(perm[f[i]])
	}
	return f
}
func pieceType(v Vec) int {
	k := 0
	for _, x := range v {
		if x != 0 {
			k++
		}
	}
	return k
}

// Setup search uses two oriented pieces and one position, not whole puzzle
// states: at most 1,071,360 reachable coordinates for the three-sticker orbit.
func newCycleSet(ctx context.Context, p *Puzzle, k int) (*cycleSet, error) {
	t := &cycleSet{k: k, frameIndex: map[frame]int{}, slotPiece: make([]int, len(p.Slots)), macro: cycleTemplate(k)}
	for i := range t.slotPiece {
		t.slotPiece[i] = -1
	}
	positions := map[positionKey]int{}
	for i, s := range p.Slots {
		if pieceType(s.Position) != k {
			continue
		}
		j, ok := positions[position(s.Position)]
		if !ok {
			j = len(t.positions)
			positions[position(s.Position)] = j
			t.positions = append(t.positions, s.Position)
			t.slots = append(t.slots, nil)
		}
		t.slots[j] = append(t.slots[j], i)
		t.slotPiece[i] = j
	}
	for axis := 0; axis < 4; axis++ {
		for _, sign := range []int{-1, 1} {
			for a := 0; a < 4; a++ {
				for b := a + 1; b < 4; b++ {
					if a == axis || b == axis {
						continue
					}
					for q := 1; q <= 3; q++ {
						m := Move{Axis: axis, Sign: sign, A: a, B: b, Turns: q}
						perm, _ := p.Permutation(m)
						t.moves = append(t.moves, m)
						t.perms = append(t.perms, perm)
					}
				}
			}
		}
	}
	var root frame
	for i, s := range t.slots[0] {
		root[i] = uint8(s)
	}
	t.frames = append(t.frames, root)
	t.frameIndex[root] = 0
	for head := 0; head < len(t.frames); head++ {
		for _, perm := range t.perms {
			f := t.moved(t.frames[head], perm)
			if _, ok := t.frameIndex[f]; !ok {
				t.frameIndex[f] = len(t.frames)
				t.frames = append(t.frames, f)
			}
		}
	}
	t.home = make([]int, len(t.positions))
	for i := range t.home {
		t.home[i] = -1
	}
	t.next = make([][72]uint8, len(t.frames))
	for i, f := range t.frames {
		j := t.piece(i)
		if t.home[j] < 0 {
			t.home[j] = i
		}
		for g, perm := range t.perms {
			t.next[i][g] = uint8(t.frameIndex[t.moved(f, perm)])
		}
	}
	t.pieceNext = make([][72]uint8, len(t.positions))
	for i, slots := range t.slots {
		for g, perm := range t.perms {
			t.pieceNext[i][g] = uint8(t.slotPiece[perm[slots[0]]])
		}
	}
	perm := make([]int, len(p.IDs))
	for i := range perm {
		perm[i] = i
	}
	for _, m := range t.macro {
		q, _ := p.Permutation(m)
		for i, j := range perm {
			perm[i] = q[j]
		}
	}
	support := []int{}
	for i, ss := range t.slots {
		for _, s := range ss {
			if perm[s] != s {
				support = append(support, i)
				break
			}
		}
	}
	if len(support) != 3 {
		return nil, fmt.Errorf("invalid %d-sticker cycle support", k)
	}
	for i, j := range perm {
		if t.slotPiece[i] < 0 && i != j {
			return nil, fmt.Errorf("cycle changes another piece type")
		}
		if perm[perm[j]] != i {
			return nil, fmt.Errorf("cycle is not order three")
		}
	}
	first := t.home[support[0]]
	second := t.frameIndex[t.moved(t.frames[first], perm)]
	third := t.slotPiece[perm[t.frames[second][0]]]
	if t.piece(first) == t.piece(second) || third == t.piece(first) || third == t.piece(second) {
		return nil, fmt.Errorf("cycle must relocate three pieces")
	}
	t.start = [3]int{first, second, third}
	count := len(t.frames) * len(t.frames) * len(t.positions)
	t.parent = make([]int32, count)
	t.via = make([]uint8, count)
	t.depth = make([]uint8, count)
	start := t.key(first, second, third)
	t.parent[start] = -1
	queue := make([]int32, 1, count)
	queue[0] = int32(start)
	for head := 0; head < len(queue); head++ {
		if head%4096 == 0 {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
		}
		key := int(queue[head])
		a, b, c := t.decode(key)
		for g := range t.moves {
			next := t.key(int(t.next[a][g]), int(t.next[b][g]), int(t.pieceNext[c][g]))
			if t.parent[next] != 0 {
				continue
			}
			t.parent[next] = int32(key + 1)
			t.via[next] = uint8(g)
			t.depth[next] = t.depth[key] + 1
			queue = append(queue, int32(next))
		}
	}
	return t, nil
}
func (t *cycleSet) setup(key int) []Move {
	var seq []Move
	for t.parent[key] != -1 {
		seq = append(seq, t.moves[t.via[key]])
		key = int(t.parent[key]) - 1
	}
	for a, b := 0, len(seq)-1; a < b; a, b = a+1, b-1 {
		seq[a], seq[b] = seq[b], seq[a]
	}
	return seq
}
func (t *cycleSet) cycle(key int) []Move { s := t.setup(key); return joined(inverse(s), t.macro, s) }
func (t *cycleSet) transport(a, b int, free []bool) ([]Move, error) {
	best := -1
	for c, ok := range free {
		if !ok || c == t.piece(a) || c == t.piece(b) {
			continue
		}
		key := t.key(a, b, c)
		if t.parent[key] != 0 && (best < 0 || t.depth[key] < t.depth[best]) {
			best = key
		}
	}
	if best < 0 {
		return nil, fmt.Errorf("unreachable oriented piece transport")
	}
	return t.cycle(best), nil
}
func (t *cycleSet) current(p *Puzzle, home int) (int, error) {
	var locations [216]uint8
	for i, id := range p.IDs {
		locations[id] = uint8(i)
	}
	f := t.frames[t.home[home]]
	for i := 0; i < t.k; i++ {
		f[i] = locations[f[i]]
	}
	index, ok := t.frameIndex[f]
	if !ok {
		return 0, fmt.Errorf("unreachable piece orientation")
	}
	return index, nil
}
func (t *cycleSet) parity(p *Puzzle) int {
	seen := make([]bool, len(t.positions))
	parity := 0
	for a := range seen {
		if seen[a] {
			continue
		}
		b := a
		length := 0
		for !seen[b] {
			seen[b] = true
			length++
			b = t.slotPiece[p.IDs[t.slots[b][0]]]
			if b < 0 {
				return -1
			}
		}
		parity ^= (length - 1) & 1
	}
	return parity
}

var cycleCache struct {
	sync.Mutex
	sets [2][3]*cycleSet
}

func getCycles(ctx context.Context, p *Puzzle, k int) (*cycleSet, error) {
	cycleCache.Lock()
	defer cycleCache.Unlock()
	set := cycleCache.sets[p.Size-2][4-k]
	if set != nil {
		return set, nil
	}
	set, err := newCycleSet(ctx, p, k)
	if err == nil {
		cycleCache.sets[p.Size-2][4-k] = set
	}
	return set, err
}

// Solve refuses explicitly unverified snapshots. Other inputs are structurally
// parsed and proved reachable by constructive reduction and complete replay.
// Cancellation never writes to p, including during initial setup construction.
func Solve(ctx context.Context, p *Puzzle) (Solution, error) {
	started := time.Now()
	result := Solution{Moves: []string{}, Stages: []Stage{}, Method: "4D"}
	if p.Dimension != 4 || (p.Size != 2 && p.Size != 3) {
		return result, fmt.Errorf("solver supports only 2⁴ and 3⁴ puzzles")
	}
	if p.Unverified {
		return result, fmt.Errorf("unverified snapshot cannot be solved")
	}
	if err := ctx.Err(); err != nil {
		return result, err
	}
	work, err := Parse(p.Snapshot().CFEN)
	if err != nil {
		return result, err
	}
	// Solved and single-twist inputs need no setup search.
	var direct []Move
	if !work.Snapshot().Solved {
	search:
		for axis := 0; axis < 4; axis++ {
			for _, sign := range []int{-1, 1} {
				for a := 0; a < 4; a++ {
					for b := a + 1; b < 4; b++ {
						if a == axis || b == axis {
							continue
						}
						for q := 1; q <= 3; q++ {
							if err := ctx.Err(); err != nil {
								return result, err
							}
							m := Move{Axis: axis, Sign: sign, A: a, B: b, Turns: q}
							perm, _ := work.Permutation(m)
							solves := true
							for src, dst := range perm {
								if work.IDs[src] != dst {
									solves = false
									break
								}
							}
							if solves {
								direct = []Move{m}
								break search
							}
						}
					}
				}
			}
		}
	}
	if work.Snapshot().Solved || len(direct) > 0 {
		for _, m := range direct {
			if err := work.Apply(m); err != nil {
				return result, err
			}
			result.Moves = append(result.Moves, m.String())
		}
		result.State = work.Snapshot()
		for _, k := range []int{4, 3, 2} {
			if work.Size == 2 && k != 4 {
				continue
			}
			moves := []string{}
			if k == 4 {
				moves = result.Moves
			}
			result.Stages = append(result.Stages, Stage{fmt.Sprintf("%d-sticker pieces", k), moves, len(moves), []string{}, result.State})
		}
		result.Stages = append(result.Stages, Stage{"Orientation", []string{}, 0, []string{}, result.State})
		result.SolveMS = float64(time.Since(started).Microseconds()) / 1000
		return result, nil
	}
	var sets []*cycleSet
	for _, k := range []int{4, 3, 2} {
		if work.Size == 2 && k != 4 {
			continue
		}
		t, e := getCycles(ctx, work, k)
		if e != nil {
			return result, e
		}
		sets = append(sets, t)
	}
	var all []Move
	stageStart := 0
	apply := func(seq []Move) error {
		for _, m := range seq {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := work.Apply(m); err != nil {
				return err
			}
		}
		all = append(all[:stageStart], joined(all[stageStart:], seq)...)
		return nil
	}
	checkpoint := func(name string, start int) {
		tokens := []string{}
		for _, m := range all[start:] {
			tokens = append(tokens, m.String())
		}
		result.Stages = append(result.Stages, Stage{name, tokens, len(tokens), []string{}, work.Snapshot()})
	}
	for _, t := range sets {
		start := len(all)
		stageStart = start
		if t.k == 4 && work.Size == 3 {
			if sets[1].parity(work) != sets[2].parity(work) {
				return result, fmt.Errorf("unreachable coupled piece parity")
			}
			if sets[1].parity(work) == 1 {
				if err := apply(word("X-:YZ")); err != nil {
					return result, err
				}
			}
		}
		if t.parity(work) != 0 {
			return result, fmt.Errorf("unreachable piece permutation")
		}
		free := make([]bool, len(t.positions))
		for i := range free {
			free[i] = true
		}
		for home := 0; home < len(free)-3; home++ {
			current, e := t.current(work, home)
			if e != nil {
				return result, e
			}
			if current != t.home[home] {
				if t.piece(current) == home {
					dest := home + 1
					seq, e := t.transport(current, t.home[dest], free)
					if e != nil {
						return result, e
					}
					if e = apply(seq); e != nil {
						return result, e
					}
					current, e = t.current(work, home)
					if e != nil {
						return result, e
					}
				}
				seq, e := t.transport(current, t.home[home], free)
				if e != nil {
					return result, e
				}
				if e = apply(seq); e != nil {
					return result, e
				}
			}
			free[home] = false
		}
		// The final three positions have even parity. Orientations are finished in
		// their own stage, after every piece type has reached its home position.
		last := len(free) - 3
		current, e := t.current(work, last)
		if e != nil {
			return result, e
		}
		if t.piece(current) != last {
			seq, e := t.transport(current, t.home[last], free)
			if e != nil {
				return result, e
			}
			if e = apply(seq); e != nil {
				return result, e
			}
		}
		for home := range free {
			f, e := t.current(work, home)
			if e != nil || t.piece(f) != home {
				return result, fmt.Errorf("piece positioning failed")
			}
		}
		checkpoint(fmt.Sprintf("%d-sticker pieces", t.k), start)
	}
	start := len(all)
	stageStart = start
	for _, t := range sets {
		seq, e := t.finish(ctx, work)
		if e != nil {
			return result, e
		}
		if e = apply(seq); e != nil {
			return result, e
		}
	}
	checkpoint("Orientation", start)
	// A fresh model replays every emitted twist, guarding setup and output bugs.
	replay, _ := Parse(p.Snapshot().CFEN)
	for _, m := range all {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		if err := replay.Apply(m); err != nil {
			return result, err
		}
	}
	if !replay.Snapshot().Solved || !work.Snapshot().Solved {
		return result, fmt.Errorf("unreachable orientation or incomplete solution")
	}
	for _, m := range all {
		result.Moves = append(result.Moves, m.String())
	}
	result.State = replay.Snapshot()
	result.SolveMS = float64(time.Since(started).Microseconds()) / 1000
	return result, nil
}

// The last three pieces form a small finite orientation group. Its generators
// are the same setup commutators, restricted to these three positions; breadth
// first search returns the fewest macros and rejects residual illegal twists.
func (t *cycleSet) finish(ctx context.Context, p *Puzzle) ([]Move, error) {
	last := len(t.positions) - 3
	local := []int{}
	for _, ss := range t.slots[last:] {
		local = append(local, ss...)
	}
	var root, target [12]uint8
	where := map[int]int{}
	for i, s := range local {
		root[i] = uint8(i)
		where[s] = i
	}
	for i, s := range local {
		j, ok := where[p.IDs[s]]
		if !ok {
			return nil, fmt.Errorf("piece escaped orientation support")
		}
		target[i] = uint8(j)
	}
	if target == root {
		return nil, nil
	}
	type generator struct {
		perm [12]uint8
		seq  []Move
	}
	generators := []generator{}
	unique := map[[12]uint8]bool{}
	for a := range t.frames {
		if t.piece(a) != last {
			continue
		}
		for b := range t.frames {
			if t.piece(b) != last+1 {
				continue
			}
			key := t.key(a, b, last+2)
			if t.parent[key] == 0 {
				continue
			}
			seq := t.cycle(key)
			perm := make([]int, len(p.IDs))
			for i := range perm {
				perm[i] = i
			}
			for _, m := range seq {
				q, _ := p.Permutation(m)
				for i, j := range perm {
					perm[i] = q[j]
				}
			}
			var restricted [12]uint8
			for i, s := range local {
				restricted[i] = uint8(where[perm[s]])
			}
			if !unique[restricted] {
				unique[restricted] = true
				generators = append(generators, generator{restricted, seq})
			}
		}
	}
	sort.SliceStable(generators, func(i, j int) bool { return len(generators[i].seq) < len(generators[j].seq) })
	type node struct {
		state        [12]uint8
		parent, move int
	}
	nodes := []node{{root, -1, -1}}
	seen := map[[12]uint8]bool{root: true}
	for head := 0; head < len(nodes); head++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		for g, gen := range generators {
			var next [12]uint8
			for i := range local {
				next[gen.perm[i]] = nodes[head].state[i]
			}
			if seen[next] {
				continue
			}
			seen[next] = true
			nodes = append(nodes, node{next, head, g})
			if next == target {
				var seq []Move
				for at := len(nodes) - 1; nodes[at].parent >= 0; at = nodes[at].parent {
					seq = append(seq, inverse(generators[nodes[at].move].seq)...)
				}
				return joined(seq), nil
			}
		}
	}
	return nil, fmt.Errorf("unreachable %d-sticker orientation", t.k)
}
