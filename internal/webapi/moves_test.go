package webapi

import (
	"strings"
	"testing"
)

func TestParseMovesValidatesBrowserInput(t *testing.T) {
	valid := []struct {
		text string
		want []string
	}{
		{"", []string{}},
		{"  R U R' U'  ", []string{"R", "U", "R'", "U'"}},
		{"Rw Uw2 Fw' M E S x y' z2 2R 7L'", []string{"Rw", "Uw2", "Fw'", "M", "E", "S", "x", "y'", "z2", "2R", "7L'"}},
	}
	for _, test := range valid {
		moves, err := ParseMoves(test.text)
		if err != nil {
			t.Errorf("ParseMoves(%q): %v", test.text, err)
			continue
		}
		got := make([]string, len(moves))
		for i, move := range moves {
			got[i] = move.String()
		}
		if strings.Join(got, " ") != strings.Join(test.want, " ") {
			t.Errorf("ParseMoves(%q) = %v, want %v", test.text, got, test.want)
		}
	}

	invalid := []string{"R,U", "R2'", "8R", "Q", "R U2'", "Rw2'", "2M"}
	for _, text := range invalid {
		if moves, err := ParseMoves(text); err == nil {
			t.Errorf("ParseMoves(%q) = %v, want an error", text, moves)
		}
	}

	if _, err := ParseMoves(strings.Repeat(" ", 65537)); err == nil {
		t.Error("ParseMoves accepted input over the 65536-character limit")
	}
}
