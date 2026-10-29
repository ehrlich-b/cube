package webapi

import (
	"reflect"
	"sort"
	"testing"
)

func TestPermutationReceiptLabelsEveryStickerAndUsesEngine(t *testing.T) {
	identity := make([]int, 54)
	for i := range identity {
		identity[i] = i
	}

	tests := []struct {
		name         string
		moves        string
		wantIdentity bool
		wantErr      bool
	}{
		{"solved", "", true, false},
		{"canceling pair", "R R'", true, false},
		{"quarter turn", "R", false, false},
		{"advanced moves", "2Rw M x U2", false, false},
		{"invalid token", "R nope U", true, true},
		{"slice with wide modifier", "Mw", true, true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			receipt := PermutationReceipt(tt.moves)
			stickers, ok := receipt["stickers"].([]int)
			if !ok {
				t.Fatalf("stickers has type %T, want []int", receipt["stickers"])
			}
			if len(stickers) != len(identity) {
				t.Fatalf("got %d stickers, want %d", len(stickers), len(identity))
			}

			sorted := append([]int(nil), stickers...)
			sort.Ints(sorted)
			if !reflect.DeepEqual(sorted, identity) {
				t.Fatalf("stickers are not a permutation of 0..53: %v", stickers)
			}

			errorText, _ := receipt["error"].(string)
			if gotErr := errorText != ""; gotErr != tt.wantErr {
				t.Fatalf("error = %q, wantErr %v", errorText, tt.wantErr)
			}
			if gotIdentity := reflect.DeepEqual(stickers, identity); gotIdentity != tt.wantIdentity {
				t.Fatalf("identity = %v, want %v (stickers %v, error %q)", gotIdentity, tt.wantIdentity, stickers, errorText)
			}
		})
	}
}
