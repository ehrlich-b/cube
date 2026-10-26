package webapi

import (
	"encoding/json"
	"os"
	"reflect"
	"strconv"
	"testing"

	"github.com/ehrlich-b/cube/internal/cfen"
	"github.com/ehrlich-b/cube/internal/cube"
)

// Compare the native engine with the independent physical geometry fixtures
// used by the browser session tests, including the entire redo branch.
func TestPortableSessionNativeFixtures(t *testing.T) {
	source, err := os.ReadFile("../../test/fixtures/explorer-sessions.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures []struct {
		Size   int
		Moves  []string
		Cursor int
		Frames []struct {
			CFEN     string
			Stickers map[string]string
		}
	}
	if err := json.Unmarshal(source, &fixtures); err != nil {
		t.Fatal(err)
	}
	for _, fixture := range fixtures {
		t.Run(strconv.Itoa(fixture.Size), func(t *testing.T) {
			current := cube.NewCube(fixture.Size)
			for index, frame := range fixture.Frames {
				if index > 0 {
					moves, err := ParseMoves(fixture.Moves[index-1])
					if err != nil {
						t.Fatal(err)
					}
					if err := current.ApplyMoves(moves); err != nil {
						t.Fatal(err)
					}
				}
				exported, err := cfen.GenerateCFEN(current)
				if err != nil || exported != frame.CFEN {
					t.Fatalf("size %d frame %d export: %s, %v", fixture.Size, index, exported, err)
				}
				imported, err := cfen.ParseCFEN(frame.CFEN)
				if err != nil {
					t.Fatal(err)
				}
				restored, err := imported.ToCube()
				if err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(current.Faces, restored.Faces) {
					t.Fatal("import changed stickers")
				}
				for face := cube.Front; face <= cube.Down; face++ {
					colors := ""
					for _, row := range current.Faces[face] {
						for _, color := range row {
							colors += color.String()
						}
					}
					if colors != frame.Stickers[face.String()] {
						t.Fatalf("size %d frame %d face %s differs", fixture.Size, index, face.String())
					}
				}
			}
			// Walk both directions through saved states as the session cursor does.
			for _, indices := range [][]int{{8, 7, 6, 5, 4, 3, 2, 1, 0}, {0, 1, 2, 3, 4, 5, 6, 7, 8}} {
				for _, index := range indices {
					saved, err := cfen.ParseCFEN(fixture.Frames[index].CFEN)
					if err != nil {
						t.Fatal(err)
					}
					restored, err := saved.ToCube()
					if err != nil {
						t.Fatal(err)
					}
					exported, err := cfen.GenerateCFEN(restored)
					if err != nil || exported != fixture.Frames[index].CFEN {
						t.Fatal("undo/redo round trip changed state")
					}
				}
			}
		})
	}
}
