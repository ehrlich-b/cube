package cube

import (
	"fmt"
	"strings"
)

// Move parsing budgets apply to raw UTF-8 input bytes, individual token bytes,
// and parsed moves, respectively. Check them before allocating token/move slices.
const (
	MaxMoveInputBytes = 65536
	MaxMoveTokenBytes = 64
	MaxParsedMoves    = 4096
)

// MoveParseError identifies a refusal without requiring callers to match text.
// Limit is nonzero for a byte or move-count budget refusal.
type MoveParseError struct {
	// Code is input_bytes, token_bytes, move_count, invalid_layer or invalid_notation.
	Code    string
	Limit   int
	Message string
}

func (e *MoveParseError) Error() string { return e.Message }

func moveParseError(code, reason string) error {
	return &MoveParseError{Code: code, Message: reason}
}

func moveLimitError(code, unit string, limit int) error {
	measure := "bytes"
	if code == "move_count" {
		measure = "moves"
	}
	return &MoveParseError{Code: code, Limit: limit, Message: fmt.Sprintf("move %s exceeds %d %s", unit, limit, measure)}
}

// ValidateMoveInput checks work budgets without building a token or move slice.
// It uses the same Unicode whitespace separators as ParseMoves. Syntax and
// cube-size validation remain the responsibility of ParseMove and Move.Validate.
func ValidateMoveInput(sequence string) error {
	if len(sequence) > MaxMoveInputBytes {
		return moveLimitError("input_bytes", "input", MaxMoveInputBytes)
	}
	count := 0
	for token := range strings.FieldsSeq(sequence) {
		if len(token) > MaxMoveTokenBytes {
			return moveLimitError("token_bytes", "token", MaxMoveTokenBytes)
		}
		if count == MaxParsedMoves {
			return moveLimitError("move_count", "sequence", MaxParsedMoves)
		}
		count++
	}
	return nil
}
