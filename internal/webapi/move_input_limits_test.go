package webapi

import (
	"reflect"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestWebMoveInputLimits(t *testing.T) {
	tests := []struct {
		name      string
		input     string
		wantMoves []cube.Move
		wantError string
	}{
		{
			name:      "empty input",
			input:     "",
			wantMoves: []cube.Move{},
		},
		{
			name:      "maximum whitespace input",
			input:     strings.Repeat(" ", 65536),
			wantMoves: []cube.Move{},
		},
		{
			name:  "move at maximum input length",
			input: "R" + strings.Repeat(" ", 65535),
			wantMoves: []cube.Move{{
				Face:      cube.Right,
				Clockwise: true,
			}},
		},
		{
			name:      "input over maximum length",
			input:     strings.Repeat(" ", 65537),
			wantError: "move input exceeds 65536 characters",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			moves, err := ParseMoves(tt.input)
			if tt.wantError != "" {
				if err == nil || err.Error() != tt.wantError {
					t.Fatalf("ParseMoves() error = %v, want %q", err, tt.wantError)
				}
				if moves != nil {
					t.Fatalf("ParseMoves() moves = %v, want nil", moves)
				}
				return
			}
			if err != nil {
				t.Fatalf("ParseMoves() error = %v, want nil", err)
			}
			if !reflect.DeepEqual(moves, tt.wantMoves) {
				t.Fatalf("ParseMoves() moves = %v, want %v", moves, tt.wantMoves)
			}
		})
	}

	separatorInput := "R\nU\tF2"
	moves, err := ParseMoves(separatorInput)
	if err != nil {
		t.Fatalf("ParseMoves(%q) error = %v, want nil", separatorInput, err)
	}
	wantMoves, err := cube.ParseMoves("R U F2")
	if err != nil {
		t.Fatalf("cube.ParseMoves() error = %v, want nil", err)
	}
	if !reflect.DeepEqual(moves, wantMoves) {
		t.Fatalf("ParseMoves(%q) moves = %v, want %v", separatorInput, moves, wantMoves)
	}

	invalidInput := "R U bad"
	moves, err = ParseMoves(invalidInput)
	if err == nil || !strings.Contains(err.Error(), `invalid move "bad"`) {
		t.Fatalf("ParseMoves(%q) error = %v, want an error containing %q", invalidInput, err, `invalid move "bad"`)
	}
	if moves != nil {
		t.Fatalf("ParseMoves(%q) moves = %v, want nil", invalidInput, moves)
	}

	invalidSuffixInput := "R2'"
	moves, err = ParseMoves(invalidSuffixInput)
	if err == nil {
		t.Fatalf("ParseMoves(%q) error = nil, want an error", invalidSuffixInput)
	}
	if moves != nil {
		t.Fatalf("ParseMoves(%q) moves = %v, want nil", invalidSuffixInput, moves)
	}
}
