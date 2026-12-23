package recon

import "fmt"

// How many cancelled turns are put back when looking for an end that merging
// took off the path altogether. Three turns take any pair out of its slot, so
// one more than two would find "the cross without that pair" everywhere.
const (
	mostVanished      = 3
	mostVanishedPairs = 2
)

// caution looks at a stretch that finished several things at once: a skip, an
// x-cross, two pairs together. That is also how it looks when the turns around
// an end cancelled. It puts a few turns back at every moment of the
// stretch, and if the cube then stands with only some of those things done, it
// says which. More turns than that may have gone, so it never says nothing.
// The reading itself does not change: the written turns fit both.
func (w *writer) caution(from moment, before, after parts, first bool) (text string, found bool) {
	seen := map[state]bool{}
	var stretch []state
	for _, m := range w.hidden {
		if m.time() >= from.time() && m.time() <= w.at.time() && !seen[m.state] {
			seen[m.state] = true
			stretch = append(stretch, m.state)
		}
	}
	most := mostVanished
	if pairs := (after &^ before & allPairs).count(); w.plan.method == "cfop" && (pairs > 1 || first && pairs > 0) {
		most = mostVanishedPairs
	}
	for turns := 1; turns <= most; turns++ {
		for _, near := range stretch {
			for _, s := range w.plan.off(near, -1, turns) {
				for _, done := range w.plan.parts(s) {
					if done == after || done&^after != 0 || !first && (done == before || done&before != before) {
						continue
					}
					plural := "s"
					if turns == 1 {
						plural = ""
					}
					return fmt.Sprintf("may be more than one step: with %d cancelled turn%s put back, the cube stands with %s",
						turns, plural, w.plan.standing(view(s, w.plan.hold), done)), true
				}
			}
		}
	}
	return fmt.Sprintf("right unless more than %d turns cancelled out here", most), false
}

// off lists the states exactly n face turns away at which the plan is at rest.
func (p plan) off(s state, last, n int) (out []state) {
	for f := range facePowers {
		if f == last {
			continue
		}
		for k := 1; k < 4; k++ {
			if n > 1 {
				out = append(out, p.off(mul(s, facePowers[f][k]), f, n-1)...)
			} else if p.partsAfter(&s, &facePowers[f][k]) != nil {
				out = append(out, mul(s, facePowers[f][k]))
			}
		}
	}
	return out
}

// standing puts a set of finished parts in words.
func (p plan) standing(s state, done parts) string {
	if p.method == "roux" {
		switch {
		case done&bothBlocks != bothBlocks:
			return "one block done"
		case done&corners == 0:
			return "both blocks done"
		case done&edgeFlips == 0:
			return "cmll done"
		case done&sideEdges == 0:
			return "eo done"
		}
		return "left-right done"
	}
	switch {
	case done&oriented != 0:
		c, _ := pllCase(s)
		return "oll done and " + c.ID + " to do"
	case done == allPairs:
		c, _ := ollCase(s)
		return "all pairs done and " + c.ID + " to do"
	case done == 0:
		return "only the cross done"
	}
	text := "the cross done and only"
	for slot := range pairCorner {
		if done&(1<<slot) != 0 {
			text += " " + p.pairName(slot)
		}
	}
	return text
}
