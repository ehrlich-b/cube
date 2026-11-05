package cube

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

func TestNxNPlaybackReceipts(t *testing.T) {
	data, err := os.ReadFile("../../test/reduction-fixtures.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct {
		Name, Scramble string
		Size           int
		OLL, PLL       bool
	}
	if err := json.Unmarshal(data, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, fixture := range fixtures {
		t.Run(fixture.Name, func(t *testing.T) {
			start := NewCube(fixture.Size)
			moves, err := ParseMoves(fixture.Scramble)
			if err != nil {
				t.Fatal(err)
			}
			if err := start.ApplyMoves(moves); err != nil {
				t.Fatal(err)
			}
			before := start.clone()
			result, err := (&ReductionSolver{}).Solve(start)
			if err != nil {
				t.Fatal(err)
			}
			wantStages := 5
			if fixture.Size >= 6 {
				wantStages = 8
			}
			if !facesEqual(start, before) || len(result.Stages) != wantStages {
				t.Fatal("input changed or checkpoints missing")
			}
			var joined []Move
			for _, stage := range result.Stages {
				if err := before.ApplyMoves(stage.Moves); err != nil {
					t.Fatal(err)
				}
				if !facesEqual(before, stage.After) || !reflect.DeepEqual(nxnReceipt(before), stage.Reduction) || !stage.Reduction.CentersSolved {
					t.Fatalf("%s receipt does not match playback", stage.Name)
				}
				if fixture.Size == 4 && ((stage.Name == "OLL parity" && (len(stage.Moves) > 0) != fixture.OLL) || (stage.Name == "PLL parity" && (len(stage.Moves) > 0) != fixture.PLL)) {
					t.Fatalf("unexpected %s correction", stage.Name)
				}
				joined = append(joined, stage.Moves...)
				t.Logf("%s: end=%d receipt=%+v", stage.Name, len(joined), *stage.Reduction)
			}
			if !reflect.DeepEqual(joined, result.Solution) || !facesEqual(before, NewCube(fixture.Size)) {
				t.Fatal("stage moves differ from solution or final cube is unsolved")
			}
		})
	}
}
