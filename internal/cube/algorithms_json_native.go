//go:build !js || !wasm

package cube

import "encoding/json"

func loadAlgorithmDatabase() []Algorithm {
	var db []Algorithm
	if err := json.Unmarshal(algorithmData, &db); err != nil {
		panic(err)
	}
	return db
}
