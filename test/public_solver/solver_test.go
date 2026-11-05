package public_solver_test

import (
	"os/exec"
	"testing"

	"github.com/ehrlich-b/cube/solver"
)

func TestOutsideConsumer(t *testing.T) {
	for _, tc := range []struct{ scramble, cfen string }{
		{"R", "YB|YYBYYBYYB/RRRRRRRRR/BBWBBWBBW/WWGWWGWWG/OOOOOOOOO/YGGYGGYGG"},
		{"R U", "YB|YYYYYYBBB/YGGRRRRRR/RRRBBWBBW/WWGWWGWWG/BBWOOOOOO/OOOYGGYGG"},
	} {
		t.Run(tc.scramble, func(t *testing.T) {
			result, err := solver.Solve3x3(tc.cfen)
			if err != nil {
				t.Fatal(err)
			}
			out, err := exec.Command("python3", "replay.py", tc.scramble, tc.cfen, result.Solution, result.FinalCFEN).CombinedOutput()
			if err != nil {
				t.Fatalf("independent replay: %v: %s", err, out)
			}
			t.Logf("independent replay: %s", out)
		})
	}
	for _, input := range []string{"bad", "YB|?9/R9/B9/W9/O9/G9", "YB|Y4/R4/B4/W4/O4/G4"} {
		if _, err := solver.Solve3x3(input); err == nil {
			t.Errorf("accepted %q", input)
		}
	}
}
