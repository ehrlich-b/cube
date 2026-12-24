package recon

import "slices"

// point is a moment at rest under a plan.
type point struct {
	moment
	done parts
	idle bool // inside turns that were made and taken straight back
}

// open is a moment the cube really stood in, between two written turns.
func (m moment) open() bool { return !m.inside && !m.undone }

func (m moment) time() int {
	if m.inside {
		return 2*m.token + 1
	}
	return 2 * m.token
}

// chain is the reading of a solve under one plan: moments at which the
// finished parts grow, each set holding all of the one before.
type chain struct {
	points []point
	hidden int // how far the reading leans on moments that merging hid
	lost   int // open moments, before the blocks or pairs are complete, that had lost a finished part
}

// better orders readings: name the most separate steps; then lean least on
// parts that were taken out again; then finish each step as early as
// possible; then use the fewest hidden moments.
func better(a, b chain) bool {
	if len(a.points) != len(b.points) {
		return len(a.points) > len(b.points)
	}
	if a.lost != b.lost {
		return a.lost < b.lost
	}
	for i := range a.points {
		if x, y := a.points[i].time(), b.points[i].time(); x != y {
			return x < y
		}
	}
	return a.hidden < b.hidden
}

// mostPairs is the most pairs one step can finish: two slots filled by one
// insertion, or an xx-cross. Three or more arriving together is how a solve by
// some other method looks when it ends.
const mostPairs = 2

// restsOf lists the moments at rest under a plan. With look set it also lists
// ends that merging hid: part-way through a written turn, or one turn off the
// path where a turn and its undoing were both left out. A hidden moment counts
// only when no open moment beside it already has the same parts.
func restsOf(p plan, all []moment, look bool) (rests []point) {
	open := make([][]parts, len(all))  // finished parts at this or the next open moment
	ahead := make([][]parts, len(all)) // finished parts once the turn after this moment is done
	var next, later []parts
	after := all[len(all)-1].state
	for i := len(all) - 1; i >= 0; i-- {
		if all[i].open() {
			if all[i].state != after { // a rotation changes nothing, so look past it
				later, after = next, all[i].state
			}
			next = p.parts(all[i].state)
			ahead[i] = later
		} else {
			ahead[i] = next
		}
		open[i] = next
	}
	stood := map[state]bool{} // a state the cube really stood in is not hidden
	latest := map[state]int{} // the last open moment in each state
	for i, m := range all {
		if m.open() {
			stood[m.state] = true
			latest[m.state] = i
		}
	}
	// Turns made and taken straight back change nothing: look ahead from the
	// last time the cube stood in this state, forgive what they broke, and look
	// among them for no hidden end, since merging leaves no such turns.
	idle, until := make([]bool, len(all)), 0
	taken := make([]bool, all[len(all)-1].token) // turns that are part of such a stretch
	for i, m := range all {
		if m.open() {
			idle[i] = i < until && latest[m.state] < until
			until = max(until, latest[m.state])
			if back := all[latest[m.state]].token; back > m.token {
				for t := m.token; t < back; t++ {
					taken[t] = true
				}
			}
		}
	}
	for i, m := range all {
		if m.open() {
			ahead[i] = append(slices.Clone(ahead[i]), ahead[latest[m.state]]...)
		}
	}
	var last []parts // finished parts at the last open moment
	for i, m := range all {
		here := open[i]
		if m.open() {
			last = here
		} else if look && !stood[m.state] && !(m.inside && taken[m.token]) {
			here = p.parts(m.state)
		} else {
			continue
		}
		for _, done := range here {
			if m.open() || !holds(ahead[i], done) {
				rests = append(rests, point{m, done, idle[i]})
			}
		}
		// Off the path inside a stretch of undone turns is no merge either.
		amid := m.inside && taken[m.token] || m.open() && m.token > 0 && m.token < len(taken) && taken[m.token-1] && taken[m.token]
		if !look || amid {
			continue
		}
		for f := range facePowers {
			if m.beside[f] {
				continue // that turn would have merged, not vanished
			}
			for n := 1; n < 4; n++ {
				turn := &facePowers[f][n]
				beside := mul(m.state, *turn)
				if stood[beside] {
					continue
				}
				for _, done := range p.partsAfter(&m.state, turn) {
					if !holds(ahead[i], done) && !holds(last, done) && !holds(here, done) {
						rests = append(rests, point{moment{token: m.token, inside: m.inside, undone: true, state: beside}, done, false})
					}
				}
			}
		}
	}
	return rests
}

// readChain finds the best chain through the moments at rest.
func readChain(p plan, all []moment, look bool) (chain, bool) {
	complete := allPairs
	if p.method == "roux" {
		complete = bothBlocks
	}
	rests := restsOf(p, all, look)
	for len(rests) > 0 && !rests[0].open() {
		rests = rests[1:]
	}
	if p.method == "cfop" && len(rests) > 0 && rests[0].done != 0 {
		// A pair met at the cross may be knocked out for good and done again
		// later. Then the cross counts without it.
		alone := rests[0]
		alone.done = 0
		rests = append([]point{alone}, rests...)
	}
	follows := func(here, next point) bool {
		gained := next.done &^ here.done
		return gained != 0 && next.done&here.done == here.done && next.time() > here.time() &&
			(p.method != "cfop" || (gained&allPairs).count() <= mostPairs)
	}
	best := make([]chain, len(rests))
	var answer chain
	for i := len(rests) - 1; i >= 0; i-- {
		here := rests[i]
		best[i] = chain{points: []point{here}}
		lost, kept := 0, false
		var had [64]bool // sets of parts already seen standing since here
		if i == 0 && len(rests) > 1 && here.token == rests[1].token {
			had[rests[1].done] = true
		}
		for j := i + 1; j < len(rests); j++ {
			next := rests[j]
			if follows(here, next) && best[j].points != nil && !seenBefore(&had, next.done) {
				tail := best[j]
				try := chain{points: append([]point{here}, tail.points...), hidden: tail.hidden, lost: tail.lost + lost}
				if better(try, best[i]) {
					best[i] = try
				}
			}
			if !next.open() {
				continue
			}
			had[next.done] = true
			// A Roux moment can offer two views; it lost a part only if both did.
			twin := j+1 < len(rests) && rests[j+1].open() && rests[j+1].token == next.token
			kept = kept && rests[j-1].open() && rests[j-1].token == next.token || next.done&here.done == here.done
			if !next.idle && !twin && !kept && here.done&complete != complete {
				lost++
			}
		}
		if here.inside {
			best[i].hidden++
		}
		if here.undone {
			best[i].hidden += 2
		}
		if !here.open() && len(best[i].points) == 1 {
			best[i].points = nil // nothing came of it, so nothing shows the turn was made
			continue
		}
		// The first step must end where the cube really stood. A cross kept
		// one turn off while a pair goes in is an x-cross, not a cross.
		if here.open() && (p.method != "cfop" || here.token == rests[0].token) && (answer.points == nil || better(best[i], answer)) {
			answer = best[i]
		}
	}
	return answer, answer.points != nil
}

// holds reports whether any of the offered views includes all of done.
func holds(views []parts, done parts) bool {
	for _, view := range views {
		if view&done == done {
			return true
		}
	}
	return false
}

// seenBefore reports whether every part of done already stood together: a set
// of parts is finished the first time it stands, not when it is seen again.
func seenBefore(had *[64]bool, done parts) bool {
	for other, yes := range had {
		if yes && parts(other)&done == done {
			return true
		}
	}
	return false
}
