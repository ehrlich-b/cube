package cube

import (
	"fmt"
	"math/bits"
	"time"
)

// KociembaOptions controls a time-limited two-phase search. TargetLength is a
// stopping goal in face turns, not a proof of optimality. Successful results
// have at most max(20, TargetLength) face turns, including on timeout.
// TimeLimit covers search; one-time table initialization is separate so cold
// Web Workers can finish building tables and still receive a search budget.
type KociembaOptions struct {
	TargetLength int
	TimeLimit    time.Duration
}

// Coordinates are at most 40,319 and candidate masks use only 18 bits.
// Compact cursors reduce the stacks copied into each scheduled search view.
type phaseNode struct {
	a, b, c uint16
	next    uint32
}

// Explicit DFS stacks let all six views share the budget without restarting
// searches. A difficult phase-two endpoint cannot monopolize the entire solve.
type twoPhase struct {
	root                                       cubie
	faceMap                                    [6]Face
	inverse                                    bool
	preMoves                                   []int
	swapPre, pendingAlternate, alternateActive bool
	endpoint                                   cubie
	endpointPrev                               int
	path                                       [30]int
	one                                        [31]phaseNode
	two                                        [31]phaseNode
	depth, level                               int
	depth2, level2                             int
	active2                                    bool
	nodes                                      uint64
	complete                                   bool
}

func (s *twoPhase) startDepth(depth int) {
	s.depth, s.level = depth, 0
	s.active2, s.pendingAlternate, s.alternateActive = false, false, false
	s.one[0] = phaseNode{a: uint16(s.root.twist()), b: uint16(s.root.flip()), c: uint16(s.root.slice()), next: uint32(phase1SearchCandidates[18])}
}

// advance visits a bounded number of nodes, retaining both DFS cursors. The
// total bound tightens immediately when any view finds a shorter solution.
func (s *twoPhase) advance(t *coordinateTables, bound, quantum int) ([]int, bool) {
	visited := 0
	defer func() { s.nodes += uint64(visited) }()
	for visited < quantum {
		visited++
		if !s.active2 && s.pendingAlternate {
			s.pendingAlternate, s.alternateActive = false, true
			state := cubieMoves[s.preMoves[0]/3*3+1].mul(s.endpoint)
			s.startPhaseTwo(t, state, s.endpointPrev, bound)
			continue
		}
		if s.active2 {
			if s.depth2 > s.phaseTwoDepth(bound) {
				s.active2 = false
				continue
			}
			if s.level2 < 0 {
				s.active2 = false
				continue
			}
			if s.level2 == s.depth2 || (s.two[s.level2].a == 0 && s.two[s.level2].b == 0 && s.two[s.level2].c == 0) {
				path := s.path[:s.depth+s.level2]
				// A half turn ending phase two can merge with the first
				// pre-move. Charge the simplified answer to the total budget.
				if s.solutionLength(path) > bound+len(s.preMoves) {
					s.level2--
					continue
				}
				s.active2 = false
				return append([]int{}, path...), false
			}
			n := &s.two[s.level2]
			if n.next == 0 {
				s.level2--
				continue
			}
			level := s.depth + s.level2
			left := s.depth2 - s.level2
			corners := (*[18]uint16)(t.Corner[int(n.a)*18:])
			edges := (*[18]uint16)(t.Edge2[int(n.b)*18:])
			slices := (*[18]uint16)(t.Slice2[int(n.c)*18:])
			next := n.next
			for {
				rank := bits.TrailingZeros32(next)
				m := searchMoveOrder[rank]
				next &= next - 1
				a, b, c := corners[m], edges[m], slices[m]
				inverse := t.phase2InverseBound(int(a), int(b), int(c))
				if inverse > left+1 {
					// A bound above left+1 rules out the parent. Each further
					// ancestor gains a turn and loses one from the bound.
					s.level2 -= min(s.level2+1, (inverse-left)/2)
					break
				}
				if inverse > left {
					next &^= 7 << (rank / 3 * 3)
				} else if inverse < left && !t.phase2ForwardPruned(int(a), int(b), int(c), left-1) {
					s.path[level] = m
					s.level2++
					s.two[s.level2] = phaseNode{a: a, b: b, c: c, next: uint32(phase2SearchCandidates[m])}
					break
				}
				if next == 0 || visited == quantum {
					break
				}
				visited++
			}
			n.next = next
			continue
		}
		if s.level < 0 || s.depth > bound {
			return nil, true
		}
		if s.level == s.depth {
			// A final subgroup move just duplicates an endpoint at a smaller
			// phase-one depth. Move it into phase two instead.
			s.level--
			if !s.complete && s.depth > 0 && isPhase2Move(s.path[s.depth-1]) {
				continue
			}
			state := s.root
			for _, m := range s.path[:s.depth] {
				state = state.mul(cubieMoves[m])
			}
			prev := 18
			if s.depth > 0 {
				prev = s.path[s.depth-1]
			}
			s.endpoint, s.endpointPrev = state, prev
			s.pendingAlternate, s.alternateActive = s.swapPre, false
			s.startPhaseTwo(t, state, prev, bound)
			continue
		}
		n := &s.one[s.level]
		// A subgroup excursion of fewer than five turns cannot produce a
		// new phase-one endpoint with our canonical consecutive-face rule.
		// Its subgroup turns belong at the start of phase two instead.
		if !s.complete && n.a == 0 && n.b == 0 && n.c == 0 && s.depth-s.level < 5 {
			s.level--
			continue
		}
		if n.next == 0 {
			s.level--
			continue
		}
		left := s.depth - s.level - 1
		twists := &t.searchTwistMoves[n.a]
		flips := &t.searchFlipMoves[n.b]
		slices := &t.searchSliceMoves[n.c]
		// Pruned siblings share transition rows and depth. Charge each probe
		// to the same work quantum as a visit through the outer loop.
		next := n.next
		for {
			rank := bits.TrailingZeros32(next)
			next &= next - 1
			a, b, c := twists[rank], flips[rank], slices[rank]
			var h int
			switch {
			case useLargePhase1:
				h = t.twoPhaseBound(int(a), int(b), int(c))
			case left <= 4:
				h = t.nearPhase1Bound(int(a), int(b), int(c))
			default:
				h = int(t.searchTwistFlip[a][b])
				if h <= left {
					h = t.phase1RemainingBound(int(a), int(b), int(c), left)
				}
			}
			if h <= left {
				m := searchMoveOrder[rank]
				s.path[s.level] = m
				s.level++
				s.one[s.level] = phaseNode{a: a, b: b, c: c, next: uint32(phase1SearchCandidates[m])}
				break
			}
			// Every other power on this face is one turn from this child.
			if h > left+1 {
				next &^= 7 << (rank / 3 * 3)
			}
			if next == 0 || visited == quantum {
				break
			}
			visited++
		}
		n.next = next
	}
	return nil, false
}

func isPhase2Move(m int) bool { return m >= 12 || m%3 == 1 }

var phase1Candidates, phase2Candidates = func() ([19]int, [19]int) {
	var one, two [19]int
	for prev := range one {
		for m := range coordinateMoves {
			if prev != 18 && skipCoordinateFace(m, prev) {
				continue
			}
			one[prev] |= 1 << m
			if isPhase2Move(m) {
				two[prev] |= 1 << m
			}
		}
	}
	return one, two
}()

// Search the U/D, F/B and L/R reductions, each in both directions. Rotating
// positions AND relabeling colors conjugates the state; faceMap converts the
// answer back without adding search-orientation rotations to the solution.
func twoPhaseViews(c *Cube, t *coordinateTables) [6]twoPhase {
	var views [6]twoPhase
	home := NewCube(3)
	for axis, rotation := range []RotationType{NoRotation, X_Rotation, Z_Rotation} {
		work, frame := c.clone(), home.clone()
		if rotation != NoRotation {
			m := Move{Rotation: rotation, Clockwise: true}
			work.ApplyMove(m)
			frame.ApplyMove(m)
		}
		var recolor [6]Color
		var faces [6]Face
		for f := Front; f <= Down; f++ {
			color := frame.Faces[f][1][1]
			recolor[color] = home.Faces[f][1][1]
			for original := Front; original <= Down; original++ {
				if home.Faces[original][1][1] == color {
					faces[f] = original
				}
			}
		}
		for f := range work.Faces {
			for row := range work.Faces[f] {
				for col, color := range work.Faces[f][row] {
					work.Faces[f][row][col] = recolor[color]
				}
			}
		}
		state := readCubie(work)
		for direction := 0; direction < 2; direction++ {
			view := &views[axis*2+direction]
			view.root, view.faceMap, view.inverse = state, faces, direction == 1
			if view.inverse {
				view.root = state.inverse()
			}
			view.startDepth(t.twoPhaseBound(view.root.twist(), view.root.flip(), view.root.slice()))
		}
	}
	return views
}

func (s *twoPhase) moves(path []int) []Move {
	path = append(path, s.preSuffix()...)
	moves := make([]Move, len(path))
	for i, m := range path {
		move := coordinateMoves[m]
		move.Face = s.faceMap[move.Face]
		moves[i] = move
	}
	if s.inverse {
		return OptimizeMoves(inverseSequence(moves))
	}
	return OptimizeMoves(moves)
}

func preMoveViews(base [6]twoPhase, t *coordinateTables) []twoPhase {
	views := make([]twoPhase, 0, 54)
	views = append(views, base[:]...)
	for _, s := range base {
		for m := 0; m < 12; m++ {
			if isPhase2Move(m) {
				continue
			}
			v := s
			// Left multiplication produces a solution ending in this move:
			// m * root * path = I implies root * path * m = I.
			v.root, v.preMoves = cubieMoves[m].mul(s.root), []int{m}
			v.startDepth(t.twoPhaseBound(v.root.twist(), v.root.flip(), v.root.slice()))
			views = append(views, v)
		}
	}
	return views
}

func solveTwoPhase(c *Cube) (*SolverResult, error) {
	return solveKociemba(c, KociembaOptions{TargetLength: 20, TimeLimit: time.Second}, &kociembaSearch{softLimit: true})
}

// SolveKociemba stops on reaching TargetLength or the explicit search deadline.
// At expiry it may return an incumbent only within max(20, TargetLength) face
// turns; otherwise it returns a time-limit error. Use KociembaSolver.Solve for
// the default quality search, which continues until <=20 without a deadline.
func SolveKociemba(c *Cube, options KociembaOptions) (*SolverResult, error) {
	return solveKociemba(c, options, &kociembaSearch{})
}

// SolveKociembaProgressive retains the search cursors and reports strictly
// improving, fully replayed solutions until the budget expires. The first
// answer keeps the default <=20 contract even on a slow device. The budget
// starts after table initialization; results do not prove optimality.
func SolveKociembaProgressive(c *Cube, budget time.Duration, onImprovement func([]Move, time.Duration)) (*SolverResult, error) {
	return solveKociemba(c, KociembaOptions{TargetLength: 1, TimeLimit: budget},
		&kociembaSearch{requireSolution: true, onImprovement: onImprovement})
}

// Keep clock injection local to each solve so regression tests do not race with
// other callers. Nodes count DFS cursor operations, including pruning/backtrack
// work, rather than depending on elapsed time or processor speed.
type kociembaSearch struct {
	now             func() time.Time
	softLimit       bool
	requireSolution bool
	nodes           uint64
	onSolution      func([]Move, int) // Optional measurement of improving incumbents.
	onImprovement   func([]Move, time.Duration)
}

func solveKociemba(c *Cube, options KociembaOptions, search *kociembaSearch) (*SolverResult, error) {
	start := time.Now()
	if options.TargetLength < 1 || options.TargetLength > 30 {
		return nil, fmt.Errorf("Kociemba target length must be between 1 and 30")
	}
	if options.TimeLimit <= 0 {
		return nil, fmt.Errorf("Kociemba time limit must be positive")
	}
	if err := Validate3x3(c); err != nil {
		return nil, err
	}
	if c.IsSolved() {
		return &SolverResult{Solution: []Move{}, Duration: time.Since(start)}, nil
	}
	work, rotations, err := canonical3x3(c)
	if err != nil {
		return nil, err
	}
	if certified, ok := certifiedSuperflip(readCubie(work)); ok && options.TargetLength >= 20 {
		moves := append(compactGrip(rotations), certified...)
		check := c.clone()
		check.ApplyMoves(moves)
		if !check.IsSolved() {
			return nil, fmt.Errorf("Kociemba solution failed full-cube verification")
		}
		return &SolverResult{Solution: moves, Steps: len(moves), Duration: time.Since(start)}, nil
	}
	t := solverTables()
	if useLargePhase1 {
		phase1PatternTables(t)
	}
	base := twoPhaseViews(work, t)
	now := search.now
	if now == nil {
		now = time.Now
	}
	deadline := now().Add(options.TimeLimit)
	var best []Move
	// Reduction must finish its last stage even if the optimization budget
	// expires before the first solution, as can happen on slower WASM hosts.
	expired := func() bool {
		return !search.softLimit && (!search.requireSolution || best != nil) && !now().Before(deadline)
	}
	bound := max(20, options.TargetLength)
	stage := 0
searchStages:
	for stage <= 13+max(20, options.TargetLength) {
		views := phaseOneStageViews(base, t, stage)

		pending := make([]bool, len(views))
		active := len(views)
		for i := range pending {
			pending[i] = true
		}
		for active > 0 {
			if expired() {
				break searchStages
			}
			for i := range views {
				if !pending[i] {
					continue
				}
				if expired() {
					break searchStages
				}
				s := &views[i]
				before := s.nodes
				path, done := s.advance(t, bound-len(s.preMoves), 1024)
				search.nodes += s.nodes - before
				if path != nil {
					candidate := s.moves(path)
					if best == nil || len(candidate) < len(best) {
						best = candidate
						if search.onSolution != nil {
							search.onSolution(best, stage)
						}
						bound = len(best) - 1
						if search.onImprovement != nil {
							moves := append(compactGrip(rotations), best...)
							check := c.clone()
							if err := check.ApplyMoves(moves); err != nil || !check.IsSolved() {
								return nil, fmt.Errorf("Kociemba incumbent failed full-cube verification")
							}
							search.onImprovement(append([]Move(nil), moves...), time.Since(start))
						}
						if len(best) <= options.TargetLength {
							break searchStages
						}
						if options.TargetLength >= 18 && options.TargetLength < 20 {
							best = continueTwoPhase(base, t, best, options.TargetLength, search, expired)
							if len(best) <= options.TargetLength || expired() {
								break searchStages
							}
							bound, stage = len(best)-1, 13
							continue searchStages
						}
					}
				}
				if done {
					pending[i] = false
					active--
				}
			}
		}
		stage++
	}
	if best == nil {
		if expired() {
			return nil, fmt.Errorf("Kociemba time limit exceeded (%s) before finding a solution within %d face turns", options.TimeLimit, max(20, options.TargetLength))
		}
		return nil, fmt.Errorf("Kociemba search exhausted without a solution within %d face turns", max(20, options.TargetLength))
	}
	moves := append(compactGrip(rotations), best...)
	check := c.clone()
	check.ApplyMoves(moves)
	if !check.IsSolved() {
		return nil, fmt.Errorf("Kociemba solution failed full-cube verification")
	}
	return &SolverResult{Solution: moves, Steps: len(moves), Duration: time.Since(start)}, nil
}

// A terminal side quarter turn keeps the reduction useful. Earlier pre-moves
// include all faces; subgroup turns before the terminal turn expose different
// piece correlations. Longer suffixes permit seven-turn phase-one reductions.
func extraPreMoveViews(base []twoPhase, t *coordinateTables) []twoPhase {
	return additionalPreMoveViews(base, t, 2, 7)
}
func additionalPreMoveViews(base []twoPhase, t *coordinateTables, count, depth int) []twoPhase {
	var views []twoPhase
	var prefix [3]int
	for _, s := range base {
		if len(s.preMoves) != 0 {
			continue
		}
		var visit func(cubie, int, int)
		visit = func(root cubie, level, prev int) {
			if level == count {
				if t.twoPhaseBound(root.twist(), root.flip(), root.slice()) > depth {
					return
				}
				moves := make([]int, count)
				for i := range moves {
					moves[i] = prefix[count-1-i]
				}
				v := twoPhase{root: root, faceMap: s.faceMap, inverse: s.inverse, preMoves: moves, swapPre: true}
				v.startDepth(depth)
				views = append(views, v)
				return
			}
			for _, m := range searchMoveOrder {
				if prev >= 0 && (Face(m/3) == Face(prev/3) || oppositeFaces(Face(m/3), Face(prev/3))) {
					continue
				}
				if level == count-1 && (isPhase2Move(m) || m%3 != 2) {
					continue
				}
				prefix[level] = m
				visit(cubieMoves[m].mul(root), level+1, m)
			}
		}
		visit(s.root, 0, -1)
	}
	return views
}

func (s *twoPhase) solutionLength(path []int) int {
	var stack [40]int
	n := 0
	appendMove := func(m int) {
		if n > 0 && stack[n-1]/3 == m/3 {
			turns := (stack[n-1]%3 + m%3 + 2) % 4
			if turns == 0 {
				n--
			} else {
				stack[n-1] = m/3*3 + turns - 1
			}
		} else {
			stack[n] = m
			n++
		}
	}
	for _, m := range path {
		appendMove(m)
	}
	for _, m := range s.preSuffix() {
		appendMove(m)
	}
	return n
}

// Use U, R, F, D, L, B turn order for the two-phase probes. Keep the public
// coordinate indices and optimal-search tables unchanged.
var searchMoveOrder = func() [18]int {
	var order [18]int
	for rank, face := range []Face{Up, Right, Front, Down, Left, Back} {
		for power := 0; power < 3; power++ {
			order[rank*3+power] = int(face)*3 + power
		}
	}
	return order
}()

func orderedSearchRows(moves []uint16) [][18]uint16 {
	rows := make([][18]uint16, len(moves)/18)
	for i := range rows {
		source := (*[18]uint16)(moves[i*18:])
		for rank, move := range searchMoveOrder {
			rows[i][rank] = source[move]
		}
	}
	return rows
}

var phase1SearchCandidates, phase2SearchCandidates = func() ([19]int, [19]int) {
	var one, two [19]int
	for prev := range one {
		for rank, m := range searchMoveOrder {
			if prev != 18 && skipCoordinateFace(m, prev) {
				continue
			}
			one[prev] |= 1 << rank
			if isPhase2Move(m) {
				two[prev] |= 1 << rank
			}
		}
	}
	return one, two
}()

// Synchronize phase-one work by total length, including the pre-move suffix.
// A view cannot advance to an expensive deeper reduction while another axis
// still has cheap endpoints at this length. Pre-moves keep depth at least seven.
func phaseOneStageViews(base [6]twoPhase, t *coordinateTables, stage int) []twoPhase {
	if stage > 12 {
		// The fast reductions cap each phase. If they exhaust, enumerate every
		// phase-one depth from zero through the total bound in one original
		// view, with unrestricted phase-two suffixes and no endpoint shortcuts.
		// Any solution splits at its last non-subgroup turn (or at depth zero
		// for an all-subgroup solution), so this finite fallback is complete.
		s := base[0]
		s.complete = true
		depth := stage - 13
		if t.twoPhaseBound(s.root.twist(), s.root.flip(), s.root.slice()) > depth {
			return nil
		}
		s.startDepth(depth)
		return []twoPhase{s}
	}
	return fastPhaseOneStageViews(base, t, stage)
}

func fastPhaseOneStageViews(base [6]twoPhase, t *coordinateTables, stage int) []twoPhase {
	var views []twoPhase
	for _, s := range base {
		if t.twoPhaseBound(s.root.twist(), s.root.flip(), s.root.slice()) <= stage {
			s.startDepth(stage)
			views = append(views, s)
		}
	}
	for count := 1; count <= min(3, stage-7); count++ {
		views = append(views, additionalPreMoveViews(base[:], t, count, stage-count)...)
	}
	return views
}

// A terminal side quarter turn and its inverse differ by a left subgroup
// half turn. That changes the phase-two permutations while leaving every
// phase-one coordinate unchanged, so share the complete phase-one DFS.
func (s *twoPhase) preSuffix() []int {
	if !s.alternateActive {
		return s.preMoves
	}
	suffix := append([]int(nil), s.preMoves...)
	m := suffix[0]
	suffix[0] = m/3*3 + 2 - m%3
	return suffix
}

func (s *twoPhase) startPhaseTwo(t *coordinateTables, state cubie, prev, bound int) {
	s.two[0] = phaseNode{a: uint16(permutationRank(state.cp[:])), b: uint16(permutationRank(state.ep[:8])), c: uint16(permutationRank(state.ep[8:])), next: uint32(phase2SearchCandidates[prev])}
	s.depth2 = s.phaseTwoDepth(bound)
	if max(t.phase2Bound(int(s.two[0].a), int(s.two[0].b), int(s.two[0].c)), t.phase2InverseBound(int(s.two[0].a), int(s.two[0].b), int(s.two[0].c))) > s.depth2 {
		s.active2 = false
		return
	}
	s.level2, s.active2 = 0, true
}

func (s *twoPhase) phaseTwoDepth(bound int) int {
	if s.complete {
		return bound - s.depth
	}
	return min(12, bound-s.depth)
}

// Continue several reduction depths concurrently. Exhausting every endpoint of
// one total phase-one length can delay useful endpoints at the next length by
// seconds. Retained DFS cursors share a weighted node budget: most work goes
// to total depths twelve and thirteen, with a smaller share at eleven.
// Default solves stop before this scheduler, preserving their order and work.
func continueTwoPhase(base [6]twoPhase, t *coordinateTables, best []Move, target int, search *kociembaSearch, expired func() bool) []Move {
	type group struct {
		views          []twoPhase
		done           []bool
		active, cursor int
	}
	var groups [3]group
	stages := [3]int{12, 11, 13}
	weights := [3]int{4, 1, 4}
	active := len(groups)
	for active > 0 {
		for index := range groups {
			if expired() {
				return best
			}
			g := &groups[index]
			if g.done == nil {
				g.views = fastPhaseOneStageViews(base, t, stages[index])
				g.done = make([]bool, len(g.views))
				g.active = len(g.views)
				if g.active == 0 {
					active--
					continue
				}
			}
			if g.active == 0 {
				continue
			}
			for work := 0; work < 32768*weights[index] && g.active > 0; {
				if expired() {
					return best
				}
				i := g.cursor
				g.cursor = (i + 1) % len(g.views)
				if g.done[i] {
					continue
				}
				v := &g.views[i]
				before := v.nodes
				path, done := v.advance(t, len(best)-1-len(v.preMoves), 1024)
				visited := v.nodes - before
				search.nodes += visited
				work += int(visited)
				if done {
					g.done[i] = true
					g.active--
					if g.active == 0 {
						active--
					}
				}
				if path != nil {
					candidate := v.moves(path)
					if len(candidate) < len(best) {
						best = candidate
						if search.onSolution != nil {
							search.onSolution(best, stages[index])
						}
						if len(best) <= target {
							return best
						}
					}
				}
			}
		}
	}
	return best
}
