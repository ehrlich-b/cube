package cube

import (
	"math/rand"
	"strings"
	"testing"
)

func TestBigPatternAgainstBFS(t *testing.T) {
	moves, _ := ParseMoves("R U F 2R R' U' F' 2R'")
	rng := rand.New(rand.NewSource(1104))
	for i := 0; i < 20; i++ {
		n := 4 + i%2
		start := NewCube(n)
		target := start.clone()
		for j := 0; j < i%5; j++ {
			target.applyMove(moves[rng.Intn(len(moves))])
		}
		if i%2 == 0 {
			for f := range target.Faces {
				for r := range target.Faces[f] {
					for c := range target.Faces[f][r] {
						if rng.Intn(3) == 0 {
							target.Faces[f][r][c] = Grey
						}
					}
				}
			}
		}
		var want []Move
		wok := matchesStickerPattern(start, target)
		if !wok {
			want, wok = stickerPatternBFS(start, target, moves, 4)
		}
		got, ok, err := FindBigPattern(start, target, moves, 4)
		if err != nil || ok != wok || len(got) != len(want) {
			t.Fatalf("case %d: got %v %v %v; BFS %v %v", i, got, ok, err, want, wok)
		}
		start.ApplyMoves(got)
		if !matchesStickerPattern(start, target) {
			t.Fatalf("case %d: replay failed", i)
		}
	}
}

func TestBigPatternMemoryLimit(t *testing.T) {
	start, target := NewCube(4), NewCube(4)
	moves, _ := ParseMoves("R U")
	target.applyMove(moves[0])
	_, _, err := findBigPatternLimit(start, target, moves, 2, 1)
	if err == nil || !strings.Contains(err.Error(), "4 GB") {
		t.Fatalf("expected limit error, got %v", err)
	}
}
