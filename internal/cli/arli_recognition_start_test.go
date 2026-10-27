package cli

import (
	"github.com/ehrlich-b/cube/internal/cube"
	"strings"
	"testing"
)

func TestAlgorithmStartErrorAndFreshState(t *testing.T) {
	for _, tc := range []struct{ pattern, want string }{
		{"invalid", "invalid recognition pattern for 'fixture'"},
		{"YB|Y4/R4/B4/W4/O4/G4", "recognition dimension 2 doesn't match algorithm dimension 3"},
	} {
		got, err := algorithmStart(cube.Algorithm{Name: "fixture", Dimension: 3, Pattern: tc.pattern})
		if got != nil || err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("pattern %q: cube=%v error=%v; want nil and %q", tc.pattern, got, err, tc.want)
		}
	}
	a := cube.Algorithm{Name: "two", Dimension: 2, Pattern: "YB|Y4/R4/B4/W4/O4/G4"}
	first, err := algorithmStart(a)
	if err != nil || first == nil || first.Size != 2 {
		t.Fatalf("valid start: %v %v", first, err)
	}
	first.Faces[cube.Front][0][0] = cube.Grey
	second, err := algorithmStart(a)
	if err != nil || second == nil || second.Size != 2 {
		t.Fatalf("second start: %v %v", second, err)
	}
	for f, color := range []cube.Color{cube.Blue, cube.Green, cube.Orange, cube.Red, cube.Yellow, cube.White} {
		for r := 0; r < 2; r++ {
			for c := 0; c < 2; c++ {
				if second.Faces[f][r][c] != color {
					t.Fatalf("second call changed face %d cell %d,%d", f, r, c)
				}
			}
		}
	}
}
