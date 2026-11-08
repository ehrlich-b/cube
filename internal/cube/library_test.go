package cube

import (
	"fmt"
	"strings"
	"testing"
)

func TestLibraryAllCases(t *testing.T) {
	cases, err := LastLayerLibrary()
	if err != nil {
		t.Fatal(err)
	}
	if len(cases) != 78 {
		t.Fatalf("got %d cases", len(cases))
	}
	seen := map[string]bool{}
	for _, c := range cases {
		t.Run(c.ID, func(t *testing.T) {
			if seen[c.ID] {
				t.Fatal("duplicate")
			}
			seen[c.ID] = true
			if err := VerifyLibraryCase(c); err != nil {
				t.Fatal(err)
			}
			// Compare the inverse's orientation/permutation directly to the physical
			// reference, independently of the algorithm-to-fixture solve check.
			reference, kind, err := standardCaseState(c.ID)
			if err != nil {
				t.Fatal(err)
			}
			want := readCubie(c.Start)
			matched := false
			for yaw := 0; yaw < 4; yaw++ {
				for auf := 0; auf < 4; auf++ {
					for end := 0; end < 4; end++ {
						fixture := cfopCube(reference)
						fixture.ApplyMoves(aufMoves(end))
						fixture.ApplyMoves(yawMoves(yaw))
						frame := NewCube(3)
						frame.ApplyMoves(inverseSequence(yawMoves(yaw)))
						fixture = relabelPattern(fixture, frame)
						fixture.ApplyMoves(aufMoves(auf))
						got := readCubie(fixture)
						if kind == "OLL" && got.co == want.co && got.eo == want.eo || kind == "PLL" && got == want {
							matched = true
						}
					}
				}
			}
			if !matched {
				t.Fatal("inverse is not the named independent physical case")
			}
			if c.Name == "" || c.Pattern == "" || c.Recognition == "" || strings.Count(c.SVG, "<rect") != 22 {
				t.Fatal("missing recognition data")
			}
			// A wrong ID, sequence or pictured state must fail, even if it is a
			// perfectly legal cube algorithm that round-trips on its own inverse.
			wrong := c
			wrong.Moves = "R U R' U'"
			if VerifyLibraryCase(wrong) == nil {
				t.Fatal("wrong sequence accepted")
			}
			wrong = c
			wrong.Start = NewCube(3)
			if VerifyLibraryCase(wrong) == nil {
				t.Fatal("wrong picture state accepted")
			}
		})
	}
	for id := range standardPLL {
		if !seen["PLL-"+id] {
			t.Fatal("missing PLL", id)
		}
	}
	for i := 1; i <= 57; i++ {
		if !seen[fmt.Sprintf("OLL-%d", i)] {
			t.Fatal("missing OLL", i)
		}
	}
	t.Log("21 PLL and 57 OLL: independent identities, inverse pictures and exact solves verified")
}

func TestLibraryRejectsSwappedLabels(t *testing.T) {
	cases, err := LastLayerLibrary()
	if err != nil {
		t.Fatal(err)
	}
	for _, pair := range [][2]string{{"PLL-T", "PLL-Jb"}, {"OLL-26", "OLL-27"}, {"OLL-5", "OLL-6"}} {
		for _, c := range cases {
			if c.ID == pair[0] {
				c.ID = pair[1]
				if VerifyLibraryCase(c) == nil {
					t.Fatal("swapped case accepted", pair)
				}
			}
		}
	}
}

func TestLibraryPictureRim(t *testing.T) {
	c := NewCube(3)
	moves, _ := ParseMoves("R U F")
	c.ApplyMoves(moves)
	svg := libraryPicture(c, "PLL")
	// Fixed geometric addresses in top view: B right at upper left, R back at
	// upper right, F left at lower left, L back at upper left side.
	colors := map[Color]string{Yellow: "#f3d45d", White: "#fffcef", Blue: "#6aa7db", Green: "#81c388", Red: "#e7604c", Orange: "#f3a44d"}
	for _, p := range []struct {
		x, y, w, h int
		f          Face
		col        int
	}{{21, 6, 22, 11, Back, 2}, {95, 21, 11, 22, Right, 2}, {21, 95, 22, 11, Front, 0}, {6, 21, 11, 22, Left, 0}} {
		want := fmt.Sprintf(`x="%d" y="%d" width="%d" height="%d" rx="2" fill="%s"`, p.x, p.y, p.w, p.h, colors[c.Faces[p.f][0][p.col]])
		if !strings.Contains(svg, want) {
			t.Fatal("wrong rim", want)
		}
	}
}
