// A line-oriented native bridge for the independent coordinate oracle.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"github.com/ehrlich-b/cube/internal/hypercube"
	"os"
)

func main() {
	s := bufio.NewScanner(os.Stdin)
	s.Buffer(make([]byte, 4096), 500000)
	for s.Scan() {
		var q struct {
			Size, Dimension int
			CFEN, Moves     string
			Op              string
			Unverified      bool
		}
		if err := json.Unmarshal(s.Bytes(), &q); err != nil {
			panic(err)
		}
		if q.Op == "solve" {
			puzzle, err := hypercube.Parse(q.CFEN)
			if err != nil {
				panic(err)
			}
			puzzle.Unverified = q.Unverified
			solution, err := hypercube.Solve(context.Background(), puzzle)
			if err != nil {
				json.NewEncoder(os.Stdout).Encode(map[string]any{"error": err.Error()})
				continue
			}
			json.NewEncoder(os.Stdout).Encode(solution)
			continue
		}
		state, err := hypercube.DispatchND(q.Dimension, q.Size, q.CFEN, q.Moves)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		json.NewEncoder(os.Stdout).Encode(state)
	}
}
