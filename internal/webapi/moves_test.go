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
		{"Rw Uw2 Fw' M E S x y' z2 2R 7L' 8R 20R", []string{"Rw", "Uw2", "Fw'", "M", "E", "S", "x", "y'", "z2", "2R", "7L'", "8R", "20R"}},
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

	invalid := []string{"R,U", "R2'", "21R", "Q", "R U2'", "Rw2'", "2M"}
	for _, text := range invalid {
		if moves, err := ParseMoves(text); err == nil {
			t.Errorf("ParseMoves(%q) = %v, want an error", text, moves)
		}
	}

	if _, err := ParseMoves(strings.Repeat(" ", 65537)); err == nil {
		t.Error("ParseMoves accepted input over the 65536-character limit")
	}
}

func TestParseMoves(t *testing.T) {
	tests := []struct {
		name    string
		text    string
		want    int
		wantErr bool
	}{
		{name: "empty", text: "   ", want: 0},
		{name: "face turns", text: "R U R' U'", want: 4},
		{name: "slices rotations and wide turns", text: "Rw U2 M' x", want: 4},
		{name: "comma separated", text: "R,U", wantErr: true},
		{name: "double suffix", text: "R2'", wantErr: true},
		{name: "too long", text: strings.Repeat("R ", 32769), wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			moves, err := ParseMoves(tt.text)
			if (err != nil) != tt.wantErr {
				t.Fatalf("ParseMoves(%q) error = %v, wantErr %v", tt.text, err, tt.wantErr)
			}
			if !tt.wantErr && len(moves) != tt.want {
				t.Fatalf("ParseMoves(%q) returned %d moves, want %d", tt.text, len(moves), tt.want)
			}
		})
	}
}

func TestPermutationReceipt(t *testing.T) {
	assertIdentity := func(t *testing.T, stickers []int) {
		t.Helper()
		if len(stickers) != 54 {
			t.Fatalf("got %d stickers, want 54", len(stickers))
		}
		for i, sticker := range stickers {
			if sticker != i {
				t.Fatalf("sticker %d = %d, want %d", i, sticker, i)
			}
		}
	}
	assertPermutation := func(t *testing.T, stickers []int) {
		t.Helper()
		if len(stickers) != 54 {
			t.Fatalf("got %d stickers, want 54", len(stickers))
		}
		seen := make([]bool, len(stickers))
		for i, sticker := range stickers {
			if sticker < 0 || sticker >= len(stickers) || seen[sticker] {
				t.Fatalf("sticker %d = %d is not a permutation", i, sticker)
			}
			seen[sticker] = true
		}
	}
	receipt := func(t *testing.T, text string) ([]int, string) {
		t.Helper()
		result := PermutationReceipt(text)
		stickers, ok := result["stickers"].([]int)
		if !ok {
			t.Fatalf("receipt for %q has no sticker slice", text)
		}
		errMsg, ok := result["error"].(string)
		if !ok {
			t.Fatalf("receipt for %q has no error string", text)
		}
		return stickers, errMsg
	}

	t.Run("solved", func(t *testing.T) {
		stickers, errMsg := receipt(t, "")
		if errMsg != "" {
			t.Fatalf("unexpected error: %s", errMsg)
		}
		assertIdentity(t, stickers)
	})

	t.Run("move and inverse", func(t *testing.T) {
		stickers, errMsg := receipt(t, "R R'")
		if errMsg != "" {
			t.Fatalf("unexpected error: %s", errMsg)
		}
		assertIdentity(t, stickers)
	})

	t.Run("single move permutes", func(t *testing.T) {
		stickers, errMsg := receipt(t, "R")
		if errMsg != "" {
			t.Fatalf("unexpected error: %s", errMsg)
		}
		assertPermutation(t, stickers)
		for i, sticker := range stickers {
			if sticker != i {
				return
			}
		}
		t.Fatal("R left every sticker in place")
	})

	t.Run("repeated sexy move is identity", func(t *testing.T) {
		stickers, errMsg := receipt(t, strings.Repeat("R U R' U' ", 6))
		if errMsg != "" {
			t.Fatalf("unexpected error: %s", errMsg)
		}
		assertIdentity(t, stickers)
	})

	t.Run("invalid move reports error without mutating", func(t *testing.T) {
		stickers, errMsg := receipt(t, "R X")
		if errMsg == "" {
			t.Fatal("expected an error for invalid move")
		}
		assertIdentity(t, stickers)
	})
}
