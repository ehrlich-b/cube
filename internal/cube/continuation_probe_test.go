package cube

import (
	"math/rand"
	"reflect"
	"testing"
	"time"
)

// These states exhausted the old fast reductions for ten seconds without a
// nineteen-turn answer. Bound work with an injected clock, not a CPU-time test.
func TestShorterContinuationHardStates(t *testing.T) {
	solverTables()
	r := rand.New(rand.NewSource(2026100709))
	for index := 0; index <= 23; index++ {
		state := uniformCubie(r)
		if index != 10 && index != 23 {
			continue
		}
		c := cubeFromCoordinates(state)
		original := c.clone()
		epoch := time.Unix(0, 0)
		search := &kociembaSearch{}
		search.now = func() time.Time {
			if search.nodes >= 40_000_000 {
				return epoch.Add(time.Second)
			}
			return epoch
		}
		result, err := solveKociemba(c, KociembaOptions{19, time.Second}, search)
		if err != nil {
			t.Fatal(index, err)
		}
		if TurnCount(result.Solution) > 19 {
			t.Fatalf("state %d: missed nineteen in %d operations", index, search.nodes)
		}
		if !reflect.DeepEqual(c, original) {
			t.Fatal("input changed")
		}
		c.ApplyMoves(result.Solution)
		if !c.IsSolved() {
			t.Fatal("replay")
		}
	}
}

func TestShorterContinuationDeadlineKeepsLatest(t *testing.T) {
	solverTables()
	r := rand.New(rand.NewSource(2026100709))
	uniformCubie(r)
	c := cubeFromCoordinates(uniformCubie(r))
	original := c.clone()
	epoch := time.Unix(0, 0)
	search := &kociembaSearch{}
	var latest []Move
	var stop uint64
	search.onSolution = func(moves []Move, _ int) {
		latest = append([]Move(nil), moves...)
		if len(moves) <= 19 {
			stop = search.nodes
		}
	}
	search.now = func() time.Time {
		if stop > 0 || search.nodes >= 40_000_000 {
			return epoch.Add(time.Second)
		}
		return epoch
	}
	result, err := solveKociemba(c, KociembaOptions{18, time.Second}, search)
	if err != nil {
		t.Fatal(err)
	}
	if stop == 0 || TurnCount(result.Solution) != 19 || search.nodes != stop || !reflect.DeepEqual(result.Solution, latest) {
		t.Fatal("deadline lost incumbent or continued search", search.nodes, stop)
	}
	if !reflect.DeepEqual(c, original) {
		t.Fatal("input changed")
	}
	c.ApplyMoves(result.Solution)
	if !c.IsSolved() {
		t.Fatal("replay")
	}
}
