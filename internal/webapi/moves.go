package webapi

import (
	"fmt"
	"strings"

	"github.com/ehrlich-b/cube/internal/cube"
)

// ParseMoves validates browser move input before any cube is mutated.
func ParseMoves(text string) ([]cube.Move, error) {
	if len(text) > 65536 {
		return nil, fmt.Errorf("move input exceeds 65536 characters")
	}
	for _, token := range strings.Fields(text) {
		if !ValidMoveToken(token) {
			return nil, fmt.Errorf("invalid move %q; separate WCA moves with spaces", token)
		}
	}
	return cube.ParseMoves(text)
}
