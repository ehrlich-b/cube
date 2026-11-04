package cube

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"os"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

// TestKociembaCurve uses the same uniform physical population as bench-kociemba.
// One process, one search worker, warm compact tables; setup is excluded.
// Each improvement is retained so budget checkpoints need no repeated searches.
func TestKociembaCurve(t *testing.T) {
	if os.Getenv("CUBE_CURVE") != "1" {
		t.Skip("set CUBE_CURVE=1 and CUBE_CURVE_JSON")
	}
	integer := func(key string, fallback int) int {
		if os.Getenv(key) == "" {
			return fallback
		}
		n, err := strconv.Atoi(os.Getenv(key))
		if err != nil || n < 0 {
			t.Fatalf("invalid %s", key)
		}
		return n
	}
	if runtime.GOMAXPROCS(0) != 1 {
		t.Fatal("curve requires GOMAXPROCS=1")
	}
	offset := integer("CUBE_CURVE_OFFSET", 0)
	count, target, budget := integer("CUBE_CURVE_CASES", 200), integer("CUBE_CURVE_TARGET", 18), integer("CUBE_CURVE_MS", 10000)
	if count < 1 || target < 1 || target > 30 || budget < 1 {
		t.Fatal("invalid curve count, target or budget")
	}
	solverTables()
	type improvement struct {
		Stage    int     `json:"stage"`
		MS       float64 `json:"ms"`
		Turns    int     `json:"turns"`
		Solution string  `json:"solution"`
	}
	type sample struct {
		Index   int           `json:"index"`
		CFEN    string        `json:"cfen"`
		MS      float64       `json:"ms"`
		Nodes   uint64        `json:"nodes"`
		Error   string        `json:"error,omitempty"`
		History []improvement `json:"history"`
	}
	rows := make([]sample, 0, count)
	rng := rand.New(rand.NewSource(2026100709))
	for i := 0; i < offset; i++ {
		uniformCubie(rng)
	}
	for i := offset; i < offset+count; i++ {
		c := cubeFromCoordinates(uniformCubie(rng))
		var faces []string
		for _, f := range []Face{Up, Right, Front, Down, Left, Back} {
			var face strings.Builder
			for _, row := range c.Faces[f] {
				for _, color := range row {
					face.WriteString(color.String())
				}
			}
			faces = append(faces, face.String())
		}
		row := sample{Index: i, CFEN: "YB|" + strings.Join(faces, "/"), History: []improvement{}}
		begun := time.Now()
		search := &kociembaSearch{softLimit: target == 20}
		search.onSolution = func(moves []Move, stage int) {
			var tokens []string
			for _, m := range moves {
				tokens = append(tokens, m.String())
			}
			row.History = append(row.History, improvement{stage, float64(time.Since(begun)) / float64(time.Millisecond), TurnCount(moves), strings.Join(tokens, " ")})
		}
		result, err := solveKociemba(c, KociembaOptions{target, time.Duration(budget) * time.Millisecond}, search)
		row.MS = float64(time.Since(begun)) / float64(time.Millisecond)
		row.Nodes = search.nodes
		if err != nil {
			row.Error = err.Error()
		} else {
			c.ApplyMoves(result.Solution)
			if !c.IsSolved() {
				t.Fatal("replay", i)
			}
		}
		rows = append(rows, row)
		if (i-offset+1)%25 == 0 {
			fmt.Printf("curve target %d: %d/%d\n", target, i-offset+1, count)
		}
	}
	report := struct {
		Seed    int64    `json:"seed"`
		Target  int      `json:"target"`
		Budget  int      `json:"budget_ms"`
		Samples []sample `json:"samples"`
	}{2026100709, target, budget, rows}
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(os.Getenv("CUBE_CURVE_JSON"), append(data, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
}
