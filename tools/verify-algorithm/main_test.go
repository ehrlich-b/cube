package main

import (
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

const (
	solvedThree = "YB|Y9/R9/B9/W9/O9/G9"
	solvedFour  = "YB|Y16/R16/B16/W16/O16/G16"
)

func captureStdout(t *testing.T, fn func()) string {
	t.Helper()
	file, err := os.CreateTemp(t.TempDir(), "stdout-*")
	if err != nil {
		t.Fatal(err)
	}
	old := os.Stdout
	os.Stdout = file
	defer func() { os.Stdout = old }()

	fn()

	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(file.Name())
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func patternCount() int {
	count := 0
	for _, alg := range cube.AlgorithmDatabase {
		if alg.Pattern != "" {
			count++
		}
	}
	return count
}

func TestPrintUsage(t *testing.T) {
	out := captureStdout(t, printUsage)
	for _, want := range []string{
		"Usage: verify-algorithm <algorithm-name> [--verbose]",
		"verify-algorithm --list",
		"verify-algorithm -h | --help",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("usage output missing %q:\n%s", want, out)
		}
	}
}

func TestListAlgorithms(t *testing.T) {
	out := captureStdout(t, listAlgorithms)
	wantCount := patternCount()

	if !strings.Contains(out, "Algorithms with CFEN patterns for verification:") {
		t.Errorf("list output missing header:\n%s", out)
	}
	wantTotal := fmt.Sprintf("Total algorithms with CFEN patterns: %d", wantCount)
	if !strings.Contains(out, wantTotal) {
		t.Errorf("list output missing %q:\n%s", wantTotal, out)
	}
	if got := strings.Count(out, "✅ HAS PATTERN"); got != wantCount {
		t.Errorf("listed %d patterns, want %d", got, wantCount)
	}
	for _, alg := range cube.AlgorithmDatabase {
		if alg.Pattern != "" && !strings.Contains(out, alg.Name) {
			t.Errorf("list output missing algorithm %q", alg.Name)
		}
	}
}

func TestMainHelpAndList(t *testing.T) {
	tests := []struct {
		name string
		args []string
		want []string
	}{
		{
			name: "long help",
			args: []string{"verify-algorithm", "--help"},
			want: []string{"Usage: verify-algorithm <algorithm-name> [--verbose]"},
		},
		{
			name: "help after argument",
			args: []string{"verify-algorithm", "T-Perm", "-h"},
			want: []string{"Usage: verify-algorithm <algorithm-name> [--verbose]"},
		},
		{
			name: "list",
			args: []string{"verify-algorithm", "--list"},
			want: []string{
				"Algorithms with CFEN patterns for verification:",
				fmt.Sprintf("Total algorithms with CFEN patterns: %d", patternCount()),
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			oldArgs := os.Args
			defer func() { os.Args = oldArgs }()
			os.Args = tc.args

			out := captureStdout(t, main)
			for _, want := range tc.want {
				if !strings.Contains(out, want) {
					t.Errorf("output missing %q:\n%s", want, out)
				}
			}
		})
	}
}

func TestVerifyAlgorithm(t *testing.T) {
	tests := []struct {
		name    string
		alg     cube.Algorithm
		start   string
		target  string
		verbose bool
		wantErr string
		wantOut []string
	}{
		{
			name:    "invalid start CFEN",
			alg:     cube.Algorithm{Moves: "R R'", Dimension: 3},
			start:   "not-a-cfen",
			target:  solvedThree,
			wantErr: "parsing start CFEN",
		},
		{
			name:    "invalid target CFEN",
			alg:     cube.Algorithm{Moves: "R R'", Dimension: 3},
			start:   solvedThree,
			target:  "not-a-cfen",
			wantErr: "parsing target CFEN",
		},
		{
			name:    "start orientation cannot be converted",
			alg:     cube.Algorithm{Moves: "R R'", Dimension: 3},
			start:   "YW|Y9/R9/B9/W9/O9/G9",
			target:  solvedThree,
			wantErr: "converting start CFEN to cube",
		},
		{
			name:    "invalid algorithm notation",
			alg:     cube.Algorithm{Moves: "INVALID", Dimension: 3},
			start:   solvedThree,
			target:  solvedThree,
			wantErr: "parsing algorithm moves",
		},
		{
			name:    "algorithm move out of range",
			alg:     cube.Algorithm{Moves: "R 4R", Dimension: 3},
			start:   solvedThree,
			target:  solvedThree,
			wantErr: "applying algorithm moves",
		},
		{
			name:    "target dimension mismatch",
			alg:     cube.Algorithm{Moves: "R R'", Dimension: 3},
			start:   solvedThree,
			target:  solvedFour,
			wantErr: "matching result to target",
		},
		{
			name:    "wildcard target matches",
			alg:     cube.Algorithm{Moves: "R R'", Dimension: 3},
			start:   solvedThree,
			target:  "YB|?9/?9/?9/?9/?9/?9",
			wantOut: []string{"PASS"},
		},
		{
			name:    "verbose success",
			alg:     cube.Algorithm{Name: "Identity", CaseID: "TEST-IDENTITY", Moves: "R R'", MoveCount: 2, Dimension: 3},
			start:   solvedThree,
			target:  solvedThree,
			verbose: true,
			wantOut: []string{
				"Algorithm: Identity (TEST-IDENTITY)",
				"Move count: 2",
				"Start state:",
				"After algorithm:",
				"PASS",
				"Actual:",
			},
		},
		{
			name:    "non-verbose failure",
			alg:     cube.Algorithm{Moves: "R", Dimension: 3},
			start:   solvedThree,
			target:  solvedThree,
			wantErr: "verification failed",
			wantOut: []string{"FAIL"},
		},
		{
			name:    "verbose failure",
			alg:     cube.Algorithm{Name: "Turn", CaseID: "TEST-TURN", Moves: "R", MoveCount: 1, Dimension: 3},
			start:   solvedThree,
			target:  solvedThree,
			verbose: true,
			wantErr: "verification failed",
			wantOut: []string{"FAIL", "Start:", "Target:", "Actual:"},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var err error
			out := captureStdout(t, func() {
				err = verifyAlgorithm(tc.alg, tc.start, tc.target, tc.verbose)
			})

			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("verifyAlgorithm() error = %v, want nil", err)
				}
			} else if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("verifyAlgorithm() error = %v, want containing %q", err, tc.wantErr)
			}
			for _, want := range tc.wantOut {
				if !strings.Contains(out, want) {
					t.Errorf("output missing %q:\n%s", want, out)
				}
			}
		})
	}
}
