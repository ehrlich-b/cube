package main

import (
	"encoding/json"
	"github.com/ehrlich-b/cube/internal/webapi"
	"os"
)

func main() {
	var algorithms []string
	if err := json.NewDecoder(os.Stdin).Decode(&algorithms); err != nil {
		panic(err)
	}
	results := []map[string]any{}
	for _, algorithm := range algorithms {
		results = append(results, webapi.PermutationReceipt(algorithm))
	}
	if err := json.NewEncoder(os.Stdout).Encode(results); err != nil {
		panic(err)
	}
}
