package recon

import (
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"strings"
	"sync"

	"github.com/ehrlich-b/cube/internal/cube"
)

// Record is one generated solve with its true steps. The truth comes from the
// solver that made the solve, never from the reader.
type Record struct {
	ID       int        `json:"id"`
	Method   string     `json:"method"`
	Scramble string     `json:"scramble"`
	Solve    string     `json:"solve"`
	Steps    []TrueStep `json:"steps"`
}

// TrueStep covers tokens Start+1 to End of the solve.
type TrueStep struct {
	Step  string   `json:"step"`
	Start int      `json:"start"`
	End   int      `json:"end"`
	Skip  bool     `json:"skip,omitempty"`
	Pairs []string `json:"pairs,omitempty"` // pairs this step finished
	Case  string   `json:"case,omitempty"`
	// CaseAt is where the solver's algorithm for Case begins, after any top
	// turns or freeing of a stuck piece.
	CaseAt int `json:"case_at,omitempty"`
}

// Generate writes count solves as JSON lines. The same arguments always write
// the same bytes: every solve has its own generator seeded by seed and number.
func Generate(out io.Writer, method string, count int, seed uint64) error {
	if count < 1 {
		return fmt.Errorf("count must be at least 1 (got %d)", count)
	}
	make1, ok := map[string]func(string) (Record, error){"cfop": cfopRecord, "roux": rouxRecord}[method]
	if !ok {
		return fmt.Errorf("unknown method %q (use cfop or roux)", method)
	}
	records, errs := make([]Record, count), make([]error, count)
	next := make(chan int)
	var workers sync.WaitGroup
	for n := 0; n < 4; n++ {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for i := range next {
				random := rand.New(rand.NewPCG(seed, uint64(i+1)))
				records[i], errs[i] = make1(randomScramble(random))
				records[i].ID = i + 1
			}
		}()
	}
	for i := range records {
		next <- i
	}
	close(next)
	workers.Wait()
	encoder := json.NewEncoder(out)
	encoder.SetEscapeHTML(false)
	for i := range records {
		if errs[i] != nil {
			return fmt.Errorf("solve %d: %w", i+1, errs[i])
		}
		if err := encoder.Encode(records[i]); err != nil {
			return err
		}
	}
	return nil
}

// randomScramble is 25 face turns with no two in a row on one face, and no
// third in a row on one axis.
func randomScramble(random *rand.Rand) string {
	var words []string
	last, before := -1, -1
	for len(words) < 25 {
		face := random.IntN(6)
		if face == last || face/2 == last/2 && last/2 == before/2 && last >= 0 && before >= 0 {
			continue
		}
		before, last = last, face
		words = append(words, cube.Face(face).String()+[]string{"", "2", "'"}[random.IntN(3)])
	}
	return strings.Join(words, " ")
}

func cfopRecord(scramble string) (Record, error) {
	record := Record{Method: "cfop", Scramble: scramble}
	moves, err := cube.ParseMoves(scramble)
	if err != nil {
		return record, err
	}
	start := cube.NewCube(3)
	if err := start.ApplyMoves(moves); err != nil {
		return record, err
	}
	solver, err := cube.GetSolver("cfop")
	if err != nil {
		return record, err
	}
	result, err := solver.Solve(start)
	if err != nil {
		return record, err
	}
	record.Solve = cube.FormatMoves(result.Solution)
	slots := func(c *cube.Cube) (out [4]bool) {
		for i := range out {
			out[i] = cube.F2LSlotSolved(c, i)
		}
		return out
	}
	names := [4]string{"blue-red", "blue-orange", "green-orange", "green-red"}
	var had [4]bool
	at := 0
	for _, stage := range result.Stages {
		step := TrueStep{Start: at, End: at + len(stage.Moves)}
		at = step.End
		name := stage.CaseName()
		switch {
		case stage.Name == "Cross":
			step.Step = Cross
		case strings.HasPrefix(stage.Name, "F2L"):
			if name == "Skip" {
				continue // no turns, no pair: it was finished with an earlier step
			}
			step.Step = Pair
		default:
			step.Step = strings.ToLower(stage.Name)
		}
		if step.Step == Cross || step.Step == Pair {
			now := slots(stage.After)
			for i := range now {
				if now[i] && !had[i] {
					step.Pairs = append(step.Pairs, names[i])
				}
			}
			had = now
		}
		step.Skip = step.Start == step.End || name == "AUF"
		if step.Step != Cross && !step.Skip {
			step.Case, _, _ = strings.Cut(name, " · ")
			step.CaseAt = step.Start
			for _, action := range stage.Actions {
				if action.Name == "Pair setup" {
					step.CaseAt += len(action.Moves)
				}
			}
		}
		record.Steps = append(record.Steps, step)
	}
	handOver(record.Steps, result.Solution)
	if at != len(result.Solution) {
		return record, fmt.Errorf("stages hold %d of %d turns", at, len(result.Solution))
	}
	return record, nil
}

// handOver moves top turns and rotations that close one stage to the next
// one. The stage's work is over before them, and which stage the solver files
// them under is only bookkeeping. The last step keeps its closing top turn.
func handOver(steps []TrueStep, solution []cube.Move) {
	for i := range steps[:len(steps)-1] {
		s := &steps[i]
		for s.End > s.Start {
			m := solution[s.End-1]
			top := m.Rotation == cube.NoRotation && m.Slice == cube.NoSlice && m.Face == cube.Up && !m.Wide && m.Layer == 0
			if m.Rotation == cube.NoRotation && !top {
				break
			}
			s.End--
			if m.Rotation == cube.X_Rotation || m.Rotation == cube.Z_Rotation {
				break // before this the cube was held sideways, so U was no top turn
			}
		}
		for j := i + 1; j < len(steps); j++ { // skips in between move with it
			wasSkip := steps[j].Start == steps[j].End
			steps[j].Start = s.End
			if !wasSkip || j == len(steps)-1 {
				break
			}
			steps[j].End = s.End
		}
	}
}
