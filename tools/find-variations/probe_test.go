package main

import (
	"bytes"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

// Read the actual published rows, including alternatives outside the short list.
func TestF2LWays(t *testing.T) {
	data, err := os.ReadFile("../../web/library-pairs.js")
	if err != nil {
		t.Fatal(err)
	}
	var lists [][]string
	payload := bytes.TrimSuffix(bytes.TrimPrefix(data, []byte(pairHeader)), []byte(";\n"))
	if err := json.Unmarshal(payload, &lists); err != nil {
		t.Fatal(err)
	}
	if len(lists) != 41 {
		t.Fatal("expected 41 cases")
	}
	total := 0
	for i, ways := range lists {
		if len(ways) < 4 {
			t.Fatalf("F2L %d has too few choices", i+1)
		}
		for slot := range 4 {
			seen := map[string]bool{}
			var right, left bool
			for _, way := range ways {
				moves := inSlot(way, slot)
				if seen[moves] || strings.ContainsAny(moves, "xyz") {
					t.Fatal("duplicate or rotation", moves)
				}
				seen[moves] = true
				left = left || strings.Contains(moves, "L")
				right = right || strings.Contains(moves, "R")
				if err := cube.VerifyF2LWay(i+1, slot, moves); err != nil {
					t.Fatal(err)
				}
				total++
			}
			if !left || !right {
				t.Fatalf("F2L %d slot %d needs both hands", i+1, slot)
			}
			wrong := inSlot(ways[0], slot) + " R"
			if cube.VerifyF2LWay(i+1, slot, wrong) == nil {
				t.Fatal("accepted extra right turn", wrong)
			}
		}
	}
	if !bytes.Equal(data, pairData()) {
		t.Fatal("regenerate with go run ./tools/find-variations -f2l")
	}
	t.Logf("%d published solutions replayed across 41 cases and four slots, both hands, no rotations, 164 wrong ways refused", total)
}
