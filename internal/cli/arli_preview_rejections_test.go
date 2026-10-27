package cli

import (
	"github.com/ehrlich-b/cube/internal/cube"
	"strings"
	"testing"
)

func TestLookupPreviewRejectsInvalidMoves(t *testing.T) {
	for _, tc := range []struct {
		text string
		size int
		want string
	}{
		{"INVALID", 3, "error parsing moves"},
		{"R INVALID", 3, "error parsing moves"},
		{"4R", 3, "layer"},
		{"4Rw", 3, "depth"},
		{"M", 2, "even"},
	} {
		t.Run(tc.text, func(t *testing.T) {
			a := cube.Algorithm{Moves: tc.text, Dimension: tc.size}
			before := a
			err := previewAlgorithm(a, false)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("preview(%q,%d) = %v; want %q", tc.text, tc.size, err, tc.want)
			}
			if a.Moves != before.Moves || a.Dimension != before.Dimension {
				t.Fatal("preview mutated its input")
			}
		})
	}
}
