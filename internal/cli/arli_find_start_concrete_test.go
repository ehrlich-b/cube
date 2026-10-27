package cli

import (
	"github.com/ehrlich-b/cube/internal/cube"
	"strings"
	"testing"
)

func TestFindStartRejectsNonConcreteStates(t *testing.T) {
	for _, tc := range []struct {
		text string
		size int
		want string
	}{
		{"YB|broken", 3, ""},
		{"YB|Y4/R4/B4/W4/O4/G4", 3, "start CFEN dimension differs"},
		{"YB|?9/R9/B9/W9/O9/G9", 3, "start state must be concrete"},
		{"YB|W9/R9/B9/W9/O9/G9", 3, ""},
		{"R INVALID", 3, ""},
		{"4R", 3, "layer"},
	} {
		got, err := findStart(tc.text, tc.size)
		if got != nil || err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("findStart(%q,%d) = %v, %v; want nil and %q error", tc.text, tc.size, got, err, tc.want)
		}
	}
	got, err := findStart("YB|Y4/R4/B4/W4/O4/G4", 2)
	if err != nil || got == nil || got.Size != 2 || !got.IsSolved() {
		t.Fatalf("solved 2x2: %v %v", got, err)
	}
	got, err = findStart("R", 3)
	if err != nil || got == nil || got.IsSolved() {
		t.Fatalf("R scramble: %v %v", got, err)
	}
	if got.Faces[cube.Right][0][0] != cube.Red {
		t.Fatal("R scramble changed its uniform Right face")
	}
}
