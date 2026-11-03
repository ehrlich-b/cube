package cli

import (
	"bufio"
	"fmt"
	"io"
	"os"

	"github.com/ehrlich-b/cube/internal/cfen"
	"github.com/ehrlich-b/cube/internal/cube"
	"github.com/spf13/cobra"
)

var showAlgCmd = &cobra.Command{
	Use:   "show-alg [algorithm-name]",
	Short: "Display algorithm pattern with start state, moves, and end state",
	Long:  `Display an algorithm from the database showing the start state, algorithm moves, and target state for learning purposes.`,
	Example: `  cube show-alg "Sune"
  cube show-alg "T-Perm" --animate
  cube show-alg "Cross OLL" --color`,
	Args: cobra.ExactArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		algorithmName := args[0]
		color, _ := cmd.Flags().GetBool("color")
		animate, _ := cmd.Flags().GetBool("animate")

		// Find algorithm in database
		results := cube.LookupAlgorithm(algorithmName)
		if len(results) == 0 {
			return fmt.Errorf("algorithm '%s' not found in database", algorithmName)
		}

		// Use first match
		alg := results[0]

		// Check if algorithm has pattern
		if alg.Pattern == "" {
			return fmt.Errorf("algorithm '%s' does not have pattern for visualization", alg.Name)
		}

		// Display algorithm header
		fmt.Printf("=== %s (%s) ===\n", alg.Name, alg.CaseID)
		if alg.Description != "" {
			fmt.Printf("Description: %s\n", alg.Description)
		}
		fmt.Printf("Category: %s\n", alg.Category)
		fmt.Printf("Moves: %s (%d moves)\n\n", alg.Moves, alg.MoveCount)

		fmt.Printf("Pattern: %s\n\n", alg.Pattern)

		// Show algorithm execution
		if animate {
			return showAlgorithmAnimatedIO(alg, color, cmd.InOrStdin(), cmd.OutOrStdout())
		}

		// Parse and apply algorithm moves
		moves, err := cube.ParseScramble(alg.Moves)
		if err != nil {
			return fmt.Errorf("failed to parse algorithm moves: %w", err)
		}

		workingCube, err := algorithmStart(alg)
		if err != nil {
			return err
		}
		fmt.Println("START STATE:")
		fmt.Println(workingCube.StringWithColor(color))

		// Apply all moves
		if err := workingCube.ApplyMoves(moves); err != nil {
			return err
		}

		// Display final state
		fmt.Println("🎯 FINAL STATE:")
		output := workingCube.StringWithColor(color)
		fmt.Println(output)

		if !workingCube.IsSolved() {
			return fmt.Errorf("algorithm '%s' did not solve its recognition state", alg.Name)
		}
		fmt.Println("✅ Algorithm solved its recognition state")

		return nil
	},
}

func showAlgorithmAnimated(alg cube.Algorithm, color bool) error {
	return showAlgorithmAnimatedIO(alg, color, os.Stdin, os.Stdout)
}

func showAlgorithmAnimatedIO(alg cube.Algorithm, color bool, in io.Reader, out io.Writer) error {
	fmt.Fprintln(out, "🎬 ANIMATED ALGORITHM EXECUTION:")
	fmt.Fprintln(out, "Press Enter between each step...")

	// Parse moves
	moves, err := cube.ParseScramble(alg.Moves)
	if err != nil {
		return fmt.Errorf("failed to parse moves: %w", err)
	}

	workingCube, err := algorithmStart(alg)
	if err != nil {
		return err
	}
	if err := cube.ValidateMoves(moves, workingCube.Size); err != nil {
		return err
	}
	fmt.Fprintln(out, "START STATE:")
	fmt.Fprintln(out, workingCube.StringWithColor(color))

	reader := bufio.NewReader(in)

	// Show each step
	for i, move := range moves {
		fmt.Fprintf(out, "\nStep %d/%d: %s\n", i+1, len(moves), move.String())

		if err := workingCube.ApplyMove(move); err != nil {
			return err
		}

		fmt.Fprintln(out, workingCube.StringWithColor(color))

		if i < len(moves)-1 {
			fmt.Fprint(out, "Press Enter to continue...")
			if _, err := reader.ReadString('\n'); err != nil {
				return fmt.Errorf("reading animation input: %w", err)
			}
		}
	}

	fmt.Fprintln(out, "\n🎯 FINAL STATE:")
	fmt.Fprintln(out, workingCube.StringWithColor(color))
	if !workingCube.IsSolved() {
		return fmt.Errorf("algorithm '%s' did not solve its recognition state", alg.Name)
	}
	fmt.Fprintln(out, "✅ Algorithm solved its recognition state")
	return nil
}

func algorithmStart(alg cube.Algorithm) (*cube.Cube, error) {
	state, err := cfen.ParseCFEN(alg.Pattern)
	if err != nil {
		return nil, fmt.Errorf("invalid recognition pattern for '%s': %w", alg.Name, err)
	}
	if state.Dimension != alg.Dimension {
		return nil, fmt.Errorf("recognition dimension %d doesn't match algorithm dimension %d", state.Dimension, alg.Dimension)
	}
	return state.ToCube()
}

func init() {
	showAlgCmd.Flags().BoolP("color", "c", false, "Use colored output")
	showAlgCmd.Flags().Bool("animate", false, "Show step-by-step animation")
	rootCmd.AddCommand(showAlgCmd)
}
