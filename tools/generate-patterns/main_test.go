package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"testing"
)

func TestGeneratePatternExactCases(t *testing.T) {
	tests := []struct {
		moves string
		want  string
	}{
		{"", "YB|Y9/R9/B9/W9/O9/G9"},
		{"R", "YB|Y2GY2GY2G/R9/B2YB2YB2Y/W2BW2BW2B/O9/WG2WG2WG2"},
		{"R U", "YB|Y2GY2GY2R/BR2BR2BR2/O2YB2YB2Y/W2OW2BW2B/G3O6/WR2WG2WG2"},
		{"R U R' U'", "YB|RBY6R/WG2R6/B5YB2Y/W2BW6/YO8/ORG7"},
		{"F2", "YB|Y6W3/OR2OR2OR2/B9/Y3W6/O2RO2RO2R/G9"},
		{"M", "YB|YBY2BY2BY/R9/BWB2WB2WB/WGW2GW2GW/O9/GYG2YG2YG"},
		{"x U", "YB|G6R3/BR2BR2BR2/Y9/O3B6/O2GO2GO2G/W9"},
		{"R2 D2", "YB|Y2WY2WY2W/O3R6/B5G4/W2YW2YW2Y/O6R3/G3BG2B3"},
	}

	for _, tt := range tests {
		t.Run(tt.moves, func(t *testing.T) {
			got, err := generatePattern(tt.moves)
			if err != nil {
				t.Fatalf("generatePattern(%q): %v", tt.moves, err)
			}
			if got != tt.want {
				t.Errorf("generatePattern(%q) = %q, want %q", tt.moves, got, tt.want)
			}
		})
	}
}

func TestGeneratePatternErrorCases(t *testing.T) {
	tests := []struct {
		moves   string
		wantErr string
	}{
		{"INVALID", "error parsing move 'INVALID'"},
		{"R2x", "error parsing move 'R2x'"},
		{"U3", "error parsing move 'U3'"},
		{"4R", "invalid algorithm moves:"},
		{"4Rw", "invalid algorithm moves:"},
		{"R 4R U", "invalid algorithm moves:"},
	}

	for _, tt := range tests {
		t.Run(tt.moves, func(t *testing.T) {
			got, err := generatePattern(tt.moves)
			if got != "" {
				t.Errorf("generatePattern(%q) returned pattern %q with an error", tt.moves, got)
			}
			if err == nil {
				t.Fatalf("generatePattern(%q) succeeded, want error", tt.moves)
			}
			if !strings.Contains(err.Error(), tt.wantErr) {
				t.Errorf("generatePattern(%q) error = %q, want it to contain %q", tt.moves, err, tt.wantErr)
			}
		})
	}
}

func TestMainPrintsPattern(t *testing.T) {
	oldArgs := os.Args
	defer func() { os.Args = oldArgs }()

	tests := []struct {
		moves     string
		moveCount int
		want      string
	}{
		{"", 0, "YB|Y9/R9/B9/W9/O9/G9"},
		{"R", 1, "YB|Y2GY2GY2G/R9/B2YB2YB2Y/W2BW2BW2B/O9/WG2WG2WG2"},
		{"R U R' U'", 4, "YB|RBY6R/WG2R6/B5YB2Y/W2BW6/YO8/ORG7"},
	}

	for _, tt := range tests {
		t.Run(tt.moves, func(t *testing.T) {
			os.Args = []string{"generate-patterns", tt.moves}
			got := captureStdout(t, main)
			want := fmt.Sprintf("Moves: %s\nPattern: %s\nMove Count: %d\n", tt.moves, tt.want, tt.moveCount)
			if got != want {
				t.Errorf("main output = %q, want %q", got, want)
			}
		})
	}
}

func TestMainProcessErrors(t *testing.T) {
	if os.Getenv("CUBE_GENERATE_PATTERN_MAIN_HELPER") == "1" {
		os.Args = []string{"generate-patterns"}
		if os.Getenv("CUBE_GENERATE_PATTERN_MAIN_HAS_MOVES") == "1" {
			os.Args = append(os.Args, os.Getenv("CUBE_GENERATE_PATTERN_MAIN_MOVES"))
		}
		main()
		return
	}

	tests := []struct {
		name        string
		moves       string
		hasMoves    bool
		wantExit    int
		wantContain []string
	}{
		{
			name:        "missing argument",
			wantExit:    1,
			wantContain: []string{"Usage: go run main.go"},
		},
		{
			name:        "malformed moves",
			moves:       "INVALID",
			hasMoves:    true,
			wantExit:    1,
			wantContain: []string{"Error generating pattern:", "error parsing move 'INVALID'"},
		},
		{
			name:        "invalid layer",
			moves:       "4R",
			hasMoves:    true,
			wantExit:    1,
			wantContain: []string{"Error generating pattern:", "invalid algorithm moves:"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cmd := exec.Command(os.Args[0], "-test.run=^TestMainProcessErrors$")
			cmd.Env = append(os.Environ(), "CUBE_GENERATE_PATTERN_MAIN_HELPER=1")
			if tt.hasMoves {
				cmd.Env = append(cmd.Env,
					"CUBE_GENERATE_PATTERN_MAIN_HAS_MOVES=1",
					"CUBE_GENERATE_PATTERN_MAIN_MOVES="+tt.moves,
				)
			}

			output, err := cmd.CombinedOutput()
			var exitErr *exec.ExitError
			if !errors.As(err, &exitErr) {
				t.Fatalf("process error = %v, want exit code %d; output:\n%s", err, tt.wantExit, output)
			}
			if got := exitErr.ExitCode(); got != tt.wantExit {
				t.Errorf("exit code = %d, want %d; output:\n%s", got, tt.wantExit, output)
			}
			for _, want := range tt.wantContain {
				if !strings.Contains(string(output), want) {
					t.Errorf("output does not contain %q:\n%s", want, output)
				}
			}
		})
	}
}

func captureStdout(t *testing.T, fn func()) string {
	t.Helper()

	oldStdout := os.Stdout
	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	os.Stdout = writer
	defer func() { os.Stdout = oldStdout }()

	fn()

	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	os.Stdout = oldStdout

	output, err := io.ReadAll(reader)
	if err != nil {
		t.Fatal(err)
	}
	if err := reader.Close(); err != nil {
		t.Fatal(err)
	}
	return string(output)
}
