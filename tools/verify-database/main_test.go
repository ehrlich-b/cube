package main

import (
	"io"
	"os"
	"os/exec"
	"strings"
	"testing"

	"github.com/ehrlich-b/cube/internal/cube"
)

const (
	solved3x3 = "YB|Y9/R9/B9/W9/O9/G9"
	solved2x2 = "YB|Y4/R4/B4/W4/O4/G4"
)

func TestVerifyAlgorithmPaths(t *testing.T) {
	tests := []struct {
		name       string
		algorithm  cube.Algorithm
		startCFEN  string
		targetCFEN string
		wantError  string
	}{
		{
			name:       "solved identity",
			algorithm:  cube.Algorithm{Moves: "R R'", Dimension: 3},
			startCFEN:  solved3x3,
			targetCFEN: solved3x3,
		},
		{
			name:       "wildcard target",
			algorithm:  cube.Algorithm{Moves: "R R'", Dimension: 3},
			startCFEN:  solved3x3,
			targetCFEN: "YB|?9/?9/?9/?9/?9/?9",
		},
		{
			name:       "two by two identity",
			algorithm:  cube.Algorithm{Moves: "R R'", Dimension: 2},
			startCFEN:  solved2x2,
			targetCFEN: solved2x2,
		},
		{
			name:       "malformed start",
			algorithm:  cube.Algorithm{Moves: "R", Dimension: 3},
			startCFEN:  "not-a-cfen",
			targetCFEN: solved3x3,
			wantError:  "parsing start CFEN",
		},
		{
			name:       "malformed target",
			algorithm:  cube.Algorithm{Moves: "R", Dimension: 3},
			startCFEN:  solved3x3,
			targetCFEN: "not-a-cfen",
			wantError:  "parsing target CFEN",
		},
		{
			name:       "unusable start orientation",
			algorithm:  cube.Algorithm{Moves: "R", Dimension: 3},
			startCFEN:  "YY|Y9/R9/B9/W9/O9/G9",
			targetCFEN: solved3x3,
			wantError:  "converting start CFEN to cube",
		},
		{
			name:       "unparsable moves",
			algorithm:  cube.Algorithm{Moves: "INVALID", Dimension: 3},
			startCFEN:  solved3x3,
			targetCFEN: solved3x3,
			wantError:  "parsing algorithm moves",
		},
		{
			name:       "move application error",
			algorithm:  cube.Algorithm{Moves: "R 4R", Dimension: 3},
			startCFEN:  solved3x3,
			targetCFEN: solved3x3,
			wantError:  "applying algorithm moves:",
		},
		{
			name:       "target dimension mismatch",
			algorithm:  cube.Algorithm{Moves: "R", Dimension: 3},
			startCFEN:  solved3x3,
			targetCFEN: solved2x2,
			wantError:  "matching result to target: cube dimension 3 doesn't match CFEN dimension 2",
		},
		{
			name:       "unusable target orientation",
			algorithm:  cube.Algorithm{Moves: "R", Dimension: 3},
			startCFEN:  solved3x3,
			targetCFEN: "YY|Y9/R9/B9/W9/O9/G9",
			wantError:  "matching result to target: orientation requires adjacent real Up and Front colors",
		},
		{
			name:       "algorithm does not reach target",
			algorithm:  cube.Algorithm{Moves: "R", Dimension: 3},
			startCFEN:  solved3x3,
			targetCFEN: solved3x3,
			wantError:  "verification failed",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := verifyAlgorithm(tc.algorithm, tc.startCFEN, tc.targetCFEN, false)
			if tc.wantError == "" {
				if err != nil {
					t.Fatalf("verifyAlgorithm() error = %v, want nil", err)
				}
				return
			}
			if err == nil {
				t.Fatalf("verifyAlgorithm() error = nil, want error containing %q", tc.wantError)
			}
			if !strings.Contains(err.Error(), tc.wantError) {
				t.Fatalf("verifyAlgorithm() error = %q, want it to contain %q", err, tc.wantError)
			}
		})
	}
}

func TestMainOutputAndSelection(t *testing.T) {
	passing := cube.Algorithm{
		Name:      "Identity",
		CaseID:    "TEST-1",
		Category:  "Test",
		Dimension: 3,
		Moves:     "R R'",
		Pattern:   solved3x3,
	}
	alsoPassing := cube.Algorithm{
		Name:      "Identity Prime",
		CaseID:    "TEST-2",
		Category:  "Test",
		Dimension: 3,
		Moves:     "U U'",
		Pattern:   solved3x3,
	}
	withoutPattern := cube.Algorithm{
		Name:      "No Pattern",
		CaseID:    "TEST-NONE",
		Category:  "Test",
		Dimension: 3,
		Moves:     "R",
	}

	tests := []struct {
		name       string
		args       []string
		algorithms []cube.Algorithm
		want       []string
	}{
		{
			name: "help parses verbosity and category first",
			args: []string{"--verbose", "--category", "Test", "-h"},
			want: []string{
				"Usage: verify-database [--category <category>] [--verbose | -v]",
				"verify-database -h | --help",
			},
		},
		{
			name:       "no patterns in database",
			algorithms: []cube.Algorithm{withoutPattern},
			want:       []string{"No algorithms with CFEN patterns found in database"},
		},
		{
			name:       "no patterns in category",
			args:       []string{"--category", "Missing"},
			algorithms: []cube.Algorithm{passing, withoutPattern},
			want: []string{
				"No algorithms with CFEN patterns found in category 'Missing'",
			},
		},
		{
			name:       "category selection with verbose summary",
			args:       []string{"--verbose", "--category", "Test"},
			algorithms: []cube.Algorithm{passing, withoutPattern},
			want: []string{
				"Verifying 1 algorithms in category 'Test'...",
				"[1/1] Testing Identity (TEST-1)... ✅ PASS",
				"Algorithm: R R'",
				"Start:     " + solved3x3,
				"Target:    YB|Y9/R9/B9/W9/O9/G9",
				"Total algorithms tested: 1",
				"✅ Passed: 1 (100.0%)",
				"❌ Failed: 0 (0.0%)",
				"🎉 All algorithms verified successfully!",
			},
		},
		{
			name:       "default selection without verbose details",
			algorithms: []cube.Algorithm{passing, alsoPassing},
			want: []string{
				"Verifying 2 algorithms...",
				"[1/2] Testing Identity (TEST-1)... ✅ PASS",
				"[2/2] Testing Identity Prime (TEST-2)... ✅ PASS",
				"Total algorithms tested: 2",
				"✅ Passed: 2 (100.0%)",
				"❌ Failed: 0 (0.0%)",
				"🎉 All algorithms verified successfully!",
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			output := runMainInProcess(t, tc.args, tc.algorithms)
			for _, want := range tc.want {
				if !strings.Contains(output, want) {
					t.Errorf("main() output missing %q\noutput:\n%s", want, output)
				}
			}
			if tc.name == "default selection without verbose details" && strings.Contains(output, "Algorithm:") {
				t.Errorf("main() printed verbose details without --verbose:\n%s", output)
			}
		})
	}
}

func runMainInProcess(t *testing.T, args []string, algorithms []cube.Algorithm) string {
	t.Helper()

	savedArgs := os.Args
	savedAlgorithms := cube.AlgorithmDatabase
	os.Args = append([]string{"verify-database"}, args...)
	cube.AlgorithmDatabase = algorithms
	t.Cleanup(func() {
		os.Args = savedArgs
		cube.AlgorithmDatabase = savedAlgorithms
	})

	readSide, writeSide, err := os.Pipe()
	if err != nil {
		t.Fatalf("os.Pipe() error = %v", err)
	}
	savedStdout := os.Stdout
	os.Stdout = writeSide
	main()
	os.Stdout = savedStdout
	if err := writeSide.Close(); err != nil {
		t.Fatalf("closing captured stdout: %v", err)
	}
	output, err := io.ReadAll(readSide)
	if err != nil {
		t.Fatalf("reading captured stdout: %v", err)
	}
	if err := readSide.Close(); err != nil {
		t.Fatalf("closing captured stdout read side: %v", err)
	}
	return string(output)
}

func TestMainFailureExitCodes(t *testing.T) {
	if os.Getenv("VERIFY_DATABASE_HELPER") == "1" {
		switch os.Getenv("VERIFY_DATABASE_FIXTURE") {
		case "failure":
			cube.AlgorithmDatabase = []cube.Algorithm{{
				Name:      "Bad Algorithm",
				CaseID:    "TEST-FAIL",
				Dimension: 3,
				Moves:     "R",
				Pattern:   solved3x3,
			}}
		case "error":
			cube.AlgorithmDatabase = []cube.Algorithm{{
				Name:      "Erroring Algorithm",
				CaseID:    "TEST-ERROR",
				Dimension: 3,
				Moves:     "R 4R",
				Pattern:   solved3x3,
			}}
		}
		os.Args = []string{"verify-database", "--verbose"}
		main()
		os.Exit(0)
	}

	tests := []struct {
		name     string
		fixture  string
		want     []string
		wantExit int
	}{
		{
			name:    "failed verification",
			fixture: "failure",
			want: []string{
				"Testing Bad Algorithm (TEST-FAIL)... ❌ FAIL",
				"Reason: Algorithm does not achieve target state",
				"❌ Failed: 1 (100.0%)",
				"Some algorithms failed verification. Use --verbose for details.",
			},
			wantExit: 1,
		},
		{
			name:    "verification error",
			fixture: "error",
			want: []string{
				"Testing Erroring Algorithm (TEST-ERROR)... ⚠️  ERROR",
				"Reason: applying algorithm moves:",
				"❌ Failed: 0 (0.0%)",
				"⚠️  Errors: 1 (100.0%)",
				"Some algorithms failed verification. Use --verbose for details.",
			},
			wantExit: 1,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			cmd := exec.Command(os.Args[0], "-test.run=^TestMainFailureExitCodes$")
			cmd.Env = append(os.Environ(),
				"VERIFY_DATABASE_HELPER=1",
				"VERIFY_DATABASE_FIXTURE="+tc.fixture,
			)
			output, err := cmd.CombinedOutput()

			exitCode := 0
			if err != nil {
				exitErr, ok := err.(*exec.ExitError)
				if !ok {
					t.Fatalf("running helper process: %v\noutput:\n%s", err, output)
				}
				exitCode = exitErr.ExitCode()
			}
			if exitCode != tc.wantExit {
				t.Errorf("helper exit code = %d, want %d\noutput:\n%s", exitCode, tc.wantExit, output)
			}
			for _, want := range tc.want {
				if !strings.Contains(string(output), want) {
					t.Errorf("helper output missing %q\noutput:\n%s", want, output)
				}
			}
		})
	}
}
