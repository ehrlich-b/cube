package cli

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/ehrlich-b/cube/internal/recon"
	"github.com/spf13/cobra"
)

var genSolvesCmd = &cobra.Command{
	Use:   "gen-solves",
	Short: "Write generated solves with their true steps, to test the solve reader",
	Long: `Write random scrambles and complete solves as JSON lines. Each line has the true
start, end and case of every step, taken from the solver that made it. The same
method, count and seed always write the same file.`,
	Example: `  cube gen-solves --method cfop --count 3 --seed 1223`,
	Args:    cobra.NoArgs,
	RunE: func(cmd *cobra.Command, args []string) error {
		method, _ := cmd.Flags().GetString("method")
		count, _ := cmd.Flags().GetInt("count")
		seed, _ := cmd.Flags().GetUint64("seed")
		path, _ := cmd.Flags().GetString("out")
		if path == "" {
			return recon.Generate(cmd.OutOrStdout(), method, count, seed)
		}
		if err := writeFile(path, func(out io.Writer) error { return recon.Generate(out, method, count, seed) }); err != nil {
			return err
		}
		fmt.Fprintf(cmd.OutOrStdout(), "Wrote %d %s solves to %s\n", count, method, path)
		return nil
	},
}

// writeFile replaces path only once everything has been written.
func writeFile(path string, write func(io.Writer) error) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".gen-solves-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if err := write(file); err != nil {
		file.Close()
		return err
	}
	if err := file.Chmod(0o644); err != nil {
		file.Close()
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

var reconCmd = &cobra.Command{
	Use:   "recon <scramble> <solve>",
	Short: "Name each step of a CFOP or Roux solve",
	Long: `Read a scramble and the turns that followed, and say where each step starts and
ends and which known case it began from. The rule is in docs/RECON.md. Turns no
step explains are marked "unread". If the cube is not solved at the end, a
wrong turn can leave later steps standing by luck; the reader then says which
turn may be wrong, when changing one would solve the cube.`,
	Args: cobra.ExactArgs(2),
	RunE: func(cmd *cobra.Command, args []string) error {
		reading, err := recon.ReadText(args[0], args[1])
		if err != nil {
			return err
		}
		if asJSON, _ := cmd.Flags().GetBool("json"); asJSON {
			return json.NewEncoder(cmd.OutOrStdout()).Encode(reading)
		}
		solve, err := recon.ParseSolve(args[1])
		if err != nil {
			return err
		}
		fmt.Fprint(cmd.OutOrStdout(), reading.Text(solve))
		if !reading.Solved {
			fmt.Fprintln(cmd.OutOrStdout(), "The cube is not solved at the end.")
			if reading.Caution != "" {
				fmt.Fprintln(cmd.OutOrStdout(), "CAUTION: "+reading.Caution)
			}
		}
		return nil
	},
}

func init() {
	genSolvesCmd.Flags().String("method", "cfop", "How to solve: cfop or roux")
	genSolvesCmd.Flags().Int("count", 100, "How many solves to write")
	genSolvesCmd.Flags().Uint64("seed", 1, "Random seed")
	genSolvesCmd.Flags().String("out", "", "File to write (default: standard output)")
	reconCmd.Flags().Bool("json", false, "Write the reading as JSON")
}
