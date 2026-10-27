package main

import (
	"reflect"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

// Each effect is independently enumerated in basic moves, including expanded
// repetitions and quarter turns; it is not derived from the normalized text.
func TestNormalizeContractAccepted(t *testing.T) {
	cases := []struct{ name, input, want, effect string }{
		{"prime variants", "R′ U’ F' D2′ L′2", "R' U' F' D2 L2", "R' U' F' D D L L"},
		{"wide and lowercase", "r u' Fw2 l′", "Rw Uw' Fw2 Lw'", "Rw Uw' Fw Fw Lw'"},
		{"nested repetitions", "(R (U F)^2)", "R U F U F", "R U F U F"},
		{"repeat and whitespace", "\t(R  U') \n ^3  F2\t", "R U' R U' R U' F2", "R U' R U' R U' F F"},
		{"citation cleanup", " :contentReference[oaicite:12]{index=3} R U:contentReference[oaicite:0]{index=0} ", "R U", "R U"},
		{"annotated double whitespace", " U\tU  (U2) ", "U2", "U U"},
		{"ordinary grouping", "(F (R U) R')", "F R U R'", "F R U R'"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := normalize(tc.input)
			if err != nil || got != tc.want {
				t.Fatalf("normalize(%q) = %q, %v; want %q", tc.input, got, err, tc.want)
			}
			again, err := normalize(got)
			if err != nil || again != got {
				t.Fatalf("renormalize(%q) = %q, %v", got, again, err)
			}
			actual, err := cube.ParseMoves(got)
			if err != nil {
				t.Fatal(err)
			}
			expected, err := cube.ParseMoves(tc.effect)
			if err != nil {
				t.Fatal(err)
			}
			a, b := cube.NewCube(3), cube.NewCube(3)
			a.ApplyMoves(actual)
			b.ApplyMoves(expected)
			if !reflect.DeepEqual(a.Faces, b.Faces) {
				t.Fatalf("%q has a different cube effect from %q", got, tc.effect)
			}
		})
	}
}

func TestNormalizeContractRejected(t *testing.T) {
	for _, input := range []string{
		" \t\n", ":contentReference[oaicite:1]{index=2}",
		"((R U)", "R (U))", ")R(",
		"((R U)^2 F)^2", "(R U)^1", "(R U)^0", "(R U)^10", "(R U)^-2", "(R U)2",
		"see algorithm 3", "(use T perm)", "R Q", "R2x", "R’'", "R, U",
	} {
		t.Run(input, func(t *testing.T) {
			if got, err := normalize(input); err == nil {
				t.Fatalf("normalize(%q) = %q; want rejection", input, got)
			}
		})
	}
}
