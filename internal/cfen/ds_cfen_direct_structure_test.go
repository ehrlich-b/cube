package cfen

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func dsCopyStickers(stickers []cube.Color) []cube.Color {
	if stickers == nil {
		return nil
	}
	copied := make([]cube.Color, len(stickers))
	copy(copied, stickers)
	return copied
}

func dsCopyCFENState(state *CFENState) *CFENState {
	if state == nil {
		return nil
	}
	copied := &CFENState{
		Orientation: state.Orientation,
		Dimension:   state.Dimension,
	}
	for face := range state.Faces {
		copied.Faces[face] = CFENFace{
			Size:     state.Faces[face].Size,
			Stickers: dsCopyStickers(state.Faces[face].Stickers),
		}
	}
	return copied
}

func dsCopyCube(c *cube.Cube) *cube.Cube {
	if c == nil {
		return nil
	}
	copied := &cube.Cube{Size: c.Size}
	for face := range c.Faces {
		if c.Faces[face] == nil {
			continue
		}
		copied.Faces[face] = make([][]cube.Color, len(c.Faces[face]))
		for row := range c.Faces[face] {
			if c.Faces[face][row] == nil {
				continue
			}
			copied.Faces[face][row] = dsCopyStickers(c.Faces[face][row])
		}
	}
	return copied
}

func dsAsymmetricState(size int) *CFENState {
	state := &CFENState{
		Orientation: CFENOrientation{Up: cube.Yellow, Front: cube.Blue},
		Dimension:   size,
	}
	for face := 0; face < 6; face++ {
		stickers := make([]cube.Color, size*size)
		for row := 0; row < size; row++ {
			for col := 0; col < size; col++ {
				stickers[row*size+col] = cube.Color((face*5 + row*3 + col*2) % 6)
			}
		}
		state.Faces[face] = CFENFace{Stickers: stickers, Size: size}
	}
	return state
}

func dsAsymmetricCube(size int) *cube.Cube {
	c := &cube.Cube{Size: size}
	for face := 0; face < 6; face++ {
		c.Faces[face] = make([][]cube.Color, size)
		for row := 0; row < size; row++ {
			c.Faces[face][row] = make([]cube.Color, size)
			for col := 0; col < size; col++ {
				c.Faces[face][row][col] = cube.Color((face*5 + row*3 + col*2) % 6)
			}
		}
	}
	return c
}

func TestDsCFENDirectStructure(t *testing.T) {
	t.Run("nil receiver", func(t *testing.T) {
		var state *CFENState
		c, err := state.ToCube()
		if err == nil || !strings.Contains(err.Error(), "cannot be nil") {
			t.Fatalf("ToCube on nil receiver error = %v, want it to mention a nil state", err)
		}
		if c != nil {
			t.Fatalf("ToCube on nil receiver returned %#v, want nil", c)
		}
	})

	t.Run("invalid CFEN dimensions", func(t *testing.T) {
		for _, dimension := range []int{-2, 0, 1} {
			state := &CFENState{
				Orientation: CFENOrientation{Up: cube.Yellow, Front: cube.Blue},
				Dimension:   dimension,
			}
			before := dsCopyCFENState(state)

			c, err := state.ToCube()
			if err == nil || !strings.Contains(err.Error(), "dimension must be at least 2") {
				t.Fatalf("dimension %d: ToCube error = %v, want an unsupported dimension error", dimension, err)
			}
			if c != nil {
				t.Fatalf("dimension %d: ToCube returned %#v, want nil", dimension, c)
			}
			if !reflect.DeepEqual(state, before) {
				t.Fatalf("dimension %d: ToCube changed its input state", dimension)
			}
		}
	})

	t.Run("invalid CFEN face shapes", func(t *testing.T) {
		cases := []struct {
			name        string
			mutate      func(*CFENState)
			errContains string
		}{
			{"short stickers", func(s *CFENState) {
				s.Faces[2].Stickers = s.Faces[2].Stickers[:8]
			}, "stickers"},
			{"long stickers", func(s *CFENState) {
				s.Faces[4].Stickers = append(s.Faces[4].Stickers, cube.Red)
			}, "stickers"},
			{"nil stickers", func(s *CFENState) {
				s.Faces[0].Stickers = nil
			}, "stickers"},
			{"inconsistent face size", func(s *CFENState) {
				s.Faces[1].Size = 2
			}, "size"},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				state := dsAsymmetricState(3)
				tc.mutate(state)
				before := dsCopyCFENState(state)

				c, err := state.ToCube()
				if err == nil || !strings.Contains(err.Error(), tc.errContains) {
					t.Fatalf("ToCube error = %v, want an error containing %q", err, tc.errContains)
				}
				if c != nil {
					t.Fatalf("ToCube returned %#v, want nil", c)
				}
				if !reflect.DeepEqual(state, before) {
					t.Fatal("ToCube changed its input state")
				}
			})
		}
	})

	t.Run("nil cube", func(t *testing.T) {
		state, err := FromCube(nil, CFENOrientation{Up: cube.Yellow, Front: cube.Blue})
		if err == nil || !strings.Contains(err.Error(), "cube cannot be nil") {
			t.Fatalf("FromCube(nil) error = %v, want it to mention a nil cube", err)
		}
		if state != nil {
			t.Fatalf("FromCube(nil) returned %#v, want nil", state)
		}
	})

	t.Run("invalid cube dimensions", func(t *testing.T) {
		for _, size := range []int{-1, 0, 1} {
			c := &cube.Cube{Size: size}
			before := dsCopyCube(c)

			state, err := FromCube(c, CFENOrientation{Up: cube.Yellow, Front: cube.Blue})
			if err == nil || !strings.Contains(err.Error(), "at least 2") {
				t.Fatalf("size %d: FromCube error = %v, want an unsupported size error", size, err)
			}
			if state != nil {
				t.Fatalf("size %d: FromCube returned %#v, want nil", size, state)
			}
			if !reflect.DeepEqual(c, before) {
				t.Fatalf("size %d: FromCube changed its input cube", size)
			}
		}
	})

	t.Run("ragged cube grids", func(t *testing.T) {
		cases := []struct {
			name   string
			mutate func(*cube.Cube)
		}{
			{"nil face", func(c *cube.Cube) {
				c.Faces[3] = nil
			}},
			{"short face", func(c *cube.Cube) {
				c.Faces[2] = c.Faces[2][:2]
			}},
			{"nil row", func(c *cube.Cube) {
				c.Faces[4][1] = nil
			}},
			{"short row", func(c *cube.Cube) {
				c.Faces[5][0] = c.Faces[5][0][:2]
			}},
			{"long row", func(c *cube.Cube) {
				c.Faces[0][2] = append(c.Faces[0][2], cube.Red)
			}},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				c := dsAsymmetricCube(3)
				tc.mutate(c)
				before := dsCopyCube(c)

				state, err := FromCube(c, CFENOrientation{Up: cube.Yellow, Front: cube.Blue})
				if err == nil {
					t.Fatal("FromCube: expected a grid shape error, got nil")
				}
				if state != nil {
					t.Fatalf("FromCube returned %#v, want nil", state)
				}
				text, err := GenerateCFEN(c)
				if err == nil || text != "" {
					t.Fatalf("GenerateCFEN returned %q, %v, want an empty string and grid shape error", text, err)
				}
				_, err = FromCube(c, CFENOrientation{Up: cube.White, Front: cube.Green})
				if err == nil {
					t.Fatal("FromCube with rotated orientation: expected a grid shape error, got nil")
				}
				if !reflect.DeepEqual(c, before) {
					t.Fatal("FromCube changed its input cube")
				}
			})
		}
	})

	t.Run("wildcards survive direct round-trip", func(t *testing.T) {
		state := dsAsymmetricState(3)
		state.Faces[0].Stickers[0] = cube.Grey
		state.Faces[3].Stickers[8] = cube.Grey
		before := dsCopyCFENState(state)

		c, err := state.ToCube()
		if err != nil {
			t.Fatalf("ToCube: %v", err)
		}
		restored, err := FromCube(c, state.Orientation)
		if err != nil {
			t.Fatalf("FromCube: %v", err)
		}
		if !reflect.DeepEqual(state, restored) {
			t.Fatal("wildcard state did not survive ToCube -> FromCube")
		}
		if !reflect.DeepEqual(state, before) {
			t.Fatal("round-trip changed the original state")
		}
	})

	t.Run("valid asymmetric round-trips", func(t *testing.T) {
		for _, size := range []int{2, 3, 20, 21} {
			size := size
			t.Run(fmt.Sprintf("%dx%d", size, size), func(t *testing.T) {
				// A directly constructed state must survive ToCube -> FromCube.
				direct := dsAsymmetricState(size)
				directBefore := dsCopyCFENState(direct)
				c, err := direct.ToCube()
				if err != nil {
					t.Fatalf("ToCube: %v", err)
				}
				if !reflect.DeepEqual(direct, directBefore) {
					t.Fatal("ToCube changed its input state")
				}
				fromCubeState, err := FromCube(c, direct.Orientation)
				if err != nil {
					t.Fatalf("FromCube: %v", err)
				}
				if !reflect.DeepEqual(direct, fromCubeState) {
					t.Fatal("direct state did not survive ToCube -> FromCube")
				}

				// The documented cube -> CFEN string -> cube path must be lossless.
				original := dsAsymmetricCube(size)
				originalBefore := dsCopyCube(original)
				state, err := FromCube(original, CFENOrientation{Up: cube.Yellow, Front: cube.Blue})
				if err != nil {
					t.Fatalf("FromCube: %v", err)
				}
				if !reflect.DeepEqual(original, originalBefore) {
					t.Fatal("FromCube changed its input cube")
				}
				text := state.String()
				parsed, err := ParseCFEN(text)
				if size*size > maxFaceStickers {
					// Direct states stay usable, but their text is over the parser's cap.
					if err == nil {
						t.Fatal("ParseCFEN accepted a face over the sticker cap")
					}
					return
				}
				if err != nil {
					t.Fatalf("ParseCFEN(%q): %v", text, err)
				}
				if !reflect.DeepEqual(state, parsed) {
					t.Fatal("cube -> CFEN string -> parsed state was not lossless")
				}
				restored, err := parsed.ToCube()
				if err != nil {
					t.Fatalf("ToCube: %v", err)
				}
				if !reflect.DeepEqual(original, restored) {
					t.Fatal("cube -> CFEN string -> cube was not lossless")
				}
			})
		}
	})
}
