package cube

import (
	"math/rand"
	"testing"
	"time"
)

func TestCenterSearchAlgorithms(t *testing.T) {
	for _, tc := range []struct {
		name, sequence, alphabet string
		limit                    int
	}{
		{"U perm", "M2 U M U2 M' U M2", "M M2 M' U U2 U'", 7},
		{"H perm", "M2 U M2 U2 M2 U M2", "M M2 M' U U2 U'", 7},
		{"Z perm", "M2 U M2 U M' U2 M2 U2 M'", "M M2 M' U U2 U'", 9},
		{"sune", "R U R' U R U2 R'", "R R2 R' U U2 U'", 7},
	} {
		t.Run(tc.name, func(t *testing.T) {
			moves, _ := ParseMoves(tc.alphabet)
			scramble, _ := ParseMoves(tc.sequence)
			start := NewCube(3)
			start.ApplyMoves(scramble)
			before := start.String()
			began := time.Now()
			result, ok := FindPattern(start, NewCube(3), moves, tc.limit)
			if !ok || len(result) > tc.limit {
				t.Fatal("missing answer", FormatMoves(result))
			}
			if _, shorter := FindPattern(start, NewCube(3), moves, len(result)-1); shorter {
				t.Fatal("shorter answer exists")
			}
			elapsed := time.Since(began)
			if elapsed > 10*time.Second {
				t.Fatalf("shortestness took %v", elapsed)
			}
			if before != start.String() {
				t.Fatal("mutated input")
			}
			start.ApplyMoves(result)
			if start.String() != NewCube(3).String() {
				t.Fatal("sticker replay failed")
			}
			t.Logf("shortest=%d answer=%s search+proof=%v", len(result), FormatMoves(result), elapsed)
		})
	}
}

// Independent sticker BFS frontiers meet at radius three. Reversing the
// alphabet on the target side also supports directed, one-way alphabets.
func centerStickerRadius(start *Cube, moves []Move) map[string]int {
	type node struct {
		c     *Cube
		depth int
	}
	queue := []node{{start.clone(), 0}}
	seen := map[string]int{start.String(): 0}
	for head := 0; head < len(queue); head++ {
		n := queue[head]
		if n.depth == 3 {
			continue
		}
		for _, m := range moves {
			c := n.c.clone()
			c.ApplyMove(m)
			key := c.String()
			if _, ok := seen[key]; !ok {
				seen[key] = n.depth + 1
				queue = append(queue, node{c, n.depth + 1})
			}
		}
	}
	return seen
}

func TestCenterSearchMatchesBFSDepthSix(t *testing.T) {
	rng := rand.New(rand.NewSource(20261104))
	alphabets := []string{
		"M M2 M' U U2 U'", "E E2 E' R R2 R'", "S S2 S' U U2 U'",
		"Rw Rw2 Rw' U U2 U'", "Uw Uw2 Uw' F F2 F'", "Fw Fw2 Fw' R R2 R'",
		"M U", "Rw U", "x y R", "2R U",
	}
	for n := 0; n < 40; n++ {
		moves, _ := ParseMoves(alphabets[n%len(alphabets)])
		inverse := make([]Move, len(moves))
		for i, m := range moves {
			inverse[i] = m
			inverse[i].Clockwise = !m.Clockwise
		}
		start := NewCube(3)
		for i := 0; i < 10; i++ {
			start.ApplyMove(moves[rng.Intn(len(moves))])
		}
		target := start.clone()
		depth := 1 + n%6
		for i := 0; i < depth; i++ {
			target.ApplyMove(moves[rng.Intn(len(moves))])
		}
		a, b := centerStickerRadius(start, moves), centerStickerRadius(target, inverse)
		want := 7
		for key, da := range a {
			if db, ok := b[key]; ok {
				want = min(want, da+db)
			}
		}
		before, goalBefore := start.String(), target.String()
		got, ok := FindPattern(start, target, moves, 6)
		if !ok || len(got) != want {
			t.Fatalf("case %d %s: got %s/%v want %d", n, alphabets[n%len(alphabets)], FormatMoves(got), ok, want)
		}
		if start.String() != before || target.String() != goalBefore {
			t.Fatal("mutated input")
		}
		check := start.clone()
		check.ApplyMoves(got)
		if check.String() != target.String() {
			t.Fatal("sticker replay failed")
		}
	}
	t.Log("40 seeded random pairs agree with sticker BFS through depth six, including directed alphabets")
}

func TestCenterSearchWildcardAndUnreachable(t *testing.T) {
	rng := rand.New(rand.NewSource(20261105))
	for _, alphabet := range []string{"M M' U U'", "E E' R R'", "S S' F F'", "Rw Rw' U U'", "Uw Uw' R R'", "Fw Fw' U U'", "x y z"} {
		moves, _ := ParseMoves(alphabet)
		for n := 0; n < 6; n++ {
			start, target := NewCube(3), NewCube(3)
			for i := 0; i < 3; i++ {
				start.ApplyMove(moves[rng.Intn(len(moves))])
				target.ApplyMove(moves[rng.Intn(len(moves))])
			}
			for f := range target.Faces {
				for r := range target.Faces[f] {
					for c := range target.Faces[f][r] {
						if rng.Intn(10) < 8 {
							target.Faces[f][r][c] = Grey
						}
					}
				}
			}
			want, found := stickerPatternBFS(start, target, moves, 3)
			if matchesStickerPattern(start, target) {
				want, found = []Move{}, true
			}
			got, ok := FindPattern(start, target, moves, 3)
			if ok != found || (ok && len(got) != len(want)) {
				t.Fatal("wildcard BFS mismatch", alphabet, n, got, want)
			}
			if ok {
				start.ApplyMoves(got)
				if !matchesStickerPattern(start, target) {
					t.Fatal("wildcard replay failed")
				}
			}
		}
	}
	start, target := NewCube(3), NewCube(3)
	m, _ := ParseMove("M")
	target.ApplyMove(m)
	moves, _ := ParseMoves("E E'")
	if _, ok := FindPattern(start, target, moves, int(^uint(0)>>1)); ok {
		t.Fatal("unreachable center accepted")
	}
	for _, alphabet := range []string{"M", "Rw", "x"} {
		moves, _ := ParseMoves(alphabet)
		target := NewCube(3)
		target.ApplyMove(moves[0])
		target.ApplyMove(moves[0])
		got, ok := FindPattern(NewCube(3), target, moves, 2)
		if !ok || len(got) != 2 {
			t.Fatal("lost repeated one-way turn", alphabet, got)
		}
	}
}

func TestFaceSearchFourteenMoves(t *testing.T) {
	moves, _ := ParseMoves("R R2 R' U U2 U' F F2 F'")
	scramble, _ := ParseMoves("R U F R2 U' F2 R' U2 F' R U' F R2 U")
	start := NewCube(3)
	start.ApplyMoves(scramble)
	began := time.Now()
	result, ok := FindPattern(start, NewCube(3), moves, 14)
	elapsed := time.Since(began)
	if !ok || elapsed > 60*time.Second {
		t.Fatalf("14-move search: found=%v elapsed=%v", ok, elapsed)
	}
	start.ApplyMoves(result)
	if start.String() != NewCube(3).String() {
		t.Fatal("replay failed")
	}
	t.Logf("14-move R,U,F input: shortest=%d answer=%s time=%v", len(result), FormatMoves(result), elapsed)
}
