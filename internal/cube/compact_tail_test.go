package cube

import (
	"encoding/json"
	"math/rand"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"
)

// This uses exactly the warm benchmark's uniform population and untimed default
// search, retaining per-state timings and physical stickers for independent replay.
func TestCompactTailDistribution(t *testing.T) {
	if os.Getenv("CUBE_TAIL") != "1" {
		t.Skip("make bench-compact-tail")
	}
	solverTables()
	type sample struct {
		Index        int     `json:"index"`
		Milliseconds float64 `json:"ms"`
		Nodes        uint64  `json:"nodes"`
		Turns        int     `json:"turns"`
		CFEN         string  `json:"cfen"`
		Solution     string  `json:"solution"`
	}
	rows := make([]sample, 1000)
	r := rand.New(rand.NewSource(2026100709))
	for i := range rows {
		c := cubeFromCoordinates(uniformCubie(r))
		original := c.clone()
		search := &kociembaSearch{softLimit: true}
		begun := time.Now()
		result, err := solveKociemba(c, KociembaOptions{TargetLength: 20, TimeLimit: time.Second}, search)
		elapsed := time.Since(begun)
		if err != nil {
			t.Fatalf("state %d: %v", i, err)
		}
		if !reflect.DeepEqual(c, original) {
			t.Fatalf("state %d: input stickers changed", i)
		}
		turns := TurnCount(result.Solution)
		if turns > 20 {
			t.Fatalf("state %d: %d turns", i, turns)
		}
		if err := c.ApplyMoves(result.Solution); err != nil {
			t.Fatal(err)
		}
		if !c.IsSolved() {
			t.Fatalf("state %d: replay failed", i)
		}
		var faces []string
		for _, f := range []Face{Up, Right, Front, Down, Left, Back} {
			var face strings.Builder
			for _, row := range original.Faces[f] {
				for _, color := range row {
					face.WriteString(color.String())
				}
			}
			faces = append(faces, face.String())
		}
		var moves []string
		for _, m := range result.Solution {
			moves = append(moves, m.String())
		}
		rows[i] = sample{i, float64(elapsed) / float64(time.Millisecond), search.nodes, turns, "YB|" + strings.Join(faces, "/"), strings.Join(moves, " ")}
	}
	timings := make([]float64, len(rows))
	var mean float64
	for i, row := range rows {
		timings[i] = row.Milliseconds
		mean += row.Milliseconds / float64(len(rows))
	}
	sort.Float64s(timings)
	report := struct {
		Seed    int64    `json:"seed"`
		Mean    float64  `json:"mean_ms"`
		P99     float64  `json:"p99_ms"`
		Samples []sample `json:"samples"`
	}{2026100709, mean, timings[989], rows}
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	path := os.Getenv("CUBE_TAIL_JSON")
	if path == "" {
		path = filepath.Join("..", "..", ".scratch", "compact-tail.json")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, append(data, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
	t.Logf("1000 replayed, unchanged uniform states; mean %.3f ms, p99 %.3f ms; JSON: %s", mean, timings[989], path)
}

// These are the highest-work states in the fixed uniform population. Keep them
// in ordinary tests as well as the opt-in timing gate, including sticker equality.
func TestCompactCursorHardStates(t *testing.T) {
	r := rand.New(rand.NewSource(2026100709))
	for i := 0; i <= 758; i++ {
		state := uniformCubie(r)
		if i != 198 && i != 642 && i != 758 {
			continue
		}
		c := cubeFromCoordinates(state)
		original := c.clone()
		result, err := (&KociembaSolver{}).Solve(c)
		if err != nil {
			t.Fatalf("state %d: %v", i, err)
		}
		if !reflect.DeepEqual(c, original) {
			t.Fatalf("state %d: input changed", i)
		}
		if TurnCount(result.Solution) > 20 {
			t.Fatalf("state %d: length exceeded", i)
		}
		if err := c.ApplyMoves(result.Solution); err != nil {
			t.Fatal(err)
		}
		if !c.IsSolved() {
			t.Fatalf("state %d: physical replay failed", i)
		}
	}
}
