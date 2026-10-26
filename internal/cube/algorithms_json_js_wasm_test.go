//go:build js && wasm

package cube

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestBrowserAlgorithmDatabaseParity(t *testing.T) {
	var want []Algorithm
	if err := json.Unmarshal(algorithmData, &want); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(AlgorithmDatabase, want) {
		t.Fatal("browser database differs from the native JSON decoder")
	}
}
