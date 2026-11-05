// Package solver exposes the complete 3x3 solver for concrete CFEN states.
package solver

import (
	"fmt"
	"strings"

	"github.com/ehrlich-b/cube/internal/cfen"
	"github.com/ehrlich-b/cube/internal/cube"
)

// Result contains standard move notation and the resulting canonical YB CFEN.
type Result struct {
	Solution  string
	FinalCFEN string
}

// ErrorKind identifies the stage that rejected input or failed during solving.
type ErrorKind string

const (
	InvalidCFEN     ErrorKind = "invalid_cfen"
	UnsupportedSize ErrorKind = "unsupported_size"
	InvalidState    ErrorKind = "invalid_state"
	SolveFailure    ErrorKind = "solve_failure"
)

// Error describes a failure. Kind is stable; Message provides diagnostic detail.
type Error struct {
	Kind    ErrorKind
	Message string
}

func (e *Error) Error() string                { return fmt.Sprintf("%s: %s", e.Kind, e.Message) }
func failure(kind ErrorKind, err error) error { return &Error{Kind: kind, Message: err.Error()} }

// Solve3x3 solves a concrete, physically reachable 3x3 CFEN using the default
// Kociemba search. Solution uses standard move notation and may be empty for a
// solved cube. FinalCFEN is in YB orientation. Failures are *Error values;
// inspect Kind for the stage. No deadline or cancellation guarantee is made.
func Solve3x3(input string) (Result, error) {
	if strings.Contains(input, "?") {
		return Result{}, failure(InvalidState, fmt.Errorf("wildcards are not concrete"))
	}
	state, err := cfen.ParseCFEN(input)
	if err != nil {
		return Result{}, failure(InvalidCFEN, err)
	}
	if state.Dimension != 3 {
		return Result{}, failure(UnsupportedSize, fmt.Errorf("expected 3x3, got %dx%d", state.Dimension, state.Dimension))
	}
	c, err := state.ToCube()
	if err != nil {
		return Result{}, failure(InvalidCFEN, err)
	}
	if err := cube.Validate3x3(c); err != nil {
		return Result{}, failure(InvalidState, err)
	}
	solution, err := (&cube.KociembaSolver{}).Solve(c)
	if err != nil {
		return Result{}, failure(SolveFailure, err)
	}
	if err := c.ApplyMoves(solution.Solution); err != nil {
		return Result{}, failure(SolveFailure, err)
	}
	if !c.IsSolved() {
		return Result{}, failure(SolveFailure, fmt.Errorf("solution replay did not solve cube"))
	}
	final, err := cfen.GenerateCFEN(c)
	if err != nil {
		return Result{}, failure(SolveFailure, err)
	}
	return Result{Solution: cube.FormatMoves(solution.Solution), FinalCFEN: final}, nil
}
