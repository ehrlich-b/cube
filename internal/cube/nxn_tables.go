package cube

import (
	"fmt"
	"sync"
	"sync/atomic"
)

// Each movable center orbit has 24 positions. A wing has two sticker orbits
// of 24, with one sticker per physical piece in each orbit. Keeping an ordered
// color pair distinguishes the two wings of an edge without invented flips.
type reductionOrbit struct {
	frames      *centerCycleFrames
	positions   []int
	partners    []int // wings only, indexed like positions
	mate        [24]uint8
	layer       int // a slice whose quarter turn changes this wing orbit's parity
	cycle       []Move
	parent      []int16
	via         []uint8
	inverseRoot []bool
	cycleCosts  []atomic.Uint32 // optimized length + 1; zero means not computed
	costs       []uint8         // immutable costs from the embedded setup trees
	actionsOnce sync.Once
	actions     []wingAction
	fiveOnce    sync.Once
	fivePairing *fiveWingPairing
}

type reductionTables struct {
	size            int
	centers         []*reductionOrbit
	wings           []*reductionOrbit
	moves           []Move
	perms           []Permutation
	patternsOnce    sync.Once
	patterns        []*centerPatterns
	groupMovesOnce  sync.Once
	groupMoves      [2][]centerGroupMove
	blocksOnce      sync.Once
	blocks          []centerBlockAction
	blockInfluences [144][6][]uint32
}

var reductionCache struct {
	sync.Mutex
	tables [8]*reductionTables
}

func nxnTables(n int) (*reductionTables, error) {
	reductionCache.Lock()
	defer reductionCache.Unlock()
	if t := reductionCache.tables[n]; t != nil {
		return t, nil
	}
	t, err := loadReductionTables(n)
	if err == nil {
		if n == 4 || n == 5 {
			for _, o := range t.centers {
				o.frames = nxnCenterCycleFrames(n, o)
			}
		}
		reductionCache.tables[n] = t
	}
	return t, err
}

func nxnInverse(moves []Move) []Move {
	result := make([]Move, len(moves))
	for i, m := range moves {
		if !m.Double {
			m.Clockwise = !m.Clockwise
		}
		result[len(moves)-1-i] = m
	}
	return result
}

func nxnCommutator(a, b []Move) []Move {
	return nxnCommutatorInto(make([]Move, 0, 2*(len(a)+len(b))), a, b)
}

func nxnAppendInverse(result, moves []Move) []Move {
	for i := len(moves) - 1; i >= 0; i-- {
		m := moves[i]
		if !m.Double {
			m.Clockwise = !m.Clockwise
		}
		result = append(result, m)
	}
	return result
}

func nxnCommutatorInto(result, a, b []Move) []Move {
	result = append(result, a...)
	result = append(result, b...)
	result = nxnAppendInverse(result, a)
	return nxnAppendInverse(result, b)
}

func nxnPermutation(n int, moves []Move) Permutation {
	p := make(Permutation, 6*n*n)
	for i := range p {
		p[i] = i
	}
	for _, m := range moves {
		kind, turns := moveToMoveType(m)
		for _, layer := range getAffectedLayers(m, n) {
			q := getPermutation(n, kind, layer, turns)
			for i := range p {
				p[i] = q[p[i]]
			}
		}
	}
	return p
}

func nxnBaseTables(n int) (*reductionTables, error) {
	t := &reductionTables{size: n}
	// R/U/F through all layers include the opposite faces. Half/inverse turns
	// shorten setup paths; they do not change the generated permutation group.
	for _, f := range []Face{Right, Up, Front} {
		for layer := 0; layer < n; layer++ {
			for turns := 1; turns <= 3; turns++ {
				m := Move{Face: f, Layer: layer, Clockwise: turns == 1, Double: turns == 2}
				t.moves = append(t.moves, m)
				t.perms = append(t.perms, nxnPermutation(n, []Move{m}))
			}
		}
	}
	// Block turns move several rows of large centers together. Their outer
	// face turn is part of the move and must also be represented in searches.
	for f := Front; f <= Down; f++ {
		for depth := 2; depth <= n/2; depth++ {
			for _, m := range faceMoves(f) {
				m.Wide, m.WideDepth = true, depth
				t.moves = append(t.moves, m)
				t.perms = append(t.perms, nxnPermutation(n, []Move{m}))
			}
		}
	}
	owner := make([]*reductionOrbit, 6*n*n)
	for start := range owner {
		if owner[start] != nil {
			continue
		}
		o := &reductionOrbit{positions: []int{start}}
		owner[start] = o
		for head := 0; head < len(o.positions); head++ {
			for _, p := range t.perms {
				dst := p[o.positions[head]]
				if owner[dst] == nil {
					owner[dst] = o
					o.positions = append(o.positions, dst)
				}
			}
		}
		f, r, c := indexToCoord(start, n)
		if !isBoundaryCell(f, r, c, n) && len(o.positions) == 24 {
			t.centers = append(t.centers, o)
		}
	}
	// [[inner R, U], inner F] is a pure center 3-cycle when the two
	// slices are not opposite intersections. Discover the seed for each orbit
	// from its complete sticker permutation and verify its exact support.
	u := []Move{{Face: Up, Clockwise: true}}
	for i := 1; i < n-1; i++ {
		for j := 1; j < n-1; j++ {
			r := []Move{{Face: Right, Layer: i, Clockwise: true}}
			f := []Move{{Face: Front, Layer: j, Clockwise: true}}
			moves := nxnCommutator(nxnCommutator(r, u), f)
			p := nxnPermutation(n, moves)
			support := nxnSupport(p)
			if len(support) != 3 {
				continue
			}
			o := owner[support[0]]
			face, row, col := indexToCoord(support[0], n)
			if !isBoundaryCell(face, row, col, n) && o.cycle == nil {
				o.cycle = moves
			}
		}
	}
	// Before edge pairing, an eight-turn center cycle may also move wings.
	// Require exactly three movable centers and no fixed-center movement;
	// all other center orbits are preserved. This saves two turns per insert.
	for i := 1; i < n-1; i++ {
		for j := 1; j < n-1; j++ {
			r := []Move{{Face: Right, Layer: i, Clockwise: true}}
			f := []Move{{Face: Front, Layer: j, Clockwise: true}}
			conjugate := append(append(append([]Move{}, r...), u...), nxnInverse(r)...)
			moves := nxnCommutator(conjugate, f)
			p := nxnPermutation(n, moves)
			var centers []int
			for _, pos := range nxnSupport(p) {
				face, row, col := indexToCoord(pos, n)
				if !isBoundaryCell(face, row, col, n) {
					centers = append(centers, pos)
				}
			}
			if len(centers) == 3 && len(owner[centers[0]].positions) == 24 {
				o := owner[centers[0]]
				if len(o.cycle) > len(moves) {
					o.cycle = moves
				}
			}
		}
	}
	// [inner R, [R,U]] is a pure wing 3-cycle: the outer commutator
	// fixes every center, and the inner turn fixes every corner and midge.
	outer := nxnCommutator([]Move{{Face: Right, Clockwise: true}}, u)
	for layer := 1; layer < n/2; layer++ {
		moves := nxnCommutator([]Move{{Face: Right, Layer: layer, Clockwise: true}}, outer)
		p := nxnPermutation(n, moves)
		support := nxnSupport(p)
		if len(support) != 6 {
			return nil, fmt.Errorf("dimension %d: wing commutator has unexpected support", n)
		}
		o := owner[support[0]]
		o.cycle, o.layer = moves, layer
		for _, pos := range o.positions {
			f, r, c := indexToCoord(pos, n)
			partner, err := boundaryPartner(f, r, c, n)
			if err != nil {
				return nil, err
			}
			o.partners = append(o.partners, int(partner)-1)
		}
		for _, pos := range support {
			if owner[pos] != o && owner[pos] != owner[o.partners[0]] {
				return nil, fmt.Errorf("dimension %d: wing commutator crosses orbits", n)
			}
		}
		o.mate = nxnWingMates(n, o)
		t.wings = append(t.wings, o)
	}
	return t, nil
}

func buildReductionTables(n int) (*reductionTables, error) {
	t, err := nxnBaseTables(n)
	if err != nil {
		return nil, err
	}
	for _, orbits := range [][]*reductionOrbit{t.centers, t.wings} {
		for _, o := range orbits {
			if err := o.buildSetups(n, t); err != nil {
				return nil, err
			}
		}
	}
	return t, nil
}

func nxnSupport(p Permutation) []int {
	var support []int
	for i, dst := range p {
		if i != dst {
			support = append(support, i)
		}
	}
	return support
}

func tripleKey(a, b, c int) int { return (a*24+b)*24 + c }

// Conjugating a verified cycle preserves its three-position orbit support.
// BFS from both directions and all cyclic labelings supplies short setups for
// every ordered triple (24*23*22),
// rather than searching whole cube states or depending on scramble history.
func (o *reductionOrbit) buildSetups(n int, t *reductionTables) error {
	if len(o.positions) != 24 || len(o.cycle) == 0 {
		return fmt.Errorf("dimension %d: no cycle for a reduction orbit", n)
	}
	local := make([]int, 6*n*n)
	for i := range local {
		local[i] = -1
	}
	for i, pos := range o.positions {
		local[pos] = i
	}
	p := nxnPermutation(n, o.cycle)
	var support []int
	for _, pos := range o.positions {
		if p[pos] != pos {
			support = append(support, pos)
		}
	}
	if len(support) != 3 || p[p[p[support[0]]]] != support[0] {
		return fmt.Errorf("dimension %d: reduction seed is not a 3-cycle", n)
	}
	a := support[0]
	x, y, z := local[a], local[p[a]], local[p[p[a]]]
	o.parent = make([]int16, 24*24*24)
	o.via = make([]uint8, len(o.parent))
	for i := range o.parent {
		o.parent[i] = -1
	}
	o.inverseRoot = make([]bool, len(o.parent))
	o.cycleCosts = make([]atomic.Uint32, len(o.parent))
	queue := make([]uint16, 0, 24*23*22)
	for i, triple := range [][3]int{{x, y, z}, {y, z, x}, {z, x, y}, {x, z, y}, {z, y, x}, {y, x, z}} {
		root := tripleKey(triple[0], triple[1], triple[2])
		o.parent[root] = int16(root)
		o.inverseRoot[root] = i >= 3
		queue = append(queue, uint16(root))
	}
	transitions := make([][24]uint8, len(t.perms))
	for g, perm := range t.perms {
		for i, pos := range o.positions {
			transitions[g][i] = uint8(local[perm[pos]])
		}
	}
	for head := 0; head < len(queue); head++ {
		key := int(queue[head])
		a, b, c := key/(24*24), key/24%24, key%24
		for g := range transitions {
			trans := &transitions[g]
			next := tripleKey(int(trans[a]), int(trans[b]), int(trans[c]))
			if o.parent[next] < 0 {
				o.parent[next], o.via[next] = int16(key), uint8(g)
				queue = append(queue, uint16(next))
			}
		}
	}
	if len(queue) != 24*23*22 {
		return fmt.Errorf("dimension %d: incomplete reduction setups (%d triples)", n, len(queue))
	}
	return nil
}

func (o *reductionOrbit) cycleMoves(t *reductionTables, a, b, c int) []Move {
	var buffer [64]Move
	return o.cycleInto(t, a, b, c, make([]Move, 0, len(buffer)))
}

func (o *reductionOrbit) cycleCost(t *reductionTables, a, b, c int) int {
	key := tripleKey(a, b, c)
	if o.frames != nil {
		return int(o.frames.cost[key])
	}
	if o.costs != nil {
		return int(o.costs[key])
	}
	if cost := o.cycleCosts[key].Load(); cost != 0 {
		return int(cost - 1)
	}
	var buffer [64]Move
	cost := len(o.cycleInto(t, a, b, c, buffer[:0]))
	o.cycleCosts[key].Store(uint32(cost + 1))
	return cost
}

func (o *reductionOrbit) cycleInto(t *reductionTables, a, b, c int, result []Move) []Move {
	if o.frames != nil {
		key := tripleKey(a, b, c)
		source := int(o.frames.key[key])
		start := len(result)
		result = o.cycleUnframedInto(t, source/576, source/24%24, source%24, result)
		frame := o.frames.faces[o.frames.frame[key]]
		for i := start; i < len(result); i++ {
			result[i] = nxnMoveInFrame(result[i], frame)
		}
		return result
	}
	return o.cycleUnframedInto(t, a, b, c, result)
}

func (o *reductionOrbit) cycleUnframedInto(t *reductionTables, a, b, c int, result []Move) []Move {
	var reversedBuffer [24]Move
	reversed := reversedBuffer[:0]
	key := tripleKey(a, b, c)
	for ; int(o.parent[key]) != key; key = int(o.parent[key]) {
		reversed = append(reversed, t.moves[o.via[key]])
	}
	var movesBuffer [64]Move
	moves := movesBuffer[:0]
	invert := func(m Move) Move {
		if !m.Double {
			m.Clockwise = !m.Clockwise
		}
		return m
	}
	for _, m := range reversed {
		moves = append(moves, invert(m))
	}
	if o.inverseRoot[key] {
		for i := len(o.cycle) - 1; i >= 0; i-- {
			moves = append(moves, invert(o.cycle[i]))
		}
	} else {
		moves = append(moves, o.cycle...)
	}
	for i := len(reversed) - 1; i >= 0; i-- {
		moves = append(moves, reversed[i])
	}
	return nxnOptimizeInto(result, moves, t.size)
}
