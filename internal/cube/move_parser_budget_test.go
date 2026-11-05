package cube

import (
	"errors"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

func TestMoveParserBudgetBounds(t *testing.T) {
	right := Move{Face: Right, Clockwise: true}
	maxMoves := make([]Move, MaxParsedMoves)
	for i := range maxMoves {
		maxMoves[i] = right
	}
	for _, tt := range []struct {
		name, input string
		want        []Move
		code        string
		limit       int
	}{
		{"empty", "", []Move{}, "", 0},
		{"max whitespace bytes", strings.Repeat(" ", MaxMoveInputBytes), []Move{}, "", 0},
		{"max input bytes", "R" + strings.Repeat(" ", MaxMoveInputBytes-1), []Move{right}, "", 0},
		{"input one over", "R" + strings.Repeat(" ", MaxMoveInputBytes), nil, "input_bytes", MaxMoveInputBytes},
		{"max Unicode bytes", "R" + strings.Repeat("\u2003", (MaxMoveInputBytes-1)/3), []Move{right}, "", 0},
		{"Unicode byte one over", "R" + strings.Repeat("\u2003", (MaxMoveInputBytes-1)/3) + " ", nil, "input_bytes", MaxMoveInputBytes},
		{"max token bytes", strings.Repeat("0", MaxMoveTokenBytes-2) + "1R", []Move{right}, "", 0},
		{"token one over", strings.Repeat("0", MaxMoveTokenBytes-1) + "1R", nil, "token_bytes", MaxMoveTokenBytes},
		{"max moves", strings.Repeat("R ", MaxParsedMoves), maxMoves, "", 0},
		{"moves one over", strings.Repeat("R ", MaxParsedMoves+1), nil, "move_count", MaxParsedMoves},
		{"Unicode move count", strings.Repeat("R\u00a0", MaxParsedMoves+1), nil, "move_count", MaxParsedMoves},
		{"numeric overflow", "R " + strings.Repeat("9", MaxMoveTokenBytes-1) + "R", nil, "invalid_layer", 0},
		{"wide numeric overflow", "R " + strings.Repeat("9", MaxMoveTokenBytes-2) + "Rw", nil, "invalid_layer", 0},
		{"zero layer", "R 0R", nil, "invalid_layer", 0},
		{"zero wide depth", "R 000Rw", nil, "invalid_layer", 0},
		{"bad final token", "R U ?", nil, "invalid_notation", 0},
		{"bounded repeated suffixes", "R" + strings.Repeat("2", MaxMoveTokenBytes-1), []Move{{Face: Right, Clockwise: true, Double: true}}, "", 0},
		{"suffix one over", "R" + strings.Repeat("2", MaxMoveTokenBytes), nil, "token_bytes", MaxMoveTokenBytes},
	} {
		t.Run(tt.name, func(t *testing.T) {
			// The backwards-compatible entry point must share the same budgets.
			for _, parse := range []func(string) ([]Move, error){ParseMoves, ParseScramble} {
				got, err := parse(tt.input)
				if tt.code != "" {
					var refusal *MoveParseError
					if !errors.As(err, &refusal) || refusal.Code != tt.code || refusal.Limit != tt.limit {
						t.Fatalf("error = %v (%#v), want code %q limit %d", err, refusal, tt.code, tt.limit)
					}
					if got != nil {
						t.Fatal("refusal returned a partial scramble")
					}
					if len(err.Error()) > 256 {
						t.Fatal("refusal echoed unbounded input")
					}
					continue
				}
				if err != nil || !reflect.DeepEqual(got, tt.want) {
					t.Fatalf("got %d moves, error %v; want %d independent moves", len(got), err, len(tt.want))
				}
			}
		})
	}
}

func TestMoveParserBudgetSingleMove(t *testing.T) {
	maxInt := int(^uint(0) >> 1)
	for _, tt := range []struct {
		input string
		want  Move
		code  string
	}{
		{"R" + strings.Repeat(" ", MaxMoveInputBytes-1), Move{Face: Right, Clockwise: true}, ""},
		{"R" + strings.Repeat(" ", MaxMoveInputBytes), Move{}, "input_bytes"},
		{strings.Repeat("0", MaxMoveTokenBytes-2) + "1R", Move{Face: Right, Clockwise: true}, ""},
		{strings.Repeat("0", MaxMoveTokenBytes-1) + "1R", Move{}, "token_bytes"},
		{strconv.Itoa(maxInt) + "R", Move{Face: Right, Clockwise: true, Layer: maxInt - 1}, ""},
		{strconv.Itoa(maxInt) + "Rw", Move{Face: Right, Clockwise: true, Wide: true, WideDepth: maxInt}, ""},
		{strconv.FormatUint(uint64(maxInt)+1, 10) + "R", Move{}, "invalid_layer"},
		{strconv.FormatUint(uint64(maxInt)+1, 10) + "Rw", Move{}, "invalid_layer"},
		{"0R", Move{}, "invalid_layer"},
		{"0Rw", Move{}, "invalid_layer"},
		{"", Move{}, "invalid_notation"},
		{"''", Move{}, "invalid_notation"},
		{"2M", Move{}, "invalid_notation"},
		{"xw", Move{}, "invalid_notation"},
	} {
		t.Run(tt.input[:min(len(tt.input), 70)], func(t *testing.T) {
			got, err := ParseMove(tt.input)
			if tt.code != "" {
				var refusal *MoveParseError
				if got != (Move{}) || !errors.As(err, &refusal) || refusal.Code != tt.code {
					t.Fatalf("got %#v, %v; want zero move and code %q", got, err, tt.code)
				}
				return
			}
			if err != nil || got != tt.want {
				t.Fatalf("got %#v, %v; want %#v", got, err, tt.want)
			}
		})
	}
}

func TestMoveParserBudgetNotation(t *testing.T) {
	// Expected structs are independent of ParseMove, Move.String and the solver.
	input := "\u0085R\u00a0L'\u1680U2\u2000D\u2003F'\u2028B2\u2029Rw\u202f3Fw2\u205f2R\u300020L'\tM E' S2\nx y' z2 R2' R'' R222"
	want := []Move{
		{Face: Right, Clockwise: true}, {Face: Left}, {Face: Up, Clockwise: true, Double: true},
		{Face: Down, Clockwise: true}, {Face: Front}, {Face: Back, Clockwise: true, Double: true},
		{Face: Right, Clockwise: true, Wide: true}, {Face: Front, Clockwise: true, Wide: true, WideDepth: 3, Double: true},
		{Face: Right, Clockwise: true, Layer: 1}, {Face: Left, Layer: 19},
		{Slice: M_Slice, Clockwise: true}, {Slice: E_Slice}, {Slice: S_Slice, Clockwise: true, Double: true},
		{Rotation: X_Rotation, Clockwise: true}, {Rotation: Y_Rotation}, {Rotation: Z_Rotation, Clockwise: true, Double: true},
		{Face: Right, Double: true}, {Face: Right}, {Face: Right, Clockwise: true, Double: true},
	}
	got, err := ParseMoves(input)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("got %#v, %v; want %#v", got, err, want)
	}
}

func TestMoveParserBudgetPreflight(t *testing.T) {
	// All byte/count refusals happen before a result slice is built, even if a
	// malformed first token could otherwise hide the budget error.
	for _, input := range []string{
		"? " + strings.Repeat("R ", MaxParsedMoves),
		"? " + strings.Repeat("9", MaxMoveTokenBytes+1),
		strings.Repeat(" ", MaxMoveInputBytes+1),
	} {
		if allocations := testing.AllocsPerRun(10, func() { _, _ = ParseMoves(input) }); allocations > 8 {
			t.Fatalf("budget refusal allocated %.0f times; expected a bounded error only", allocations)
		}
	}
}
