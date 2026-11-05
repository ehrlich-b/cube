package solver_test

import (
	"errors"
	"testing"

	"github.com/ehrlich-b/cube/solver"
)

func TestInvalidInputs(t *testing.T) {
	for _, tc := range []struct {
		input string
		kind  solver.ErrorKind
	}{
		{"bad", solver.InvalidCFEN},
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
