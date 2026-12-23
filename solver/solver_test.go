package solver_test

import (
	"errors"
	"testing"

	"github.com/ehrlich-b/cube/internal/cfen"
	"github.com/ehrlich-b/cube/internal/cube"
	"github.com/ehrlich-b/cube/solver"
)

func TestSolve3x3(t *testing.T) {
	c := cube.NewCube(3)
	scramble, err := cube.ParseMoves("R U F2")
	if err != nil {
		t.Fatal(err)
	}
	if err := c.ApplyMoves(scramble); err != nil {
		t.Fatal(err)
	}
	input, err := cfen.GenerateCFEN(c)
	if err != nil {
		t.Fatal(err)
	}
	result, err := solver.Solve3x3(input)
	if err != nil {
		t.Fatal(err)
	}
	moves, err := cube.ParseMoves(result.Solution)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.ApplyMoves(moves); err != nil {
		t.Fatal(err)
	}
	if !c.IsSolved() || result.FinalCFEN != "YB|Y9/R9/B9/W9/O9/G9" {
		t.Fatalf("facade returned %q and %q for %q", result.Solution, result.FinalCFEN, input)
	}
}

func TestInvalidInputs(t *testing.T) {
	for _, tc := range []struct {
		input string
		kind  solver.ErrorKind
	}{
		{"bad", solver.InvalidCFEN},
		{"WG|W401/R9/G9/Y9/O9/B9", solver.InvalidCFEN}, // Fails first if the cap is lost.
		{"WG|W9999999999/R9/G9/Y9/O9/B9", solver.InvalidCFEN},
		{"YB|?9/R9/B9/W9/O9/G9", solver.InvalidState},
		{"YB|Y4/R4/B4/W4/O4/G4", solver.UnsupportedSize},
		{"YB|Y9/R9/B9/W9/O9/B9", solver.InvalidState},
		{"YY|Y9/R9/B9/W9/O9/G9", solver.InvalidCFEN},
		{"YB|Y8B/R9/B8Y/W9/O9/G9", solver.InvalidState},
	} {
		_, err := solver.Solve3x3(tc.input)
		var e *solver.Error
		if !errors.As(err, &e) || e.Kind != tc.kind {
			t.Errorf("%q: got %v, want %s", tc.input, err, tc.kind)
		}
	}
}
