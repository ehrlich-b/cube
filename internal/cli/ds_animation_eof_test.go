package cli

import (
	"bytes"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cfen"
	"github.com/ehrlich-b/cube/internal/cube"
)

func TestDsAnimationEOF(t *testing.T) {
	alg := animationEOFAlgorithm(t)
	moves, err := cube.ParseScramble(alg.Moves)
	if err != nil {
		t.Fatal(err)
	}
	if len(moves) != 3 {
		t.Fatalf("algorithm has %d moves, want 3", len(moves))
	}

	t.Run("EOF stops before next move", func(t *testing.T) {
		var out bytes.Buffer
		// One newline satisfies the first prompt, then the second prompt hits EOF.
		err := showAlgorithmAnimatedIO(alg, false, strings.NewReader("\n"), &out)
		if !errors.Is(err, io.EOF) {
			t.Fatalf("error = %v, want wrapped io.EOF", err)
		}
		output := out.String()
		if !strings.Contains(output, "Step 2/3:") {
			t.Fatal("last completed step was not displayed")
		}
		if strings.Contains(output, "Step 3/3:") {
			t.Fatal("step after the failed prompt was applied")
		}
		if strings.Contains(output, "🎯 FINAL STATE:") {
			t.Fatal("animation reached its final state after EOF")
		}

		start, err := algorithmStart(alg)
		if err != nil {
			t.Fatal(err)
		}
		if err := start.ApplyMoves(moves[:2]); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(output, start.StringWithColor(false)) {
			t.Fatal("displayed state does not match the last applied step")
		}
	})

	t.Run("read error stops before next move", func(t *testing.T) {
		wantErr := errors.New("input failed")
		var out bytes.Buffer
		err := showAlgorithmAnimatedIO(alg, false, &dataThenErrorReader{data: "\n", err: wantErr}, &out)
		if !errors.Is(err, wantErr) {
			t.Fatalf("error = %v, want wrapped %v", err, wantErr)
		}
		output := out.String()
		if !strings.Contains(output, "Step 2/3:") {
			t.Fatal("last completed step was not displayed")
		}
		if strings.Contains(output, "Step 3/3:") {
			t.Fatal("step after the failed prompt was applied")
		}
	})

	t.Run("complete newline stream succeeds", func(t *testing.T) {
		var out bytes.Buffer
		input := strings.Repeat("\n", len(moves)-1)
		if err := showAlgorithmAnimatedIO(alg, false, strings.NewReader(input), &out); err != nil {
			t.Fatalf("complete newline stream failed: %v", err)
		}
		output := out.String()
		if !strings.Contains(output, "Step 3/3:") {
			t.Fatal("final step was not displayed")
		}
		if !strings.Contains(output, "🎯 FINAL STATE:") ||
			!strings.Contains(output, "✅ Algorithm solved its recognition state") {
			t.Fatal("complete animation did not finish")
		}
	})
}

func animationEOFAlgorithm(t *testing.T) cube.Algorithm {
	t.Helper()
	start := cube.NewCube(3)
	// The inverse of the algorithm moves makes the move sequence solve this state.
	inverse, err := cube.ParseScramble("R U' R'")
	if err != nil {
		t.Fatal(err)
	}
	if err := start.ApplyMoves(inverse); err != nil {
		t.Fatal(err)
	}
	pattern, err := cfen.GenerateCFEN(start)
	if err != nil {
		t.Fatal(err)
	}
	return cube.Algorithm{
		Name:      "animation EOF",
		Moves:     "R U R'",
		MoveCount: 3,
		Dimension: 3,
		Pattern:   pattern,
	}
}

type dataThenErrorReader struct {
	data string
	err  error
}

func (r *dataThenErrorReader) Read(p []byte) (int, error) {
	if r.data == "" {
		return 0, r.err
	}
	n := copy(p, r.data)
	r.data = r.data[n:]
	return n, nil
}
