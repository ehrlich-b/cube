package hypercube

import (
	"context"
	"math/rand"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestSolveReachable(t *testing.T) {
	for _, n := range []int{2, 3} {
		p, _ := New(n)
		r := rand.New(rand.NewSource(4242))
		moves := allMoves(4)
		for i := 0; i < 300; i++ {
			m := moves[r.Intn(len(moves))]
			m.Turns = 1 + r.Intn(3)
			p.Apply(m)
		}
		before := p.Snapshot()
		result, err := Solve(context.Background(), p)
		if err != nil {
			t.Fatal(n, err)
		}
		t.Log(n, len(result.Moves), result.SolveMS)
		if !reflect.DeepEqual(before, p.Snapshot()) {
			t.Fatal("solver changed input")
		}
		q, _ := Parse(before.CFEN)
		for _, token := range result.Moves {
			m, e := ParseMove(token)
			if e != nil {
				t.Fatal(e)
			}
			q.Apply(m)
		}
		if !q.Snapshot().Solved {
			t.Fatal("replay")
		}
		result2, e := Solve(context.Background(), p)
		if e != nil || !reflect.DeepEqual(result.Moves, result2.Moves) {
			t.Fatal("nondeterministic", e)
		}
	}
}
func TestSolveRefusesAndCancels(t *testing.T) {
	five, _ := NewND(5, 3)
	if _, err := Solve(context.Background(), five); err == nil {
		t.Fatal("5D solver must be rejected")
	}
	p, _ := New(3)
	p.Unverified = true
	if _, e := Solve(context.Background(), p); e == nil {
		t.Fatal("unverified")
	}
	p.Unverified = false
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, e := Solve(ctx, p); e != context.Canceled {
		t.Fatal(e)
	}
}

func TestSolveSimpleAndInvalid(t *testing.T) {
	for _, n := range []int{2, 3} {
		p, _ := New(n)
		result, err := Solve(context.Background(), p)
		if err != nil || len(result.Moves) != 0 {
			t.Fatal("solved", err)
		}
		p.ApplyText("W+:XY2")
		result, err = Solve(context.Background(), p)
		if err != nil || len(result.Moves) != 1 || !result.State.Solved {
			t.Fatal("one twist", err)
		}
	}
	p, _ := New(3)
	p.IDs[13], p.IDs[40] = p.IDs[40], p.IDs[13]
	if _, err := Solve(context.Background(), p); err == nil {
		t.Fatal("moved fixed centers")
	}
	p, _ = New(3)
	p.IDs[0], p.IDs[54] = p.IDs[54], p.IDs[0]
	if _, err := Solve(context.Background(), p); err == nil {
		t.Fatal("reflected corner")
	}
	p, _ = New(3)
	t3, err := getCycles(context.Background(), p, 3)
	if err != nil {
		t.Fatal(err)
	}
	a, b := t3.frames[t3.home[0]], t3.frames[t3.home[1]]
	for i := 0; i < 3; i++ {
		p.IDs[a[i]], p.IDs[b[i]] = p.IDs[b[i]], p.IDs[a[i]]
	}
	if _, err = Solve(context.Background(), p); err == nil || !strings.Contains(err.Error(), "parity") {
		t.Fatal("uncoupled parity", err)
	}
}
func TestSolveCancellationPreservesInput(t *testing.T) {
	p, _ := New(3)
	for i := 0; i < 100; i++ {
		p.ApplyText("X+:YZ W-:XY2 Y-:XW'")
	}
	before := p.Snapshot()
	ctx, cancel := context.WithTimeout(context.Background(), time.Millisecond)
	defer cancel()
	if _, err := Solve(ctx, p); err != context.DeadlineExceeded {
		t.Fatal("deadline", err)
	}
	if !reflect.DeepEqual(before, p.Snapshot()) {
		t.Fatal("cancellation changed input")
	}
}

func TestSolveSetupCoverage(t *testing.T) {
	p, _ := New(3)
	for _, k := range []int{4, 3, 2} {
		set, err := getCycles(context.Background(), p, k)
		if err != nil {
			t.Fatal(err)
		}
		frames, pieces := len(set.frames), len(set.positions)
		orientations := frames / pieces
		want := pieces * (pieces - 1) * (pieces - 2) * orientations * orientations
		reached := 0
		for _, parent := range set.parent {
			if parent != 0 {
				reached++
			}
		}
		if reached != want {
			t.Fatalf("%d-sticker setups: %d / %d", k, reached, want)
		}
		t.Logf("%d-sticker: all %d oriented pair / third-position setups", k, reached)
	}
}
