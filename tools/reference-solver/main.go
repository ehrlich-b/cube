// reference-solver exposes a line protocol for paired warm-process measurements.
package main

import (
	"bufio"
	"fmt"
	"os"
	"time"

	"github.com/ehrlich-b/cube/internal/cfen"
	"github.com/ehrlich-b/cube/internal/cube"
)

func main() {
	fmt.Println("READY")
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		state, err := cfen.ParseCFEN(scanner.Text())
		if err != nil {
			fail(err)
		}
		c, err := state.ToCube()
		if err != nil {
			fail(err)
		}
		started := time.Now()
		result, err := (&cube.KociembaSolver{}).Solve(c)
		elapsed := time.Since(started).Nanoseconds()
		if err != nil {
			fail(err)
		}
		fmt.Printf("%d\t%s\n", elapsed, cube.FormatMoves(result.Solution))
	}
	if err := scanner.Err(); err != nil {
		fail(err)
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
