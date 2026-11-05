package webapi

import (
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestWebMoveParserBudgetBounds(t *testing.T) {
	right := cube.Move{Face: cube.Right, Clockwise: true}
	maxMoves := make([]cube.Move, cube.MaxParsedMoves)
	for i := range maxMoves {
		maxMoves[i] = right
	}
	for _, tt := range []struct {
		name, input string
		want        []cube.Move
		code        string
		limit       int
	}{
		{"max input", "R" + strings.Repeat(" ", cube.MaxMoveInputBytes-1), []cube.Move{right}, "", 0},
		{"input one over", "R" + strings.Repeat(" ", cube.MaxMoveInputBytes), nil, "input_bytes", cube.MaxMoveInputBytes},
		{"max Unicode bytes", "R" + strings.Repeat("\u2003", (cube.MaxMoveInputBytes-1)/3), []cube.Move{right}, "", 0},
		{"Unicode bytes one over", "R" + strings.Repeat("\u2003", (cube.MaxMoveInputBytes-1)/3) + " ", nil, "input_bytes", cube.MaxMoveInputBytes},
		{"max token fits budget but not grammar", "R" + strings.Repeat("2", cube.MaxMoveTokenBytes-1), nil, "invalid_notation", 0},
		{"token one over", "R " + strings.Repeat("9", cube.MaxMoveTokenBytes) + "R", nil, "token_bytes", cube.MaxMoveTokenBytes},
		{"max moves", strings.Repeat("R ", cube.MaxParsedMoves), maxMoves, "", 0},
		{"moves one over", strings.Repeat("R ", cube.MaxParsedMoves+1), nil, "move_count", cube.MaxParsedMoves},
		{"Unicode moves one over", strings.Repeat("R\u2003", cube.MaxParsedMoves+1), nil, "move_count", cube.MaxParsedMoves},
		{"numeric overflow", "R 9999999999999999999999999999Rw", nil, "invalid_notation", 0},
		{"zero layer", "R 0R", nil, "invalid_notation", 0},
		{"zero wide depth", "R 0Rw", nil, "invalid_notation", 0},
		{"repeated prime", "R U''", nil, "invalid_notation", 0},
		{"repeated double", "R U22", nil, "invalid_notation", 0},
		{"mixed suffixes", "R U2'", nil, "invalid_notation", 0},
		{"invalid final token", "R U bad", nil, "invalid_notation", 0},
		{"budget before grammar", "? " + strings.Repeat("R ", cube.MaxParsedMoves), nil, "move_count", cube.MaxParsedMoves},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got, err := ParseMoves(tt.input)
			if tt.code != "" {
				var refusal *cube.MoveParseError
				if got != nil || !errors.As(err, &refusal) || refusal.Code != tt.code || refusal.Limit != tt.limit {
					t.Fatalf("got %d moves, %v (%#v); want nil and code %q limit %d", len(got), err, refusal, tt.code, tt.limit)
				}
				if len(err.Error()) > 256 {
					t.Fatal("refusal echoed unbounded input")
				}
				return
			}
			if err != nil || !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("got %d moves, %v; want %d independent moves", len(got), err, len(tt.want))
			}
		})
	}
}

func TestWebMoveParserBudgetNotation(t *testing.T) {
	input := "\u0085R\u00a0L'\u1680U2\u2000D\u2003F'\u2028B2\u2029Rw\u202f3Fw2\u205f2R\u30007L'\tM E' S2\nx y' z2"
	want := []cube.Move{
		{Face: cube.Right, Clockwise: true}, {Face: cube.Left}, {Face: cube.Up, Clockwise: true, Double: true},
		{Face: cube.Down, Clockwise: true}, {Face: cube.Front}, {Face: cube.Back, Clockwise: true, Double: true},
		{Face: cube.Right, Clockwise: true, Wide: true}, {Face: cube.Front, Clockwise: true, Wide: true, WideDepth: 3, Double: true},
		{Face: cube.Right, Clockwise: true, Layer: 1}, {Face: cube.Left, Layer: 6},
		{Slice: cube.M_Slice, Clockwise: true}, {Slice: cube.E_Slice}, {Slice: cube.S_Slice, Clockwise: true, Double: true},
		{Rotation: cube.X_Rotation, Clockwise: true}, {Rotation: cube.Y_Rotation}, {Rotation: cube.Z_Rotation, Clockwise: true, Double: true},
	}
	got, err := ParseMoves(input)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("got %#v, %v; want %#v", got, err, want)
	}
}

func TestWebMoveParserBudgetNoMutation(t *testing.T) {
	for _, input := range []string{
		"R " + strings.Repeat("9", cube.MaxMoveTokenBytes+1) + "Rw",
		strings.Repeat("R ", cube.MaxParsedMoves+1),
		"R 0Rw", "R U2'",
	} {
		receipt := PermutationReceipt(input)
		if receipt["error"] == "" {
			t.Fatal("expected a refusal")
		}
		for i, sticker := range receipt["stickers"].([]int) {
			if sticker != i {
				t.Fatal("refused input mutated the cube")
			}
		}
	}
}
