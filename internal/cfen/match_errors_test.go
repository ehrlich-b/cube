package cfen

import (
	"fmt"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

const structuralErrorPattern = "YB|Y9/R9/B9/W9/O9/G9"

func clonePatternStickers(state *CFENState) [6][]cube.Color {
	var stickers [6][]cube.Color
	for face := range state.Faces {
		stickers[face] = append([]cube.Color(nil), state.Faces[face].Stickers...)
	}
	return stickers
}

func cloneCube(c *cube.Cube) *cube.Cube {
	cloned := cube.NewCube(c.Size)
	for face := range c.Faces {
		for row := range c.Faces[face] {
			copy(cloned.Faces[face][row], c.Faces[face][row])
		}
	}
	return cloned
}

func assertMatchCall(t *testing.T, state *CFENState, c *cube.Cube, wantMatch bool, wantError string) {
	t.Helper()
	cubeBefore := cloneCube(c)
	stickersBefore := clonePatternStickers(state)

	gotMatch, err := state.MatchesCube(c)
	if gotMatch != wantMatch {
		t.Errorf("MatchesCube match = %v, want %v", gotMatch, wantMatch)
	}
	if wantError == "" {
		if err != nil {
			t.Errorf("MatchesCube error = %v, want nil", err)
		}
	} else if err == nil || !strings.Contains(err.Error(), wantError) {
		t.Errorf("MatchesCube error = %v, want error containing %q", err, wantError)
	}
	if !cubesEqual(c, cubeBefore) {
		t.Error("MatchesCube changed input cube stickers")
	}
	for face := range state.Faces {
		got := state.Faces[face].Stickers
		want := stickersBefore[face]
		if len(got) != len(want) {
			t.Errorf("MatchesCube changed face %d pattern sticker count: got %d, want %d", face, len(got), len(want))
			continue
		}
		for i := range got {
			if got[i] != want[i] {
				t.Errorf("MatchesCube changed face %d pattern sticker %d", face, i)
			}
		}
	}
}

func freshStructuralErrorPattern(t *testing.T) *CFENState {
	t.Helper()
	state, err := ParseCFEN(structuralErrorPattern)
	if err != nil {
		t.Fatalf("ParseCFEN(%q): %v", structuralErrorPattern, err)
	}
	return state
}

func TestCFENMatchStructuralErrors(t *testing.T) {
	t.Run("dimension mismatch", func(t *testing.T) {
		state := freshStructuralErrorPattern(t)
		assertMatchCall(t, state, cube.NewCube(2), false, "cube dimension 2 doesn't match CFEN dimension 3")
	})

	t.Run("invalid orientation", func(t *testing.T) {
		state := freshStructuralErrorPattern(t)
		state.Orientation = CFENOrientation{Up: cube.Yellow, Front: cube.Yellow}
		assertMatchCall(t, state, cube.NewCube(3), false, "adjacent real Up and Front colors")
	})

	for face := 0; face < 6; face++ {
		face := face
		t.Run(fmt.Sprintf("face %d sticker count", face), func(t *testing.T) {
			state := freshStructuralErrorPattern(t)
			state.Faces[face].Stickers = state.Faces[face].Stickers[:8]
			assertMatchCall(t, state, cube.NewCube(3), false, fmt.Sprintf("face %d sticker count mismatch", face))
		})
	}

	t.Run("concrete mismatch and wildcard", func(t *testing.T) {
		state := freshStructuralErrorPattern(t)
		state.Faces[0].Stickers[0] = cube.Red
		c := cube.NewCube(3)
		assertMatchCall(t, state, c, false, "")

		state.Faces[0].Stickers[0] = cube.Grey
		assertMatchCall(t, state, c, true, "")
	})
}
