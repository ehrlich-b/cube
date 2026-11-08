package cube

import (
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
)

// SolveAction records the setup or recognized library algorithm in a stage.
type SolveAction struct {
	Name    string
	Moves   []Move
	pattern *Cube
}

// SolveStage is a verified solver checkpoint. Empty stages represent skips.
type SolveStage struct {
	Explanation string
	Actions     []SolveAction
	Name        string
	Cases       []string
	Moves       []Move
	After       *Cube
	Reduction   *ReductionReceipt
}

// TurnCount counts face, wide and slice turns; grip rotations are separate.
func TurnCount(moves []Move) int {
	n := 0
	for _, m := range moves {
		if m.Rotation == NoRotation {
			n++
		}
	}
	return n
}

func cfopTarget(slots uint8) *Cube {
	goal := NewCube(3)
	for f := range goal.Faces {
		for r := range goal.Faces[f] {
			for c := range goal.Faces[f][r] {
				goal.Faces[f][r][c] = Grey
			}
		}
	}
	home := NewCube(3)
	set := func(p Coord) { goal.Faces[p.Face][p.Row][p.Col] = sticker(home, p) }
	for _, coords := range edgeFacelets[4:8] {
		for _, p := range coords {
			set(p)
		}
	}
	for i := 0; i < 4; i++ {
		if slots&(1<<i) == 0 {
			continue
		}
		for _, p := range cornerFacelets[4+i] {
			set(p)
		}
		for _, p := range edgeFacelets[8+i] {
			set(p)
		}
	}
	return goal
}

// F2LSlotSolved checks a corner-edge pair in FR, FL, BL, BR order.
func F2LSlotSolved(c *Cube, slot int) bool {
	if !searchCubeShape(c) || c.Size != 3 || slot < 0 || slot >= 4 {
		return false
	}
	for _, p := range cornerFacelets[4+slot] {
		if sticker(c, p) != c.faceColor(p.Face) {
			return false
		}
	}
	for _, p := range edgeFacelets[8+slot] {
		if sticker(c, p) != c.faceColor(p.Face) {
			return false
		}
	}
	return true
}

func cfopSlots(c *Cube) uint8 {
	var mask uint8
	for i := 0; i < 4; i++ {
		if F2LSlotSolved(c, i) {
			mask |= 1 << i
		}
	}
	return mask
}

func OLLSolved(c *Cube) bool {
	if !searchCubeShape(c) || c.Size != 3 {
		return false
	}
	for _, row := range c.Faces[Up] {
		for _, color := range row {
			if color != c.faceColor(Up) {
				return false
			}
		}
	}
	return true
}

type cfopCase struct {
	pattern *Cube
	moves   []Move
	names   []string
	state   cubie
	actions []SolveAction
}

type cfopDatabase struct {
	f2l      []cfopCase
	oll, pll []cfopCase
	err      error
}

var cfopOnce sync.Once
var cfopDB cfopDatabase

// Express grip conjugations in the fixed starting frame. This keeps y setups
// from adding needless rotations to every slot/last-layer algorithm.
func fixedFrameMoves(moves []Move) []Move {
	frame := NewCube(3)
	home := NewCube(3)
	var faceForColor [6]Face
	for f := range home.Faces {
		faceForColor[home.faceColor(Face(f))] = Face(f)
	}
	result := make([]Move, 0, len(moves))
	for _, m := range moves {
		if m.Rotation != NoRotation {
			frame.ApplyMove(m)
			continue
		}
		// Conjugation by a rigid grip changes only the move's axis. Centers
		// identify the original face along that axis, without allocating and
		// comparing 45 trial cubes for every turn.
		if m.Layer != 0 || m.WideDepth > 2 {
			return append([]Move(nil), moves...)
		}
		if m.Slice == NoSlice {
			m.Face = faceForColor[frame.faceColor(m.Face)]
		} else {
			face := map[SliceType]Face{M_Slice: Left, E_Slice: Down, S_Slice: Front}[m.Slice]
			axis := faceForColor[frame.faceColor(face)]
			switch axis {
			case Left, Right:
				m.Slice = M_Slice
			case Down, Up:
				m.Slice = E_Slice
			case Front, Back:
				m.Slice = S_Slice
			}
			if axis == Right || axis == Up || axis == Back {
				m.Clockwise = !m.Clockwise
			}
		}
		if m.Double {
			m.Clockwise = true
		}
		result = append(result, m)
	}
	_, restore, _ := canonical3x3(frame)
	result = append(result, inverseSequence(restore)...)
	return OptimizeMoves(result)
}

func yawMoves(turns int) []Move {
	if turns == 0 {
		return nil
	}
	return []Move{{Rotation: Y_Rotation, Clockwise: turns != 3, Double: turns == 2}}
}

func aufMoves(turns int) []Move {
	if turns == 0 {
		return nil
	}
	return []Move{{Face: Up, Clockwise: turns != 3, Double: turns == 2}}
}

func cfopCube(s cubie) *Cube {
	c, home := NewCube(3), NewCube(3)
	for slot, coords := range cornerFacelets {
		for i, p := range coords {
			c.Faces[p.Face][p.Row][p.Col] = sticker(home, cornerFacelets[s.cp[slot]][(i-int(s.co[slot])+3)%3])
		}
	}
	for slot, coords := range edgeFacelets {
		for i, p := range coords {
			c.Faces[p.Face][p.Row][p.Col] = sticker(home, edgeFacelets[s.ep[slot]][i^int(s.eo[slot])])
		}
	}
	return c
}

func llKey(s cubie, oll bool) string {
	if oll {
		return string(s.co[:4]) + string(s.eo[:4])
	}
	return string(s.cp[:4]) + string(s.ep[:4])
}

// Enumerate direct library cases with top-face alignment before and after the
// algorithm. No algorithm is applied to an unrelated case as a group generator.
func compileLastLayer(macros []cfopCase, oll bool) []cfopCase {
	byKey := make(map[string]cfopCase)
	add := func(moves []Move, names []string) {
		before := NewCube(3)
		before.ApplyMoves(inverseSequence(moves))
		state := readCubie(before)
		pattern := before.clone()
		if oll {
			for f := range pattern.Faces {
				for r := range pattern.Faces[f] {
					for c, color := range pattern.Faces[f][r] {
						if color != Yellow {
							pattern.Faces[f][r][c] = Grey
						}
					}
				}
			}
		}
		key := llKey(state, oll)
		if old, ok := byKey[key]; ok && TurnCount(old.moves) <= TurnCount(moves) {
			return
		}
		var actions []SolveAction
		if len(moves) > 0 {
			actions = []SolveAction{{Name: names[0], Moves: moves, pattern: pattern}}
		}
		byKey[key] = cfopCase{pattern: pattern, moves: moves, names: names, state: state, actions: actions}
	}
	add(nil, nil)
	for turns := 1; turns < 4; turns++ {
		add(aufMoves(turns), []string{"AUF"})
	}
	for _, macro := range macros {
		for pre := 0; pre < 4; pre++ {
			for post := 0; post < 4; post++ {
				moves := append(append(aufMoves(pre), macro.moves...), aufMoves(post)...)
				add(moves, macro.names)
			}
		}
	}
	cases := make([]cfopCase, 0, len(byKey))
	for _, candidate := range byKey {
		cases = append(cases, candidate)
	}
	sort.Slice(cases, func(i, j int) bool {
		a, b := TurnCount(cases[i].moves), TurnCount(cases[j].moves)
		if a != b {
			return a < b
		}
		return llKey(cases[i].state, oll) < llKey(cases[j].state, oll)
	})
	return cases
}

func loadCFOPDatabase() {
	var oll, pll []cfopCase
	for _, a := range AlgorithmDatabase {
		if a.Dimension != 3 || (!a.HasCategory("F2L") && !a.HasCategory("OLL") && !a.HasCategory("PLL")) {
			continue
		}
		moves, err := ParseMoves(a.Moves)
		if err != nil {
			cfopDB.err = err
			return
		}
		recognition, err := readAlgorithmPattern(a.Pattern)
		if err != nil {
			cfopDB.err = fmt.Errorf("%s: %w", a.CaseID, err)
			return
		}
		replay := recognition.clone()
		replay.ApplyMoves(moves)
		if replay.String() != NewCube(3).String() {
			cfopDB.err = fmt.Errorf("%s recognition does not verify", a.CaseID)
			return
		}
		end := NewCube(3)
		end.ApplyMoves(moves)
		_, restore, err := canonical3x3(end)
		if err != nil {
			cfopDB.err = err
			return
		}
		moves = append(moves, restore...)
		frame := NewCube(3)
		frame.ApplyMoves(inverseSequence(restore))
		recognition = relabelPattern(recognition, frame)
		for yaw := 0; yaw < 4; yaw++ {
			seq := append(append(yawMoves(yaw), moves...), inverseSequence(yawMoves(yaw))...)
			seq = fixedFrameMoves(seq)
			after := NewCube(3)
			after.ApplyMoves(seq)
			if !WhiteCrossSolved(after) {
				continue
			}
			frame := NewCube(3)
			frame.ApplyMoves(yawMoves(yaw))
			before := relabelPattern(recognition, frame)
			before.ApplyMoves(inverseSequence(yawMoves(yaw)))
			replay := before.clone()
			replay.ApplyMoves(seq)
			if replay.String() != NewCube(3).String() {
				cfopDB.err = fmt.Errorf("%s rotated recognition does not verify", a.CaseID)
				return
			}
			candidate := cfopCase{moves: seq, names: []string{a.CaseID + " · " + a.Name}, state: readCubie(before).inverse()}
			if a.HasCategory("F2L") {
				// A safe one-slot algorithm may affect this pair and the top layer.
				if cfopSlots(before) != 15 {
					missing := 15 ^ cfopSlots(before)
					if missing == 0 || missing&(missing-1) != 0 {
						continue
					}
					pattern := before.clone()
					// Keep only the target corner and edge's stickers, identified by cubie identity.
					state := readCubie(before)
					for f := range pattern.Faces {
						for r := range pattern.Faces[f] {
							for c := range pattern.Faces[f][r] {
								pattern.Faces[f][r][c] = Grey
							}
						}
					}
					for pos, id := range state.cp {
						if id >= 4 && missing&(1<<(id-4)) != 0 {
							for _, p := range cornerFacelets[pos] {
								pattern.Faces[p.Face][p.Row][p.Col] = sticker(before, p)
							}
						}
					}
					for pos, id := range state.ep {
						if id >= 8 && missing&(1<<(id-8)) != 0 {
							for _, p := range edgeFacelets[pos] {
								pattern.Faces[p.Face][p.Row][p.Col] = sticker(before, p)
							}
						}
					}
					candidate.pattern = pattern
					candidate.names = []string{cfopAlgorithmName(a, "F2L")}
					candidate.actions = []SolveAction{{Name: candidate.names[0], Moves: seq, pattern: pattern}}
					cfopDB.f2l = append(cfopDB.f2l, candidate)
				}
			}
			if a.HasCategory("OLL") && cfopSlots(after) == 15 {
				candidate.names = []string{cfopAlgorithmName(a, "OLL")}
				oll = append(oll, candidate)
			}
			if a.HasCategory("PLL") && cfopSlots(after) == 15 && OLLSolved(after) {
				candidate.names = []string{cfopAlgorithmName(a, "PLL")}
				pll = append(pll, candidate)
			}
		}
	}
	cfopDB.oll = compileLastLayer(oll, true)
	cfopDB.pll = compileLastLayer(pll, false)
	if len(cfopDB.oll) != 216 || len(cfopDB.pll) != 288 {
		cfopDB.err = fmt.Errorf("database LL coverage: OLL %d/216, PLL %d/288", len(cfopDB.oll), len(cfopDB.pll))
	}
	sort.SliceStable(cfopDB.f2l, func(i, j int) bool { return TurnCount(cfopDB.f2l[i].moves) < TurnCount(cfopDB.f2l[j].moves) })
}

// At most two extractions bring a target corner and edge into the top layer.
// Only unfinished slots may be opened; completed pairs remain protected.
func findF2LCase(start *Cube) ([]Move, []string, []SolveAction, bool) {
	type node struct {
		cube  *Cube
		setup []Move
		depth int
	}
	queue := []node{{cube: start}}
	seen := map[string]bool{start.String(): true}
	protected := cfopSlots(start)
	for len(queue) > 0 {
		current := queue[0]
		queue = queue[1:]
		for auf := 0; auf < 4; auf++ {
			setup := append(append([]Move(nil), current.setup...), aufMoves(auf)...)
			probe := current.cube.clone()
			probe.ApplyMoves(aufMoves(auf))
			for _, candidate := range cfopDB.f2l {
				if !matchesStickerPattern(probe, candidate.pattern) {
					continue
				}
				after := probe.clone()
				after.ApplyMoves(candidate.moves)
				slots := cfopSlots(after)
				if slots&protected != protected || slots == protected || !WhiteCrossSolved(after) {
					continue
				}
				actions := append([]SolveAction(nil), candidate.actions...)
				if len(setup) > 0 {
					actions = append([]SolveAction{{Name: "Pair setup", Moves: setup}}, actions...)
				}
				moves := append(append([]Move(nil), setup...), candidate.moves...)
				return moves, append([]string(nil), candidate.names...), actions, true
			}
		}
		if current.depth == 2 {
			continue
		}
		for yaw := 0; yaw < 4; yaw++ {
			for _, text := range []string{"R U R'", "R U' R'", "R U2 R'"} {
				trigger, _ := ParseMoves(text)
				seq := fixedFrameMoves(append(append(yawMoves(yaw), trigger...), inverseSequence(yawMoves(yaw))...))
				next := current.cube.clone()
				next.ApplyMoves(seq)
				if cfopSlots(next)&protected != protected || !WhiteCrossSolved(next) {
					continue
				}
				key := next.String()
				if seen[key] {
					continue
				}
				seen[key] = true
				queue = append(queue, node{next, append(append([]Move(nil), current.setup...), seq...), current.depth + 1})
			}
		}
	}
	return nil, nil, nil, false
}

func solveCFOP(c *Cube) (*SolverResult, error) {
	started := time.Now()
	if err := Validate3x3(c); err != nil {
		return nil, err
	}
	work, rotations, _ := canonical3x3(c)
	result := &SolverResult{}
	add := func(name string, names []string, moves []Move, actions []SolveAction, explanation string) {
		// Returned stage slices must not expose the immutable recognition cache.
		moves = append([]Move(nil), moves...)
		names = append([]string(nil), names...)
		actions = append([]SolveAction(nil), actions...)
		for i := range actions {
			actions[i].Moves = append([]Move(nil), actions[i].Moves...)
			if actions[i].pattern != nil {
				actions[i].pattern = actions[i].pattern.clone()
			}
		}
		work.ApplyMoves(moves)
		result.Solution = append(result.Solution, moves...)
		result.Stages = append(result.Stages, SolveStage{Name: name, Cases: names, Moves: moves, After: work.clone(), Actions: actions, Explanation: explanation})
	}
	cross, ok := FindPattern(work, cfopTarget(0), nil, 8)
	if !ok {
		return nil, fmt.Errorf("CFOP cross exceeded eight turns")
	}
	// The search used the canonical copy; replay the grip change exactly once
	// from the user's original frame when recording the Cross checkpoint.
	work = c.clone()
	add("Cross", []string{"Optimal white cross"}, append(rotations, cross...), nil, "Align the four white edges with their side centers using a shortest cross search.")
	cfopOnce.Do(loadCFOPDatabase)
	if cfopDB.err != nil {
		return nil, cfopDB.err
	}
	for n := 1; n <= 4; n++ {
		protected := cfopSlots(work)
		if protected == 15 {
			add(fmt.Sprintf("F2L %d", n), []string{"Skip"}, nil, nil, "This pair is already in place; keep it solved.")
			continue
		}
		chosen, names, actions, found := findF2LCase(work)
		if !found {
			return nil, fmt.Errorf("CFOP F2L %d has no recognized insertion", n)
		}
		after := work.clone()
		after.ApplyMoves(chosen)
		var slots []string
		for slot, label := range []string{"FR", "FL", "BL", "BR"} {
			if cfopSlots(after)&(1<<slot) != 0 && protected&(1<<slot) == 0 {
				slots = append(slots, label)
			}
		}
		add(fmt.Sprintf("F2L %d", n), names, chosen, actions,
			"Solve the "+strings.Join(slots, " and ")+" corner–edge pair. Free trapped pieces, align their stickers, then use the pictured case to insert without disturbing finished pairs.")
		if cfopSlots(work)&protected != protected || cfopSlots(work) == protected || !WhiteCrossSolved(work) {
			return nil, fmt.Errorf("CFOP F2L checkpoint failed")
		}
	}
	for _, stage := range []struct {
		name  string
		cases []cfopCase
	}{{"OLL", cfopDB.oll}, {"PLL", cfopDB.pll}} {
		found := false
		for _, candidate := range stage.cases {
			if matchesStickerPattern(work, candidate.pattern) {
				names := candidate.names
				if len(names) == 0 {
					names = []string{"Skip"}
				}
				why := "Match the yellow sticker pattern and orient the last layer while keeping all four pairs solved."
				if stage.name == "PLL" {
					why = "Match the side sticker cycle and permute the last layer, then align the top face."
				}
				if len(candidate.moves) == 0 {
					why = "This last-layer step is already complete."
				}
				add(stage.name, names, candidate.moves, candidate.actions, why)
				found = true
				break
			}
		}
		if !found {
			return nil, fmt.Errorf("CFOP %s pattern not found", stage.name)
		}
		if cfopSlots(work) != 15 || !OLLSolved(work) {
			return nil, fmt.Errorf("CFOP %s checkpoint failed", stage.name)
		}
	}
	replay := c.clone()
	replay.ApplyMoves(result.Solution)
	if !work.IsSolved() || !replay.IsSolved() {
		return nil, fmt.Errorf("CFOP returned an incomplete solution")
	}
	result.Steps = len(result.Solution)
	result.Duration = time.Since(started)
	return result, nil
}

func (s SolveStage) CaseName() string { return strings.Join(s.Cases, " + ") }

func cfopAlgorithmName(a Algorithm, category string) string {
	if strings.HasPrefix(a.CaseID, category+"-") {
		return a.CaseID + " · " + a.Name
	}
	for i, alias := range a.Aliases {
		if strings.HasPrefix(alias, category+"-") {
			name := a.Name
			if i+1 < len(a.Aliases) {
				name = a.Aliases[i+1]
			}
			return alias + " · " + name
		}
	}
	return a.CaseID + " · " + a.Name
}
