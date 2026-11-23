package cube

import (
	"fmt"
	"math/rand"
	"reflect"
	"testing"
	"time"
)

// Enumerate the supported center orders independently of candidate selection.
// Count only the moves that checkpoint playback can actually emit.
func TestNxNReductionRanksEmittedStages(t *testing.T) {
	for _, fixture := range []struct{ size, seed int }{{4, 11}, {4, 10}, {5, 6}, {5, 1}} {
		n, trial := fixture.size, fixture.seed
		t.Run(fmt.Sprintf("%d/seed-%d", n, trial), func(t *testing.T) {
			start := NewCube(n)
			rng := rand.New(rand.NewSource(int64(20261021 + trial)))
			for i := 0; i < 80; i++ {
				if err := start.ApplyMove(Move{Face: Face(rng.Intn(6)), Layer: rng.Intn(n), Clockwise: true}); err != nil {
					t.Fatal(err)
				}
			}
			if n == 5 {
				frame := NewCube(3)
				for f := range frame.Faces {
					frame.Faces[f][1][1] = start.Faces[f][n/2][n/2]
				}
				_, rotations, err := canonical3x3(frame)
				if err != nil {
					t.Fatal(err)
				}
				if err := start.ApplyMoves(rotations); err != nil {
					t.Fatal(err)
				}
			}
			tables, err := nxnTables(n)
			if err != nil {
				t.Fatal(err)
			}
			orders := [][][]Face{
				{{Up, Down}, {Left, Right}, {Left, Right, Front, Back}},
				{{Up, Down}, {Front, Back}, {Front, Back, Left, Right}},
				{{Up}, {Up, Down}, {Left}, {Left, Right}, {Left, Right, Front, Back}},
			}
			if n == 5 {
				orders = orders[:2]
			}
			var lengths, crossLengths []int
			var candidates [][]Move
			for i, order := range orders {
				work := start.clone()
				var buffers centerSearchBuffers
				// The prefix is solved separately in the first two orders.
				var centers []Move
				if i < 2 {
					centers, err = nxnCenterBlocksOrdered(work, tables, order[:1], &buffers, false, false)
					if err != nil {
						t.Fatal(err)
					}
					order = order[1:]
				}
				if n == 5 {
					group := nxnSearchCenterGroups(work, tables, []Face{Left, Right}, nxnAllowedCenterMoves(tables, true), &buffers)
					if err := work.ApplyMoves(group); err != nil {
						t.Fatal(err)
					}
					centers = append(centers, group...)
				}
				part, err := nxnCenterBlocksOrdered(work, tables, order, &buffers, i != 2, n == 5)
				if err != nil {
					t.Fatal(err)
				}
				centers = append(centers, part...)
				emitted := append([]Move(nil), nxnOptimizeMoves(centers, n)...)
				edges, _, err := nxnPairWings(work, tables, func(_ string, part []Move) {
					emitted = append(emitted, nxnOptimizeMoves(part, n)...)
				})
				if err != nil {
					t.Fatal(err)
				}
				replay := start.clone()
				if err := replay.ApplyMoves(emitted); err != nil || !facesEqual(replay, work) {
					t.Fatalf("order %d replay: %v", i, err)
				}
				candidates = append(candidates, emitted)
				lengths = append(lengths, len(emitted))
				crossLengths = append(crossLengths, len(nxnOptimizeMoves(append(centers, edges...), n)))
			}
			selected := start.clone()
			var emitted []Move
			moves, _, err := nxnReduceOrdered(selected, tables, func(_ string, part []Move) { emitted = append(emitted, part...) })
			if err != nil {
				t.Fatal(err)
			}
			best := 0
			for i := range lengths {
				if lengths[i] < lengths[best] {
					best = i
				}
			}
			want := lengths[best]
			t.Logf("cross-stage costs=%v; emitted costs=%v; selected=%d, returned=%d", crossLengths, lengths, len(emitted), len(moves))
			if len(emitted) != want {
				t.Errorf("selected %d printed moves; shortest candidate emits %d", len(emitted), want)
			}
			if !reflect.DeepEqual(emitted, candidates[best]) {
				t.Error("selection differs from the first shortest emitted candidate")
			}
			if !reflect.DeepEqual(moves, emitted) {
				t.Error("ranked/returned moves differ from emitted checkpoint moves")
			}
			result, err := SolveNxN(start, KociembaOptions{TargetLength: 20, TimeLimit: time.Second})
			if err != nil {
				t.Fatal(err)
			}
			var printed []Move
			for _, stage := range result.Stages {
				if stage.Name != "Final 3x3" {
					printed = append(printed, stage.Moves...)
				}
			}
			if !reflect.DeepEqual(printed, candidates[best]) {
				t.Error("full solver changed the selected reduction during emission")
			}
		})
	}
}
