package webapi

import (
	"fmt"
	"strings"

	"github.com/ehrlich-b/cube/internal/cube"
)

// ParseMoves validates browser move input before any cube is mutated.
func ParseMoves(text string) ([]cube.Move, error) {
	if err := cube.ValidateMoveInput(text); err != nil {
		return nil, err
	}
	for token := range strings.FieldsSeq(text) {
		if !ValidMoveToken(token) {
			return nil, &cube.MoveParseError{Code: "invalid_notation", Message: fmt.Sprintf("invalid move %q; separate WCA moves with spaces", token)}
		}
	}
	return cube.ParseMoves(text)
}
