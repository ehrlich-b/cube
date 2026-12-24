package recon

import (
	"fmt"
	"math"
	"slices"
	"sort"
	"strings"

	"github.com/ehrlich-b/cube/internal/cube"
)

// Step names. Unread marks turns no step explains.
const (
	Cross      = "cross"
	Pair       = "pair"
	OLL        = "oll"
	PLL        = "pll"
	FirstBlock = "first block"
	NextBlock  = "second block"
	CMLL       = "cmll"
	EO         = "eo"
	Sides      = "left-right"
	LastFour   = "last four"
	Unread     = "unread"
)

// Step is one named stretch of the solve: tokens Start+1 to End. When Shared
// is set the step finishes part-way through token End, because a turn was
// merged with the next step's first turn; the next step then starts at End-1.
// When Cancelled is set its last turn was undone at once by the next step, so
// both were left out of the written solve.
type Step struct {
	Step      string   `json:"step"`
	Start     int      `json:"start"`
	End       int      `json:"end"`
	Shared    bool     `json:"shared,omitempty"`
	Cancelled bool     `json:"cancelled,omitempty"`
	Skip      bool     `json:"skip,omitempty"`  // already done when its turn came
	Parts     []string `json:"parts,omitempty"` // colours of the cross, pairs or block
	Case      string   `json:"case,omitempty"`  // standard number, or empty when there is none
	Looks     []string `json:"looks,omitempty"` // cases met on the way, when there was more than one
	Notes     []string `json:"notes,omitempty"`
	Caution   string   `json:"caution,omitempty"` // why this may be more than one step
	// Moves are tokens Start+1 to End as written; a shared one is also the
	// next step's first. HTM and STM count each token once, in the step that
	// ends on it, so the steps add up to the solve.
	Moves    string   `json:"moves"`
	HTM      int      `json:"htm"`                 // face turns: a slice is two
	STM      int      `json:"stm"`                 // slice turns: a slice is one
	CaseName string   `json:"case_name,omitempty"` // as the site titles it, such as Sune or T perm
	Cases    []string `json:"cases,omitempty"`     // a pair: every case it stood in at rest, in order
	Link     string   `json:"link,omitempty"`      // the site's page for the case, if it has one
	Better   *Better  `json:"better,omitempty"`    // shorter ways to do it, after Improve

	// Where the cube stood as the step began and ended, and every part that
	// stood or had been finished at its end.
	from, to moment
	done     parts
}

// Reading is what the reader says about a whole solve.
type Reading struct {
	Method string `json:"method"`         // cfop, roux, or empty when neither fits
	Hold   string `json:"hold,omitempty"` // top and front colours the scramble was made with; every colour named rests on it
	Solved bool   `json:"solved"`
	Tokens int    `json:"tokens"`
	HTM    int    `json:"htm"` // the whole solve, in face turns
	STM    int    `json:"stm"` // and in slice turns
	Steps  []Step `json:"steps"`
	// Caution says, for a cube left unsolved, which turn may be wrong, and
	// whether any end had to be worked out from merged turns.
	Caution string `json:"caution,omitempty"`

	// What was read, and the colours it was read as built on.
	scramble, solve []cube.Move
	on              plan
}

const noFit = "fits no CFOP or Roux step"

// Measured on merged solves whose true steps are known; see docs/RECON.md.
const mergedCaution = "ends marked shared or cancelled were worked out from merged turns; in 1 or 2 of 100 such test solves a step really ended elsewhere, so the case after it was another"

// ReadText reads a scramble and solve as written. Hold is the top and front
// colour the scramble was made with, such as CompetitionHold; nothing in the
// turns shows it, so the caller must say. Empty means DefaultHold.
func ReadText(hold, scramble, solve string) (Reading, error) {
	if strings.TrimSpace(hold) == "" {
		hold = DefaultHold
	}
	hold, first, err := parseHold(hold)
	if err != nil {
		return Reading{}, err
	}
	mixing, err := ParseSolve(scramble)
	if err != nil {
		return Reading{}, fmt.Errorf("scramble: %w", err)
	}
	second, err := ParseSolve(solve)
	if err != nil {
		return Reading{}, fmt.Errorf("solve: %w", err)
	}
	reading, err := Read(append(first, mixing...), second)
	reading.Hold = hold
	return reading, err
}

// Read applies the rule in docs/RECON.md to a scramble made in DefaultHold.
func Read(scramble, solve []cube.Move) (Reading, error) {
	all, err := moments(scramble, solve)
	if err != nil {
		return Reading{}, err
	}
	reading := Reading{Tokens: len(solve), Solved: all[len(all)-1].state.solved(), scramble: scramble, solve: solve}
	on, found := pick(all, reading.Solved)
	var changes []mend
	if !reading.Solved {
		if changes, err = mends(scramble, solve); err != nil {
			return Reading{}, err
		}
	}
	// When one change would make the solve end solved, what it was built on is
	// read from the solve with that change: it is not wrecked anywhere.
	if len(changes) > 0 {
		whole, err := changes[0].made(solve)
		if err != nil {
			return Reading{}, err
		}
		mended, err := moments(scramble, whole)
		if err != nil {
			return Reading{}, err
		}
		on, found = pick(mended, true)
	}
	if found {
		// Only now are the turns searched for ends that merging hid.
		var c chain
		if c, found = readChain(on, all, true); found {
			reading.Method, reading.Steps, reading.on = on.method, describe(on, c, all, len(solve)), on
		}
	}
	if !found {
		reading.Steps = []Step{{Step: Unread, End: len(solve), Notes: []string{noFit}}}
	}
	if !reading.Solved {
		reading.doubtUnsolved(changes, len(solve))
	}
	reading.fill(solve)
	if reading.Method == "roux" {
		reading.doubtFirstBlock(all)
	}
	if slices.ContainsFunc(reading.Steps, func(s Step) bool { return s.Shared || s.Cancelled }) {
		if reading.Caution != "" {
			reading.Caution += "; "
		}
		reading.Caution += mergedCaution
	}
	return reading, nil
}

// doubtFirstBlock warns when a block stood before the one named first. Merged
// turns can make another block's reading the tidier one, and the steps then
// carry the wrong colours and cases. Nothing in the turns settles which block
// was meant, so the reading is kept and the doubt said.
func (r *Reading) doubtFirstBlock(all []moment) {
	first := &r.Steps[0]
	if first.Step != FirstBlock {
		return
	}
	end := 2 * first.End
	if first.Shared {
		end-- // it finishes inside its last token
	}
	for _, m := range all {
		if !m.open() || m.time() >= end {
			continue
		}
		for _, p := range plans("roux") {
			for _, done := range p.parts(m.state) {
				side := l
				if done&leftBlock == 0 {
					side = cube.Right
				}
				text := fmt.Sprintf("the %s-%s block already stood after turn %d, before the block named here was done: if that was your first block, the colours and cases from here on are wrong", p.colour(side), p.colour(d), m.token)
				if first.Caution != "" {
					text = first.Caution + "; " + text
				}
				first.Caution = text
				return
			}
		}
	}
}

// Site is where the case pages are. OLL, PLL and F2L cases have one.
const Site = "https://cube.ehrlich.dev/"

// slotPages ends the address of an F2L page for each pair. The site draws a
// pair in its slot with yellow on top, blue in front and the white cross below;
// front right is the plain address.
var slotPages = map[string]string{"blue-red": "", "blue-orange": "-FL", "green-orange": "-BL", "green-red": "-BR"}

// fill sets what follows from a step's bounds and case.
func (r *Reading) fill(solve []cube.Move) {
	counted := 0
	for i := range r.Steps {
		s := &r.Steps[i]
		s.Moves = cube.FormatMoves(solve[s.Start:s.End])
		end := s.End
		if s.Shared {
			end-- // the next step counts it
		}
		for ; counted < end; counted++ {
			htm, stm := turnCount(solve[counted])
			s.HTM, s.STM = s.HTM+htm, s.STM+stm
		}
		r.HTM, r.STM = r.HTM+s.HTM, r.STM+s.STM
		s.CaseName = caseName(s.Case)
		switch {
		case (s.Step == OLL || s.Step == PLL) && s.CaseName != "":
			s.Link = Site + "#" + s.Case
		case s.Step == Pair && s.Case != "":
			s.Link = Site + "#" + s.Case
			// On another cross colour the site's slots are not these, so the
			// case opens in front right.
			if r.Steps[0].Step == Cross && r.Steps[0].Parts[0] == "white" {
				s.Link += slotPages[s.Parts[0]]
			}
		}
	}
}

// turnCount is what one token adds in each metric. With the centers held still
// a token turns one outer layer or both of one axis: a face or wide turn is one
// turn in both metrics, a slice two face turns and one slice turn, and a
// rotation, however written, none.
func turnCount(m cube.Move) (htm, stm int) {
	t, err := turnState(m)
	if err != nil {
		return 0, 0 // the moments have already refused it
	}
	turn, ok := axisTurns[byCenters(t)]
	if !ok {
		return 0, 0
	}
	return btoi(turn.a > 0) + btoi(turn.b > 0), 1
}

// caseName is the site's title for an OLL or PLL case; other cases have none.
func caseName(id string) string {
	if key, ok := strings.CutPrefix(id, "PLL-"); ok {
		return key + " perm"
	}
	return tables().names[id]
}

// pick settles the method and colours by where the cube really stood. Every
// finished CFOP first two layers also holds two blocks, and a Roux block can
// make a cross by luck, so some solves fit both. Then the reading with more
// separate steps holds; if they tie, it is CFOP when the cross stood before
// both blocks did. In an unsolved cube a wrong turn may have wrecked everything
// after it, and later steps may stand there by luck, so there the reading that
// starts first holds.
func pick(all []moment, solved bool) (on plan, found bool) {
	cfop, cfopPlan, isCFOP := choose("cfop", all, solved)
	roux, rouxPlan, isRoux := choose("roux", all, solved)
	if isRoux && isCFOP {
		if solved {
			isRoux = len(cfop.points) < len(roux.points) ||
				len(cfop.points) == len(roux.points) && cfop.points[0].time() >= roux.built(bothBlocks)
		} else {
			isRoux = sooner(roux, cfop)
		}
	}
	if isRoux {
		return rouxPlan, true
	}
	return cfopPlan, isCFOP
}

// choose reads the solve under every colour choice of a method and keeps the
// best. In an unsolved cube two choices that do equally well are no evidence of
// either, so neither is named.
func choose(method string, all []moment, solved bool) (best chain, on plan, found bool) {
	tied := false
	for _, p := range plans(method) {
		c, ok := readChain(p, all, false)
		if !ok || !fits(method, c, solved) {
			continue
		}
		before := sooner
		if solved {
			before = func(a, b chain) bool { return preferred(method, a, b) }
		}
		switch {
		case !found || before(c, best):
			best, on, found, tied = c, p, true, false
		case !solved && !before(best, c):
			tied = true
		}
	}
	return best, on, found && !tied
}

// sooner picks between readings of an unsolved cube: the one whose first step
// ends first, then the one with more steps, then whichever ends a step first.
func sooner(a, b chain) bool {
	if x, y := a.points[0].time(), b.points[0].time(); x != y {
		return x < y
	}
	if len(a.points) != len(b.points) {
		return len(a.points) > len(b.points)
	}
	for i := range a.points {
		if x, y := a.points[i].time(), b.points[i].time(); x != y {
			return x < y
		}
	}
	return false
}

// built is when the given parts first stood together, or never.
func (c chain) built(complete parts) int {
	for _, p := range c.points {
		if p.done&complete == complete {
			return p.time()
		}
	}
	return math.MaxInt
}

// fits refuses a reading that does not carry a solved cube to its end, or
// whose blocks all arrive at once: that is how any other method looks when it
// finishes, not evidence of this one.
func fits(method string, c chain, solved bool) bool {
	first, last := c.points[0].done, c.points[len(c.points)-1].done
	if solved && last != finish(method) {
		return false
	}
	built, pairSteps := false, 0
	for i, p := range c.points {
		if i > 0 && p.done&allPairs != c.points[i-1].done&allPairs {
			pairSteps++
		}
		built = built || p.done&bothBlocks == bothBlocks && p.done&(corners|edgeFlips) != corners|edgeFlips
	}
	if method == "cfop" {
		return (first&allPairs).count() <= mostPairs && (last&allPairs != allPairs || pairSteps >= 2)
	}
	// A solved Roux solve needs four separate moments, five when the corners
	// came along with the second block.
	needs := 4
	for _, p := range c.points {
		if p.done&bothBlocks == bothBlocks {
			needs += btoi(p.done&corners != 0)
			break
		}
	}
	return first&bothBlocks != bothBlocks && (built || last&bothBlocks != bothBlocks) && (!solved || len(c.points) >= needs)
}

func finish(method string) parts {
	if method == "roux" {
		return rouxFinish
	}
	return cfopFinish
}

// preferred picks between colours: more separate steps, then whichever has
// its blocks or all its pairs first.
func preferred(method string, a, b chain) bool {
	if len(a.points) != len(b.points) {
		return len(a.points) > len(b.points)
	}
	complete := allPairs
	if method == "roux" {
		complete = bothBlocks
	}
	if x, y := a.built(complete), b.built(complete); x != y {
		return x < y
	}
	return a.points[0].time() < b.points[0].time()
}

var colours = [6]string{"blue", "green", "orange", "red", "yellow", "white"}

func (p plan) colour(side cube.Face) string { return colours[faceOf(int(p.hold[at(side, 1, 1)]))] }

func (p plan) pairName(slot int) string {
	names := []string{p.colour(pairSides[slot][0]), p.colour(pairSides[slot][1])}
	sort.Strings(names)
	return strings.Join(names, "-")
}

// writer turns the chain's points into steps.
type writer struct {
	plan   plan
	all    []moment // where the solve really stood
	hidden []moment // those, and the moments inside turns
	steps  []Step
	at     moment
	tokens int
}

// add closes a step at the given moment, starting where the last one ended.
func (w *writer) add(s Step, end moment) {
	s.Start, s.End, s.Shared, s.Cancelled = w.at.token, end.token, end.inside, end.undone
	s.from, s.to = w.at, end
	if end.inside {
		s.End++
	}
	w.at = end
	w.steps = append(w.steps, s)
}

// skip records a step that was already done when the last one ended.
func (w *writer) skip(name string) {
	w.steps = append(w.steps, Step{Step: name, Start: w.at.token, End: w.at.token, Skip: true, from: w.at, to: w.at})
}

// between lists the moments the solve really stood at from the step's start
// up to, not including, its end; the start itself may be inside a turn.
func (w *writer) between(end moment) []state {
	out := []state{view(w.at.state, w.plan.hold)}
	for _, m := range w.all { // w.all has open moments only
		if m.time() > w.at.time() && m.time() < end.time() {
			out = append(out, view(m.state, w.plan.hold))
		}
	}
	return out
}

func describe(p plan, c chain, all []moment, tokens int) []Step {
	w := &writer{plan: p, hidden: all, at: all[0], tokens: tokens}
	for _, m := range all {
		if m.open() {
			w.all = append(w.all, m)
		}
	}
	if p.method == "cfop" {
		w.cfop(c)
	} else {
		w.roux(c)
	}
	w.finish()
	return w.steps
}

func (w *writer) cfop(c chain) {
	done := parts(0)
	for i, point := range c.points {
		gained, from, step := point.done&^done, w.at, len(w.steps)
		if i == 0 {
			w.cross(c, gained&allPairs)
		} else if gained&allPairs != 0 {
			w.pairs(done, gained&allPairs, point.moment)
		}
		if gained&oriented != 0 {
			if gained&allPairs != 0 || i == 0 {
				w.skip(OLL)
			} else {
				w.lastLayer(OLL, allPairs, ollCase, point.moment)
			}
		}
		if gained&placed != 0 {
			if gained&oriented != 0 {
				w.skip(PLL)
			} else {
				w.lastLayer(PLL, allPairs|oriented, pllCase, point.moment)
			}
		}
		w.doubt(from, step, done, point.done, i == 0)
		w.stood(step, point.done)
		done = point.done
	}
}

// stood notes on each step from the given one which parts stood when it ended.
func (w *writer) stood(step int, done parts) {
	for ; step < len(w.steps); step++ {
		w.steps[step].done = done
	}
}

// doubt puts a caution on a stretch that ended several steps at once: on each
// of its steps when another end was found, else only on the last.
func (w *writer) doubt(from moment, step int, before, after parts, first bool) {
	units := (after &^ before).count()
	if first && w.plan.method == "cfop" {
		units++ // the cross itself
	}
	if units < 2 || w.at.time() == from.time() {
		return
	}
	text, found := w.caution(from, before, after, first)
	if !found {
		step = len(w.steps) - 1
	}
	for ; step < len(w.steps); step++ {
		w.steps[step].Caution = text
	}
}

func (w *writer) cross(c chain, with parts) {
	end := c.points[0].moment
	s := Step{Step: Cross, Parts: []string{w.plan.colour(d)}, Skip: end.token == 0}
	for slot := range pairCorner {
		if with&(1<<slot) != 0 {
			s.Parts = append(s.Parts, w.plan.pairName(slot))
		}
	}
	if n := with.count(); n > 0 {
		s.Notes = append(s.Notes, strings.Repeat("x", n)+"-cross")
	}
	now := view(end.state, w.plan.hold)
	for slot := range pairCorner {
		if with&(1<<slot) == 0 && joinedOnTop(now, slot) {
			s.Notes = append(s.Notes, w.plan.pairName(slot)+" pair already joined")
		}
	}
	w.add(s, end)
}

// joinedOnTop reports whether a pair stands together in the top layer, corner
// and edge touching with both side colours agreeing.
func joinedOnTop(s state, slot int) bool {
	where := s.inverse()
	corner, edge := pairCorner[slot], pairEdge[slot]
	for _, p := range corner {
		if !topLayer(int(where[p])) {
			return false
		}
	}
	agree := 0
	for _, e := range edge {
		if !topLayer(int(where[e])) {
			return false
		}
		for _, c := range corner {
			// The same colour, on the same face, on two pieces that touch.
			if faceOf(e) == faceOf(c) && faceOf(int(where[e])) == faceOf(int(where[c])) && besides(int(where[e]), int(where[c])) {
				agree++
			}
		}
	}
	return agree == 2
}

func topLayer(p int) bool { return faceOf(p) == u || faceOf(p) != d && p%9 < 3 }

func besides(p, q int) bool {
	rows, cols := p%9/3-q%9/3, p%3-q%3
	return rows*rows+cols*cols == 1
}

func (w *writer) pairs(before, gained parts, end moment) {
	s := Step{Step: Pair}
	path := w.between(end)
	var rests []state
	for _, now := range path {
		for _, done := range cfopRest(now) {
			if done&before == before {
				rests = append(rests, now)
			}
		}
	}
	for slot := range pairCorner {
		if gained&(1<<slot) == 0 {
			continue
		}
		s.Parts = append(s.Parts, w.plan.pairName(slot))
		if gained.count() > 1 {
			continue
		}
		start := path[0]
		if stuck := stuckIn(start, slot); stuck != "" {
			s.Notes = append(s.Notes, "started with the "+stuck+" in another slot")
		}
		for _, now := range rests {
			if c, ok := pairCase(now, slot); ok {
				s.Case = c.ID
				break
			}
		}
		for _, now := range rests {
			if c, ok := pairCase(now, slot); ok && !slices.Contains(s.Cases, c.ID) {
				s.Cases = append(s.Cases, c.ID)
			}
		}
		if len(rests) > 0 {
			last := rests[len(rests)-1]
			cornerHome, edgeHome := home(last, pairCorner[slot]), home(last, pairEdge[slot])
			if cornerHome != edgeHome {
				piece := map[bool]string{true: "edge", false: "corner"}[cornerHome]
				s.Notes = append(s.Notes, "keyhole: only the "+piece+" went in last")
			}
		}
	}
	if len(s.Parts) > 1 {
		s.Notes = append(s.Notes, "finished at the same moment")
	}
	w.add(s, end)
}

// stuckIn names the pieces of a pair that sit in some other slot.
func stuckIn(s state, slot int) string {
	where := s.inverse()
	var stuck []string
	inOther := func(piece []int, slots [4][]int) bool {
		for other, positions := range slots {
			for _, p := range positions {
				if other != slot && int(where[piece[0]]) == p {
					return true
				}
			}
		}
		return false
	}
	if inOther(pairCorner[slot], pairCorner) {
		stuck = append(stuck, "corner")
	}
	if inOther(pairEdge[slot], pairEdge) {
		stuck = append(stuck, "edge")
	}
	return strings.Join(stuck, " and ")
}

// lastLayer closes an OLL, PLL or CMLL. Each time the finished parts came back
// together the cube stood at a case; more than one such case is more than one
// look, unless only the top was turned in between.
func (w *writer) lastLayer(name string, needs parts, lookup func(state) (Case, bool), end moment) {
	var met []state
	for _, now := range w.between(end) {
		for _, done := range w.plan.rest(now) {
			if done&needs != needs {
				continue
			}
			if name == CMLL {
				now = squared(now)
			}
			if len(met) == 0 || !sameButTop(met[len(met)-1], now, name == CMLL) {
				met = append(met, now)
			}
		}
	}
	s := Step{Step: name}
	for _, now := range met {
		label := "no known case"
		if c, ok := lookup(now); ok {
			label = c.ID
		}
		s.Looks = append(s.Looks, label)
	}
	if len(s.Looks) > 0 {
		s.Case = s.Looks[0]
	}
	if len(s.Looks) == 1 {
		s.Looks = nil
	}
	if name == OLL && len(met) > 0 && topCross(met[0]) {
		s.Notes = append(s.Notes, "edges already oriented")
	}
	w.add(s, end)
}

func topCross(s state) bool {
	for _, p := range []int{1, 3, 5, 7} {
		if faceOf(int(s[at(u, p/3, p%3)])) != u {
			return false
		}
	}
	return true
}

func sameButTop(a, b state, cornersOnly bool) bool {
	for n := 0; n < 4; n++ {
		same := a == b
		if cornersOnly {
			same = true
			for p := range a {
				if topCorners[p] && a[p] != b[p] {
					same = false
				}
			}
		}
		if same {
			return true
		}
		a = mul(a, upTurn)
	}
	return false
}

// squared holds a Roux state by its blocks, whatever the middle layer does.
func squared(s state) state {
	for n, slide := range slides {
		if placedAs(s, slide, leftSet) && placedAs(s, slide, rightSet) {
			return mul(s, slides[(4-n)%4])
		}
	}
	return s
}

func (w *writer) roux(c chain) {
	done := parts(0)
	named := []struct {
		name string
		part parts
	}{{CMLL, corners}, {EO, edgeFlips}, {Sides, sideEdges}, {LastFour, everything}}
	for i, point := range c.points {
		gained, from, step := point.done&^done, w.at, len(w.steps)
		used := false // the first step finished here takes the turns; the rest are skips
		if i == 0 {
			s := Step{Step: FirstBlock, Parts: w.block(gained), Skip: point.token == 0}
			w.add(s, point.moment)
			used = true
		} else if gained&bothBlocks != 0 {
			w.add(Step{Step: NextBlock, Parts: w.block(gained)}, point.moment)
			used = true
		}
		for _, next := range named {
			switch {
			case gained&next.part == 0:
			case used:
				w.skip(next.name)
			case next.part == corners:
				w.lastLayer(CMLL, bothBlocks, cmllCase, point.moment)
				used = true
			default:
				w.add(Step{Step: next.name}, point.moment)
				used = true
			}
		}
		w.doubt(from, step, done, point.done, i == 0)
		w.stood(step, point.done)
		done = point.done
	}
}

func (w *writer) block(gained parts) []string {
	side := l
	if gained&leftBlock == 0 {
		side = r
	}
	return []string{w.plan.colour(side), w.plan.colour(d)}
}

// finish gives the last step any closing top turns and rotations, and marks
// whatever is left as unread.
func (w *writer) finish() {
	last := &w.steps[len(w.steps)-1]
	if last.Step == PLL {
		topped, ended := !w.at.state.solved(), false
		for _, m := range w.all {
			if m.time() <= w.at.time() {
				continue
			}
			if !solvedButTop(view(m.state, w.plan.hold)) {
				if w.at.state.solved() {
					break // whatever follows is no part of the PLL
				}
				continue // a turn made and taken back before the closing one
			}
			topped = topped || !m.state.solved()
			if m.state.solved() {
				last.End, last.to, w.at = m.token, m, m
				last.Shared = false
				ended = true
			}
		}
		if topped && ended {
			last.Notes = append(last.Notes, "ends with a top turn")
		}
	}
	end := w.all[len(w.all)-1]
	if last.Step == PLL && !end.state.solved() && !w.at.state.solved() && solvedButTop(view(end.state, w.plan.hold)) {
		last.End, last.Shared, last.to, w.at = w.tokens, false, end, end // top turns that never met the rest
	}
	if w.at.token == w.tokens {
		if last.Step == PLL && !w.at.state.solved() {
			last.Notes = append(last.Notes, shortNote)
		}
		return
	}
	still := true
	for _, m := range w.all {
		if m.time() > w.at.time() && m.state != w.at.state {
			still = false
		}
	}
	if still {
		last.End, w.at.token = w.tokens, w.tokens
		return
	}
	note := "no step finishes in these turns"
	if w.at.state.solved() {
		note = "turns after the cube was solved"
	}
	w.steps = append(w.steps, Step{Step: Unread, Start: w.at.token, End: w.tokens, Notes: []string{note}})
}

// listedCases is how many F2L cases the solver's data file has, F2L-1 onwards.
const listedCases = 23

// listedCase is the first listed case a pair came to, when it began in one
// that is not listed.
func listedCase(first string, met []string) string {
	number := func(id string) (n int) {
		fmt.Sscanf(id, "F2L-%d", &n)
		return n
	}
	if number(first) <= listedCases {
		return ""
	}
	for _, id := range met {
		if n := number(id); n > 0 && n <= listedCases {
			return id
		}
	}
	return ""
}

// Text sets out a reading one step a line, with the turns each step used.
func (r Reading) Text(solve []cube.Move) string {
	var out strings.Builder
	for _, s := range r.Steps {
		name := s.Step
		if len(s.Parts) > 0 {
			name += " " + strings.Join(s.Parts, ", ")
		}
		if s.Case != "" {
			name += " " + s.Case
		}
		if s.Skip {
			name += " (skip)"
		}
		if s.CaseName != "" {
			name += " " + s.CaseName
		}
		turns := cube.FormatMoves(solve[s.Start:s.End])
		if s.Shared {
			turns += " (last turn shared)"
		}
		if s.Cancelled {
			turns += " (a closing turn cancelled)"
		}
		fmt.Fprintf(&out, "%d-%d | %s", s.Start, s.End, name)
		if turns != "" {
			out.WriteString(" | " + turns)
		}
		fmt.Fprintf(&out, " | %d HTM, %d STM", s.HTM, s.STM)
		notes := append([]string(nil), s.Notes...)
		// The solver's list stops at F2L-23: say which of those the pair came
		// to after its set-up turns.
		if then := listedCase(s.Case, s.Cases); then != "" {
			notes = append(notes, "then "+then)
		}
		if len(s.Looks) > 0 {
			notes = append(notes, "looks: "+strings.Join(s.Looks, ", then "))
		}
		if s.Caution != "" {
			notes = append(notes, "CAUTION: "+s.Caution)
		}
		if len(notes) > 0 {
			out.WriteString(" | " + strings.Join(notes, "; "))
		}
		out.WriteByte('\n')
		if s.Better != nil {
			out.WriteString(s.Better.text(s))
		}
	}
	return out.String()
}
