package cube

import "testing"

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
