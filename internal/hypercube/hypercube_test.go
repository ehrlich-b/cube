package hypercube

import (
	"fmt"
	"math/rand"
	"reflect"
	"testing"
)

func allMoves() []Move {
	var out []Move
	for axis := 0; axis < 4; axis++ {
		for _, sign := range []int{-1, 1} {
			for a := 0; a < 4; a++ {
				for b := a + 1; b < 4; b++ {
					if a != axis && b != axis {
						out = append(out, Move{axis, sign, a, b, 1})
					}
				}
			}
		}
	}
	return out
}
func coupled(t *testing.T, p *Puzzle) {
	t.Helper()
	dest := map[Vec]Vec{}
	for slot, id := range p.IDs {
		home, now := p.Slots[id].Position, p.Slots[slot].Position
		if old, ok := dest[home]; ok && old != now {
			t.Fatal("split piece")
		}
		dest[home] = now
	}
}
func TestGeometryAndMoves(t *testing.T) {
	for _, n := range []int{2, 3} {
		p, _ := New(n)
		home := p.Snapshot()
		wantPieces, wantStickers := 16, 64
		if n == 3 {
			wantPieces, wantStickers = 80, 216
		}
		if home.Pieces != wantPieces || len(home.IDs) != wantStickers {
			t.Fatal(home.Pieces, len(home.IDs))
		}
		for _, m := range allMoves() {
			perm, _ := p.Permutation(m)
			seen := map[int]bool{}
			cross := false
			for src, dst := range perm {
				if seen[dst] {
					t.Fatal("not bijective")
				}
				seen[dst] = true
				if p.Slots[src].Cell != p.Slots[dst].Cell {
					cross = true
				}
			}
			if !cross {
				t.Fatal("independent cells")
			}
			// Signed permutation basis has determinant +1: the swapped axes contribute -1,
			// and exactly one negated basis vector contributes the second -1.
			matrix := [4]Vec{}
			for j := 0; j < 4; j++ {
				v := Vec{}
				v[j] = 1
				matrix[j] = rotate(v, m)
			}
			determinant := 0
			for a := 0; a < 4; a++ {
				for b := 0; b < 4; b++ {
					for c := 0; c < 4; c++ {
						for d := 0; d < 4; d++ {
							idx := []int{a, b, c, d}
							unique := map[int]bool{}
							inversions := 0
							for i, x := range idx {
								unique[x] = true
								for _, y := range idx[i+1:] {
									if x > y {
										inversions++
									}
								}
							}
							if len(unique) != 4 {
								continue
							}
							term := matrix[0][a] * matrix[1][b] * matrix[2][c] * matrix[3][d]
							if inversions%2 == 1 {
								term = -term
							}
							determinant += term
						}
					}
				}
			}
			if determinant != 1 {
				t.Fatal("determinant", determinant)
			}
			p.Apply(m)
			coupled(t, p)
			inv := m
			inv.Turns = 3
			p.Apply(inv)
			if p.Snapshot().Hash != home.Hash {
				t.Fatal("inverse")
			}
			for k := 0; k < 4; k++ {
				p.Apply(m)
			}
			if p.Snapshot().Hash != home.Hash {
				t.Fatal("fourth power")
			}
			opposite := m
			opposite.Sign = -m.Sign
			p.Apply(m)
			p.Apply(opposite)
			a := p.Snapshot()
			p, _ = New(n)
			p.Apply(opposite)
			p.Apply(m)
			if !reflect.DeepEqual(a.IDs, p.IDs) {
				t.Fatal("disjoint slices")
			}
			p, _ = New(n)
		}
	}
}
func TestTenThousandSeededTraces(t *testing.T) {
	r := rand.New(rand.NewSource(0x4c0be))
	moves := allMoves()
	for trace := 0; trace < 10000; trace++ {
		p, _ := New(2 + trace%2)
		home := p.Snapshot().Hash
		seq := make([]Move, 8+r.Intn(17))
		for i := range seq {
			seq[i] = moves[r.Intn(len(moves))]
			seq[i].Turns = 1 + r.Intn(3)
			p.Apply(seq[i])
		}
		coupled(t, p)
		for i := len(seq) - 1; i >= 0; i-- {
			m := seq[i]
			m.Turns = 4 - m.Turns
			p.Apply(m)
		}
		if p.Snapshot().Hash != home {
			t.Fatal("trace", trace)
		}
	}
	t.Log("10000 seeded move/reverse traces passed")
}
func TestValidation(t *testing.T) {
	for _, text := range []string{"X+:XY", "X+:ZY", "W+:YW", "Q+:YZ", "X:YZ", "X+:YZ U"} {
		if _, e := ParseMove(text); e == nil {
			t.Fatal(text)
		}
	}
	for _, n := range []int{2, 3} {
		p, _ := New(n)
		s := p.Snapshot()
		q, e := Parse(s.CFEN)
		if e != nil || q.Snapshot().Hash != s.Hash {
			t.Fatal(e)
		}
		p.ApplyText("X+:YZ W-:XY2 Y-:XW'")
		if _, e = Parse(p.Snapshot().CFEN); e != nil {
			t.Fatal(e)
		}
		p.IDs[0] = p.IDs[1]
		if _, e = Parse(p.Snapshot().CFEN); e == nil {
			t.Fatal("accepted duplicate")
		}
	}
	if _, e := Dispatch(4, "", ""); e == nil {
		t.Fatal("size")
	}
	if _, e := Dispatch(3, "", fmt.Sprint("X+:YZ bad")); e == nil {
		t.Fatal("batch")
	}
}
