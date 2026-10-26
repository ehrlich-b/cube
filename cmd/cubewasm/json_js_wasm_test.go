//go:build js && wasm

package main

import (
	"encoding/json"
	"reflect"
	"syscall/js"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestBrowserJSONResponseParity(t *testing.T) {
	for _, value := range []any{
		map[string]any{"ok": false, "error": "quotes \" \\ \n 日本語 <>& 😀"},
		map[string]any{"frames": []snapshot{view(cube.NewCube(3))}, "moves": []string{}, "cases": []string(nil), "stickers": []int{1, 2, 3}},
		map[string]any{"receipt": &cube.ReductionReceipt{CentersSolved: true, OLLParity: true}, "emptyReceipt": (*cube.ReductionReceipt)(nil)},
		map[string]any{"nilMap": map[string]any(nil), "nilArray": []any(nil), "nilInts": []int(nil), "nilFrames": []snapshot(nil)},
		map[string]any{"heapBytes": uint64(123456), "collections": uint32(2), "solveMs": 1.25},
	} {
		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		actual := js.Global().Get("JSON").Call("stringify", browserValue(value)).String()
		var want, got any
		if err := json.Unmarshal(encoded, &want); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal([]byte(actual), &got); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(want, got) {
			t.Fatalf("response mismatch: want %s got %s", encoded, actual)
		}
	}
}

func TestBrowserJSONRequestBoundary(t *testing.T) {
	for _, text := range []string{
		`{"op":"twist","size":3,"moves":"R U'","profile":true}`,
		`{"OP":"state","CFEN":"日本語 😀","unknown":42,"size":null}`,
		`null`,
		`{"op":"twist","moves":"R","moves":null}`,
		`{"unknown":{"nested":[1, {"text":"},\""}]},"size":3}`,
		`{"size":2,"SIZE":3}`,
		`{"ſize":3}`,
		`{"size":2147483648,"size":3,"maxDepth":-9223372036854775808,"maxDepth":1}`,
		`{"size":9223372036854775807,"size":3,"maxDepth":2147483648,"maxDepth":1}`,
	} {
		var want request
		if err := json.Unmarshal([]byte(text), &want); err != nil {
			t.Fatal(err)
		}
		got, err := browserRequest(text)
		if err != nil || got != want {
			t.Fatalf("request %s: got %+v, %v; want %+v", text, got, err, want)
		}
	}
	for _, text := range []string{`[]`, `42`, `{"size":1.5}`, `{"size":"3"}`, `{"size":9223372036854775808,"size":3}`, `{"maxDepth":-9223372036854775809,"maxDepth":1}`, `{"profile":"yes"}`, `{"op":false}`, `{"size":3.0000000000000001}`, `{"size":3e0}`, `{"size":true,"size":3}`, `{"moves":false,"moves":"R"}`} {
		if _, err := browserRequest(text); err == nil {
			t.Fatalf("accepted invalid request %s", text)
		}
	}
}
