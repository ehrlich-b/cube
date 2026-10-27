package main

import (
	"github.com/ehrlich-b/cube/internal/cube"
	"strings"
	"testing"
)

func TestDatabaseVerifierPropagatesMoveErrors(t *testing.T) {
	three := "YB|Y9/R9/B9/W9/O9/G9"
	four := "YB|Y16/R16/B16/W16/O16/G16"
	for _, tc := range []struct {
		moves, state, want string
		size               int
	}{
		{"R 4R", three, "layer", 3},
		{"R M", four, "even", 4},
	} {
		a := cube.Algorithm{Name: "fixture", Moves: tc.moves, Dimension: tc.size}
		err := verifyAlgorithm(a, tc.state, tc.state, false)
		if err == nil || !strings.Contains(err.Error(), "applying algorithm moves:") || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("moves %q: got %v; want application error containing %q", tc.moves, err, tc.want)
		}
	}
	for _, tc := range []struct {
		text, state string
		size        int
	}{
		{"R R'", three, 3}, {"Rw Rw'", four, 4},
	} {
		if err := verifyAlgorithm(cube.Algorithm{Name: "valid", Moves: tc.text, Dimension: tc.size}, tc.state, tc.state, false); err != nil {
			t.Fatal(err)
		}
	}
	if err := verifyAlgorithm(cube.Algorithm{Moves: "INVALID"}, three, three, false); err == nil || !strings.Contains(err.Error(), "parsing algorithm moves:") {
		t.Fatalf("parser error lost: %v", err)
	}
	if err := verifyAlgorithm(cube.Algorithm{Moves: "R"}, three, three, false); err == nil || err.Error() != "verification failed" {
		t.Fatalf("nonmatching valid algorithm: %v", err)
	}
}
