package cube

import "testing"

func TestWingByteMatchesPackedLabels(t *testing.T) {
	var p, want [24]uint8
	for i := range p {
		p[i], want[i] = uint8(i), uint8(i)
	}
	// Exercise every supported label pair in every byte, including all three
	// packed words and their high bytes where arithmetic carries would escape.
	for at := range p {
		for a := uint8(0); a < 24; a++ {
			for b := uint8(0); b < 24; b++ {
				p[at], want[at] = a, b
				expected := 0
				for i := range p {
					if p[i] == want[i] {
						expected++
					}
				}
				if got := nxnWingByteMatches(nxnPackWings(p), nxnPackWings(want)); got != expected {
					t.Fatalf("byte %d labels %d/%d: got %d, want %d", at, a, b, got, expected)
				}
			}
		}
		p[at], want[at] = uint8(at), uint8(at)
	}
	for i := range p {
		p[i] = (want[i] + 1) % 24
	}
	if got := nxnWingByteMatches(nxnPackWings(p), nxnPackWings(want)); got != 0 {
		t.Fatalf("all unequal: got %d", got)
	}
}
