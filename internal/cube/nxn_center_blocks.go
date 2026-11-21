package cube

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"io"
	"math/bits"
	"os"
	"runtime"
	"time"
)

type centerTransfer struct{ src, dst uint8 }
type centerBlockAction struct {
	moves []Move
	trans []centerTransfer
	masks []centerBlockMask
}

type centerBlockMask struct {
	color       Color
	added, lost [3]uint64
}

func (a *centerBlockAction) buildMasks(targets []Color) {
	var masks [6]centerBlockMask
	for color := range masks {
		masks[color].color = Color(color)
	}
	for _, step := range a.trans {
		m := &masks[targets[step.dst]]
		m.added[step.src/64] |= 1 << (step.src % 64)
		m.lost[step.dst/64] |= 1 << (step.dst % 64)
	}
	var compact [6]centerBlockMask
	count := 0
	for _, m := range masks {
		var nonzero uint64
		for word := range m.added {
			common := m.added[word] & m.lost[word]
			m.added[word] &^= common
			m.lost[word] &^= common
			nonzero |= m.added[word] | m.lost[word]
		}
		if nonzero != 0 {
			compact[count] = m
			count++
		}
	}
	a.masks = append([]centerBlockMask(nil), compact[:count]...)
}

func (a *centerBlockAction) gain(colors *[6][3]uint64) int {
	gain := 0
	for i := range a.masks {
		m := &a.masks[i]
		for word, present := range colors[m.color] {
			gain += bits.OnesCount64(present&m.added[word]) - bits.OnesCount64(present&m.lost[word])
		}
	}
	return gain
}

// Each gain is a linear sum of color-equality terms. Record the affected
// actions by position/color so a selected bar updates only changed terms.
func nxnCenterInfluences(actions []centerBlockAction) (out [144][6][]uint32) {
	for id := range actions {
		for _, m := range actions[id].masks {
			for word := range m.added {
				for sign, mask := range [2]uint64{m.added[word], m.lost[word]} {
					for mask != 0 {
						pos := word*64 + bits.TrailingZeros64(mask)
						out[pos][m.color] = append(out[pos][m.color], uint32(id*2+sign))
						mask &= mask - 1
					}
				}
			}
		}
	}
	return out
}

// Generalize a center commutator from one intersecting row/column to entire
// bars. Wings may move during this stage; the fixed-center frame is preserved.
// Full permutations include oblique orbits and central rows of odd cubes.
type centerRange struct {
	moves         []Move
	perm, inverse [6 * 7 * 7]uint16
	conjugates    [6]centerConjugate
}

type centerConjugate struct {
	perm, inverse [6 * 7 * 7]uint16
}

func nxnCenterRange(n int, face Face, lo, hi int, clockwise bool) *centerRange {
	r := &centerRange{}
	for layer := lo; layer <= hi; layer++ {
		r.moves = append(r.moves, Move{Face: face, Layer: layer, Clockwise: clockwise})
	}
	r.moves = nxnOptimizeMoves(r.moves, n)
	for src, dst := range nxnPermutation(n, r.moves) {
		r.perm[src], r.inverse[dst] = uint16(dst), uint16(src)
	}
	return r
}

func nxnCenterBlockActions(n int, t *reductionTables) []centerBlockAction {
	var positions []int
	var local [6 * 7 * 7]uint8
	var targets []Color
	home := NewCube(n)
	for _, o := range t.centers {
		for _, pos := range o.positions {
			local[pos] = uint8(len(positions))
			positions = append(positions, pos)
			targets = append(targets, nxnColor(home, pos))
		}
	}
	seen := map[string]bool{}
	var actions []centerBlockAction
	for axis := 0; axis < 3; axis++ {
		rFace := []Face{Right, Up, Front}[axis]
		uFace := []Face{Up, Front, Right}[axis]
		fFace := []Face{Front, Right, Up}[axis]
		var outer [6]Move
		copy(outer[:3], faceMoves(uFace))
		copy(outer[3:], faceMoves([]Face{Down, Back, Left}[axis]))
		var uPerms [6]Permutation
		for i, u := range outer {
			uPerms[i] = nxnPermutation(n, []Move{u})
		}
		var rs, fs [7][7][2]*centerRange
		for lo := 1; lo < n-1; lo++ {
			for hi := lo; hi < n-1; hi++ {
				for q := 0; q < 2; q++ {
					r := nxnCenterRange(n, rFace, lo, hi, q == 0)
					rs[lo][hi][q] = r
					fs[lo][hi][q] = nxnCenterRange(n, fFace, lo, hi, q == 0)
					for i, u := range uPerms {
						g := &r.conjugates[i]
						for src := range u {
							dst := r.inverse[u[r.perm[src]]]
							g.perm[src], g.inverse[dst] = dst, uint16(src)
						}
					}
				}
			}
		}
		// Preserve the original generator order, including all cost ties.
		for ra := 1; ra < n-1; ra++ {
			for rb := ra; rb < n-1; rb++ {
				for fa := 1; fa < n-1; fa++ {
					for fb := fa; fb < n-1; fb++ {
						for rq := 0; rq < 2; rq++ {
							r := rs[ra][rb][rq]
							for fq := 0; fq < 2; fq++ {
								f := fs[fa][fb][fq]
								for ui, u := range outer {
									g := &r.conjugates[ui]
									after := func(pos int) int {
										return int(f.inverse[g.inverse[f.perm[g.perm[pos]]]])
									}
									// Only fixed centers can leave the movable-center
									// union. Wings and corners are free at this stage.
									valid := true
									if n%2 == 1 {
										for face := 0; face < 6; face++ {
											pos := face*n*n + (n/2)*n + n/2
											if after(pos) != pos {
												valid = false
												break
											}
										}
									}
									if !valid {
										continue
									}
									var keyBuffer [144]byte
									key := keyBuffer[:len(positions)]
									moved := false
									for i, pos := range positions {
										dst := after(pos)
										key[i] = local[dst]
										moved = moved || dst != pos
									}
									if !moved || seen[string(key)] {
										continue
									}
									seen[string(key)] = true
									var conjugateBuffer [16]Move
									conjugate := append(conjugateBuffer[:0], r.moves...)
									conjugate = nxnAppendInverse(append(conjugate, u), r.moves)
									var rawBuffer, optimizedBuffer [64]Move
									raw := nxnCommutatorInto(rawBuffer[:0], conjugate, f.moves)
									optimized := nxnOptimizeInto(optimizedBuffer[:0], raw, n)
									a := centerBlockAction{moves: append([]Move(nil), optimized...)}
									movedCount := 0
									for i, dst := range key {
										if int(dst) != i {
											movedCount++
										}
									}
									a.trans = make([]centerTransfer, 0, movedCount)
									for i, dst := range key {
										if int(dst) != i {
											a.trans = append(a.trans, centerTransfer{uint8(i), dst})
										}
									}
									a.buildMasks(targets)
									actions = append(actions, a)
								}
							}
						}
					}
				}
			}
		}
	}
	return actions
}

func nxnBulkCenters(c *Cube, t *reductionTables) ([]Move, error) {
	var positions []int
	for _, o := range t.centers {
		if err := nxnValidateCenterOrbit(c, o); err != nil {
			return nil, err
		}
		positions = append(positions, o.positions...)
	}
	home := NewCube(c.Size)
	colors, targets := make([]Color, len(positions)), make([]Color, len(positions))
	local := make(map[int]int)
	for i, pos := range positions {
		colors[i], targets[i] = nxnColor(c, pos), nxnColor(home, pos)
		local[pos] = i
	}
	t.blocksOnce.Do(func() {
		t.blocks = nxnCenterBlockActions(c.Size, t)
		t.blockInfluences = nxnCenterInfluences(t.blocks)
	})
	actions := t.blocks
	costs := make([]int16, len(actions))
	for id := range actions {
		costs[id] = int16(len(actions[id].moves))
	}
	var setups [][144]uint8
	setupMoves := []Move{{}}
	var identity [144]uint8
	for i := range identity {
		identity[i] = uint8(i)
	}
	setups = append(setups, identity)
	for _, m := range coordinateMoves {
		p := nxnPermutation(c.Size, []Move{m})
		var trans [144]uint8
		for i, pos := range positions {
			trans[local[p[pos]]] = uint8(i)
		}
		setups = append(setups, trans)
		setupMoves = append(setupMoves, m)
	}
	var inverses [19][144]uint8
	gains := make([]int16, len(setups)*len(actions))
	for setup, trans := range setups {
		var present [6][3]uint64
		for i := range positions {
			present[colors[trans[i]]][i/64] |= 1 << (i % 64)
			inverses[setup][trans[i]] = uint8(i)
		}
		for id := range actions {
			gains[setup*len(actions)+id] = int16(actions[id].gain(&present))
		}
	}
	var moves []Move
	for {
		bestGain, bestCost := int16(0), int16(1)
		bestAction, bestSetup := -1, 0
		for setup := range setups {
			level := gains[setup*len(actions) : (setup+1)*len(actions)]
			setupCost := int16(0)
			if setup != 0 {
				setupCost = 1
			}
			for id := range actions {
				gain, cost := level[id], costs[id]+setupCost
				if gain > 0 && gain*bestCost > bestGain*cost {
					bestGain, bestCost, bestAction, bestSetup = gain, cost, id, setup
				}
			}
		}
		// Individual color cycles are more economical than a block algorithm
		// gaining fewer than one correct center per four turns.
		if bestAction < 0 || bestGain*4 < bestCost {
			break
		}
		part := actions[bestAction].moves
		if bestSetup != 0 {
			part = append([]Move{setupMoves[bestSetup]}, part...)
		}
		if err := nxnApplyMoves(c, part); err != nil {
			return nil, err
		}
		moves = append(moves, part...)
		for i, pos := range positions {
			after := nxnColor(c, pos)
			if after == colors[i] {
				continue
			}
			for setup := range setups {
				terms := &t.blockInfluences[inverses[setup][i]]
				base := setup * len(actions)
				for _, term := range terms[colors[i]] {
					gains[base+int(term>>1)] -= 1 - 2*int16(term&1)
				}
				for _, term := range terms[after] {
					gains[base+int(term>>1)] += 1 - 2*int16(term&1)
				}
			}
			colors[i] = after
		}
	}
	for _, o := range t.centers {
		part, err := nxnColorCycles(c, t, o, []Face{Front, Back, Left, Right, Up, Down}, nil)
		if err != nil {
			return nil, err
		}
		moves = append(moves, part...)
	}
	return moves, nil
}

// Search whole opposite blocks before using color cycles to finish bars. A
// misplaced center needs an insertion algorithm, not merely a single turn;
// the bound keeps short complete block paths ahead of premature cycle finishes.
func nxnFiveCenterObjective(key [8]uint16, dbs []*centerPatterns, faces []Face, dists [][]uint8, goals []uint32) int {
	wrong, distance := 0, 0
	for i, dist := range dists {
		db := dbs[i/len(faces)]
		wrong += 4 - bits.OnesCount32(db.masks[key[i]&0x3fff]&goals[i])
		distance += int(dist[key[i]&0x3fff])
	}
	return wrong*8 + distance + int(key[7]>>15)*15
}

func (b *centerSearchBuffers) width() int {
	if b.staged {
		return 8192
	}
	return 512
}

// Preserve the opposite-color blocks while splitting them into face bars.
// Half turns of perpendicular inner slices exchange opposite faces without
// breaking block membership. After U/D are solved, horizontal half slices
// preserve the newly built L/R (or F/B) blocks as well.
func nxnFiveBlockMoves(t *reductionTables, lockedUD bool) []int {
	var allowed []int
	for g, m := range t.moves {
		if m.Layer == 2 {
			continue
		}
		outer := !m.Wide && (m.Layer == 0 || m.Layer == 4)
		if outer || !lockedUD && (nxnAxis(m.Face) == 1 || m.Double) || lockedUD && nxnAxis(m.Face) == 1 && m.Double {
			allowed = append(allowed, g)
		}
	}
	return allowed
}

func (db *centerPatterns) groupDistances(goal uint32, allowed []int) []uint8 {
	key := centerDistanceKey(Face(6), allowed) + string([]byte{byte(goal), byte(goal >> 8), byte(goal >> 16)})
	db.distMu.Lock()
	defer db.distMu.Unlock()
	if d := db.distCache[key]; d != nil {
		return d
	}
	dist := make([]uint8, nxnCenterCoordinates)
	queue := make([]uint16, 0, nxnCenterCoordinates)
	for i, mask := range db.masks {
		dist[i] = 255
		if mask & ^goal == 0 {
			dist[i] = 0
			queue = append(queue, uint16(i))
		}
	}
	for head := 0; head < len(queue); head++ {
		k := queue[head]
		for _, g := range allowed {
			next := db.next[g][k]
			if dist[next] == 255 {
				dist[next] = dist[k] + 1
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

const fiveGroupCoordinates = 735471 // C(24,8)

// Each row gives the image of one byte of an orbit's 24-bit position mask.
type centerGroupMove [3][256]uint32

func (m *centerGroupMove) apply(mask uint32) uint32 {
	return m[0][uint8(mask)] | m[1][uint8(mask>>8)] | m[2][uint8(mask>>16)]
}

func (t *reductionTables) centerGroupMoves() [2][]centerGroupMove {
	t.groupMovesOnce.Do(func() {
		for orbit, o := range t.centers {
			var local [6 * 5 * 5]uint8
			for i, pos := range o.positions {
				local[pos] = uint8(i)
			}
			moves := make([]centerGroupMove, len(t.perms))
			for g, perm := range t.perms {
				for part := range moves[g] {
					row := &moves[g][part]
					var destinations [8]uint32
					for i, pos := range o.positions[8*part : 8*part+8] {
						destinations[i] = 1 << local[perm[pos]]
					}
					for mask := 1; mask < len(row); mask++ {
						row[mask] = row[mask&(mask-1)] | destinations[bits.TrailingZeros8(uint8(mask))]
					}
				}
			}
			t.groupMoves[orbit] = moves
		}
	})
	return t.groupMoves
}

var fiveChoose = func() [25][9]uint32 {
	var c [25][9]uint32
	for n := range c {
		c[n][0] = 1
		for k := 1; k <= 8 && k <= n; k++ {
			c[n][k] = c[n-1][k-1] + c[n-1][k]
		}
	}
	return c
}()

var fiveHighRank = func() [4096]uint32 {
	var table [4096]uint32
	for mask := 1; mask < len(table); mask++ {
		// A group always contains eight centers. The upper half therefore
		// determines how many lower positions precede it in the rank.
		k := 9 - bits.OnesCount(uint(mask))
		if k < 1 {
			continue
		}
		for m := uint32(mask); m != 0; m &= m - 1 {
			table[mask] += fiveChoose[12+bits.TrailingZeros32(m)][k]
			k++
		}
	}
	return table
}()
var fiveLowRank = func() [4096]uint32 {
	var table [4096]uint32
	for mask := 1; mask < 4096; mask++ {
		k := 1
		for m := uint32(mask); m != 0; m &= m - 1 {
			if k <= 8 {
				table[mask] += fiveChoose[bits.TrailingZeros32(m)][k]
			}
			k++
		}
	}
	return table
}()

// fiveGroupRank gives the combinadic rank of eight bits in a 24-bit mask.
func fiveGroupRank(mask uint32) uint32 {
	return fiveLowRank[mask&4095] + fiveHighRank[(mask>>12)&4095]
}

// Opposite-color membership has C(24,8) states per center orbit. Keep these
// buildable pattern databases in the disposable cache, never in source assets.
func (db *centerPatterns) blockDistances(goal uint32, allowed []int) []uint8 {
	key := fmt.Sprintf("%x-%x", goal, []byte(centerDistanceKey(6, allowed)))
	db.distMu.Lock()
	defer db.distMu.Unlock()
	memoryKey := "block-" + key
	if dist := db.distCache[memoryKey]; dist != nil {
		return dist
	}
	var cache string
	var signature uint32
	var dist []uint8
	// The browser keeps these distances in memory and has no disk cache.
	if runtime.GOOS != "js" {
		// Include the ordered transitions: the two geometric orbits differ.
		signature = 2166136261
		for _, g := range allowed {
			for _, v := range db.next[g] {
				signature = (signature ^ uint32(v)) * 16777619
			}
		}
		cache = tableCachePath(fmt.Sprintf("five-blocks-v2-%x-%x.bin", goal, signature))
		dist = loadFiveBlockCache(cache, goal, signature)
	}
	if dist == nil {
		dist = make([]uint8, fiveGroupCoordinates)
		for i := range dist {
			dist[i] = 255
		}
		dist[fiveGroupRank(goal)] = 0
		queue := make([]uint32, 1, fiveGroupCoordinates)
		queue[0] = goal
		transforms := make([][6][16]uint32, len(allowed))
		for j, g := range allowed {
			// Intersect two four-piece images whose only common source
			// is this singleton. This reuses the verified orbit transitions.
			var destinations [24]uint32
			for bit := 0; bit < 24; bit++ {
				var others uint32
				for at := 0; at < 24 && bits.OnesCount32(others) < 3; at++ {
					if at != bit {
						others |= 1 << at
					}
				}
				base := others | 1<<bit
				var disjoint uint32
				for at := 0; at < 24 && bits.OnesCount32(disjoint) < 3; at++ {
					if base&(1<<at) == 0 {
						disjoint |= 1 << at
					}
				}
				destinations[bit] = db.masks[db.next[g][centerRank(base)]] & db.masks[db.next[g][centerRank(disjoint|1<<bit)]]
			}
			for chunk := 0; chunk < 6; chunk++ {
				for mask := 1; mask < 16; mask++ {
					for b := 0; b < 4; b++ {
						if mask&(1<<b) != 0 {
							transforms[j][chunk][mask] |= destinations[4*chunk+b]
						}
					}
				}
			}
		}
		for head := 0; head < len(queue); head++ {
			mask := queue[head]
			d := dist[fiveGroupRank(mask)] + 1
			for j := range transforms {
				tr := &transforms[j]
				next := tr[0][mask&15] | tr[1][mask>>4&15] | tr[2][mask>>8&15] | tr[3][mask>>12&15] | tr[4][mask>>16&15] | tr[5][mask>>20]
				rank := fiveGroupRank(next)
				if dist[rank] == 255 {
					dist[rank] = d
					queue = append(queue, next)
				}
			}
		}
		if runtime.GOOS != "js" && cache != "" {
			data := make([]byte, 12, 12+len(dist)+sha256.Size)
			copy(data, "CBL2")
			binary.LittleEndian.PutUint32(data[4:], goal)
			binary.LittleEndian.PutUint32(data[8:], signature)
			data = append(data, dist...)
			sum := sha256.Sum256(data)
			data = append(data, sum[:]...)
			_ = writeTableCache(cache, "five-blocks-*", time.Time{}, func(f *os.File) error { _, err := f.Write(data); return err })
		}
	}
	if db.distCache == nil {
		db.distCache = make(map[string][]uint8)
	}
	db.distCache[memoryKey] = dist
	return dist
}

func loadFiveBlockCache(path string, goal, signature uint32) []uint8 {
	const size = 12 + fiveGroupCoordinates + sha256.Size
	f, _, err := openTableCache(path, size, size, time.Time{})
	if err != nil {
		return nil
	}
	data, err := io.ReadAll(f)
	closeErr := f.Close()
	if err != nil || closeErr != nil || len(data) != size || string(data[:4]) != "CBL2" || binary.LittleEndian.Uint32(data[4:]) != goal || binary.LittleEndian.Uint32(data[8:]) != signature {
		return nil
	}
	sum := sha256.Sum256(data[:size-sha256.Size])
	if !bytes.Equal(sum[:], data[size-sha256.Size:]) {
		return nil
	}
	dist := data[12 : size-sha256.Size]
	if dist[fiveGroupRank(goal)] != 0 {
		return nil
	}
	for _, d := range dist {
		if d != 255 && d > 32 {
			return nil
		}
	}
	return dist
}
