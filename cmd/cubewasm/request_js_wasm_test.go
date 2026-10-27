//go:build js && wasm

package main

import (
	"encoding/json"
	"syscall/js"
	"testing"
)

func TestRequestJSONCompatibility(t *testing.T) {
	cases := []struct {
		input string
		ok    bool
		size  float64
		moves int
	}{
		{`{"op":"state","size":2.0000000000000001}`, false, 0, 0},
		{`{"op":"state","size":2.0}`, false, 0, 0},
		{`{"op":"state","size":2e0}`, false, 0, 0},
		{`{"op":"state","size":false,"size":2}`, false, 0, 0},
		{`{"op":"state","size":2,"size":null}`, true, 2, 0},
		{`{"op":"state","ſize":2}`, true, 2, 0},
		{`{"op":"twist","moves":"R","moves":null}`, true, 3, 1},
	}
	for _, tc := range cases {
		t.Run(tc.input, func(t *testing.T) {
			result := invoke(js.Undefined(), []js.Value{js.ValueOf(tc.input)}).(string)
			var response struct {
				OK   bool `json:"ok"`
				Data struct {
					State struct {
						Size   float64 `json:"size"`
						Solved bool    `json:"solved"`
					} `json:"state"`
					Moves []string `json:"moves"`
				} `json:"data"`
			}
			if err := json.Unmarshal([]byte(result), &response); err != nil {
				t.Fatal(err)
			}
			if response.OK != tc.ok {
				t.Fatalf("unexpected response: %s", result)
			}
			if tc.ok && (response.Data.State.Size != tc.size || len(response.Data.Moves) != tc.moves || (tc.moves > 0 && response.Data.State.Solved)) {
				t.Fatalf("unexpected response: %s", result)
			}
		})
	}
}
