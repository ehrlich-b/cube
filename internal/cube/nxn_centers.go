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

type centerSearchBuffers struct {
	nodes, candidates, selected []centerSearchNode
	beam                        []int
	seen, level                 centerKeySet
	groupSeen, groupLevel       centerGroupKeySet
	offsets                     []int
	staged                      bool
	grouped                     bool
}

func (b *centerSearchBuffers) init(allowed int) {
	width := b.width()
	if b.nodes == nil {
		b.nodes = make([]centerSearchNode, 1, 1+width*centerSearchDepth)
		b.selected = make([]centerSearchNode, width)
		b.beam = make([]int, 1, width)
		b.offsets = make([]int, 8*(255*16+4)+1)
	}
	if cap(b.candidates) < width*allowed {
		b.candidates = make([]centerSearchNode, 0, width*allowed)
	}
	if b.grouped {
		b.groupSeen = b.groupSeen.reserve(1 + width/2*centerSearchDepth)
		b.groupLevel = b.groupLevel.reserve(width / 2 * allowed)
	} else {
		if len(b.seen.tags) == 0 {
			b.seen = newCenterKeySet(1 + width*centerSearchDepth)
		}
		if len(b.level.tags) < centerKeySetSize(width*allowed) {
			b.level = newCenterKeySet(width * allowed)
		}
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

func (s *centerKeySet) contains(key [2]uint64, hash uint64) bool {
	return s.tags[s.slot(key, hash)] != 0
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
	buffers.init(len(allowed))
	transitions := make([][8][]uint16, len(allowed))
	var allowedTurns [128]bool
	for _, move := range allowed {
		allowedTurns[move] = true
	}
	inverseClosed := true
	var parityFlip [128]uint16
	for g, move := range allowed {
		if move%3 != 1 && !allowedTurns[move/3*3+2-move%3] {
			inverseClosed = false
		}
		for i := range dists {
			transitions[g][i] = dbs[i/len(faces)].next[move]
		}
		m := t.moves[move]
		if requireEven && !m.Double && (m.Wide || m.Layer == 1 || m.Layer == 3) {
			parityFlip[move] = 1
		}
	}
	canBound := !preferPlacements && !grouped && inverseClosed

	nodes := buffers.nodes[:1]
	nodes[0] = centerSearchNode{key: start, parent: -1, move: -1, score: startScore}
	beam, best := buffers.beam[:1], 0
	beam[0] = 0
	// Use only as much of the reused hash storage as this stage needs.
	var seen, levelSeen centerKeySet
	groupSeen, groupLevel := buffers.groupSeen, buffers.groupLevel
	if grouped {
		clear(groupSeen)
		a := groupMasks[0][start[0]] | groupMasks[0][start[1]]
		b := groupMasks[1][start[2]] | groupMasks[1][start[3]]
		key, hash := centerPackedGroup(a, b, start[7]>>15)
		groupSeen[groupSeen.slot(key, hash)] = key
	} else {
		seen = buffers.seen.forEntries(1 + width*centerSearchDepth)
		levelSeen = buffers.level.forEntries(width * len(allowed))
		clear(seen.tags)
		key, hash := centerPackedKey(start)
		seen.add(key, hash)
	}
	candidateBuffer, selected, offsets := buffers.candidates, buffers.selected[:width], buffers.offsets
	clear(offsets)
	minWritten, maxWritten := uint16(len(offsets)-1), uint16(0)
	bestObjective := completionScore(start)
	for depth := 0; depth < centerSearchDepth && nodes[best].score != 0; depth++ {
		if finishAware && !buffers.staged && (depth+1)*pathCost >= bestObjective {
			break
		}
		candidates := candidateBuffer[:0]
		if grouped {
			clear(groupLevel)
		} else {
			clear(levelSeen.tags)
		}
		if minWritten <= maxWritten {
			clear(offsets[minWritten : maxWritten+1])
		}
		minWritten, maxWritten = uint16(len(offsets)-1), 0
		threshold, retained := uint16(len(offsets)-1), 0
		for _, parent := range beam {
			prev := nodes[parent]
			prevFamily := int(prev.move) / 3
			if prev.move < 0 {
				prevFamily = -1
			}
			// With inverse-closed generators, a coordinate's distance can
			// fall by at most one turn. Bound the unread coordinates once
			// per parent, then reject partial scores before more lookups.
			var lower [4]uint16
			var parentA, parentB uint32
			if grouped {
				// Either orbit can improve by at most one turn, and the
				// parity penalty can disappear. Later ties lose to the
				// candidates already retained in generator order.
				orbitDistance := int(prev.score/centerGroupDistanceWeight) - int(prev.key[7]>>15)
				if inverseClosed && retained >= width && (orbitDistance-2)*centerGroupDistanceWeight >= int(threshold) {
					continue
				}
				parentA = groupMasks[0][prev.key[0]] | groupMasks[0][prev.key[1]]
				parentB = groupMasks[1][prev.key[2]] | groupMasks[1][prev.key[3]]
				if inverseClosed {
					lower[0] = centerGroupDistanceWeight * centerDistanceLowerBound(blockDists[1][fiveGroupRank(parentB)])
				}
			} else if canBound {
				sum := uint16(0)
				for i := 0; i < len(dists)/2; i++ {
					sum += 16 * centerDistanceLowerBound(uint8(scores[i][prev.key[i]]>>4))
					lower[i] = sum
				}
			}
			for moveIndex, g := range allowed {
				if g/3 == prevFamily {
					continue
				}
				next := centerSearchNode{parent: int32(parent), move: int16(g)}
				step := &transitions[moveIndex]
				var groupA, groupB uint32
				var parity uint16
				if grouped {
					// Score block membership directly. The second orbit
					// can only increase the score, so defer its lookups
					// until the first orbit could enter the stable beam.
					parity = prev.key[7]>>15 ^ parityFlip[g]
					groupA = groupMoves[0][g].apply(parentA)
					next.score = centerGroupScore(groupA, groupGoals[0], blockDists[0]) + parity*centerGroupDistanceWeight
					if retained >= width && next.score+lower[0] >= threshold {
						continue
					}
					groupB = groupMoves[1][g].apply(parentB)
					next.score += centerGroupScore(groupB, groupGoals[1], blockDists[1])
				} else {
					// Fixed indices avoid repeated bounds checks for
					// the usual 1, 2, 4 or 8 color coordinates.
					switch len(dists) {
					case 8:
						k4, k5 := step[4][prev.key[4]], step[5][prev.key[5]]
						k6, k7 := step[6][prev.key[6]], step[7][prev.key[7]]
						next.key[4], next.key[5], next.key[6], next.key[7] = k4, k5, k6, k7
						next.score += scores[4][k4] + scores[5][k5] + scores[6][k6] + scores[7][k7]
						if retained >= width && next.score+lower[3] >= threshold {
							continue
						}
						fallthrough
					case 4:
						k2, k3 := step[2][prev.key[2]], step[3][prev.key[3]]
						next.key[2], next.key[3] = k2, k3
						next.score += scores[2][k2] + scores[3][k3]
						if retained >= width && next.score+lower[1] >= threshold {
							continue
						}
						fallthrough
					case 2:
						k1 := step[1][prev.key[1]]
						next.key[1] = k1
						next.score += scores[1][k1]
						if retained >= width && next.score+lower[0] >= threshold {
							continue
						}
						fallthrough
					case 1:
						k0 := step[0][prev.key[0]]
						next.key[0] = k0
						next.score += scores[0][k0]
					default:
						for i := range dists {
							next.key[i] = step[i][prev.key[i]]
							next.score += scores[i][next.key[i]]
						}
					}
				}
				// A zero score has one coordinate key. Its first generated
				// path is also the first goal selected by stable beam ordering.
				if next.score == 0 {
					if buffers.staged || !finishAware || (depth+1)*pathCost <= bestObjective {
						best = len(nodes)
						nodes = append(nodes, next)
					}
					goto centerResult
				}
				// A coordinate's score is independent of its path. Once a
				// stable top-width prefix exists, later equal/worse scores
				// cannot enter it, so they need neither hashing nor storage.
				if retained >= width && next.score >= threshold {
					continue
				}
				if grouped {
					if groupA == parentA && groupB == parentB && parity == prev.key[7]>>15 {
						continue
					}
					key, hash := centerPackedGroup(groupA, groupB, parity)
					slot := groupLevel.slot(key, hash)
					if groupLevel[slot] != 0 {
						continue
					}
					groupLevel[slot] = key
					if groupSeen[groupSeen.slot(key, hash)] != 0 {
						continue
					}
					// Keep individual colors for the completion objective only
					// after block scoring and deduplication accept this path.
					next.key[0], next.key[1] = step[0][prev.key[0]], step[1][prev.key[1]]
					next.key[2], next.key[3] = step[2][prev.key[2]], step[3][prev.key[3]]
					next.key[7] = parity << 15
				} else {
					key, hash := centerPackedKey(next.key)
					if !levelSeen.add(key, hash) || seen.contains(key, hash) {
						continue
					}
				}
				candidates = append(candidates, next)
				if next.score < minWritten {
					minWritten = next.score
				}
				if next.score > maxWritten {
					maxWritten = next.score
				}
				offsets[next.score]++
				retained++
				if len(candidates) == width {
					threshold = maxWritten
				}
				for retained-offsets[threshold] >= width {
					retained -= offsets[threshold]
					threshold--
				}
			}
		}
		if len(candidates) == 0 {
			break
		}
		candidates = nxnCenterBeamInto(candidates, selected, offsets)
		beam = beam[:0]
		for _, next := range candidates {
			if grouped {
				a := groupMasks[0][next.key[0]] | groupMasks[0][next.key[1]]
				b := groupMasks[1][next.key[2]] | groupMasks[1][next.key[3]]
				key, hash := centerPackedGroup(a, b, next.key[7]>>15)
				groupSeen[groupSeen.slot(key, hash)] = key
			} else {
				key, hash := centerPackedKey(next.key)
				seen.add(key, hash)
			}
			id := len(nodes)
			nodes = append(nodes, next)
			beam = append(beam, id)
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

func centerDistanceLowerBound(distance uint8) uint16 {
	if distance > 0 && distance < 255 {
		return uint16(distance) - 1
	}
	// An unreachable component stays unreachable.
	return uint16(distance)
}

// Integer scores allow a stable counting selection instead of sorting tens
// of thousands of nodes at every depth. Ties retain generator order, so this
// chooses exactly the same beam as a stable comparison sort.
func nxnCenterBeamInto(candidates, selected []centerSearchNode, offsets []int) []centerSearchNode {
	lo, hi := candidates[0].score, candidates[0].score
	for _, node := range candidates {
		if node.score < lo {
			lo = node.score
		}
		if node.score > hi {
			hi = node.score
		}
	}
	counts := offsets[lo : hi+1]
	clear(counts)
	for _, node := range candidates {
		counts[node.score-lo]++
	}
	total := 0
	for score, count := range counts {
		counts[score] = total
		total += count
	}
	if len(candidates) < len(selected) {
		selected = selected[:len(candidates)]
	}
	for _, node := range candidates {
		at := counts[node.score-lo]
		counts[node.score-lo]++
		if at < len(selected) {
			selected[at] = node
		}
	}
	return selected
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
