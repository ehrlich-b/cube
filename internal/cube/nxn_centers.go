package cube

import (
	"fmt"
	"math/bits"
	"sync"
)

// Four indistinguishable centers have just C(24,4)=10626 coordinates.
// These small, in-memory pattern databases guide searches for opposite center
// blocks on 4x4/5x5. Once U/D are complete, only outer turns and horizontal
// slices are allowed. Center cycles finish any remaining bars before pairing.
const (
	nxnCenterCoordinates      = 10626
	centerSearchDepth         = 36
	centerGroupDistanceWeight = 32
)

type centerPatterns struct {
	masks     []uint32
	next      [][]uint16
	goal      [6]uint32
	distMu    sync.Mutex
	distCache map[string][]uint8
}

var centerChoose = func() [25][5]int {
	var c [25][5]int
	for n := range c {
		c[n][0] = 1
		for k := 1; k <= 4 && k <= n; k++ {
			c[n][k] = c[n-1][k-1] + c[n-1][k]
		}
	}
	return c
}()

func centerRank(mask uint32) uint16 {
	rank, k := 0, 1
	for mask != 0 {
		pos := bits.TrailingZeros32(mask)
		rank += centerChoose[pos][k]
		k++
		mask &= mask - 1
	}
	return uint16(rank)
}

func centerPatternTable(n int, t *reductionTables, o *reductionOrbit) *centerPatterns {
	db := centerPatternShape(n, t, o)
	local := make(map[int]int, 24)
	for i, pos := range o.positions {
		local[pos] = i
	}
	for g, p := range t.perms {
		var trans [24]uint32
		for i, pos := range o.positions {
			trans[i] = 1 << local[p[pos]]
		}
		db.next[g] = make([]uint16, nxnCenterCoordinates)
		for i, mask := range db.masks {
			var after uint32
			for mask != 0 {
				after |= trans[bits.TrailingZeros32(mask)]
				mask &= mask - 1
			}
			db.next[g][i] = centerRank(after)
		}
	}
	return db
}

func centerPatternShape(n int, t *reductionTables, o *reductionOrbit) *centerPatterns {
	db := &centerPatterns{masks: make([]uint32, nxnCenterCoordinates), next: make([][]uint16, len(t.moves))}
	for i, pos := range o.positions {
		db.goal[pos/(n*n)] |= 1 << i
	}
	for a := 0; a < 24; a++ {
		for b := a + 1; b < 24; b++ {
			for c := b + 1; c < 24; c++ {
				for d := c + 1; d < 24; d++ {
					mask := uint32(1<<a | 1<<b | 1<<c | 1<<d)
					db.masks[centerRank(mask)] = mask
				}
			}
		}
	}
	return db
}

func centerDistanceKey(face Face, allowed []int) string {
	key := make([]byte, len(allowed)+1)
	key[0] = byte(face)
	for i, g := range allowed {
		key[i+1] = byte(g)
	}
	return string(key)
}

func (db *centerPatterns) distances(face Face, allowed []int) []uint8 {
	key := centerDistanceKey(face, allowed)
	db.distMu.Lock()
	defer db.distMu.Unlock()
	if dist := db.distCache[key]; dist != nil {
		return dist
	}
	dist := make([]uint8, nxnCenterCoordinates)
	for i := range dist {
		dist[i] = 255
	}
	root := centerRank(db.goal[face])
	dist[root] = 0
	queue := make([]uint16, 1, nxnCenterCoordinates)
	queue[0] = root
	for head := 0; head < len(queue); head++ {
		key := queue[head]
		for _, g := range allowed {
			next := db.next[g][key]
			if dist[next] == 255 {
				dist[next] = dist[key] + 1
				queue = append(queue, next)
			}
		}
	}
	if db.distCache == nil {
		db.distCache = make(map[string][]uint8)
	}
	db.distCache[key] = dist
	return dist
}

type centerSearchNode struct {
	key    [8]uint16
	parent int32 // bounded by the stage beam width and depth
	move   int16
	score  uint16 // at most 8*(255*16 + 4)
}

// Buckets retain only paths. Coordinates are reconstructed when a path is
// considered for the next beam.
type centerCandidate struct {
	parent int32
	next   int32
	move   int16
}

type centerScoreBucket struct {
	first, last int32
}

type centerSearchBuffers struct {
	nodes      []centerSearchNode
	candidates []centerCandidate
	beam       [2][]int
	seen       centerKeySet
	groupSeen  centerGroupKeySet
	groupRows  [2]centerGroupRows
	colorRows  [8]centerColorRows
	buckets    []centerScoreBucket
	staged     bool
	grouped    bool
}

// A beam contains many combinations of the same single-orbit masks. Reuse
// each orbit's successors across those combinations. Cache rows may be evicted
// without affecting the coordinates, scores or generator order.
type centerGroupRows struct {
	keys    []uint32
	data    []uint16
	classes []centerGroupMoveClasses
}

type centerGroupMoveClasses struct {
	better, worse, changed uint64
}

func (r *centerGroupRows) reset(moves int) {
	const rows = 8192
	if len(r.keys) == 0 {
		r.keys = make([]uint32, rows)
		r.classes = make([]centerGroupMoveClasses, rows)
	}
	clear(r.keys)
	if cap(r.data) < rows*moves {
		r.data = make([]uint16, rows*moves)
	}
	r.data = r.data[:rows*moves]
}

func (r *centerGroupRows) successors(mask, goal uint32, allowed []int, moves []centerGroupMove, distances []uint8) ([]uint16, centerGroupMoveClasses) {
	slot := int((mask * 0x9e3779b9) >> 19)
	row := r.data[slot*len(allowed) : (slot+1)*len(allowed)]
	if r.keys[slot] != mask {
		var classes centerGroupMoveClasses
		parentDistance := distances[fiveGroupRank(mask)]
		for i, move := range allowed {
			next := moves[move].apply(mask)
			distance := distances[fiveGroupRank(next)]
			row[i] = uint16(distance)*centerGroupDistanceWeight + uint16(bits.OnesCount32(next&^goal))
			if distance < parentDistance {
				classes.better |= 1 << i
			} else if distance > parentDistance {
				classes.worse |= 1 << i
			}
			if next != mask {
				classes.changed |= 1 << i
			}
		}
		r.keys[slot] = mask
		r.classes[slot] = classes
	}
	return row, r.classes[slot]
}

// In an inverse-closed move set, each orbit's distance changes by at most
// one. A parity or placement penalty can only increase the child score.
func (a centerGroupMoveClasses) within(b centerGroupMoveClasses, delta int) uint64 {
	switch delta {
	case -2:
		return a.better & b.better
	case -1:
		return a.better&^b.worse | b.better&^a.worse
	case 0:
		return ^(a.worse&^b.better | b.worse&^a.better)
	case 1:
		return ^(a.worse & b.worse)
	default:
		return ^uint64(0)
	}
}

// A color's transition and resulting score depend on its coordinate alone.
// Build only rows reached by the beam and keep each parent's turns contiguous.
type centerColorRows struct {
	index   []uint16
	changed []uint64
	data    []uint16
}

func (r *centerColorRows) reset(moves int) {
	if r.index == nil {
		r.index = make([]uint16, nxnCenterCoordinates)
		r.changed = make([]uint64, nxnCenterCoordinates)
	}
	clear(r.index)
	r.data = r.data[:0]
	r.data = append(r.data, make([]uint16, moves)...)
}

func (r *centerColorRows) successors(key uint16, allowed []int, moves [][]uint16, scores []uint16) ([]uint16, uint64) {
	count := len(allowed)
	at := int(r.index[key]) * count
	if at == 0 {
		at = len(r.data)
		r.data = append(r.data, make([]uint16, count)...)
		r.index[key] = uint16(at / count)
		var changed uint64
		for i, move := range allowed {
			next := moves[move][key]
			r.data[at+i] = scores[next]
			if next != key {
				changed |= 1 << i
			}
		}
		r.changed[key] = changed
	}
	return r.data[at : at+count], r.changed[key]
}

func (b *centerSearchBuffers) init(width, allowed int) {
	if b.nodes == nil {
		width := b.width()
		b.nodes = make([]centerSearchNode, 1, 1+width*centerSearchDepth)
		b.beam[0] = make([]int, 1, width)
		b.beam[1] = make([]int, 0, width)
		b.buckets = make([]centerScoreBucket, 8*(255*16+4)+1)
	}
	if cap(b.candidates) < width*allowed {
		b.candidates = make([]centerCandidate, 1, 1+width*allowed)
	}
	if b.grouped {
		b.groupSeen = b.groupSeen.reserve(1 + width*centerSearchDepth)
		for i := range b.groupRows {
			b.groupRows[i].reset(allowed)
		}
	} else if len(b.seen.tags) == 0 {
		b.seen = newCenterKeySet(1 + width*centerSearchDepth)
	}
}

// Exact open addressing for beam coordinates. Small fingerprints keep most
// probes in a compact byte array; collisions still compare every coordinate.
type centerKeySet struct {
	keys [][2]uint64
	tags []uint8
}

func newCenterKeySet(max int) centerKeySet {
	size := centerKeySetSize(max)
	return centerKeySet{make([][2]uint64, size), make([]uint8, size)}
}

func centerKeySetSize(max int) int {
	return 1 << bits.Len(uint(2*max-1))
}

func (s centerKeySet) forEntries(max int) centerKeySet {
	size := centerKeySetSize(max)
	return centerKeySet{s.keys[:size], s.tags[:size]}
}

func centerPackedKey(key [8]uint16) ([2]uint64, uint64) {
	a := uint64(key[0]) | uint64(key[1])<<14 | uint64(key[2])<<28 | uint64(key[3])<<42
	b := uint64(key[4]) | uint64(key[5])<<14 | uint64(key[6])<<28 | uint64(key[7]&0x3fff)<<42 | uint64(key[7]>>15)<<63
	h := (a ^ b*0x9e3779b97f4a7c15) * 0xbf58476d1ce4e5b9
	h = (h ^ h>>32) * 0x94d049bb133111eb
	return [2]uint64{a, b}, h ^ h>>32
}

// Two 24-bit masks and a parity bit fit into one cell, including a nonzero
// marker. A probe can check for a match and for an empty slot in one load.
type centerGroupKeySet []uint64

func (s centerGroupKeySet) reserve(max int) centerGroupKeySet {
	size := centerKeySetSize(max)
	if cap(s) < size {
		return make(centerGroupKeySet, size)
	}
	return s[:size]
}

func centerPackedGroup(a, b uint32, parity uint16) (uint64, uint64) {
	key := uint64(a) | uint64(b)<<24 | uint64(parity)<<48 | 1<<49
	hash := key * 0xbf58476d1ce4e5b9
	hash = (hash ^ hash>>32) * 0x94d049bb133111eb
	return key, hash ^ hash>>32
}

func (s centerGroupKeySet) slot(key, hash uint64) int {
	mask := len(s) - 1
	at := int(hash) & mask
	for s[at] != 0 && s[at] != key {
		at = (at + 1) & mask
	}
	return at
}

func (s *centerKeySet) slot(key [2]uint64, hash uint64) int {
	tag := uint8(hash>>56) | 1
	at := int(hash) & (len(s.keys) - 1)
	for s.tags[at] != 0 {
		if s.tags[at] == tag && s.keys[at] == key {
			return at
		}
		at = (at + 1) & (len(s.keys) - 1)
	}
	return at
}

func (s *centerKeySet) add(key [2]uint64, hash uint64) bool {
	at := s.slot(key, hash)
	if s.tags[at] != 0 {
		return false
	}
	s.keys[at], s.tags[at] = key, uint8(hash>>56)|1
	return true
}

func nxnCenterBlocks(c *Cube, t *reductionTables) ([]Move, error) {
	var buffers centerSearchBuffers
	return nxnCenterBlocksOrdered(c, t, nil, &buffers, false, false)
}

func nxnCenterBlocksOrdered(c *Cube, t *reductionTables, stages [][]Face, buffers *centerSearchBuffers, lockedUD, sideGroupingDone bool) ([]Move, error) {
	if c.Size >= 6 {
		return nxnBulkCenters(c, t)
	}
	var moves []Move

	for _, o := range t.centers {
		if err := nxnValidateCenterOrbit(c, o); err != nil {
			return nil, err
		}
	}
	t.patternsOnce.Do(func() {
		t.patterns = make([]*centerPatterns, len(t.centers))
		for i, o := range t.centers {
			t.patterns[i] = centerPatternTable(c.Size, t, o)
		}
	})
	patterns := t.patterns

	locked := map[Face]bool{}
	if lockedUD {
		locked[Up], locked[Down] = true, true
	}
	buffers.staged = c.Size == 5
	if stages == nil {
		stages = [][]Face{{Up}, {Up, Down}, {Left}, {Left, Right}, {Left, Right, Front, Back}}
	}
	for _, faces := range stages {
		allowed := nxnAllowedCenterMoves(t, locked[Down])

		if buffers.staged && len(faces) == 2 && !sideGroupingDone {
			group := nxnSearchCenterGroups(c, t, faces, allowed, buffers)
			if err := nxnApplyMoves(c, group); err != nil {
				return nil, err
			}
			moves = append(moves, group...)
		}
		if buffers.staged {
			allowed = nxnFiveBlockMoves(t, locked[Down])
		}
		part := nxnSearchCentersWeighted(c, t, patterns, faces, allowed, buffers, false)
		if err := nxnApplyMoves(c, part); err != nil {
			return nil, err
		}
		moves = append(moves, part...)
		for _, o := range t.centers {
			part, err := nxnColorCycles(c, t, o, faces, locked)
			if err != nil {
				return nil, err
			}
			moves = append(moves, part...)
		}
		if len(faces) == 2 && faces[0] == Up {
			locked[Up], locked[Down] = true, true
		}
	}
	return moves, nil
}

func nxnSearchCenterGroups(c *Cube, t *reductionTables, faces []Face, allowed []int, buffers *centerSearchBuffers) []Move {
	buffers.grouped = true
	moves := nxnSearchCentersWeighted(c, t, t.patterns, faces, allowed, buffers, false)
	buffers.grouped = false
	return moves
}

func nxnAllowedCenterMoves(t *reductionTables, lockedUD bool) []int {
	var allowed []int
	for g, m := range t.moves {
		if t.size%2 == 1 && m.Layer == t.size/2 {
			continue // Keep the fixed-center frame canonical.
		}
		if !lockedUD || !m.Wide && (m.Layer == 0 || m.Layer == t.size-1) || nxnAxis(m.Face) == nxnAxis(Up) {
			allowed = append(allowed, g)
		}
	}
	return allowed
}

// A bounded beam supplies useful partial blocks on the one or two movable
// center orbits of a 4x4/5x5, even when it cannot finish the joint coordinate. The constructive
// color-cycle finish guarantees termination without any search timeout risk.
func nxnSearchCenters(c *Cube, t *reductionTables, dbs []*centerPatterns, faces []Face, allowed []int) []Move {
	var buffers centerSearchBuffers
	return nxnSearchCentersUsing(c, t, dbs, faces, allowed, &buffers)
}

func nxnSearchCentersUsing(c *Cube, t *reductionTables, dbs []*centerPatterns, faces []Face, allowed []int, buffers *centerSearchBuffers) []Move {
	return nxnSearchCentersWeighted(c, t, dbs, faces, allowed, buffers, false)
}

// The 5x5 stages couple both movable center orbits. Prefer correct placements
// when the bounded beam needs a constructive finish: each remaining misplaced
// center costs part of a cycle, even if its single-color pattern is nearby.
// Charge path turns too: sixteen score units per misplaced center and four per
// turn estimate four turns per remaining center, including cycle setups.
func nxnSearchCentersWeighted(c *Cube, t *reductionTables, dbs []*centerPatterns, faces []Face, allowed []int, buffers *centerSearchBuffers, preferPlacements bool) []Move {
	grouped := buffers.grouped
	var start [8]uint16
	dists := make([][]uint8, len(faces)*len(dbs))
	goals := make([]uint32, len(dists))
	for orbit, o := range t.centers {
		for k, face := range faces {
			var mask uint32
			color := NewCube(c.Size).Faces[face][0][0]
			for i, pos := range o.positions {
				if nxnColor(c, pos) == color {
					mask |= 1 << i
				}
			}
			start[len(faces)*orbit+k] = centerRank(mask)
			at := len(faces)*orbit + k
			goals[at] = dbs[orbit].goal[face]
			if grouped {
				goals[at] = dbs[orbit].goal[faces[0]] | dbs[orbit].goal[faces[1]]
				dists[at] = dbs[orbit].groupDistances(goals[at], allowed)
			} else {
				dists[at] = dbs[orbit].distances(face, allowed)
			}
		}
	}

	// Side blocks are followed only by half-slice turns. Choose even
	// relative wing parity while quarter slices are still available. Bit 15
	// of the otherwise unused eighth grouping coordinate carries that parity.
	requireEven := buffers.staged && grouped && faces[0] != Up
	if requireEven {
		p, err := nxnWingPermutation(c, nxnReducedSeed(c), t.wings[0])
		if err == nil {
			start[7] |= uint16(permutationParity(p)) << 15
		}
	}
	var scores [8][]uint16
	for i, dist := range dists {
		db := dbs[i/len(faces)]
		scores[i] = make([]uint16, nxnCenterCoordinates)
		for key, d := range dist {
			wrong := 4 - bits.OnesCount32(db.masks[key]&goals[i])
			if preferPlacements {
				scores[i][key] = uint16(wrong)*16 + uint16(d)
			} else {
				scores[i][key] = uint16(d)*16 + uint16(wrong)
			}
		}
	}

	var blockDists [2][]uint8
	var groupMasks [2][]uint32
	var groupMoves [2][]centerGroupMove
	var groupGoals [2]uint32
	if grouped {
		groupMoves = t.centerGroupMoves()
		for orbit, db := range dbs {
			groupGoals[orbit] = goals[orbit*len(faces)]
			blockDists[orbit] = db.blockDistances(groupGoals[orbit], allowed)
			groupMasks[orbit] = db.masks
		}
	}
	score := func(key [8]uint16) uint16 {
		if grouped {
			a := groupMasks[0][key[0]] | groupMasks[0][key[1]]
			b := groupMasks[1][key[2]] | groupMasks[1][key[3]]
			parity := key[7] >> 15
			return centerGroupScore(a, groupGoals[0], blockDists[0]) +
				centerGroupScore(b, groupGoals[1], blockDists[1]) + parity*centerGroupDistanceWeight
		}
		h := uint16(0)
		for i := range dists {
			h += scores[i][key[i]]
		}
		return h
	}
	finishAware := c.Size == 5
	completionScore := func(key [8]uint16) int {
		if preferPlacements {
			return int(score(key))
		}
		cost := 0
		for i := range dists {
			v := scores[i][key[i]]
			cost += int(v&15)*16 + int(v>>4)
		}
		return cost
	}
	width := buffers.width()
	if grouped {
		// Group coordinates track membership, while the subsequent split
		// still needs the wider beam to place individual colors.
		width /= 2
	}
	if requireEven {
		// After U/D are locked, opposite side groups are complements.
		// Score an unfinished side grouping by membership as well, so
		// either side yields the same prefix for the two color orders.
		completionScore = func(key [8]uint16) int { return int(score(key)) }
	} else if buffers.staged {
		completionScore = func(key [8]uint16) int {
			return nxnFiveCenterObjective(key, dbs, faces, dists, goals)
		}
	}
	pathCost := 4
	if buffers.staged {
		pathCost = 1
	}
	startScore := score(start)
	if startScore == 0 || len(allowed) == 0 {
		return nil
	}
	buffers.init(width, len(allowed))
	var colorMoves [8][][]uint16
	if !grouped {
		for i := range dists {
			colorMoves[i] = dbs[i/len(faces)].next
			buffers.colorRows[i].reset(len(allowed))
		}
	}
	// The 4x4/5x5 reduction tables have at most 63 generators.
	allMoves := uint64(1)<<len(allowed) - 1
	var familyMoves [21]uint64
	var parityFlips uint64
	var moveParity [63]uint16
	var allowedTurns [63]bool
	for i, move := range allowed {
		familyMoves[move/3] |= 1 << i
		allowedTurns[move] = true
		m := t.moves[move]
		if requireEven && !m.Double && (m.Wide || m.Layer == 1 || m.Layer == 3) {
			parityFlips |= 1 << i
			moveParity[move] = 1
		}
	}
	inverseClosed := true
	for _, move := range allowed {
		if move%3 != 1 && !allowedTurns[move/3*3+2-move%3] {
			inverseClosed = false
			break
		}
	}

	nodes := buffers.nodes[:1]
	nodes[0] = centerSearchNode{key: start, parent: -1, move: -1, score: startScore}
	beam, nextBeam, best := buffers.beam[0][:1], buffers.beam[1], 0
	beam[0] = 0
	var seen centerKeySet
	groupSeen := buffers.groupSeen
	if grouped {
		clear(groupSeen)
		a := groupMasks[0][start[0]] | groupMasks[0][start[1]]
		b := groupMasks[1][start[2]] | groupMasks[1][start[3]]
		key, hash := centerPackedGroup(a, b, start[7]>>15)
		groupSeen[groupSeen.slot(key, hash)] = key
	} else {
		seen = buffers.seen.forEntries(1 + width*centerSearchDepth)
		clear(seen.tags)
		key, hash := centerPackedKey(start)
		seen.add(key, hash)
	}
	candidateBuffer, buckets := buffers.candidates, buffers.buckets
	clear(buckets)
	bestObjective := completionScore(start)
	for depth := 0; depth < centerSearchDepth && nodes[best].score != 0; depth++ {
		if finishAware && !buffers.staged && (depth+1)*pathCost >= bestObjective {
			break
		}
		nextBeam = nextBeam[:0]
		maxScoreLimit := uint16(len(buckets) - 1)
		floor, cutoff := uint16(0), maxScoreLimit
		if len(beam) == width {
			// A full beam usually fills again near the previous cutoff. If
			// it doesn't, scan the higher score range in generator order.
			cutoff = min(maxScoreLimit, nodes[beam[len(beam)-1]].score+8)
		}
		for {
			candidates := candidateBuffer[:1]
			minScore, maxScore := uint16(len(buckets)-1), uint16(0)
			for _, parent := range beam {
				prev := nodes[parent]
				moves := allMoves
				if prev.move >= 0 {
					moves &^= familyMoves[prev.move/3]
				}
				var rowA, rowB []uint16
				var rows [8][]uint16
				parentParity := prev.key[7] >> 15
				if grouped {
					delta := int(cutoff/centerGroupDistanceWeight) - int(prev.score/centerGroupDistanceWeight) + int(parentParity)
					if inverseClosed && delta < -2 {
						continue
					}
					parentA := groupMasks[0][prev.key[0]] | groupMasks[0][prev.key[1]]
					parentB := groupMasks[1][prev.key[2]] | groupMasks[1][prev.key[3]]
					var classesA, classesB centerGroupMoveClasses
					rowA, classesA = buffers.groupRows[0].successors(parentA, groupGoals[0], allowed, groupMoves[0], blockDists[0])
					rowB, classesB = buffers.groupRows[1].successors(parentB, groupGoals[1], allowed, groupMoves[1], blockDists[1])
					moves &= classesA.changed | classesB.changed | parityFlips
					if inverseClosed {
						moves &= classesA.within(classesB, delta)
					}
				} else {
					var changed uint64
					for i := range dists {
						row, changes := buffers.colorRows[i].successors(prev.key[i], allowed, colorMoves[i], scores[i])
						rows[i] = row
						changed |= changes
					}
					moves &= changed
				}
				for moves != 0 {
					moveIndex := bits.TrailingZeros64(moves)
					moves &= moves - 1
					g := allowed[moveIndex]
					var score uint16
					if grouped {
						parity := parentParity ^ uint16(parityFlips>>moveIndex&1)
						score = rowA[moveIndex] + rowB[moveIndex] + parity*centerGroupDistanceWeight
					} else {
						switch len(dists) {
						case 8:
							score += rows[4][moveIndex] + rows[5][moveIndex] + rows[6][moveIndex] + rows[7][moveIndex]
							fallthrough
						case 4:
							score += rows[2][moveIndex] + rows[3][moveIndex]
							fallthrough
						case 2:
							score += rows[1][moveIndex]
							fallthrough
						case 1:
							score += rows[0][moveIndex]
						default:
							for i := range dists {
								score += rows[i][moveIndex]
							}
						}
					}
					// A zero score has one coordinate key. Its first generated
					// path is also the first goal selected by stable beam ordering.
					if score == 0 {
						if buffers.staged || !finishAware || (depth+1)*pathCost <= bestObjective {
							best = len(nodes)
							nodes = append(nodes, centerSearchNode{parent: int32(parent), move: int16(g)})
						}
						goto centerResult
					}
					if score < floor || score > cutoff {
						continue
					}
					bucket := &buckets[score]
					index := int32(len(candidates))
					if bucket.first == 0 {
						bucket.first = index
					} else {
						candidates[bucket.last].next = index
					}
					bucket.last = index
					candidates = append(candidates, centerCandidate{parent: int32(parent), move: int16(g)})
					minScore = min(minScore, score)
					maxScore = max(maxScore, score)
				}
			}
			// Traverse scores in ascending order and ties in generator order.
			// Only nodes that enter the beam join the historical set, so a
			// single exact insertion rejects both past states and level ties.
			for score := minScore; score <= maxScore && len(nextBeam) < width; score++ {
				for index := buckets[score].first; index != 0 && len(nextBeam) < width; index = candidates[index].next {
					candidate := candidates[index]
					next := centerSearchNode{parent: candidate.parent, move: candidate.move, score: score}
					prev := nodes[next.parent].key
					move := int(next.move)
					if grouped {
						parity := prev[7]>>15 ^ moveParity[move]
						a := groupMoves[0][move].apply(groupMasks[0][prev[0]] | groupMasks[0][prev[1]])
						b := groupMoves[1][move].apply(groupMasks[1][prev[2]] | groupMasks[1][prev[3]])
						key, hash := centerPackedGroup(a, b, parity)
						slot := groupSeen.slot(key, hash)
						if groupSeen[slot] != 0 {
							continue
						}
						groupSeen[slot] = key
						next.key = [8]uint16{
							dbs[0].next[move][prev[0]], dbs[0].next[move][prev[1]],
							dbs[1].next[move][prev[2]], dbs[1].next[move][prev[3]], 0, 0, 0, parity << 15,
						}
					} else {
						for i := range dists {
							next.key[i] = colorMoves[i][move][prev[i]]
						}
						key, hash := centerPackedKey(next.key)
						if !seen.add(key, hash) {
							continue
						}
					}
					id := len(nodes)
					nodes = append(nodes, next)
					nextBeam = append(nextBeam, id)
					if finishAware {
						objective := completionScore(next.key) + (depth+1)*pathCost
						if objective < bestObjective {
							best, bestObjective = id, objective
						}
					} else if next.score < nodes[best].score {
						best = id
					}
				}
			}
			if minScore <= maxScore {
				clear(buckets[minScore : maxScore+1])
			}
			if len(nextBeam) == width || cutoff == maxScoreLimit {
				break
			}
			floor, cutoff = cutoff+1, maxScoreLimit
		}
		beam, nextBeam = nextBeam, beam
		if len(beam) == 0 {
			break
		}
	}
centerResult:
	var reversed []Move
	for best != 0 {
		reversed = append(reversed, t.moves[nodes[best].move])
		best = int(nodes[best].parent)
	}
	part := make([]Move, len(reversed))
	for i, m := range reversed {
		part[len(part)-1-i] = m
	}
	return part
}

func centerGroupScore(mask, goal uint32, distances []uint8) uint16 {
	// Prefer fewer misplaced centers at equal pattern distance. Both
	// eight-center orbits together contribute fewer than 32 misplaced pieces.
	return uint16(distances[fiveGroupRank(mask)])*centerGroupDistanceWeight + uint16(bits.OnesCount32(mask&^goal))
}

// Centers are colors, not labeled pieces. Choose cycles by the number of
// useful placements per turn, preserving every previously completed color.
func nxnColorCycles(c *Cube, t *reductionTables, o *reductionOrbit, faces []Face, locked map[Face]bool) ([]Move, error) {
	home := NewCube(c.Size)
	var colors, target [24]Color
	var active, keep [6]bool
	for _, f := range faces {
		active[home.Faces[f][0][0]] = true
	}
	for f := range locked {
		keep[home.Faces[f][0][0]] = true
	}
	for i, pos := range o.positions {
		colors[i], target[i] = nxnColor(c, pos), nxnColor(home, pos)
	}
	var moves []Move
	for {
		wrong := 0
		for i, color := range colors {
			if active[target[i]] && color != target[i] {
				wrong++
			}
		}
		if wrong == 0 {
			return moves, nil
		}
		bestGain := 0
		bestCost := 0
		var chosen [3]int
		for a := 0; a < 24; a++ {
			for b := a + 1; b < 24; b++ {
				for d := a + 1; d < 24; d++ {
					if b == d {
						continue
					}
					gain, valid := 0, true
					for _, pair := range [][2]int{{a, b}, {b, d}, {d, a}} {
						src, dst := pair[0], pair[1]
						if keep[target[dst]] && colors[src] != target[dst] || keep[colors[src]] && colors[src] != target[dst] {
							valid = false
							break
						}
						if active[target[dst]] {
							if colors[src] == target[dst] {
								gain++
							}
							if colors[dst] == target[dst] {
								gain--
							}
						}
					}
					if !valid || gain <= 0 {
						continue
					}
					cost := o.cycleCost(t, a, b, d)
					if bestCost == 0 || gain*bestCost > bestGain*cost {
						bestCost, bestGain, chosen = cost, gain, [3]int{a, b, d}
					}
				}
			}
		}
		if bestCost == 0 {
			return nil, fmt.Errorf("center color cycles stalled")
		}
		a, b, d := chosen[0], chosen[1], chosen[2]
		best := o.cycleMoves(t, a, b, d)
		colors[b], colors[d], colors[a] = colors[a], colors[b], colors[d]
		if err := nxnApplyMoves(c, best); err != nil {
			return nil, err
		}
		moves = append(moves, best...)
	}
}

// Compare local center orders before the common 3x3 finish. Center
// insertion changes the wings, so the shortest center stage alone can leave
// more pairing work. Score complete reductions in the printed turn metric.
func nxnReduceOrdered(c *Cube, t *reductionTables, checkpoint func(string, []Move), initial ...Move) ([]Move, *Cube, error) {
	var buffers centerSearchBuffers
	common := c.clone()
	prefix, err := nxnCenterBlocksOrdered(common, t, [][]Face{{Up, Down}}, &buffers, false, false)
	if err != nil {
		return nil, nil, err
	}
	orders := [][][]Face{
		{{Left, Right}, {Left, Right, Front, Back}},
		{{Front, Back}, {Front, Back, Left, Right}},
		{{Up}, {Up, Down}, {Left}, {Left, Right}, {Left, Right, Front, Back}},
	}
	shareSideBlocks := c.Size == 5
	if shareSideBlocks {
		orders = orders[:2]
		// With U/D locked, each movable center on the sides belongs to
		// either L/R or F/B. Placing either group places its complement
		// too, before the two orders split the groups into individual bars.
		block := nxnSearchCenterGroups(common, t, []Face{Left, Right}, nxnAllowedCenterMoves(t, true), &buffers)
		if err := nxnApplyMoves(common, block); err != nil {
			return nil, nil, err
		}
		prefix = append(prefix, block...)
	}
	var best []Move
	var bestCube, bestReduced *Cube
	var bestStages []SolveStage
	for i, order := range orders {
		work := common.clone()
		centers := append([]Move(nil), prefix...)
		if i == 2 {
			work, centers = c.clone(), nil
		}
		part, err := nxnCenterBlocksOrdered(work, t, order, &buffers, i != 2, shareSideBlocks)
		if err != nil {
			return nil, nil, err
		}
		centers = append(centers, part...)
		centerMoves := append(append([]Move(nil), initial...), centers...)
		candidateStages := []SolveStage{nxnStage("Centers", centerMoves, work)}
		_, reduced, err := nxnPairWings(work, t, func(name string, part []Move) {
			candidateStages = append(candidateStages, nxnStage(name, part, work))
		})
		if err != nil {
			return nil, nil, err
		}
		// Rank exactly the stage-packed moves that playback will emit.
		// Cross-stage cancellation would reward turns we must retain.
		moves := nxnStageMoves(candidateStages)
		if bestCube == nil || len(moves) < len(best) {
			best, bestCube, bestReduced = moves, work, reduced
			bestStages = candidateStages
		}
	}
	// Publish only the selected reduction's physical checkpoints. The caller
	// observes c at each boundary, before the final reduced state is restored.
	if checkpoint != nil {
		for _, stage := range bestStages {
			*c = *stage.After
			checkpoint(stage.Name, stage.Moves)
		}
	}
	*c = *bestCube
	return best, bestReduced, nil
}
