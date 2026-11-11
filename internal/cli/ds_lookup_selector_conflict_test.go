package cli

import (
	"context"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

func TestDsLookupSelectorConflict(t *testing.T) {
	// Each invocation starts with fresh Cobra flags and a small, fixed database.
	if os.Getenv("CUBE_LOOKUP_SELECTOR_HELPER") == "1" {
		cube.AlgorithmDatabase = []cube.Algorithm{
			{CaseID: "OLL-27", Name: "Sune", Category: "OLL", Moves: "R U R' U R U2 R'", Dimension: 3},
			{CaseID: "OLL-26", Name: "Anti-Sune", Category: "OLL", Moves: "R U2 R' U' R U' R'", Dimension: 3},
			{CaseID: "PLL-T", Name: "T-Perm", Category: "PLL", Moves: "R U R'", Dimension: 3},
		}
		for i, arg := range os.Args {
			if arg == "--" {
				rootCmd.SetArgs(os.Args[i+1:])
				if err := Execute(); err != nil {
					fmt.Fprintln(os.Stderr, err)
					os.Exit(1)
				}
				os.Exit(0)
			}
		}
		os.Exit(2)
	}
	invoke := func(args ...string) (string, error) {
		command := lowPriorityCLICommand(context.Background(), append([]string{os.Args[0], "-test.run=^TestDsLookupSelectorConflict$", "--", "lookup"}, args...)...)
		command.Env = append(os.Environ(), "CUBE_LOOKUP_SELECTOR_HELPER=1")
		output, err := command.CombinedOutput()
		return string(output), err
	}
	pattern := "R U R' U R U2 R'"
	for _, args := range [][]string{
		{"Sune", "--pattern", pattern}, {"Sune", "--all"},
		{"--pattern", pattern, "--all"}, {"Sune", "--pattern", pattern, "--all"},
		{"Sune", "--pattern="}, {"Sune", "--all=false"},
		{"--pattern=", "--all=false"}, {"", "--all"},
	} {
		for _, preview := range []bool{false, true} {
			args := append([]string(nil), args...)
			if preview {
				args = append(args, "--preview")
			}
			t.Run(strings.Join(args, " "), func(t *testing.T) {
				output, err := invoke(args...)
				if err == nil || !strings.Contains(output, "only one of query, --pattern, or --all") {
					t.Errorf("expected selector conflict, got %v: %s", err, output)
				}
				for _, marker := range []string{"Algorithms matching", "All algorithms in database", "Moves:", "Preview (", "Top face after algorithm:", "OLL-27 -", "OLL-26 -", "PLL-T -"} {
					if strings.Contains(output, marker) {
						t.Errorf("conflict produced results containing %q: %s", marker, output)
					}
				}
			})
		}
	}
	for _, tc := range []struct {
		args []string
		ids  []string
	}{
		{[]string{"Sune"}, []string{"OLL-27", "OLL-26"}},
		{[]string{"--pattern", pattern}, []string{"OLL-27"}},
		{[]string{"--all"}, []string{"OLL-27", "OLL-26", "PLL-T"}},
		{[]string{"Sune", "--category", "OLL"}, []string{"OLL-27", "OLL-26"}},
		{[]string{"Sune", "--category", "PLL"}, nil},
		{[]string{"--pattern", pattern, "--category", "OLL"}, []string{"OLL-27"}},
		{[]string{"--pattern", pattern, "--category", "PLL"}, nil},
		{[]string{"--category", "OLL"}, []string{"OLL-27", "OLL-26"}},
		{[]string{"--all", "--category", "PLL"}, []string{"PLL-T"}},
	} {
		t.Run(strings.Join(tc.args, " "), func(t *testing.T) {
			output, err := invoke(tc.args...)
			if err != nil {
				t.Fatalf("valid lookup failed: %v: %s", err, output)
			}
			var ids []string
			for _, line := range strings.Split(output, "\n") {
				if id, _, ok := strings.Cut(line, " - "); ok {
					ids = append(ids, id)
				}
			}
			if !reflect.DeepEqual(ids, tc.ids) {
				t.Errorf("IDs = %v, want %v: %s", ids, tc.ids, output)
			}
		})
	}
}
