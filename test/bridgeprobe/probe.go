// Command bridgeprobe exposes tagged stickers for cross-runtime differential tests.
package main

import (
	"encoding/json"
	"fmt"
	"github.com/ehrlich-b/cube/internal/cube"
)

type request struct {
	Size     int    `json:"size"`
	Moves    string `json:"moves"`
	Stickers []int  `json:"stickers"`
}

func execute(data []byte) []byte {
	var req request
	var err error
	err = json.Unmarshal(data, &req)
	if err != nil || req.Size < 2 || req.Size > 20 {
		return []byte(`{"error":"invalid request"}`)
	}
	c := cube.NewCube(req.Size)
	count := 6 * req.Size * req.Size
	if req.Stickers != nil && len(req.Stickers) != count {
		return []byte(`{"error":"invalid stickers"}`)
	}
	for i := 0; i < count; i++ {
		value := i
		if req.Stickers != nil {
			value = req.Stickers[i]
		}
		c.Faces[i/(req.Size*req.Size)][i/req.Size%req.Size][i%req.Size] = cube.Color(value)
	}
	moves, err := cube.ParseMoves(req.Moves)
	if err == nil {
		err = c.ApplyMoves(moves)
	}
	stickers := make([]int, count)
	for i := range stickers {
		stickers[i] = int(c.Faces[i/(req.Size*req.Size)][i/req.Size%req.Size][i%req.Size])
	}
	message := ""
	if err != nil {
		message = err.Error()
	}
	tokens := make([]string, len(moves))
	for i, m := range moves {
		tokens[i] = m.String()
	}
	result, e := json.Marshal(map[string]any{"stickers": stickers, "error": message, "moves": tokens})
	if e != nil {
		panic(fmt.Sprint(e))
	}
	return result
}
