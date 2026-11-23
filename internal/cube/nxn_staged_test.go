package cube

import (
	"math/bits"
	"math/rand"
	"testing"
	"time"
)

func TestFiveByFiveStagedReplay(t *testing.T) {
	for trial := 0; trial < 3; trial++ {
		c := NewCube(5)
		rng := rand.New(rand.NewSource(int64(4517 + trial)))
		for i := 0; i < 100; i++ {
			if err := c.ApplyMove(Move{Face: Face(rng.Intn(6)), Layer: 1 + rng.Intn(2)*2, Clockwise: true, Double: rng.Intn(3) == 0}); err != nil {
				t.Fatal(err)
			}
		}
		result, err := SolveNxN(c, KociembaOptions{TargetLength: 20, TimeLimit: time.Second})
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("case %d: %d turns", trial, result.Steps)
		replay := c.clone()
		for _, stage := range result.Stages {
			t.Logf("%s: %d", stage.Name, len(stage.Moves))
			if err := replay.ApplyMoves(stage.Moves); err != nil {
				t.Fatal(err)
			}
			if !facesEqual(replay, stage.After) {
				t.Fatalf("%s replay differs", stage.Name)
			}
			if !nxnReceipt(replay).CentersSolved {
				t.Fatalf("%s disturbed centers", stage.Name)
			}
		}
		if !replay.IsSolved() || !nxnCenterMatched(replay) {
			t.Fatal("not solved in canonical frame")
		}
	}
}

func TestFiveCenterBlocks(t *testing.T) {
	c := NewCube(5)
	rng := rand.New(rand.NewSource(7521))
	tables, err := nxnTables(5)
	if err != nil {
		t.Fatal(err)
	}
	for _, o := range tables.centers {
		colors := make([]Color, 24)
		for i, pos := range o.positions {
			colors[i] = nxnColor(c, pos)
		}
		rng.Shuffle(24, func(i, j int) { colors[i], colors[j] = colors[j], colors[i] })
		for i, pos := range o.positions {
			f, r, col := indexToCoord(pos, 5)
			c.Faces[f][r][col] = colors[i]
		}
	}
	var buffers centerSearchBuffers
	buffers.staged = true
	locked := map[Face]bool{}
	for stage, faces := range [][]Face{{Up, Down}, {Left, Right}, {Left, Right, Front, Back}} {
		if stage < 2 {
			buffers.grouped = true
			part := nxnSearchCentersWeighted(c, tables, tables.patterns, faces, nxnAllowedCenterMoves(tables, stage > 0), &buffers, false)
			_ = nxnApplyMoves(c, part)
			t.Logf("group %d: %d %s", stage, len(part), FormatMoves(part))
			for _, o := range tables.centers {
				wrong := 0
				home := NewCube(5)
				for _, pos := range o.positions {
					f := Face(pos / 25)
					color := nxnColor(c, pos)
					wanted := color == home.Faces[faces[0]][0][0] || color == home.Faces[faces[1]][0][0]
					if wanted && f != faces[0] && f != faces[1] {
						wrong++
					}
				}
				if wrong != 0 {
					t.Fatalf("group %d left %d centers outside its blocks", stage, wrong)
				}
			}
			buffers.grouped = false
		}
		part := nxnSearchCentersWeighted(c, tables, tables.patterns, faces, nxnFiveBlockMoves(tables, stage > 0), &buffers, false)
		_ = nxnApplyMoves(c, part)
		t.Logf("split %d: %d %s", stage, len(part), FormatMoves(part))
		for _, o := range tables.centers {
			part, err := nxnColorCycles(c, tables, o, faces, locked)
			if err != nil {
				t.Fatal(err)
			}
			if len(part) != 0 {
				t.Fatalf("block stage %d needed a %d-turn cycle fallback", stage, len(part))
			}
		}
		if stage == 0 {
			locked[Up] = true
			locked[Down] = true
		}
	}
	if !nxnReceipt(c).CentersSolved {
		t.Fatal("centers unsolved")
	}
}

// Compare both pattern databases with shallow BFS through complete sticker
// permutations, independently of the nibble transitions used to build them.
func TestFiveBlockPatternDistances(t *testing.T) {
	tables, err := nxnTables(5)
	if err != nil {
		t.Fatal(err)
	}
	allowed := nxnAllowedCenterMoves(tables, false)
	for orbit, o := range tables.centers {
		db := tables.patterns[orbit]
		goal := db.goal[Up] | db.goal[Down]
		dist := db.blockDistances(goal, allowed)
		local := map[int]int{}
		for i, pos := range o.positions {
			local[pos] = i
		}
		seen := map[uint32]int{goal: 0}
		queue := []uint32{goal}
		for head := 0; head < len(queue); head++ {
			mask := queue[head]
			depth := seen[mask]
			rank, k := uint32(0), 1
			for m := mask; m != 0; m &= m - 1 {
				rank += fiveChoose[bits.TrailingZeros32(m)][k]
				k++
			}
			if fiveGroupRank(mask) != rank || int(dist[rank]) != depth {
				t.Fatalf("orbit %d mask %x: distance/rank differs from sticker BFS", orbit, mask)
			}
			if depth == 2 {
				continue
			}
			for _, g := range allowed {
				var next uint32
				for m := mask; m != 0; m &= m - 1 {
					src := bits.TrailingZeros32(m)
					next |= 1 << local[tables.perms[g][o.positions[src]]]
				}
				if _, ok := seen[next]; !ok {
					seen[next] = depth + 1
					queue = append(queue, next)
				}
			}
		}
	}
}

func TestFiveMultiWingActionsReplay(t *testing.T) {
	tables, err := nxnTables(5)
	if err != nil {
		t.Fatal(err)
	}
	o := tables.wings[0]
	actions := nxnFiveWidePairingActions(o)
	home := NewCube(5)
	c := home.clone()
	rng := rand.New(rand.NewSource(72119))
	var state [24]uint8
	for i, id := range rng.Perm(24) {
		state[i] = uint8(id)
		for _, pair := range [][2]int{{o.positions[i], o.positions[id]}, {o.partners[i], o.partners[id]}} {
			f, r, col := indexToCoord(pair[0], 5)
			c.Faces[f][r][col] = nxnColor(home, pair[1])
		}
	}
	multi := 0
	for _, a := range actions {
		if len(a.moves) == 7 {
			multi++
		}
		after := c.clone()
		if err := after.ApplyMoves(a.moves); err != nil {
			t.Fatal(err)
		}
		if !nxnReceipt(after).CentersSolved {
			t.Fatal("multi-wing action disturbed a center")
		}
		got, err := nxnWingPermutation(after, nxnReducedSeed(after), o)
		if err != nil {
			t.Fatal(err)
		}
		want := nxnWingAfter(state, a)
		for i, id := range got {
			if uint8(id) != want[i] {
				t.Fatal("multi-wing relative coordinate differs from physical replay")
			}
		}
	}
	if multi == 0 {
		t.Fatal("no multi-wing actions generated")
	}
	for _, group := range nxnFreeSliceGroups(actions) {
		a, b := actions[group[0]], actions[group[len(group)-1]]
		opening := (len(a.moves) - 3) / 2
		moves := append(append([]Move{}, a.moves[:len(a.moves)-opening]...), b.moves[opening:]...)
		after := c.clone()
		_ = after.ApplyMoves(moves)
		got, err := nxnWingPermutation(after, nxnReducedSeed(after), o)
		if err != nil {
			t.Fatal(err)
		}
		want := nxnWingAfter(nxnWingAfter(state, a), b)
		for i, id := range got {
			if uint8(id) != want[i] {
				t.Fatal("shared free-slice sequence differs from physical replay")
			}
		}
		if !nxnReceipt(after).CentersSolved {
			t.Fatal("free slice was not restored")
		}
	}
}
