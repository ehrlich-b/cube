package cube

import (
	"testing"
	"time"
)

func TestTwentyByTwentyMoveBudget(t *testing.T) {
	c := NewCube(20)
	moves, err := ParseMoves("R U F2 L' D B' Rw Uw2")
	if err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	for i := 0; i < 1000; i++ {
		if err := c.ApplyMoves(moves); err != nil {
			t.Fatal(err)
		}
	}
	elapsed := time.Since(started)
	if elapsed > 2*time.Second {
		t.Fatalf("20x20: 8000 turns exceeded 2s: %s", elapsed)
	}
	t.Logf("20x20: 8000 turns in %s", elapsed)
}
