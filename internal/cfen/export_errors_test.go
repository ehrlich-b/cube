package cfen

import (
	"reflect"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestCFENExportErrorAndCopyContract(t *testing.T) {
	t.Run("nil cube", func(t *testing.T) {
		state, err := FromCube(nil, CFENOrientation{Up: cube.Yellow, Front: cube.Blue})
		if state != nil {
			t.Fatalf("FromCube(nil) state = %#v, want nil", state)
		}
		if err == nil || !strings.Contains(err.Error(), "cube cannot be nil") {
			t.Fatalf("FromCube(nil) error = %v, want it to contain %q", err, "cube cannot be nil")
		}
	})

	t.Run("invalid orientation preserves source", func(t *testing.T) {
		source := cube.NewCube(3)
		before := copyCubeFaces(source.Faces)
		state, err := FromCube(source, CFENOrientation{Up: cube.Yellow, Front: cube.Yellow})
		if state != nil {
			t.Fatalf("FromCube with equal Up and Front colors state = %#v, want nil", state)
		}
		if err == nil || !strings.Contains(err.Error(), "adjacent real Up and Front colors") {
			t.Fatalf("FromCube with equal Up and Front colors error = %v, want it to contain %q", err, "adjacent real Up and Front colors")
		}
		if !reflect.DeepEqual(source.Faces, before) {
			t.Fatal("FromCube with invalid orientation changed source faces")
		}
	})

	for _, orientation := range []CFENOrientation{
		{Up: cube.Yellow, Front: cube.Blue},
		{Up: cube.White, Front: cube.Green},
	} {
		name := orientation.Up.String() + orientation.Front.String()
		t.Run(name+" export stickers do not alias source", func(t *testing.T) {
			source := cube.NewCube(3)
			moves, err := cube.ParseMoves("R U F2")
			if err != nil {
				t.Fatalf("parse checked scramble: %v", err)
			}
			if err := source.ApplyMoves(moves); err != nil {
				t.Fatalf("apply checked scramble: %v", err)
			}
			before := copyCubeFaces(source.Faces)

			state, err := FromCube(source, orientation)
			if err != nil {
				t.Fatalf("FromCube(%s) error = %v", name, err)
			}
			if state == nil {
				t.Fatalf("FromCube(%s) returned a nil state without error", name)
			}
			if !reflect.DeepEqual(source.Faces, before) {
				t.Fatalf("FromCube(%s) changed source faces", name)
			}

			for face := range state.Faces {
				for sticker := range state.Faces[face].Stickers {
					state.Faces[face].Stickers[sticker] = cube.Grey
				}
			}
			if !reflect.DeepEqual(source.Faces, before) {
				t.Fatalf("overwriting FromCube(%s) stickers changed source faces", name)
			}
		})
	}
}

func copyCubeFaces(faces [6][][]cube.Color) [6][][]cube.Color {
	var copied [6][][]cube.Color
	for face := range faces {
		copied[face] = make([][]cube.Color, len(faces[face]))
		for row := range faces[face] {
			copied[face][row] = append([]cube.Color(nil), faces[face][row]...)
		}
	}
	return copied
}
