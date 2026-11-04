package cube

import "testing"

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
