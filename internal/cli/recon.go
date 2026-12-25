package cli

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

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

var reconCmd = newReconCommand()

func newReconCommand() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "recon (--scramble <moves> --solve <moves> | <scramble> <solve> | --file <export>)",
		Short: "Name each step of a CFOP or Roux solve",
		Long: `Read a scramble and the turns that followed, and say where each step starts and
ends and which known case it began from. The rule is in docs/RECON.md. Turns no
step explains are marked "unread". Each step shows its moves and how many turns
it took, in face turns (HTM, a slice is two) and slice turns (STM, a slice is
one; a rotation is none in either), and F2L, OLL and PLL cases link to their pages.

Colours depend on how the cube was held for the scramble, and the turns cannot
show that. Competition scrambles start with white on top and green in front:
add --hold white-green. Without it, the scramble starts like every other command
here, with yellow on top and blue in front. The output says which was used.

Solves can be pasted as people type them: rotations, wide turns (Rw or r),
slices, R2', brackets with repeats, // and /* */ comments and a timer's time
stamps. docs/RECON.md lists every form.

--file reads every solve in a timer's export: csTimer's statistics text, CSV or
backup file, or one "scramble<TAB>solution" per line. csTimer has no field for a
solution, so write it in the solve's comment (a smart cube's turns in a backup
file are read as they are). csTimer lists take --hold white-green unless told
otherwise, since their scrambles are competition scrambles.

--better adds, under each step, the site's page for the case and how many turns
its first algorithm takes, and any shorter way: a listed algorithm, turns found
by a search (--better-limit long at most, 1s unless told otherwise), and at OLL
one algorithm for the whole last layer. Each is replayed from your cube before
it is shown. With --file, --summary adds them all up. Fewer turns is not always
faster in the hand.

Brackets with a repeat count, such as (R U R' U')2, are written out, and "start"
and "end" count the turns written out. If the cube is not solved at the end, a
wrong turn can leave later steps standing by luck; the reader then says which
turn may be wrong, when changing one would solve the cube.`,
		Example: `  cube recon --hold white-green \
    "B' F R' D U' R2 F U2 L' B U D F' U' F2 D2 B F' L' B' U R' U' L2 R2" \
    "x2 R U' R B' D2 U2 U L U' L' F U' F' U Dw F' U' F y (R U' R' F' U' F) U' R' U' R (R U R2 U' R' F R U R U' F') U"
  cube recon --better --hold white-green \
    "B' F R' D U' R2 F U2 L' B U D F' U' F2 D2 B F' L' B' U R' U' L2 R2" \
    "x2 R U' R B' D2 U2 U L U' L' F U' F' U Dw F' U' F y (R U' R' F' U' F) U' R' U' R (R U R2 U' R' F R U R U' F') U"
  cube recon --json \
    --scramble "R2 F2 U2 L D' B' F D' F R2 D R2 L' D' L D' R F R2 F U' B2 U F D" \
    --solve "L B' U' L' F2 D B2 x R2 U2 R' U' R' U M2 U Rw2 U R2 F U R U' R2 F' R U R U' R' U M' U' M U M M2 U M2 U M U2 M2 U2 M"`,
		Args: cobra.MaximumNArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			cmd.SilenceErrors = true // main prints it, once
			if cmd.Flags().Changed("file") {
				return reconFile(cmd, args)
			}
			scramble, turns, err := reconInput(cmd, args)
			if err != nil {
				return err
			}
			cmd.SilenceUsage = true // a mistake in the turns needs no usage text
			hold, _ := cmd.Flags().GetString("hold")
			better, err := betterFlags(cmd)
			if err != nil {
				return err
			}
			reading, err := recon.ReadText(hold, scramble, turns)
			if err != nil {
				return err
			}
			if better.on {
				better.roux = reading.Method == "roux"
				if err := reading.Improve(better.limit); err != nil {
					return err
				}
			}
			if asJSON, _ := cmd.Flags().GetBool("json"); asJSON {
				return json.NewEncoder(cmd.OutOrStdout()).Encode(reading)
			}
			out := cmd.OutOrStdout()
			if err := printReading(out, reading, turns); err != nil {
				return err
			}
			if reading.Method != "" { // else no colour was named
				top, front, _ := strings.Cut(reading.Hold, "-")
				fmt.Fprintf(out, "Colours are for a scramble made with %s on top and %s in front.", top, front)
				if !cmd.Flags().Changed("hold") {
					fmt.Fprintf(out, " For a competition scramble, add --hold %s.", recon.CompetitionHold)
				}
				fmt.Fprintln(out)
			}
			printDoubts(out, reading)
			if better.on {
				fmt.Fprintln(out, better.said())
			}
			return nil
		},
	}
	cmd.Flags().String("scramble", "", "The scramble's turns")
	cmd.Flags().String("solve", "", "The turns you made")
	cmd.Flags().String("hold", recon.DefaultHold, "Top and front colours the scramble was made with; white-green for competition scrambles")
	cmd.Flags().Bool("json", false, "Write the reading as JSON; with --file, one object a line")
	cmd.Flags().String("file", "", "A timer's export or a scramble<TAB>solution list: read every solve in it")
	addBetterFlags(cmd)
	return cmd
}

// printReading writes the steps, the turn totals and the case pages.
func printReading(out io.Writer, reading recon.Reading, turns string) error {
	solve, err := recon.ParseSolve(turns)
	if err != nil {
		return err
	}
	fmt.Fprint(out, reading.Text(solve))
	fmt.Fprintf(out, "Total: %d HTM, %d STM\n", reading.HTM, reading.STM)
	listed := map[string]bool{}
	for _, s := range reading.Steps {
		if s.Link != "" && !listed[s.Link] {
			fmt.Fprintf(out, "%s: %s\n", s.Case, s.Link)
			listed[s.Link] = true
		}
	}
	return nil
}

func printDoubts(out io.Writer, reading recon.Reading) {
	if !reading.Solved {
		fmt.Fprintln(out, "The cube is not solved at the end.")
	}
	if reading.Caution != "" {
		fmt.Fprintln(out, "CAUTION: "+reading.Caution)
	}
}

// fileSolve is one line of --file --json.
type fileSolve struct {
	Solve   int            `json:"solve"`
	Session string         `json:"session,omitempty"`
	Time    string         `json:"time,omitempty"`
	Reading *recon.Reading `json:"reading,omitempty"`
	Comment string         `json:"comment,omitempty"` // of a solve that records no turns
	Error   string         `json:"error,omitempty"`
}

// reconFile reads every solve of an exported list. A solve that cannot be read
// does not stop the rest, but the command fails once all are printed.
func reconFile(cmd *cobra.Command, args []string) error {
	if len(args) > 0 || cmd.Flags().Changed("scramble") || cmd.Flags().Changed("solve") {
		return fmt.Errorf("give --file alone, without --scramble, --solve or arguments")
	}
	better, err := betterFlags(cmd)
	if err != nil {
		return err
	}
	cmd.SilenceUsage = true
	path, _ := cmd.Flags().GetString("file")
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	entries, format, err := recon.ReadExport(file)
	if err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	hold := recon.ExportHold(format)
	if cmd.Flags().Changed("hold") {
		hold, _ = cmd.Flags().GetString("hold")
	}
	// A wrong --hold would otherwise be reported once for every solve.
	checked, err := recon.ReadText(hold, "", "")
	if err != nil {
		return err
	}
	out := cmd.OutOrStdout()
	asJSON, _ := cmd.Flags().GetBool("json")
	if !asJSON {
		top, front, _ := strings.Cut(checked.Hold, "-")
		fmt.Fprintf(out, "Read as a %s. Colours are for scrambles made with %s on top and %s in front; --hold changes that.\n", format, top, front)
	}
	read, none, failed := 0, 0, 0
	var sum recon.Summary
	err = readEntries(hold, entries, better, func(e recon.Entry, reading *recon.Reading, err error) error {
		switch {
		case err != nil:
			failed++
		case reading == nil:
			none++
		default:
			read++
			better.roux = better.roux || reading.Method == "roux"
			if better.summary {
				sum.Add(reading)
				return nil
			}
		}
		if better.summary {
			return nil
		}
		if asJSON {
			line := fileSolve{Solve: e.Number, Session: e.Session, Time: e.Time, Reading: reading}
			if err != nil {
				line.Error = err.Error()
			} else if reading == nil {
				line.Comment = e.Solve
			}
			if err := json.NewEncoder(out).Encode(line); err != nil {
				return err
			}
			return nil
		}
		heading := fmt.Sprintf("Solve %d", e.Number)
		if e.Session != "" {
			heading = fmt.Sprintf("Session %s, solve %d", e.Session, e.Number)
		}
		if e.Time != "" {
			heading += " (" + e.Time + ")"
		}
		fmt.Fprintf(out, "\n%s\n", heading)
		switch {
		case err != nil:
			fmt.Fprintf(out, "Could not be read: %v\n", err)
		case reading == nil:
			fmt.Fprint(out, "No turns recorded.")
			if comment := []rune(strings.TrimSpace(e.Solve)); len(comment) > 60 {
				fmt.Fprintf(out, " The comment starts %q.", string(comment[:60]))
			} else if len(comment) > 0 {
				fmt.Fprintf(out, " The comment is %q.", string(comment))
			}
			fmt.Fprintln(out)
		default:
			if err := printReading(out, *reading, e.Solve); err != nil {
				return err
			}
			printDoubts(out, *reading)
		}
		return nil
	})
	if err != nil {
		return err
	}
	summary := fmt.Sprintf("%d solves: %d read, %d with no turns recorded", len(entries), read, none)
	if failed > 0 {
		summary += fmt.Sprintf(", %d could not be read", failed)
	}
	switch {
	case better.summary && asJSON:
		if err := json.NewEncoder(out).Encode(sum); err != nil {
			return err
		}
	case better.summary:
		fmt.Fprint(out, "\n"+sum.Text()+better.said()+"\n\n"+summary+"\n")
	case !asJSON:
		if better.on {
			fmt.Fprintln(out, "\n"+better.said())
		}
		fmt.Fprintf(out, "\n%s\n", summary)
	}
	if failed > 0 || read == 0 {
		return fmt.Errorf("%s", summary)
	}
	return nil
}

// reconInput takes the scramble and solve from the two flags or the two
// arguments, not a mix.
func reconInput(cmd *cobra.Command, args []string) (scramble, solve string, err error) {
	hasScramble, hasSolve := cmd.Flags().Changed("scramble"), cmd.Flags().Changed("solve")
	switch {
	case !hasScramble && !hasSolve && len(args) == 2:
		return args[0], args[1], nil
	case hasScramble && hasSolve && len(args) == 0:
		scramble, _ = cmd.Flags().GetString("scramble")
		solve, _ = cmd.Flags().GetString("solve")
		return scramble, solve, nil
	}
	return "", "", fmt.Errorf("give the scramble and the solve once: --scramble and --solve, or two arguments")
}

func init() {
	genSolvesCmd.Flags().String("method", "cfop", "How to solve: cfop or roux")
	genSolvesCmd.Flags().Int("count", 100, "How many solves to write")
	genSolvesCmd.Flags().Uint64("seed", 1, "Random seed")
	genSolvesCmd.Flags().String("out", "", "File to write (default: standard output)")
}
