package cube

import "strings"

// ReductionReceipt describes the physical state at a reduction checkpoint.
// Parity fields describe the sampled 3x3 only when EdgesPaired is true.
type ReductionReceipt struct {
	CentersSolved bool `json:"centersSolved"`
	EdgesPaired   bool `json:"edgesPaired"`
	OLLParity     bool `json:"ollParity"`
	PLLParity     bool `json:"pllParity"`
	ReducedLegal  bool `json:"reducedLegal"`
}

func nxnReceipt(c *Cube) *ReductionReceipt {
	r := &ReductionReceipt{CentersSolved: true, EdgesPaired: true}
	n := c.Size
	home := NewCube(n)
	for f := range c.Faces {
		for row := 1; row < n-1; row++ {
			for col := 1; col < n-1; col++ {
				r.CentersSolved = r.CentersSolved && c.Faces[f][row][col] == home.Faces[f][row][col]
			}
		}
		for at := 1; at < n-1; at++ {
			r.EdgesPaired = r.EdgesPaired &&
				c.Faces[f][0][at] == c.Faces[f][0][1] &&
				c.Faces[f][n-1][at] == c.Faces[f][n-1][1] &&
				c.Faces[f][at][0] == c.Faces[f][1][0] &&
				c.Faces[f][at][n-1] == c.Faces[f][1][n-1]
		}
	}
	if r.CentersSolved && r.EdgesPaired {
		reduced := NewCube(3)
		for f := range reduced.Faces {
			for row, sourceRow := range []int{0, 1, n - 1} {
				for col, sourceCol := range []int{0, 1, n - 1} {
					reduced.Faces[f][row][col] = c.Faces[f][sourceRow][sourceCol]
				}
			}
		}
		cubies := readCubie(reduced)
		var flips uint8
		for _, flip := range cubies.eo {
			flips ^= flip
		}
		r.OLLParity = flips != 0
		cp, ep := make([]int, 8), make([]int, 12)
		for i, id := range cubies.cp {
			cp[i] = int(id)
		}
		for i, id := range cubies.ep {
			ep[i] = int(id)
		}
		r.PLLParity = permutationParity(cp) != permutationParity(ep)
		r.ReducedLegal = Validate3x3(reduced) == nil
	}
	return r
}

func nxnStage(name string, moves []Move, after *Cube) SolveStage {
	return nxnPackedStage(name, nxnOptimizeMoves(moves, after.Size), after)
}

// nxnPackedStage records moves that have already been packed for playback.
func nxnPackedStage(name string, part []Move, after *Cube) SolveStage {
	description := map[string]string{
		"Centers":      "Six center blocks in their solved color frame",
		"Edge pairing": "All twelve edge groups paired",
		"OLL parity":   "Wing orientation correction; center blocks restored",
		"PLL parity":   "Reduced edge permutation correction",
		"Final 3x3":    "Solve the reduced cube with Kociemba",
	}[strings.Split(name, " · ")[0]]
	if len(part) == 0 {
		description = "Skipped · already satisfied"
	}
	return SolveStage{Name: name, Cases: []string{description}, Moves: part, After: after.clone(), Reduction: nxnReceipt(after)}
}

func nxnSolvedStages(c *Cube, moves []Move) []SolveStage {
	if c.Size == 2 {
		return []SolveStage{{Name: "Corners", Cases: []string{"All eight corners solved"}, Moves: moves, After: finishCube(c, moves)}}
	}
	after := c.clone()
	_ = nxnApplyMoves(after, moves) // The caller already verified this solution.
	var stages []SolveStage
	for _, name := range []string{"Centers", "Edge pairing", "OLL parity", "PLL parity", "Final 3x3"} {
		stages = append(stages, nxnStage(name, moves, after))
		moves = nil
	}
	return stages
}

// nxnStageMoves joins already packed stages without erasing checkpoints.
func nxnStageMoves(stages []SolveStage) []Move {
	var moves []Move
	for _, stage := range stages {
		moves = append(moves, stage.Moves...)
	}
	return moves
}
