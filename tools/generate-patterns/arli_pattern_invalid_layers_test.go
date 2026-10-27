package main

import (
	"github.com/ehrlich-b/cube/internal/cfen"
	"github.com/ehrlich-b/cube/internal/cube"
	"strings"
	"testing"
)

func TestGeneratePatternRejectsInvalidLayers(t *testing.T) {
	for _, text := range []string{"4R", "4Rw", "R 4R U"} {
		got, err := generatePattern(text)
		if got != "" || err == nil || !strings.Contains(err.Error(), "invalid algorithm moves:") {
			t.Errorf("generatePattern(%q)=%q,%v; want empty and validation error", text, got, err)
		}
	}
	if got, err := generatePattern("INVALID"); got != "" || err == nil {
		t.Fatalf("malformed input: %q %v", got, err)
	}
	for _, text := range []string{"", "R", "R U F2", "M", "x U"} {
		pattern, err := generatePattern(text)
		if err != nil {
			t.Fatalf("valid %q: %v", text, err)
		}
		state, err := cfen.ParseCFEN(pattern)
		if err != nil {
			t.Fatal(err)
		}
		c, err := state.ToCube()
		if err != nil {
			t.Fatal(err)
		}
		moves, err := cube.ParseScramble(text)
		if err != nil {
			t.Fatal(err)
		}
		if err := c.ApplyMoves(moves); err != nil {
			t.Fatal(err)
		}
		got, err := cfen.GenerateCFEN(c)
		if err != nil || got != "YB|Y9/R9/B9/W9/O9/G9" {
			t.Fatalf("%q failed exact inverse replay: %s %v", text, got, err)
		}
	}
}
