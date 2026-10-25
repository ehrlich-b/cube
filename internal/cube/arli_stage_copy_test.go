package cube

import (
	"reflect"
	"testing"
)

func TestReductionStageSnapshotIsolation(t *testing.T) {
	after := NewCube(4)
	r2, err := ParseMoves("R2")
	if err != nil {
		t.Fatal(err)
	}
	if err := after.ApplyMoves(r2); err != nil {
		t.Fatal(err)
	}
	saved := after.clone()

	moves, err := ParseMoves("R R")
	if err != nil {
		t.Fatal(err)
	}
	stage := nxnStage("Centers", moves, after)

	if stage.Name != "Centers" {
		t.Fatalf("stage name = %q, want Centers", stage.Name)
	}
	wantCases := []string{"Six center blocks in their solved color frame"}
	if !reflect.DeepEqual(stage.Cases, wantCases) {
		t.Fatalf("stage cases = %q, want %q", stage.Cases, wantCases)
	}
	if got := FormatMoves(stage.Moves); got != "R2" {
		t.Fatalf("stage moves = %q, want R2", got)
	}
	if !facesEqual(stage.After, saved) {
		t.Fatal("stage After differs from the saved input faces")
	}
	wantReduction := &ReductionReceipt{
		CentersSolved: true,
		EdgesPaired:   true,
		OLLParity:     false,
		PLLParity:     false,
		ReducedLegal:  true,
	}
	if !reflect.DeepEqual(stage.Reduction, wantReduction) {
		t.Fatalf("stage reduction = %+v, want %+v", stage.Reduction, wantReduction)
	}

	moves[0] = Move{Face: Up}
	after.Faces[Front][0][0] = Grey
	if got := FormatMoves(stage.Moves); got != "R2" {
		t.Fatalf("mutating input moves changed stage moves to %q", got)
	}
	if !facesEqual(stage.After, saved) {
		t.Fatal("mutating the source cube changed the saved stage After")
	}

	sourceAfterMutation := after.clone()
	stage.After.Faces[Back][1][1] = Grey
	if !facesEqual(after, sourceAfterMutation) {
		t.Fatal("mutating stage After changed the source cube")
	}

	solved := NewCube(4)
	solvedMoves, err := ParseMoves("R R'")
	if err != nil {
		t.Fatal(err)
	}
	skipped := nxnStage("Centers", solvedMoves, solved)
	if len(skipped.Moves) != 0 {
		t.Fatalf("skipped stage moves = %q, want none", FormatMoves(skipped.Moves))
	}
	wantSkipped := []string{"Skipped · already satisfied"}
	if !reflect.DeepEqual(skipped.Cases, wantSkipped) {
		t.Fatalf("skipped stage cases = %q, want %q", skipped.Cases, wantSkipped)
	}
}
