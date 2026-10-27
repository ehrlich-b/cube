package main

import (
	"fmt"
	"reflect"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

// These tables describe reflection across the left/right plane and reversal of
// each turn independently of the importer. Half turns have no handedness in
// notation, even though their internal Clockwise flag can differ.
func TestMirrorInverseContract(t *testing.T) {
	cases := []struct{ input, mirrored, inverted string }{
		{"R", "L'", "R'"}, {"R'", "L", "R"}, {"R2", "L2", "R2"},
		{"L", "R'", "L'"}, {"L'", "R", "L"}, {"L2", "R2", "L2"},
		{"U", "U'", "U'"}, {"U'", "U", "U"}, {"U2", "U2", "U2"},
		{"D", "D'", "D'"}, {"D'", "D", "D"}, {"D2", "D2", "D2"},
		{"F", "F'", "F'"}, {"F'", "F", "F"}, {"F2", "F2", "F2"},
		{"B", "B'", "B'"}, {"B'", "B", "B"}, {"B2", "B2", "B2"},
		{"M", "M", "M'"}, {"M'", "M'", "M"}, {"M2", "M2", "M2"},
		{"E", "E'", "E'"}, {"E'", "E", "E"}, {"E2", "E2", "E2"},
		{"S", "S'", "S'"}, {"S'", "S", "S"}, {"S2", "S2", "S2"},
		{"x", "x", "x'"}, {"x'", "x'", "x"}, {"x2", "x2", "x2"},
		{"y", "y'", "y'"}, {"y'", "y", "y"}, {"y2", "y2", "y2"},
		{"z", "z'", "z'"}, {"z'", "z", "z"}, {"z2", "z2", "z2"},
		{"Rw", "Lw'", "Rw'"}, {"Lw'", "Rw", "Lw"}, {"Uw2", "Uw2", "Uw2"},
		{"Dw", "Dw'", "Dw'"}, {"Fw'", "Fw", "Fw"}, {"Bw2", "Bw2", "Bw2"},
		{"3Rw", "3Lw'", "3Rw'"}, {"2Lw'", "2Rw", "2Lw"}, {"3Fw2", "3Fw2", "3Fw2"},
		{"2R", "2L'", "2R'"}, {"3L'", "3R", "3L"},
		{"R U' M x E2 3Rw F2 y z'", "L' U M x E2 3Lw' F2 y' z", "z y' F2 3Rw' E2 x' M' U R'"},
	}
	for _, tc := range cases {
		t.Run(tc.input, func(t *testing.T) {
			original, err := cube.ParseMoves(tc.input)
			if err != nil {
				t.Fatal(err)
			}
			snapshot := append([]cube.Move(nil), original...)
			mirrored := mirror(original)
			inverted := inverse(original)
			if got := cube.FormatMoves(mirrored); got != tc.mirrored {
				t.Errorf("mirror = %q, want %q", got, tc.mirrored)
			}
			if got := cube.FormatMoves(inverted); got != tc.inverted {
				t.Errorf("inverse = %q, want %q", got, tc.inverted)
			}
			if !reflect.DeepEqual(original, snapshot) {
				t.Fatal("transformation mutated caller's moves")
			}
			if got := mirror(mirrored); !reflect.DeepEqual(got, snapshot) {
				t.Errorf("mirror twice = %v, want %v", got, snapshot)
			}
			if got := inverse(inverted); !reflect.DeepEqual(got, snapshot) {
				t.Errorf("inverse twice = %v, want %v", got, snapshot)
			}
			// Returned slices must also be independent of the caller's storage.
			mirrored[0] = cube.Move{}
			inverted[0] = cube.Move{}
			if !reflect.DeepEqual(original, snapshot) {
				t.Fatal("result aliases caller's moves")
			}
		})
	}
}

func TestInverseRestoresCube(t *testing.T) {
	cases := []struct {
		size      int
		algorithm string
	}{
		{3, "R U' F2 M E' S x y2 z' Rw Lw'"},
		{4, "R U' F2 2R 3L' 3Rw x y2 z' Bw"},
		{5, "R U' F2 M E' S 2R 3L' 3Rw x y2 z' Bw"},
		{6, "R U' F2 2R 3L' 3Rw x y2 z' Bw"},
		{7, "R U' F2 M E' S 2R 3L' 3Rw x y2 z' Bw"},
	}
	for _, tc := range cases {
		t.Run(fmt.Sprintf("%dx%d", tc.size, tc.size), func(t *testing.T) {
			moves, err := cube.ParseMoves(tc.algorithm)
			if err != nil {
				t.Fatal(err)
			}
			state := cube.NewCube(tc.size)
			// Unique sticker labels detect permutations hidden by uniform face colours.
			label := 0
			for f := range state.Faces {
				for r := range state.Faces[f] {
					for c := range state.Faces[f][r] {
						state.Faces[f][r][c] = cube.Color(label)
						label++
					}
				}
			}
			want := cube.NewCube(tc.size)
			label = 0
			for f := range want.Faces {
				for r := range want.Faces[f] {
					for c := range want.Faces[f][r] {
						want.Faces[f][r][c] = cube.Color(label)
						label++
					}
				}
			}
			if err := state.ApplyMoves(moves); err != nil {
				t.Fatal(err)
			}
			if err := state.ApplyMoves(inverse(moves)); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(state.Faces, want.Faces) {
				t.Fatal("algorithm followed by inverse did not restore solved sticker positions")
			}
		})
	}
}
