// A line-oriented native bridge for the independent coordinate oracle.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"github.com/ehrlich-b/cube/internal/hypercube"
	"os"
)

func main() {
	s := bufio.NewScanner(os.Stdin)
	for s.Scan() {
		var q struct {
			Size        int
			CFEN, Moves string
		}
		if err := json.Unmarshal(s.Bytes(), &q); err != nil {
			panic(err)
		}
		state, err := hypercube.Dispatch(q.Size, q.CFEN, q.Moves)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		json.NewEncoder(os.Stdout).Encode(state)
	}
}
