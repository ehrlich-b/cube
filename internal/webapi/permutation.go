package webapi

import (
	"fmt"
	"github.com/ehrlich-b/cube/internal/cube"
	"strings"
)

// PermutationReceipt labels every sticker uniquely, then uses the real engine.
// It is diagnostic data, not an expected permutation or a solver operation.
func PermutationReceipt(text string) map[string]any {
	c := cube.NewCube(3)
	id := 0
	for f := range c.Faces {
		for r := range c.Faces[f] {
			for col := range c.Faces[f][r] {
				c.Faces[f][r][col] = cube.Color(id)
				id++
			}
		}
	}
	var err error
	for _, token := range strings.Fields(text) {
		if !ValidMoveToken(token) {
			err = fmt.Errorf("invalid move %q", token)
			break
		}
	}
	if err == nil {
		var moves []cube.Move
		moves, err = cube.ParseMoves(text)
		if err == nil {
			err = c.ApplyMoves(moves)
		}
	}
	stickers := []int{}
	for f := range c.Faces {
		for r := range c.Faces[f] {
			for _, v := range c.Faces[f][r] {
				stickers = append(stickers, int(v))
			}
		}
	}
	result := map[string]any{"stickers": stickers, "error": ""}
	if err != nil {
		result["error"] = err.Error()
	}
	return result
}
