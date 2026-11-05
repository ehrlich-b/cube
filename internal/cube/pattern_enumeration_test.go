package cube

import (
	"reflect"
	"testing"
)

func TestFindPatternsEnumeration(t *testing.T) {
	start := NewCube(3)
	scramble, _ := ParseMoves("R L")
	if err := start.ApplyMoves(scramble); err != nil {
		t.Fatal(err)
	}
	target := NewCube(3)
	for _, tc := range []struct {
		raw   bool
		count int
	}{{false, 1}, {true, 2}} {
		paths := FindPatterns(start, target, nil, 2, 0, 0, tc.raw)
		if len(paths) != tc.count {
			t.Fatalf("raw=%v: got %d paths", tc.raw, len(paths))
		}
		for _, path := range paths {
			c := start.clone()
			if err := c.ApplyMoves(path); err != nil || !matchesStickerPattern(c, target) {
				t.Fatalf("invalid path: %v", path)
			}
		}
	}
	if got := FindPatterns(start, target, nil, 2, 0, 1, true); len(got) != 1 {
		t.Fatalf("limit: %d", len(got))
	}
	moves, _ := ParseMoves("R R' L L'")
	if got := FindPatterns(start, target, moves, 2, 0, 0, true); len(got) != 2 {
		t.Fatalf("restricted: %d", len(got))
	}
	solved := NewCube(3)
	if got := FindPatterns(solved, solved, moves, 2, 2, 0, true); len(got) != 5 {
		t.Fatalf("extra: %d", len(got))
	}
}

func TestFindPatternsRejectsIncompatibleCenters(t *testing.T) {
	start := NewCube(3)
	target := NewCube(3)
	moves, _ := ParseMoves("x2")
	if err := target.ApplyMoves(moves); err != nil {
		t.Fatal(err)
	}
	if got := FindPatterns(start, target, nil, 8, 0, 1, false); len(got) != 0 {
		t.Fatalf("incompatible centers: %v", got)
	}
}

func TestFindPatternsRejectsWildcardIncompatibleCenters(t *testing.T) {
	for _, rotated := range []bool{false, true} {
		start := NewCube(3)
		if rotated {
			moves, _ := ParseMoves("x2")
			if err := start.ApplyMoves(moves); err != nil {
				t.Fatal(err)
			}
		}
		for face := range start.Faces {
			target := start.clone()
			for f := range target.Faces {
				for r := range target.Faces[f] {
					for c := range target.Faces[f][r] {
						target.Faces[f][r][c] = Grey
					}
				}
			}
			target.Faces[face][1][1] = start.Faces[(face+1)%len(start.Faces)][1][1]
			// Verify rejection before invoking the public search so a broken
			// feasibility check fails without an exhaustive depth-eight walk.
			if paths, supported := enumerateExactPatterns(start, target, nil, 8, 0, 1, false); !supported || len(paths) != 0 {
				t.Fatalf("rotated=%t face=%d: incompatible center fell back: %v, %t", rotated, face, paths, supported)
			}
			if got := FindPatterns(start, target, nil, 8, 0, 1, false); len(got) != 0 {
				t.Fatalf("rotated=%t face=%d: incompatible center: %v", rotated, face, got)
			}
			// A compatible fixed center with wildcard centers on other faces
			// must still match the empty path.
			target.Faces[face][1][1] = start.Faces[face][1][1]
			if got := FindPatterns(start, target, nil, 0, 0, 1, false); len(got) != 1 || len(got[0]) != 0 {
				t.Fatalf("rotated=%t face=%d: compatible wildcard target: %v", rotated, face, got)
			}
		}
	}
}

func TestFindPatternsOppositeLayerTurns(t *testing.T) {
	for _, tc := range []struct {
		size     int
		scramble string
		alphabet string
		want     string
	}{
		{3, "Rw L", "Rw' L'", "L' Rw'"},
		{3, "Uw Dw", "Uw' Dw'", "Uw' Dw'"},
		{4, "3Fw Bw", "3Fw' Bw'", "3Fw' Bw'"},
		{5, "2R 2L", "2R' 2L'", "2L' 2R'"},
	} {
		t.Run(tc.scramble, func(t *testing.T) {
			start, target := NewCube(tc.size), NewCube(tc.size)
			scramble, _ := ParseMoves(tc.scramble)
			moves, _ := ParseMoves(tc.alphabet)
			if err := start.ApplyMoves(scramble); err != nil {
				t.Fatal(err)
			}
			before := start.String()
			for _, raw := range []bool{false, true} {
				paths := FindPatterns(start, target, moves, 2, 0, 0, raw)
				want := 1
				if raw {
					want = 2
				}
				if len(paths) != want {
					t.Fatalf("raw=%t: got %v, want %d paths", raw, paths, want)
				}
				if !raw && FormatMoves(paths[0]) != tc.want {
					t.Fatalf("canonical path: %s, want %s", FormatMoves(paths[0]), tc.want)
				}
				for _, path := range paths {
					c := start.clone()
					if err := c.ApplyMoves(path); err != nil || !matchesStickerPattern(c, target) {
						t.Fatalf("invalid path: %v (%v)", path, err)
					}
				}
			}
			if start.String() != before {
				t.Fatal("search mutated start")
			}
		})
	}
}

func TestFindPatternsDuplicateAlphabet(t *testing.T) {
	for _, alphabet := range []string{"R' R' L' M", "R' R' L'", "Rw' 2Rw' L'", "R2 R2' L' M"} {
		t.Run(alphabet, func(t *testing.T) {
			moves, _ := ParseMoves(alphabet)
			start := NewCube(3)
			scramble := []Move{invertMove(moves[0]), {Face: Left, Clockwise: true}}
			if err := start.ApplyMoves(scramble); err != nil {
				t.Fatal(err)
			}
			for _, limit := range []int{0, 2} {
				paths := FindPatterns(start, NewCube(3), moves, 2, 0, limit, true)
				if len(paths) != 2 || FormatMoves(paths[0]) != FormatMoves([]Move{moves[0], moves[2]}) || FormatMoves(paths[1]) != FormatMoves([]Move{moves[2], moves[0]}) {
					t.Fatalf("limit=%d: duplicate or missing paths: %v", limit, paths)
				}
			}
		})
	}
}

func TestFindPatternsRejectsInvalidCompleteTargets(t *testing.T) {
	for _, kind := range []string{"flipped edge", "twisted corner", "permutation parity", "color count"} {
		t.Run(kind, func(t *testing.T) {
			state := identityCubie()
			switch kind {
			case "flipped edge":
				state.eo[0] = 1
			case "twisted corner":
				state.co[0] = 1
			case "permutation parity":
				state.ep[0], state.ep[1] = state.ep[1], state.ep[0]
			}
			invalid := cubeFromCoordinates(state)
			if kind == "color count" {
				invalid.Faces[Up][0][0] = invalid.Faces[Down][0][0]
			}
			for _, orientation := range []string{"", "x2 y"} {
				start, target := NewCube(3), invalid.clone()
				rotation, err := ParseMoves(orientation)
				if err != nil {
					t.Fatal(err)
				}
				for _, c := range []*Cube{start, target} {
					if err := c.ApplyMoves(rotation); err != nil {
						t.Fatal(err)
					}
				}
				if Validate3x3(start) != nil || Validate3x3(target) == nil {
					t.Fatal("fixture must have a valid start and an invalid target")
				}
				beforeStart, beforeTarget := start.String(), target.String()
				restricted, _ := ParseMoves("R R' U U'")
				for _, alphabet := range [][]Move{nil, restricted} {
					for _, raw := range []bool{false, true} {
						// Check dispatch first: a regression must fail immediately,
						// rather than hang in an exhaustive sticker traversal.
						paths, supported := enumerateExactPatterns(start, target, alphabet, 8, 1, 1, raw)
						if !supported || len(paths) != 0 {
							t.Fatalf("orientation=%q raw=%t: invalid target fell back: %v, %t", orientation, raw, paths, supported)
						}
						if paths := FindPatterns(start, target, alphabet, 8, 1, 1, raw); len(paths) != 0 {
							t.Fatalf("invalid target returned paths: %v", paths)
						}
					}
				}
				if start.String() != beforeStart || target.String() != beforeTarget {
					t.Fatal("search mutated its inputs")
				}
			}
		})
	}
}

func TestFindPatternsWildcardBounds(t *testing.T) {
	start, target := NewCube(3), NewCube(3)
	moves, _ := ParseMoves("R U F L D B")
	if err := start.ApplyMoves(moves); err != nil {
		t.Fatal(err)
	}
	target.Faces[Up][1][1] = Grey
	// Check dispatch at depth zero first so a broken implementation fails
	// without traversing the depth-six sticker tree.
	if _, supported := enumerateExactPatterns(start, target, nil, 0, 0, 1, false); !supported {
		t.Fatal("wildcard target lost coordinate bounds")
	}
	paths := FindPatterns(start, target, nil, 6, 0, 1, false)
	if len(paths) != 1 || FormatMoves(paths[0]) != "B' D' L' F' U' R'" {
		t.Fatalf("six-move wildcard target: %v", paths)
	}
}

func TestFindPatternsWildcardPathSets(t *testing.T) {
	restricted, _ := ParseMoves("R R' L L'")
	for _, orientation := range []string{"", "x2 y"} {
		for _, scramble := range []string{"", "R", "R L"} {
			for _, sparse := range []bool{false, true} {
				start, target := NewCube(3), NewCube(3)
				rotation, _ := ParseMoves(orientation)
				turns, _ := ParseMoves(scramble)
				start.ApplyMoves(rotation)
				target.ApplyMoves(rotation)
				start.ApplyMoves(turns)
				for f := range target.Faces {
					for r := range target.Faces[f] {
						for c := range target.Faces[f][r] {
							if sparse && f != int(Up) || r == 1 && c == 1 {
								target.Faces[f][r][c] = Grey
							}
						}
					}
				}
				beforeStart, beforeTarget := start.String(), target.String()
				for _, alphabet := range [][]Move{nil, restricted} {
					for _, raw := range []bool{false, true} {
						for _, limit := range []int{0, 1, 2} {
							// Independent sticker traversal retains repeated turns,
							// revisited states, ordering, and all near-shortest paths.
							want := enumerateStickerPaths(start, alphabet, 2, 2, limit, raw, func(c *Cube) bool {
								return matchesStickerPattern(c, target)
							})
							got := FindPatterns(start, target, alphabet, 2, 2, limit, raw)
							if !reflect.DeepEqual(got, want) {
								t.Fatalf("orientation=%q scramble=%q sparse=%t restricted=%t raw=%t limit=%d: got %v, want %v", orientation, scramble, sparse, alphabet != nil, raw, limit, got, want)
							}
						}
					}
				}
				if start.String() != beforeStart || target.String() != beforeTarget {
					t.Fatal("search mutated inputs")
				}
			}
		}
	}
}
