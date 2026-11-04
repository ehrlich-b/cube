//go:build !js || !wasm

package main

import (
	"bufio"
	"fmt"
	"os"
)

func main() {
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 4096), 1<<20)
	for scanner.Scan() {
		fmt.Println(string(execute(scanner.Bytes())))
	}
	if err := scanner.Err(); err != nil {
		panic(err)
	}
}
