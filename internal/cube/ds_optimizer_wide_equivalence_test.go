package cube

import (
	"fmt"
	"reflect"
	"testing"
)

// TestDsOptimizerWideEquivalence verifies that implicit (Rw) and explicit
// (2Rw) two-layer wide turns are combined when adjacent, while distinct
// deeper turns and numbered single layers remain untouched.
func TestDsOptimizerWideEquivalence(t *testing.T) {
	suffixes := []string{"", "'", "2"}
	for _, size := range []int{3, 4, 7} {
		for _, first := range []string{"Rw", "2Rw"} {
			for _, second := range []string{"Rw", "2Rw"} {
				for _, firstSuffix := range suffixes {
					for _, secondSuffix := range suffixes {
						firstToken := first + firstSuffix
						secondToken := second + secondSuffix
						input := firstToken + " " + secondToken
						t.Run(fmt.Sprintf("size=%d/%s_%s", size, firstToken, secondToken), func(t *testing.T) {
							assertWideEquivalentPairReduces(t, size, input)
						})
					}
				}
			}
		}
	}

	for _, size := range []int{3, 4, 7} {
		for _, input := range []string{
			"Rw 3Rw",
			"2Rw 3Rw'",
			"Rw 2R",
			"2Rw 2R'",
			"Rw x 2Rw",
			"2Rw' y Rw2",
		} {
			t.Run(fmt.Sprintf("size=%d/preserve/%s", size, input), func(t *testing.T) {
				assertWideTurnsPreserved(t, size, input)
			})
		}
	}
}

func assertWideEquivalentPairReduces(t *testing.T, size int, input string) {
	t.Helper()
	original, err := ParseMoves(input)
	if err != nil {
		t.Fatal(err)
	}
	optimizedText, err := OptimizeScramble(input)
	if err != nil {
		t.Fatal(err)
	}
	optimized, err := ParseMoves(optimizedText)
	if err != nil {
		t.Fatal(err)
	}
	if len(optimized) >= len(original) {
		t.Fatalf("%dx%d equivalent wide pair was not reduced: %q -> %q (%d moves)",
			size, size, input, optimizedText, len(optimized))
	}
	assertReplaysEqualPermutation(t, size, input, original, optimizedText, optimized)
}

func assertWideTurnsPreserved(t *testing.T, size int, input string) {
	t.Helper()
	original, err := ParseMoves(input)
	if err != nil {
		t.Fatal(err)
	}
	optimizedText, err := OptimizeScramble(input)
	if err != nil {
		t.Fatal(err)
	}
	if optimizedText != input {
		t.Fatalf("%dx%d distinct turns were combined: %q -> %q", size, size, input, optimizedText)
	}
	optimized, err := ParseMoves(optimizedText)
	if err != nil {
		t.Fatal(err)
	}
	assertReplaysEqualPermutation(t, size, input, original, optimizedText, optimized)
}

func assertReplaysEqualPermutation(t *testing.T, size int, input string, original []Move, optimizedText string, optimized []Move) {
	t.Helper()
	// Independently label every sticker so any permutation difference between
	// the original and optimized replay is observable.
	want := newLabeledCube(size)
	got := newLabeledCube(size)
	if err := want.ApplyMoves(original); err != nil {
		t.Fatal(err)
	}
	if err := got.ApplyMoves(optimized); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(want.Faces, got.Faces) {
		t.Fatalf("%dx%d optimization changed sticker permutation: %q -> %q", size, size, input, optimizedText)
	}
}

func newLabeledCube(size int) *Cube {
	c := NewCube(size)
	for face := range c.Faces {
		for row := range c.Faces[face] {
			for col := range c.Faces[face][row] {
				c.Faces[face][row][col] = Color(face*size*size + row*size + col)
			}
		}
	}
	return c
}
