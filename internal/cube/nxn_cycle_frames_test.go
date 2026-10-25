package cube

import "testing"

func TestNxnMoveInFrameMatchesRotationConjugation(t *testing.T) {
	const n = 4
	type frame struct {
		moves []Move
		faces [6]Face
	}
	var identity [6]Face
	for f := range identity {
		identity[f] = Face(f)
	}
	frames := []frame{{faces: identity}}
	seen := map[[6]Face]bool{identity: true}
	for head := 0; head < len(frames); head++ {
		for _, rotation := range []RotationType{X_Rotation, Y_Rotation, Z_Rotation} {
			moves := append(append([]Move(nil), frames[head].moves...), Move{Rotation: rotation, Clockwise: true})
			p := nxnPermutation(n, moves)
			var faces [6]Face
			for f := range faces {
				faces[f] = Face(p[f*n*n] / (n * n))
			}
			if !seen[faces] {
				seen[faces] = true
				frames = append(frames, frame{moves, faces})
			}
		}
	}
	if len(frames) != 24 {
		t.Fatalf("generated %d frames, want 24", len(frames))
	}
	moves := []Move{
		{Face: Right, Clockwise: true},
		{Face: Left, Clockwise: false},
		{Face: Up, Clockwise: true},
		{Face: Down, Double: true},
		{Face: Front, Clockwise: false},
		{Face: Back, Double: true},
		{Face: Right, Wide: true, WideDepth: 2},
		{Face: Up, Layer: 2},
		{Rotation: X_Rotation, Clockwise: true},
		{Rotation: Y_Rotation, Clockwise: false},
		{Rotation: Z_Rotation, Double: true},
	}
	for _, f := range frames {
		for _, move := range moves {
			transformed := nxnMoveInFrame(move, f.faces)
			sequence := append(append(append([]Move(nil), f.moves...), transformed), nxnInverse(f.moves)...)
			got := nxnPermutation(n, sequence)
			want := nxnPermutation(n, []Move{move})
			for i := range want {
				if got[i] != want[i] {
					t.Fatalf("frame %v move %s: conjugating %s moved sticker %d to %d, want %d",
						f.faces, move, transformed, i, got[i], want[i])
				}
			}
		}
	}
}

func TestNxNFramedCenterCycles(t *testing.T) {
	for _, n := range []int{4, 5} {
		tables, err := nxnTables(n)
		if err != nil {
			t.Fatal(err)
		}
		for _, orbit := range tables.centers {
			if len(orbit.frames.faces) != 24 {
				t.Fatal("center cycles need all 24 proper spatial frames")
			}
			improved := 0
			for key, parent := range orbit.parent {
				if parent < 0 {
					continue
				}
				a, b, c := key/576, key/24%24, key%24
				moves := orbit.cycleMoves(tables, a, b, c)
				if err := ValidateMoves(moves, n); err != nil {
					t.Fatal(err)
				}
				cost := orbit.cycleCost(tables, a, b, c)
				if cost != len(moves) || cost > int(orbit.costs[key]) {
					t.Fatal("framed cycle cost disagrees with its witness or grew")
				}
				if cost < int(orbit.costs[key]) {
					improved++
				}
				p := nxnPermutation(n, moves)
				for src, dst := range p {
					f, row, col := indexToCoord(src, n)
					if orbit.partners == nil && isBoundaryCell(f, row, col, n) {
						continue // Wings are free during center reduction.
					}
					want := src
					switch src {
					case orbit.positions[a]:
						want = orbit.positions[b]
					case orbit.positions[b]:
						want = orbit.positions[c]
					case orbit.positions[c]:
						want = orbit.positions[a]
					}
					if orbit.partners != nil {
						switch src {
						case orbit.partners[a]:
							want = orbit.partners[b]
						case orbit.partners[b]:
							want = orbit.partners[c]
						case orbit.partners[c]:
							want = orbit.partners[a]
						}
					}
					if dst != want {
						t.Fatalf("%dx%d cycle %d: center %d -> %d, want %d", n, n, key, src, dst, want)
					}
				}
			}
			if improved == 0 {
				t.Fatal("spatial frames did not shorten any center cycle")
			}
			t.Logf("%dx%d: %d ordered center cycles shortened", n, n, improved)
		}
	}
}
