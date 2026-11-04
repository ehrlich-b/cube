// Command check-p0 exposes native engine snapshots for an external geometry oracle.
package main

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/ehrlich-b/cube/internal/cfen"
	"github.com/ehrlich-b/cube/internal/cube"
	"github.com/ehrlich-b/cube/internal/webapi"
)

type request struct {
	Size  int    `json:"size"`
	CFEN  string `json:"cfen"`
	Moves string `json:"moves"`
}

func snapshot(req request) (any, error) {
	if req.Size < 2 || req.Size > 20 {
		return nil, fmt.Errorf("unsupported size")
	}
	c := cube.NewCube(req.Size)
	if req.CFEN != "" {
		s, err := cfen.ParseCFEN(req.CFEN)
		if err != nil {
			return nil, err
		}
		if s.Dimension != req.Size {
			return nil, fmt.Errorf("size mismatch")
		}
		c, err = s.ToCube()
		if err != nil {
			return nil, err
		}
	}
	moves, err := webapi.ParseMoves(req.Moves)
	if err != nil {
		return nil, err
	}
	if err = c.ApplyMoves(moves); err != nil {
		return nil, err
	}
	text, err := cfen.GenerateCFEN(c)
	if err != nil {
		return nil, err
	}
	faces := map[string][]string{}
	for f := cube.Front; f <= cube.Down; f++ {
		face := []string{}
		for _, row := range c.Faces[f] {
			for _, color := range row {
				face = append(face, color.String())
			}
		}
		faces[f.String()] = face
	}
	return map[string]any{"state": map[string]any{"size": c.Size, "cfen": text, "faces": faces, "solved": c.IsSolved()}}, nil
}

func main() {
	var requests []request
	if err := json.NewDecoder(os.Stdin).Decode(&requests); err != nil {
		panic(err)
	}
	results := []any{}
	for _, req := range requests {
		data, err := snapshot(req)
		if err != nil {
			results = append(results, map[string]any{"ok": false, "error": err.Error()})
		} else {
			results = append(results, map[string]any{"ok": true, "data": data})
		}
	}
	if err := json.NewEncoder(os.Stdout).Encode(results); err != nil {
		panic(err)
	}
}
