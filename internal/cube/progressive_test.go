package cube

import (
	"encoding/json"
	"math/rand"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"
)

// This population is the first twenty states of the compact search benchmark.
func TestProgressiveFixtures(t *testing.T) {
	r := rand.New(rand.NewSource(2026100709))
	rows := make([]string, 20)
	for i := range rows {
		c := cubeFromCoordinates(uniformCubie(r))
		var faces []string
		for _, f := range []Face{Up, Right, Front, Down, Left, Back} {
			var text strings.Builder
			for _, row := range c.Faces[f] {
				for _, color := range row {
					text.WriteString(color.String())
				}
			}
			faces = append(faces, text.String())
		}
		rows[i] = "YB|" + strings.Join(faces, "/")
	}
	data, _ := json.MarshalIndent(rows, "", "  ")
	if output := os.Getenv("CUBE_PROGRESSIVE_FIXTURES"); output != "" {
		if err := os.WriteFile(output, append(data, '\n'), 0600); err != nil {
			t.Fatal(err)
		}
	} else {
		data, err := os.ReadFile("../../test/fixtures/progressive.json")
		if err != nil {
			t.Fatal(err)
		}
		var want []string
		if err := json.Unmarshal(data, &want); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(rows, want) {
			t.Fatal("uniform fixture population changed")
		}
	}
}

func TestKociembaProgressive(t *testing.T) {
	solverTables()
	c := NewCube(3)
	moves, _ := ParseMoves("R U F2 L' B D2 R F U2 B' L2 U R2 D F' L B2 D' R U2")
	c.ApplyMoves(moves)
	original := c.clone()
	last, count := 31, 0
	search := &kociembaSearch{requireSolution: true}
	epoch := time.Unix(0, 0)
	search.now = func() time.Time {
		if count >= 2 {
			return epoch.Add(time.Second)
		}
		return epoch
	}
	search.onImprovement = func(moves []Move, elapsed time.Duration) {
		if TurnCount(moves) >= last {
			t.Fatal("non-improving incumbent")
		}
		last = TurnCount(moves)
		count++
		replay := c.clone()
		replay.ApplyMoves(moves)
		if !replay.IsSolved() {
			t.Fatal("invalid incumbent")
		}
		// Mutation by a consumer must not change the retained best solution.
		moves[0] = Move{}
	}
	result, err := solveKociemba(c, KociembaOptions{1, time.Second}, search)
	if err != nil {
		t.Fatal(err)
	}
	if count != 2 || TurnCount(result.Solution) != last {
		t.Fatal("stream lost its best answer", count, last)
	}
	replay := c.clone()
	replay.ApplyMoves(result.Solution)
	if !replay.IsSolved() || !reflect.DeepEqual(c, original) {
		t.Fatal("retained solution/input corrupted")
	}
}
